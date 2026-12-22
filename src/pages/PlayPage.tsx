import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Chess } from 'chess.js';
import {
  Compass,
  Cpu,
  Flag,
  FlipVertical2,
  Lightbulb,
  MessageSquare,
  RotateCcw,
  Undo2,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ChessBoardWidget } from '../components/ChessBoardWidget';
import { MoveVoiceCoachBar, type MoveTriggerPayload } from '../components/MoveVoiceCoachBar';
import { KnightMark } from '../components/Navbar';
import { useAuth } from '../context/AuthContext';
import { apiEvaluatePosition, apiGetBotMove } from '../lib/api';
import { saveCompletedGame, updateUserStatsWithTransaction } from '../lib/firebase';
import { UI_COPY } from '../lib/i18n';
import { stopAllActiveVoicePlayback } from '../lib/voicePlayback';
import type { BotDifficulty } from '../types/chess';

type PlayMode = 'ai' | 'friend' | 'practice';

export function PlayPage() {
  const { user, language, setLanguage, refreshProfile } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState<PlayMode>('ai');
  const [difficulty, setDifficulty] = useState<BotDifficulty>('intermediate');
  const [playerColor, setPlayerColor] = useState<'w' | 'b'>('w');
  const [orientation, setOrientation] = useState<'w' | 'b'>('w');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [showPracticeHint, setShowPracticeHint] = useState(false);
  const [practiceHintMove, setPracticeHintMove] = useState<{ from: string; to: string; san: string } | null>(null);

  const [fen, setFen] = useState<string>(() => new Chess().fen());
  const [pgn, setPgn] = useState<string>('');
  const [movesSan, setMovesSan] = useState<string[]>([]);
  const [moveCoords, setMoveCoords] = useState<Array<{ from: string; to: string }>>([]);
  const [lastMove, setLastMove] = useState<{ from: string; to: string } | null>(null);
  const [botThinking, setBotThinking] = useState(false);
  const [engineEvalText, setEngineEvalText] = useState<string>('—');
  const [gameOverState, setGameOverState] = useState<{
    result: 'win' | 'loss' | 'draw' | 'local';
    winnerColor?: 'w' | 'b' | 'draw' | 'none';
    reason: string;
  } | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [confirmResign, setConfirmResign] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [latestMoveTrigger, setLatestMoveTrigger] = useState<MoveTriggerPayload | null>(null);

  const savedFlagRef = useRef(false);
  const botAbortRef = useRef<AbortController | null>(null);
  const gameSessionRef = useRef(0);

  useEffect(() => {
    if (!confirmResign) return;
    const t = window.setTimeout(() => setConfirmResign(false), 4000);
    return () => window.clearTimeout(t);
  }, [confirmResign]);

  const activeTurn = useMemo<'w' | 'b'>(() => (fen.split(' ')[1] === 'b' ? 'b' : 'w'), [fen]);

  const cancelPendingBotMove = () => {
    botAbortRef.current?.abort();
    botAbortRef.current = null;
    setBotThinking(false);
  };

  useEffect(() => {
    return () => {
      botAbortRef.current?.abort();
      botAbortRef.current = null;
    };
  }, []);

  const startNewGame = (nextColor: 'w' | 'b' = playerColor, nextMode: PlayMode = mode) => {
    gameSessionRef.current += 1;
    cancelPendingBotMove();
    stopAllActiveVoicePlayback();
    setConfirmResign(false);
    const fresh = new Chess();
    setFen(fresh.fen());
    setPgn('');
    setMovesSan([]);
    setMoveCoords([]);
    setLastMove(null);
    setGameOverState(null);
    setSavedNotice(null);
    setError(null);
    setEngineEvalText('—');
    setPracticeHintMove(null);
    setLatestMoveTrigger(null);
    setOrientation(nextColor);
    savedFlagRef.current = false;

    if ((nextMode === 'ai' || nextMode === 'practice') && nextColor === 'b') {
      void triggerBotReply(fresh.fen(), '', [], [], nextMode, gameSessionRef.current);
    }
  };

  useEffect(() => {
    if (!showPracticeHint || gameOverState || botThinking) {
      if (!showPracticeHint || gameOverState) setPracticeHintMove(null);
      return;
    }
    const controller = new AbortController();
    void apiEvaluatePosition(fen, 10, controller.signal)
      .then((ev) => {
        if (controller.signal.aborted) return;
        setPracticeHintMove(ev.from && ev.to ? { from: ev.from, to: ev.to, san: ev.bestMoveSan } : null);
        setEngineEvalText(
          ev.mateIn !== null
            ? `M${Math.abs(ev.mateIn)}`
            : `${ev.evaluationCp >= 0 ? '+' : ''}${(ev.evaluationCp / 100).toFixed(2)}`,
        );
      })
      .catch(() => {
        // Ignore aborted or transient eval errors
      });
    return () => {
      controller.abort();
    };
  }, [fen, showPracticeHint, gameOverState, botThinking]);

  const finalizeGame = async (
    result: 'win' | 'loss' | 'draw' | 'local',
    reason: string,
    finalPgn: string,
    finalFen: string,
    moveTotal: number,
    winnerColor: 'w' | 'b' | 'draw' | 'none' = 'none',
  ) => {
    setGameOverState({ result, winnerColor, reason });
    if (mode === 'practice' || !user || savedFlagRef.current) return;
    savedFlagRef.current = true;
    try {
      let ratingAfter: number | null = null;
      if (mode === 'ai' && result !== 'local') {
        const delta = result === 'win' ? 14 : result === 'loss' ? -8 : 2;
        const updatedProfile = await updateUserStatsWithTransaction(user.uid, {
          eloDelta: delta,
          gamesPlayedDelta: 1,
          gamesWonDelta: result === 'win' ? 1 : 0,
        });
        ratingAfter = updatedProfile?.eloRating ?? null;
        await refreshProfile();
      }

      await saveCompletedGame(user.uid, {
        opponentType: mode === 'ai' ? 'ai' : 'friend',
        opponentName: mode === 'ai' ? `Stockfish (${difficulty})` : 'Local Friend',
        difficulty: mode === 'ai' ? difficulty : 'local',
        playerColor,
        status: 'completed',
        result,
        winnerColor,
        resultReason: reason,
        pgn: finalPgn,
        finalFen,
        moveCount: moveTotal,
        // Accuracy, blunders, and mistakes are calculated only from real Stockfish game analysis
        accuracy: null,
        blunders: null,
        mistakes: null,
        ratingAfter,
      });

      setSavedNotice(
        mode === 'friend'
          ? 'Local match saved to history. Pass-and-play games do not affect your ELO rating.'
          : 'Game saved. Run Stockfish Analysis in Performance to compute real accuracy.',
      );
    } catch (err) {
      console.error('Failed to save completed game:', err);
      setSavedNotice('Match finished, though cloud saving is unavailable right now.');
    }
  };

  const evaluateGameEnd = (
    board: Chess,
  ): { result: 'win' | 'loss' | 'draw' | 'local'; winnerColor: 'w' | 'b' | 'draw'; reason: string } | null => {
    if (!board.isGameOver()) return null;
    if (board.isCheckmate()) {
      const loser = board.turn();
      const winner = loser === 'w' ? 'b' : 'w';
      if (mode === 'friend') {
        return {
          result: 'local',
          winnerColor: winner,
          reason: `Checkmate — ${winner === 'w' ? 'White' : 'Black'} wins (Local Match)`,
        };
      }
      return {
        result: winner === playerColor ? 'win' : 'loss',
        winnerColor: winner,
        reason: winner === playerColor ? 'Checkmate! You defeated Stockfish.' : 'Checkmate by Stockfish.',
      };
    }
    if (board.isStalemate()) return { result: 'draw', winnerColor: 'draw', reason: 'Draw by stalemate' };
    if (board.isThreefoldRepetition()) {
      return { result: 'draw', winnerColor: 'draw', reason: 'Draw by threefold repetition' };
    }
    if (board.isInsufficientMaterial()) {
      return { result: 'draw', winnerColor: 'draw', reason: 'Draw by insufficient material' };
    }
    return { result: 'draw', winnerColor: 'draw', reason: 'Game drawn' };
  };

  const triggerBotReply = async (
    currentFen: string,
    currentPgn: string,
    currentSans: string[],
    currentCoords: Array<{ from: string; to: string }>,
    activeMode: PlayMode = mode,
    expectedSession = gameSessionRef.current,
  ) => {
    botAbortRef.current?.abort();
    const controller = new AbortController();
    botAbortRef.current = controller;
    setBotThinking(true);
    setError(null);
    try {
      const reply = await apiGetBotMove(
        currentFen,
        activeMode === 'practice' ? 'beginner' : difficulty,
        controller.signal,
      );
      if (controller.signal.aborted || expectedSession !== gameSessionRef.current) return;

      const nextBoard = new Chess();
      if (currentPgn.trim()) nextBoard.loadPgn(currentPgn);
      else nextBoard.load(currentFen);

      const fenBeforeBot = nextBoard.fen();
      const moveRes = nextBoard.move({
        from: reply.from,
        to: reply.to,
        promotion: reply.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
      });

      if (moveRes) {
        const nextSans = [...currentSans, moveRes.san];
        const nextCoords = [...currentCoords, { from: moveRes.from, to: moveRes.to }];
        const nextPgn = nextBoard.pgn();
        const nextFen = nextBoard.fen();
        setMovesSan(nextSans);
        setMoveCoords(nextCoords);
        setPgn(nextPgn);
        setFen(nextFen);
        setLastMove({ from: moveRes.from, to: moveRes.to });

        if (reply.mateIn !== null) {
          setEngineEvalText(`M${Math.abs(reply.mateIn)}`);
        } else {
          const val = (reply.evaluationCp / 100).toFixed(2);
          setEngineEvalText(reply.evaluationCp >= 0 ? `+${val}` : val);
        }

        setLatestMoveTrigger({
          fenBefore: fenBeforeBot,
          fenAfter: nextFen,
          from: moveRes.from,
          to: moveRes.to,
          promotion: moveRes.promotion,
          moveSan: moveRes.san,
          actorLabel: 'Stockfish',
        });

        const ended = evaluateGameEnd(nextBoard);
        if (ended) {
          void finalizeGame(ended.result, ended.reason, nextPgn, nextFen, nextSans.length, ended.winnerColor);
        }
      }
    } catch (err) {
      if (controller.signal.aborted || expectedSession !== gameSessionRef.current) return;
      setError(err instanceof Error ? err.message : 'Stockfish move failed.');
    } finally {
      if (botAbortRef.current === controller) {
        botAbortRef.current = null;
        setBotThinking(false);
      }
    }
  };

  const handlePlayerMove = (move: {
    from: string;
    to: string;
    promotion?: string;
    san: string;
    fenBefore: string;
  }) => {
    if (gameOverState || botThinking) return;
    setError(null);

    const nextBoard = new Chess();
    if (pgn.trim()) nextBoard.loadPgn(pgn);
    else nextBoard.load(fen);

    const fenBefore = nextBoard.fen();
    const res = nextBoard.move({
      from: move.from,
      to: move.to,
      promotion: move.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
    });
    if (!res) return;

    const sessionId = gameSessionRef.current;
    const nextSans = [...movesSan, res.san];
    const nextCoords = [...moveCoords, { from: res.from, to: res.to }];
    const nextPgn = nextBoard.pgn();
    const nextFen = nextBoard.fen();
    // Apply board move immediately before any network calls
    setMovesSan(nextSans);
    setMoveCoords(nextCoords);
    setPgn(nextPgn);
    setFen(nextFen);
    setLastMove({ from: res.from, to: res.to });

    setLatestMoveTrigger({
      fenBefore,
      fenAfter: nextFen,
      from: res.from,
      to: res.to,
      promotion: res.promotion,
      moveSan: res.san,
      actorLabel: mode === 'friend' ? (res.color === 'w' ? 'White' : 'Black') : 'You',
    });

    const ended = evaluateGameEnd(nextBoard);
    if (ended) {
      void finalizeGame(ended.result, ended.reason, nextPgn, nextFen, nextSans.length, ended.winnerColor);
      return;
    }

    if (mode === 'ai' || mode === 'practice') {
      void triggerBotReply(nextFen, nextPgn, nextSans, nextCoords, mode, sessionId);
    }
  };

  const handleUndo = () => {
    if (movesSan.length === 0) return;
    gameSessionRef.current += 1;
    const wasBotThinking = botThinking;
    cancelPendingBotMove();
    stopAllActiveVoicePlayback();
    setConfirmResign(false);

    const stepsBack =
      wasBotThinking
        ? 1
        : (mode === 'ai' || mode === 'practice') && movesSan.length >= 2
          ? 2
          : 1;
    const nextSans = movesSan.slice(0, Math.max(0, movesSan.length - stepsBack));
    const nextCoords = moveCoords.slice(0, nextSans.length);
    const replay = new Chess();
    for (const san of nextSans) {
      replay.move(san);
    }
    setMovesSan(nextSans);
    setMoveCoords(nextCoords);
    setPgn(replay.pgn());
    setFen(replay.fen());
    setLastMove(nextCoords.length > 0 ? nextCoords[nextCoords.length - 1] : null);
    setGameOverState(null);
    setSavedNotice(null);
    setError(null);
    setPracticeHintMove(null);
    setLatestMoveTrigger(null);
    savedFlagRef.current = false;
  };

  const handleResign = async () => {
    if (gameOverState || movesSan.length === 0) return;
    if (!confirmResign) {
      setConfirmResign(true);
      return;
    }
    setConfirmResign(false);
    gameSessionRef.current += 1;
    cancelPendingBotMove();
    stopAllActiveVoicePlayback();
    if (mode === 'friend') {
      const winner: 'w' | 'b' = activeTurn === 'w' ? 'b' : 'w';
      await finalizeGame(
        'local',
        `${activeTurn === 'w' ? 'White' : 'Black'} resigned — ${winner === 'w' ? 'White' : 'Black'} wins`,
        pgn,
        fen,
        movesSan.length,
        winner,
      );
      return;
    }
    const opponentColor: 'w' | 'b' = playerColor === 'w' ? 'b' : 'w';
    await finalizeGame(
      'loss',
      mode === 'ai' ? 'Resigned against Stockfish' : 'Game resigned',
      pgn,
      fen,
      movesSan.length,
      opponentColor,
    );
  };

  useEffect(() => {
    setOrientation(playerColor);
  }, [playerColor]);

  const movePairs = useMemo(() => {
    const pairs: Array<{ num: number; white: string; black?: string }> = [];
    for (let i = 0; i < movesSan.length; i += 2) {
      pairs.push({
        num: Math.floor(i / 2) + 1,
        white: movesSan[i],
        black: movesSan[i + 1],
      });
    }
    return pairs;
  }, [movesSan]);

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-7 text-[#0B2545]">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
        <div>
          <div className="flex items-center gap-3">
            <KnightMark className="w-9 h-9 shrink-0" />
            <h1 className="km-page-title text-2xl sm:text-3xl font-extrabold leading-tight">
              Play &amp; Practice Chess
            </h1>
          </div>
          <p className="text-sm text-[#475569] mt-1">
            {UI_COPY.playSubtitle}
          </p>
        </div>

        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#F8FAFC] rounded-lg border border-[#CBD5E1] self-start">
          <button
            type="button"
            onClick={() => {
              setMode('ai');
              setShowPracticeHint(false);
              startNewGame(playerColor, 'ai');
            }}
            className={`inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
              mode === 'ai' ? 'bg-[#0B2545] text-[#FFFFFF]' : 'text-[#475569] hover:text-[#0B2545]'
            }`}
          >
            <Cpu className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>Play vs AI</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('friend');
              setShowPracticeHint(false);
              startNewGame('w', 'friend');
            }}
            className={`inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
              mode === 'friend'
                ? 'bg-[#0B2545] text-[#FFFFFF]'
                : 'text-[#475569] hover:text-[#0B2545]'
            }`}
          >
            <Users className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>Play vs Friend</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('practice');
              setShowPracticeHint(true);
              startNewGame(playerColor, 'practice');
            }}
            className={`inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
              mode === 'practice'
                ? 'bg-[#0B2545] text-[#FFFFFF]'
                : 'text-[#475569] hover:text-[#0B2545]'
            }`}
          >
            <Compass className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>Practice Mode</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start text-[#0B2545]">
        {/* Chessboard Column */}
        <div className="lg:col-span-7 bg-[#FFFFFF] border border-[#CBD5E1] rounded-2xl p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-4 mb-3">
            <div className="text-sm font-bold text-[#0B2545]">
              {mode === 'ai'
                ? `Stockfish (${difficulty})`
                : mode === 'practice'
                  ? 'Practice Mode (Guided Stockfish)'
                  : 'Pass & Play Friend Match'}
            </div>
            <div className="flex items-center gap-2 text-xs font-mono font-semibold text-[#475569] tabular-nums">
              <span className="text-[#0B2545]">
                {activeTurn === 'w' ? 'White' : 'Black'} to move
              </span>
              {botThinking && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#B58927] animate-pulse">Thinking…</span>
                </>
              )}
              {(mode === 'ai' || mode === 'practice') && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#1E40AF]">Eval {engineEvalText}</span>
                </>
              )}
            </div>
          </div>

          <div className="max-w-[500px] mx-auto">
            <ChessBoardWidget
              fen={fen}
              orientation={orientation}
              interactive={!gameOverState && !botThinking}
              allowedColor={mode === 'friend' ? 'both' : playerColor}
              lastMove={lastMove}
              hintMove={showPracticeHint ? practiceHintMove : null}
              soundEnabled={soundEnabled}
              onMove={handlePlayerMove}
            />
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[#F8FAFC] border border-[#CBD5E1] text-[#0B2545] rounded-lg hover:border-[#1E40AF]"
              >
                <FlipVertical2 className="w-3.5 h-3.5" />
                <span>Flip Board</span>
              </button>
              <button
                type="button"
                onClick={handleUndo}
                disabled={movesSan.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[#F8FAFC] border border-[#CBD5E1] text-[#0B2545] rounded-lg hover:border-[#1E40AF] disabled:opacity-40"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>Undo</span>
              </button>
              <button
                type="button"
                onClick={() => setSoundEnabled((s) => !s)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-[#F8FAFC] border border-[#CBD5E1] text-[#0B2545] rounded-lg hover:border-[#1E40AF]"
              >
                {soundEnabled ? <Volume2 className="w-3.5 h-3.5 text-[#B58927]" /> : <VolumeX className="w-3.5 h-3.5" />}
                <span>{soundEnabled ? 'SFX On' : 'SFX Off'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowPracticeHint((h) => !h)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                  showPracticeHint
                    ? 'bg-[#D4AF37] text-[#0B2545] border-[#B58927]'
                    : 'bg-[#EFF6FF] border-[#BFDBFE] text-[#133C73] hover:bg-[#D4AF37] hover:text-[#0B2545] hover:border-[#B58927]'
                }`}
              >
                <Lightbulb className="w-3.5 h-3.5" />
                <span>{showPracticeHint && practiceHintMove ? `Best: ${practiceHintMove.san}` : 'Hint'}</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              {!gameOverState && movesSan.length > 0 && mode !== 'practice' && (
                <button
                  type="button"
                  onClick={() => void handleResign()}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border rounded-lg transition-colors ${
                    confirmResign
                      ? 'border-[#FCA5A5] bg-[#FEF2F2] text-[#991B1B]'
                      : 'border-[#CBD5E1] bg-[#F8FAFC] text-[#475569] hover:border-[#0B2545] hover:text-[#0B2545]'
                  }`}
                >
                  <Flag className="w-3.5 h-3.5" />
                  <span>{confirmResign ? 'Confirm Resign?' : 'Resign'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => startNewGame(playerColor, mode)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-[#D4AF37] text-[#0B2545] border border-[#B58927] rounded-lg hover:bg-[#E2C258]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restart</span>
              </button>
            </div>
          </div>

          {error && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
              <span>{error}</span>
              {(mode === 'ai' || mode === 'practice') && !gameOverState && activeTurn !== playerColor && (
                <button
                  type="button"
                  onClick={() => void triggerBotReply(fen, pgn, movesSan, moveCoords, mode, gameSessionRef.current)}
                  className="px-2.5 py-1 rounded bg-[#0B2545] text-white font-semibold hover:bg-[#133C73] shrink-0"
                >
                  Retry AI Move
                </button>
              )}
            </div>
          )}
        </div>

        {/* Settings, Automatic Voice Commentary & Move History Column */}
        <div className="lg:col-span-5 space-y-5">
          <MoveVoiceCoachBar
            language={language}
            onLanguageChange={(lang) => void setLanguage(lang)}
            latestMoveTrigger={latestMoveTrigger}
          />

          {(mode === 'ai' || mode === 'practice') && (
            <div className="bg-[#FFFFFF] border border-[#CBD5E1] rounded-2xl p-5 space-y-4 shadow-sm">
              <h2 className="font-display text-base font-bold text-[#0B2545]">
                Match Setup
              </h2>

              {mode === 'ai' && (
                <div>
                  <label className="block text-xs font-bold text-[#133C73] mb-2">
                    Stockfish Strength
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(['beginner', 'intermediate', 'advanced', 'master'] as BotDifficulty[]).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setDifficulty(lvl)}
                        className={`px-3 py-2 text-xs font-semibold rounded-lg border capitalize transition-colors ${
                          difficulty === lvl
                            ? 'bg-[#0B2545] text-[#FFFFFF] border-[#D4AF37]'
                            : 'bg-[#F8FAFC] text-[#475569] border-[#CBD5E1] hover:border-[#1E40AF]'
                        }`}
                      >
                        {lvl}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-[#133C73] mb-2">
                  Play As
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPlayerColor('w');
                      startNewGame('w', mode);
                    }}
                    className={`py-2 text-xs font-semibold rounded-lg border transition-colors ${
                      playerColor === 'w'
                        ? 'bg-[#0B2545] text-[#FFFFFF] border-[#D4AF37]'
                        : 'bg-[#F8FAFC] text-[#475569] border-[#CBD5E1]'
                    }`}
                  >
                    White (First Move)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlayerColor('b');
                      startNewGame('b', mode);
                    }}
                    className={`py-2 text-xs font-semibold rounded-lg border transition-colors ${
                      playerColor === 'b'
                        ? 'bg-[#0B2545] text-[#FFFFFF] border-[#D4AF37]'
                        : 'bg-[#F8FAFC] text-[#475569] border-[#CBD5E1]'
                    }`}
                  >
                    Black
                  </button>
                </div>
              </div>
            </div>
          )}

          {gameOverState && (
            <div className="bg-[#0B2545] border-2 border-[#D4AF37] rounded-2xl p-5 shadow-md text-white">
              <h3 className="font-display text-lg font-bold text-[#F3D27A]">
                {gameOverState.reason}
              </h3>
              {savedNotice && <p className="text-xs text-[#E2E8F0] mt-1">{savedNotice}</p>}
              <div className="mt-4 flex flex-wrap gap-2.5">
                {pgn && (
                  <button
                    type="button"
                    onClick={() => navigate(`/performance?pgn=${encodeURIComponent(pgn)}`)}
                    className="px-4 py-2 bg-[#D4AF37] text-[#0B2545] text-xs font-bold rounded-lg hover:bg-[#E2C258]"
                  >
                    Analyze with Stockfish
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => startNewGame(playerColor, mode)}
                  className="px-4 py-2 border border-[#2B5288] bg-[#133C73] text-[#FFFFFF] text-xs font-semibold rounded-lg hover:border-[#D4AF37]"
                >
                  Play Again
                </button>
              </div>
            </div>
          )}

          <div className="bg-[#FFFFFF] border border-[#CBD5E1] rounded-2xl p-5 shadow-sm">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-base font-bold text-[#0B2545]">
                Move History
              </h2>
              <button
                type="button"
                onClick={() => navigate(`/tutor?fen=${encodeURIComponent(fen)}`)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1E40AF] hover:underline"
              >
                <MessageSquare className="w-3.5 h-3.5 text-[#B58927]" />
                <span>Open in AI Tutor</span>
              </button>
            </div>

            {movePairs.length === 0 ? (
              <p className="text-xs text-[#64748B] py-6 text-center">
                Make a move on the board to begin the match.
              </p>
            ) : (
              <div className="max-h-60 overflow-y-auto border border-[#E2E8F0] rounded-lg divide-y divide-[#E2E8F0] bg-[#F8FAFC]">
                {movePairs.map((pair) => (
                  <div
                    key={pair.num}
                    className="grid grid-cols-12 px-3 py-2 text-xs font-mono tabular-nums"
                  >
                    <span className="col-span-2 text-[#B58927] font-bold">{pair.num}.</span>
                    <span className="col-span-5 font-bold text-[#0B2545]">{pair.white}</span>
                    <span className="col-span-5 text-[#475569]">{pair.black || ''}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
