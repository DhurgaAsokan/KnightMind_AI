import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_PATH = path.resolve(CURRENT_DIR, 'vendor', 'stockfish', 'stockfish-19-lite-single.cjs');

export function isStockfishAvailable(): boolean {
  const wasmPath = ENGINE_PATH.replace(/\.cjs$/, '.wasm');
  return fs.existsSync(ENGINE_PATH) && fs.existsSync(wasmPath);
}

export type BotDifficulty = 'beginner' | 'intermediate' | 'advanced' | 'master';

const EVAL_CACHE_MAX = 600;
const EVAL_CACHE_TTL_MS = 30 * 60 * 1000;
const positionEvalCache = new Map<string, { expiresAt: number; value: EngineEvaluation }>();
const inFlightEvals = new Map<string, Promise<EngineEvaluation>>();

function getCachedEval(key: string): EngineEvaluation | null {
  const hit = positionEvalCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    positionEvalCache.delete(key);
    return null;
  }
  positionEvalCache.delete(key);
  positionEvalCache.set(key, hit);
  return hit.value;
}

function setCachedEval(key: string, value: EngineEvaluation): void {
  if (positionEvalCache.size >= EVAL_CACHE_MAX) {
    const oldest = positionEvalCache.keys().next().value;
    if (oldest) positionEvalCache.delete(oldest);
  }
  positionEvalCache.set(key, { expiresAt: Date.now() + EVAL_CACHE_TTL_MS, value });
}

export interface EngineEvaluation {
  fen: string;
  bestMoveUci: string;
  bestMoveSan: string;
  from: string;
  to: string;
  promotion?: string;
  evaluationCp: number;
  mateIn: number | null;
  pvLineSan: string[];
  winProbability: number;
}

export type MoveClassification =
  | 'Best'
  | 'Good'
  | 'Inaccuracy'
  | 'Mistake'
  | 'Blunder'
  | 'Unavailable';

export interface MoveAnalysisItem {
  ply: number;
  moveNumber: number;
  color: 'w' | 'b';
  san: string;
  fenBefore: string;
  fenAfter: string;
  bestMoveSan: string;
  evalBeforeCp: number | null;
  evalAfterCp: number | null;
  cpLoss: number | null;
  classification: MoveClassification;
  evaluationUnavailable?: boolean;
}

export interface GameAnalysisSummary {
  totalPlies: number;
  analyzedPlies: number;
  evaluatedMoves: number;
  unavailableMoves: number;
  truncated: boolean;
  whiteAccuracy: number | null;
  blackAccuracy: number | null;
  whiteBlunders: number;
  whiteMistakes: number;
  whiteInaccuracies: number;
  blackBlunders: number;
  blackMistakes: number;
  blackInaccuracies: number;
  moves: MoveAnalysisItem[];
  criticalMoments: MoveAnalysisItem[];
}

function validateFenOrThrow(fen: string): Chess {
  if (typeof fen !== 'string' || fen.length < 10 || fen.length > 120 || /[\r\n]/.test(fen)) {
    throw new Error('Invalid FEN format.');
  }
  try {
    return new Chess(fen);
  } catch {
    throw new Error('Illegal or malformed chess position (FEN).');
  }
}

function uciToSanList(fen: string, pvUci: string[]): string[] {
  const chess = new Chess(fen);
  const sans: string[] = [];
  for (const uci of pvUci.slice(0, 6)) {
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) break;
    try {
      const move = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci[4] as 'q' | 'r' | 'b' | 'n' | undefined,
      });
      if (!move) break;
      sans.push(move.san);
    } catch {
      break;
    }
  }
  return sans;
}

function cpToWinProbability(cp: number, mateIn: number | null): number {
  if (mateIn !== null) {
    return mateIn > 0 ? 99 : 1;
  }
  const clamped = Math.max(-1500, Math.min(1500, cp));
  const prob = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
  return Math.round(Math.max(1, Math.min(99, prob)));
}

// ---------------------------------------------------------------------------
// Persistent Bounded Stockfish Worker Pool (reuses Node+WASM processes)
// ---------------------------------------------------------------------------
const MAX_WORKERS = 3;
const MAX_QUEUE_SIZE = 120;
const WORKER_IDLE_TIMEOUT_MS = 3 * 60 * 1000;

interface StockfishJob {
  fen: string;
  depth: number;
  skillLevel: number;
  timeoutMs: number;
  resolve: (lines: string[]) => void;
  reject: (err: Error) => void;
}

class StockfishWorker {
  private child: ChildProcessWithoutNullStreams | null = null;
  private ready = false;
  private readyPromise: Promise<void> | null = null;
  private buffer = '';
  private lines: string[] = [];
  private activeSkill = 20;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private dead = false;
  private currentWaiter: {
    doneToken: 'readyok' | 'bestmove ';
    resolve: (lines: string[]) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;

  busy = false;

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private touchIdleTimer(): void {
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      if (!this.busy) {
        this.dispose();
      }
    }, WORKER_IDLE_TIMEOUT_MS);
    this.idleTimer.unref?.();
  }

  private spawnChild(): void {
    if (!isStockfishAvailable()) {
      throw new Error('Stockfish engine binary is unavailable on this server.');
    }
    this.dead = false;
    this.ready = false;
    this.buffer = '';
    this.lines = [];
    this.activeSkill = 20;

    const child = spawn(process.execPath, [ENGINE_PATH], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child = child;

    child.stdout.on('data', (chunk: Buffer) => {
      this.buffer += chunk.toString('utf8');
      const parts = this.buffer.split(/\r?\n/);
      this.buffer = parts.pop() ?? '';
      for (const rawLine of parts) {
        const line = rawLine.trim();
        if (!line) continue;
        this.lines.push(line);
        const waiter = this.currentWaiter;
        if (waiter) {
          const matched =
            waiter.doneToken === 'readyok'
              ? line === 'readyok'
              : line.startsWith('bestmove ');
          if (matched) {
            this.currentWaiter = null;
            clearTimeout(waiter.timer);
            const collected = this.lines;
            this.lines = [];
            waiter.resolve(collected);
          }
        }
      }
    });

    child.stderr.on('data', () => {
      // Ignore non-fatal engine stderr
    });

    child.on('error', (err) => {
      this.handleCrash(new Error(`Stockfish engine error: ${err.message}`));
    });

    child.on('exit', (code) => {
      if (!this.dead) {
        this.handleCrash(new Error(`Stockfish exited unexpectedly (code ${code ?? 'unknown'}).`));
      }
    });
  }

  private handleCrash(err: Error): void {
    this.dead = true;
    this.ready = false;
    this.readyPromise = null;
    this.clearIdleTimer();
    const waiter = this.currentWaiter;
    this.currentWaiter = null;
    if (waiter) {
      clearTimeout(waiter.timer);
      waiter.reject(err);
    }
    this.child = null;
  }

  private sendAndWait(
    commands: string[],
    doneToken: 'readyok' | 'bestmove ',
    timeoutMs: number,
  ): Promise<string[]> {
    const child = this.child;
    if (!child || this.dead || !child.stdin.writable) {
      return Promise.reject(new Error('Stockfish worker process is not running.'));
    }

    this.lines = [];
    return new Promise<string[]>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.currentWaiter) {
          this.currentWaiter = null;
        }
        this.dispose();
        reject(new Error('Stockfish engine timed out while evaluating the position.'));
      }, timeoutMs);

      this.currentWaiter = { doneToken, resolve, reject, timer };
      try {
        for (const cmd of commands) {
          child.stdin.write(`${cmd}\n`);
        }
      } catch (err) {
        clearTimeout(timer);
        this.currentWaiter = null;
        this.dispose();
        reject(
          new Error(
            `Failed to communicate with Stockfish: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
      }
    });
  }

  async ensureReady(): Promise<void> {
    if (this.ready && this.child && !this.dead) return;
    if (this.readyPromise) return this.readyPromise;

    this.readyPromise = (async () => {
      this.spawnChild();
      await this.sendAndWait(['uci', 'isready'], 'readyok', 10_000);
      this.ready = true;
    })().finally(() => {
      this.readyPromise = null;
    });

    return this.readyPromise;
  }

  async execute(job: StockfishJob): Promise<string[]> {
    this.busy = true;
    this.clearIdleTimer();
    try {
      await this.ensureReady();
      const cmds: string[] = [];
      if (this.activeSkill !== job.skillLevel) {
        cmds.push(`setoption name Skill Level value ${job.skillLevel}`);
        this.activeSkill = job.skillLevel;
      }
      cmds.push(`position fen ${job.fen}`);
      cmds.push(`go depth ${job.depth}`);
      const lines = await this.sendAndWait(cmds, 'bestmove ', job.timeoutMs);
      this.touchIdleTimer();
      return lines;
    } catch (err) {
      this.dispose();
      throw err;
    } finally {
      this.busy = false;
    }
  }

  dispose(): void {
    this.dead = true;
    this.ready = false;
    this.readyPromise = null;
    this.clearIdleTimer();
    const waiter = this.currentWaiter;
    this.currentWaiter = null;
    if (waiter) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error('Stockfish worker was disposed.'));
    }
    const child = this.child;
    this.child = null;
    if (child) {
      try {
        if (child.stdin.writable) child.stdin.write('quit\n');
      } catch {
        // Ignore write error
      }
      const killTimer = setTimeout(() => {
        try {
          if (!child.killed) child.kill('SIGKILL');
        } catch {
          // Ignore kill error
        }
      }, 150);
      killTimer.unref?.();
    }
  }
}

const workers: StockfishWorker[] = [];
const jobQueue: StockfishJob[] = [];

function dispatchJobs(): void {
  while (jobQueue.length > 0) {
    let worker = workers.find((w) => !w.busy);
    if (!worker && workers.length < MAX_WORKERS) {
      worker = new StockfishWorker();
      workers.push(worker);
    }
    if (!worker) return;

    const job = jobQueue.shift();
    if (!job) return;

    void worker
      .execute(job)
      .then(job.resolve)
      .catch(job.reject)
      .finally(() => {
        dispatchJobs();
      });
  }
}

function runStockfishJob(
  fen: string,
  depth: number,
  skillLevel = 20,
  timeoutMs = 10_000,
): Promise<string[]> {
  if (!isStockfishAvailable()) {
    return Promise.reject(new Error('Stockfish engine binary is unavailable on this server.'));
  }
  if (jobQueue.length >= MAX_QUEUE_SIZE) {
    return Promise.reject(new Error('Engine is currently busy. Please try again in a moment.'));
  }
  return new Promise<string[]>((resolve, reject) => {
    jobQueue.push({ fen, depth, skillLevel, timeoutMs, resolve, reject });
    dispatchJobs();
  });
}

export function disposeStockfishPool(): void {
  while (jobQueue.length > 0) {
    const job = jobQueue.shift();
    job?.reject(new Error('Server is shutting down.'));
  }
  while (workers.length > 0) {
    workers.pop()?.dispose();
  }
}

function parseBestInfo(fen: string, lines: string[]): {
  bestMoveUci: string;
  cpWhitePerspective: number;
  mateWhitePerspective: number | null;
  pvUci: string[];
  hasScore: boolean;
} {
  let bestMoveUci = '';
  let cp = 0;
  let mate: number | null = null;
  let pvUci: string[] = [];
  let hasScore = false;

  for (const line of lines) {
    if (line.startsWith('info ') && line.includes(' score ')) {
      const cpMatch = line.match(/score cp (-?\d+)/);
      const mateMatch = line.match(/score mate (-?\d+)/);
      if (cpMatch) {
        cp = Number.parseInt(cpMatch[1], 10);
        mate = null;
        hasScore = true;
      } else if (mateMatch) {
        mate = Number.parseInt(mateMatch[1], 10);
        cp = mate > 0 ? 10000 : -10000;
        hasScore = true;
      }
      const pvMatch = line.match(/ pv (.+)$/);
      if (pvMatch) {
        pvUci = pvMatch[1].trim().split(/\s+/);
      }
    } else if (line.startsWith('bestmove ')) {
      const parts = line.split(/\s+/);
      bestMoveUci = parts[1] ?? '';
    }
  }

  // Normalize score to White's perspective
  const turn = fen.split(' ')[1] === 'b' ? -1 : 1;
  return {
    bestMoveUci,
    cpWhitePerspective: cp * turn,
    mateWhitePerspective: mate === null ? null : mate * turn,
    pvUci,
    hasScore,
  };
}

export async function evaluatePosition(fen: string, depth = 11): Promise<EngineEvaluation> {
  const chess = validateFenOrThrow(fen);
  const safeDepth = Math.max(2, Math.min(15, Math.floor(depth)));
  const normalizedFen = chess.fen();

  if (chess.isGameOver()) {
    const turn = chess.turn();
    const isCheckmate = chess.isCheckmate();
    const evaluationCp = isCheckmate ? (turn === 'w' ? -10000 : 10000) : 0;
    const mateIn = isCheckmate ? (turn === 'w' ? -1 : 1) : null;
    return {
      fen: normalizedFen,
      bestMoveUci: '',
      bestMoveSan: '',
      from: '',
      to: '',
      evaluationCp,
      mateIn,
      pvLineSan: [],
      winProbability: cpToWinProbability(evaluationCp, mateIn),
    };
  }

  const cacheKey = `${normalizedFen}|${safeDepth}`;
  const cached = getCachedEval(cacheKey);
  if (cached) return cached;

  const existing = inFlightEvals.get(cacheKey);
  if (existing) return existing;

  const promise = (async (): Promise<EngineEvaluation> => {
    const lines = await runStockfishJob(normalizedFen, safeDepth, 20, 12_000);
    const parsed = parseBestInfo(normalizedFen, lines);
    const uci = parsed.bestMoveUci;
    if (!uci || uci === '(none)') {
      throw new Error('No legal moves found for the provided position.');
    }
    if (!parsed.hasScore) {
      throw new Error('Engine returned an incomplete evaluation.');
    }

    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci[4];
    const moveObj = chess.move({
      from,
      to,
      promotion: promotion as 'q' | 'r' | 'b' | 'n' | undefined,
    });

    const result: EngineEvaluation = {
      fen: normalizedFen,
      bestMoveUci: uci,
      bestMoveSan: moveObj?.san ?? uci,
      from,
      to,
      promotion,
      evaluationCp: parsed.cpWhitePerspective,
      mateIn: parsed.mateWhitePerspective,
      pvLineSan: uciToSanList(normalizedFen, parsed.pvUci),
      winProbability: cpToWinProbability(parsed.cpWhitePerspective, parsed.mateWhitePerspective),
    };
    setCachedEval(cacheKey, result);
    return result;
  })().finally(() => {
    inFlightEvals.delete(cacheKey);
  });

  inFlightEvals.set(cacheKey, promise);
  return promise;
}

export async function getBotMove(
  fen: string,
  difficulty: BotDifficulty = 'intermediate',
): Promise<EngineEvaluation> {
  const chess = validateFenOrThrow(fen);
  const normalizedFen = chess.fen();
  if (chess.isGameOver()) {
    throw new Error('The game is already over.');
  }

  const profileMap: Record<BotDifficulty, { skill: number; depth: number }> = {
    beginner: { skill: 2, depth: 3 },
    intermediate: { skill: 8, depth: 6 },
    advanced: { skill: 14, depth: 10 },
    master: { skill: 20, depth: 13 },
  };
  const { skill, depth } = profileMap[difficulty] ?? profileMap.intermediate;

  const lines = await runStockfishJob(normalizedFen, depth, skill, 12_000);
  const parsed = parseBestInfo(normalizedFen, lines);
  const uci = parsed.bestMoveUci;
  if (!uci || uci === '(none)') {
    throw new Error('Engine could not find a legal move.');
  }

  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  const promotion = uci[4];
  const moveObj = chess.move({
    from,
    to,
    promotion: promotion as 'q' | 'r' | 'b' | 'n' | undefined,
  });

  return {
    fen: normalizedFen,
    bestMoveUci: uci,
    bestMoveSan: moveObj?.san ?? uci,
    from,
    to,
    promotion,
    evaluationCp: parsed.cpWhitePerspective,
    mateIn: parsed.mateWhitePerspective,
    pvLineSan: uciToSanList(normalizedFen, parsed.pvUci),
    winProbability: cpToWinProbability(parsed.cpWhitePerspective, parsed.mateWhitePerspective),
  };
}

function classifyCpLoss(cpLoss: number, isBestMove: boolean): MoveClassification {
  if (isBestMove || cpLoss <= 18) return 'Best';
  if (cpLoss <= 55) return 'Good';
  if (cpLoss <= 120) return 'Inaccuracy';
  if (cpLoss <= 260) return 'Mistake';
  return 'Blunder';
}

function accuracyFromAvgLoss(avgLoss: number): number {
  const score = 103.1668 * Math.exp(-0.004354 * Math.max(0, avgLoss)) - 3.1669;
  return Math.round(Math.max(12, Math.min(100, score)));
}

const MAX_ANALYSIS_PLIES = 160; // Up to 80 full moves

export async function analyzeGameWithStockfish(pgn: string): Promise<GameAnalysisSummary> {
  if (typeof pgn !== 'string' || pgn.length < 2 || pgn.length > 16000) {
    throw new Error('Please provide a valid PGN with at least one move.');
  }

  const loader = new Chess();
  try {
    loader.loadPgn(pgn);
  } catch {
    throw new Error('Unable to parse PGN. Please verify standard chess notation.');
  }

  const history = loader.history({ verbose: true });
  if (history.length === 0) {
    throw new Error('The PGN contains no moves to analyze.');
  }

  const truncated = history.length > MAX_ANALYSIS_PLIES;
  const maxPlies = Math.min(history.length, MAX_ANALYSIS_PLIES);
  const replay = new Chess();
  const snapshots: Array<{
    ply: number;
    moveNumber: number;
    color: 'w' | 'b';
    san: string;
    uci: string;
    fenBefore: string;
    fenAfter: string;
  }> = [];

  for (let i = 0; i < maxPlies; i++) {
    const m = history[i];
    const fenBefore = replay.fen();
    const moveRes = replay.move(m.san);
    const fenAfter = replay.fen();
    snapshots.push({
      ply: i + 1,
      moveNumber: Math.floor(i / 2) + 1,
      color: m.color,
      san: moveRes.san,
      uci: `${moveRes.from}${moveRes.to}${moveRes.promotion ?? ''}`,
      fenBefore,
      fenAfter,
    });
  }

  // Evaluate unique positions using persistent worker pool + eval cache
  const uniqueFens = Array.from(
    new Set([snapshots[0].fenBefore, ...snapshots.map((s) => s.fenAfter)]),
  );
  const analysisDepth = uniqueFens.length > 90 ? 7 : 8;
  const evalCache = new Map<string, { cp: number; bestMoveUci: string } | null>();

  await Promise.all(
    uniqueFens.map(async (fen) => {
      try {
        const res = await evaluatePosition(fen, analysisDepth);
        evalCache.set(fen, {
          cp: Math.max(-1500, Math.min(1500, res.evaluationCp)),
          bestMoveUci: res.bestMoveUci,
        });
      } catch (err) {
        console.warn(
          '[Stockfish] Evaluation unavailable for position:',
          err instanceof Error ? err.message : String(err),
        );
        // Never substitute 0.00 for a failed evaluation
        evalCache.set(fen, null);
      }
    }),
  );

  const moves: MoveAnalysisItem[] = [];
  const whiteLosses: number[] = [];
  const blackLosses: number[] = [];
  let whiteBlunders = 0;
  let whiteMistakes = 0;
  let whiteInaccuracies = 0;
  let blackBlunders = 0;
  let blackMistakes = 0;
  let blackInaccuracies = 0;
  let evaluatedMoves = 0;
  let unavailableMoves = 0;

  for (const snap of snapshots) {
    const before = evalCache.get(snap.fenBefore) ?? null;
    const after = evalCache.get(snap.fenAfter) ?? null;

    if (!before || !after) {
      unavailableMoves++;
      let bestMoveSan = '';
      if (before?.bestMoveUci && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(before.bestMoveUci)) {
        try {
          const tmp = new Chess(snap.fenBefore);
          const bm = tmp.move({
            from: before.bestMoveUci.slice(0, 2),
            to: before.bestMoveUci.slice(2, 4),
            promotion: before.bestMoveUci[4] as 'q' | 'r' | 'b' | 'n' | undefined,
          });
          if (bm) bestMoveSan = bm.san;
        } catch {
          // Leave blank when unavailable
        }
      }
      moves.push({
        ply: snap.ply,
        moveNumber: snap.moveNumber,
        color: snap.color,
        san: snap.san,
        fenBefore: snap.fenBefore,
        fenAfter: snap.fenAfter,
        bestMoveSan,
        evalBeforeCp: before ? before.cp : null,
        evalAfterCp: after ? after.cp : null,
        cpLoss: null,
        classification: 'Unavailable',
        evaluationUnavailable: true,
      });
      continue;
    }

    evaluatedMoves++;
    const rawLoss =
      snap.color === 'w'
        ? Math.max(0, before.cp - after.cp)
        : Math.max(0, after.cp - before.cp);
    const cpLoss = Math.min(900, rawLoss);
    const isBest = before.bestMoveUci === snap.uci;
    const classification = classifyCpLoss(cpLoss, isBest);

    let bestMoveSan = snap.san;
    if (before.bestMoveUci && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(before.bestMoveUci)) {
      try {
        const tmp = new Chess(snap.fenBefore);
        const bm = tmp.move({
          from: before.bestMoveUci.slice(0, 2),
          to: before.bestMoveUci.slice(2, 4),
          promotion: before.bestMoveUci[4] as 'q' | 'r' | 'b' | 'n' | undefined,
        });
        if (bm) bestMoveSan = bm.san;
      } catch {
        // Fallback to played move if conversion fails
      }
    }

    if (snap.color === 'w') {
      whiteLosses.push(cpLoss);
      if (classification === 'Blunder') whiteBlunders++;
      else if (classification === 'Mistake') whiteMistakes++;
      else if (classification === 'Inaccuracy') whiteInaccuracies++;
    } else {
      blackLosses.push(cpLoss);
      if (classification === 'Blunder') blackBlunders++;
      else if (classification === 'Mistake') blackMistakes++;
      else if (classification === 'Inaccuracy') blackInaccuracies++;
    }

    moves.push({
      ply: snap.ply,
      moveNumber: snap.moveNumber,
      color: snap.color,
      san: snap.san,
      fenBefore: snap.fenBefore,
      fenAfter: snap.fenAfter,
      bestMoveSan,
      evalBeforeCp: before.cp,
      evalAfterCp: after.cp,
      cpLoss,
      classification,
    });
  }

  const avg = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / arr.length;
  const criticalMoments = [...moves]
    .filter(
      (m) =>
        m.cpLoss !== null &&
        (m.classification === 'Blunder' ||
          m.classification === 'Mistake' ||
          m.classification === 'Inaccuracy'),
    )
    .sort((a, b) => (b.cpLoss ?? 0) - (a.cpLoss ?? 0))
    .slice(0, 5);

  return {
    totalPlies: history.length,
    analyzedPlies: moves.length,
    evaluatedMoves,
    unavailableMoves,
    truncated,
    whiteAccuracy: whiteLosses.length > 0 ? accuracyFromAvgLoss(avg(whiteLosses)) : null,
    blackAccuracy: blackLosses.length > 0 ? accuracyFromAvgLoss(avg(blackLosses)) : null,
    whiteBlunders,
    whiteMistakes,
    whiteInaccuracies,
    blackBlunders,
    blackMistakes,
    blackInaccuracies,
    moves,
    criticalMoments,
  };
}
