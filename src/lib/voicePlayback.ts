import { Chess } from 'chess.js';
import { apiGenerateTts } from './api';
import type { SupportedLanguage, TtsVoiceName } from '../types/chess';

export const TTS_VOICES: TtsVoiceName[] = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'];

// ---------------------------------------------------------------------------
// Global active voice stream coordinator: guarantees only 1 audio plays at once
// ---------------------------------------------------------------------------
type ActiveStopCallback = () => void;
let activeOwnerId = 0;
let activeStopCallback: ActiveStopCallback | null = null;

export function claimGlobalVoicePlayback(onPreempted: ActiveStopCallback): number {
  activeOwnerId += 1;
  const ownerId = activeOwnerId;
  if (activeStopCallback && activeStopCallback !== onPreempted) {
    try {
      activeStopCallback();
    } catch {
      // Ignore cleanup errors from previous owner
    }
  }
  activeStopCallback = onPreempted;
  return ownerId;
}

export function releaseGlobalVoicePlayback(ownerId: number): void {
  if (ownerId === activeOwnerId) {
    activeStopCallback = null;
  }
}

export function stopAllActiveVoicePlayback(): void {
  activeOwnerId += 1;
  const cb = activeStopCallback;
  activeStopCallback = null;
  if (cb) {
    try {
      cb();
    } catch {
      // Ignore cleanup error
    }
  }
  stopBrowserSpeech();
}

// ---------------------------------------------------------------------------
// Shared Gemini Audio LRU Cache + Request Deduplication + Prefetch Queue
// ---------------------------------------------------------------------------
export interface TtsCacheRequest {
  text: string;
  language: SupportedLanguage;
  voice: TtsVoiceName;
  analysisId?: string;
  stepId?: string;
  alreadyLocalized?: boolean;
}

export interface CachedGeminiAudio {
  objectUrl: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: number;
}

export interface TtsFetchResult {
  entry?: CachedGeminiAudio;
  errorMessage?: string;
  spokenScript?: string;
  rateLimited?: boolean;
}

const MAX_AUDIO_CACHE_ENTRIES = 60;
const MAX_CONCURRENT_PREFETCH = 2;
const QUOTA_COOLDOWN_MS = 30_000;

const audioLruCache = new Map<string, CachedGeminiAudio>();
const inFlightTts = new Map<string, Promise<TtsFetchResult>>();
const prefetchQueue: Array<{ key: string; req: TtsCacheRequest }> = [];
const queuedPrefetchKeys = new Set<string>();
let activePrefetchCount = 0;
let quotaCooldownUntil = 0;

export function normalizeVoiceText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

export function buildVoiceCacheKey(
  text: string,
  language: SupportedLanguage,
  voice: TtsVoiceName,
): string {
  return `${language}|${voice}|${normalizeVoiceText(text)}`;
}

function base64ToObjectUrl(base64: string, mimeType: string): { objectUrl: string; sizeBytes: number } {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType || 'audio/wav' });
  return {
    objectUrl: URL.createObjectURL(blob),
    sizeBytes: len,
  };
}

function storeInLru(key: string, entry: CachedGeminiAudio): void {
  const existing = audioLruCache.get(key);
  if (existing && existing.objectUrl !== entry.objectUrl) {
    try {
      URL.revokeObjectURL(existing.objectUrl);
    } catch {
      // Ignore revoke error
    }
    audioLruCache.delete(key);
  }
  while (audioLruCache.size >= MAX_AUDIO_CACHE_ENTRIES) {
    const oldestKey = audioLruCache.keys().next().value;
    if (!oldestKey) break;
    const evicted = audioLruCache.get(oldestKey);
    audioLruCache.delete(oldestKey);
    if (evicted) {
      try {
        URL.revokeObjectURL(evicted.objectUrl);
      } catch {
        // Ignore revoke error
      }
    }
  }
  audioLruCache.set(key, entry);
}

/** Synchronous cache lookup so Play clicks can start audio inside the user gesture. */
export function getCachedGeminiAudio(
  text: string,
  language: SupportedLanguage,
  voice: TtsVoiceName,
): CachedGeminiAudio | null {
  const cleaned = normalizeVoiceText(text);
  if (!cleaned) return null;
  const key = buildVoiceCacheKey(cleaned, language, voice);
  const entry = audioLruCache.get(key);
  if (!entry) return null;
  // Touch LRU order
  audioLruCache.delete(key);
  audioLruCache.set(key, entry);
  return entry;
}

export function isGeminiTtsInFlight(
  text: string,
  language: SupportedLanguage,
  voice: TtsVoiceName,
): boolean {
  const cleaned = normalizeVoiceText(text);
  if (!cleaned) return false;
  return inFlightTts.has(buildVoiceCacheKey(cleaned, language, voice));
}

export function clearVoiceCache(): void {
  for (const entry of audioLruCache.values()) {
    try {
      URL.revokeObjectURL(entry.objectUrl);
    } catch {
      // Ignore
    }
  }
  audioLruCache.clear();
  prefetchQueue.length = 0;
  queuedPrefetchKeys.clear();
}

/**
 * Fetches Gemini TTS audio through the shared deduplicated cache.
 * Never cancels an existing shared in-flight request when one listener unmounts,
 * so background caching completes cleanly and benefits subsequent clicks.
 */
export function fetchGeminiAudioShared(req: TtsCacheRequest): Promise<TtsFetchResult> {
  const cleaned = normalizeVoiceText(req.text);
  if (!cleaned) {
    return Promise.resolve({ errorMessage: 'Text is empty.' });
  }
  const key = buildVoiceCacheKey(cleaned, req.language, req.voice);

  const cached = getCachedGeminiAudio(cleaned, req.language, req.voice);
  if (cached) {
    return Promise.resolve({ entry: cached });
  }

  const existing = inFlightTts.get(key);
  if (existing) {
    return existing;
  }

  const promise = apiGenerateTts({
    text: cleaned,
    language: req.language,
    voice: req.voice,
    analysisId: req.analysisId,
    stepId: req.stepId,
    alreadyLocalized: req.alreadyLocalized,
  })
    .then((res) => {
      if (!res.audioBase64) {
        return {
          spokenScript: cleaned,
          errorMessage: 'TTS service returned empty audio.',
        };
      }
      const mimeType = res.mimeType || 'audio/wav';
      const { objectUrl, sizeBytes } = base64ToObjectUrl(res.audioBase64, mimeType);
      const entry: CachedGeminiAudio = {
        objectUrl,
        mimeType,
        sizeBytes,
        createdAt: Date.now(),
      };
      storeInLru(key, entry);
      return { entry };
    })
    .catch((err) => {
      const message =
        err instanceof Error ? err.message : 'Unable to generate AI voice audio.';
      const rateLimited = /quota|rate limit|429/i.test(message);
      if (rateLimited) {
        quotaCooldownUntil = Date.now() + QUOTA_COOLDOWN_MS;
      }
      const spokenScript =
        err &&
        typeof err === 'object' &&
        'spokenScript' in err &&
        typeof (err as { spokenScript?: unknown }).spokenScript === 'string'
          ? (err as { spokenScript: string }).spokenScript
          : cleaned;
      return { errorMessage: message, spokenScript, rateLimited };
    })
    .finally(() => {
      inFlightTts.delete(key);
    });

  inFlightTts.set(key, promise);
  return promise;
}

function drainPrefetchQueue(): void {
  if (Date.now() < quotaCooldownUntil) {
    prefetchQueue.length = 0;
    queuedPrefetchKeys.clear();
    return;
  }
  while (activePrefetchCount < MAX_CONCURRENT_PREFETCH && prefetchQueue.length > 0) {
    const item = prefetchQueue.shift();
    if (!item) break;
    queuedPrefetchKeys.delete(item.key);
    if (audioLruCache.has(item.key) || inFlightTts.has(item.key)) continue;

    activePrefetchCount += 1;
    void fetchGeminiAudioShared(item.req).finally(() => {
      activePrefetchCount = Math.max(0, activePrefetchCount - 1);
      drainPrefetchQueue();
    });
  }
}

/**
 * Gently warms the shared Gemini audio cache in the background without blocking UI
 * or hammering quota limits.
 */
export function prefetchGeminiAudio(req: TtsCacheRequest): void {
  if (Date.now() < quotaCooldownUntil) return;
  const cleaned = normalizeVoiceText(req.text);
  if (!cleaned || cleaned.length > 1600) return;
  const key = buildVoiceCacheKey(cleaned, req.language, req.voice);
  if (audioLruCache.has(key) || inFlightTts.has(key) || queuedPrefetchKeys.has(key)) return;
  if (prefetchQueue.length >= 6) {
    // Drop oldest queued prefetch so current lesson/step stays prioritized
    const dropped = prefetchQueue.shift();
    if (dropped) queuedPrefetchKeys.delete(dropped.key);
  }
  queuedPrefetchKeys.add(key);
  prefetchQueue.push({ key, req: { ...req, text: cleaned } });
  drainPrefetchQueue();
}

// ---------------------------------------------------------------------------
// Instant local chess move commentary (0ms, grounded strictly in chess.js)
// ---------------------------------------------------------------------------
const PIECE_LABELS: Record<SupportedLanguage, Record<string, string>> = {
  en: { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' },
  ta: { p: 'சிப்பாய்', n: 'குதிரை', b: 'அமைச்சர்', r: 'யானை', q: 'ராணி', k: 'அரசன்' },
  thanglish: { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' },
};

const CENTER_SQUARES = new Set(['d4', 'e4', 'd5', 'e5']);

export function buildInstantMoveCommentary(
  params: {
    fenBefore: string;
    from: string;
    to: string;
    promotion?: string;
    actorLabel?: string;
  },
  language: SupportedLanguage,
): string | null {
  if (!params.fenBefore || !params.from || !params.to) return null;
  try {
    const board = new Chess(params.fenBefore);
    const move = board.move({
      from: params.from,
      to: params.to,
      promotion: params.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
    });
    if (!move) return null;

    const labels = PIECE_LABELS[language];
    const pieceName = labels[move.piece] || 'piece';
    const actor =
      params.actorLabel ||
      (move.color === 'w' ? (language === 'ta' ? 'வெள்ளை' : 'White') : language === 'ta' ? 'கருப்பு' : 'Black');
    const capturedName = move.captured ? labels[move.captured] || 'piece' : null;
    const promoName = move.promotion ? labels[move.promotion] || 'queen' : null;
    const isKingsideCastle = move.flags.includes('k');
    const isQueensideCastle = move.flags.includes('q');
    const isEnPassant = move.flags.includes('e');
    const isMate = board.isCheckmate();
    const isCheck = !isMate && board.inCheck();
    const isStalemate = board.isStalemate();
    const developsMinor =
      (move.piece === 'n' || move.piece === 'b') &&
      ((move.color === 'w' && move.from[1] === '1') ||
        (move.color === 'b' && move.from[1] === '8'));

    if (language === 'ta') {
      let base = `${actor} ${pieceName} ${move.from} இலிருந்து ${move.to} க்கு நகர்ந்தது.`;
      if (isKingsideCastle) base = `${actor} கிங்சைட் கேஸ்ட்லிங் செய்தது — அரசன் பாதுகாப்பாகிறது.`;
      else if (isQueensideCastle) base = `${actor} குயின்சைட் கேஸ்ட்லிங் செய்தது — அரசன் பாதுகாப்பாகிறது.`;
      else if (isEnPassant) base = `${actor} ${move.from} இலிருந்து ${move.to} க்கு என் பாசான்ட் வெட்டு செய்தது.`;
      else if (capturedName) base = `${actor} ${pieceName} ${move.from} இலிருந்து ${move.to} க்கு நகர்ந்து ${capturedName} ஐ வெட்டியது.`;
      if (promoName) base += ` சிப்பாய் ${promoName} ஆக உயர்ந்தது.`;
      if (isMate) base += ' செக்மேட்! ஆட்டம் முடிந்தது.';
      else if (isCheck) base += ' அரசனுக்கு செக்!';
      else if (isStalemate) base += ' ஸ்டேல்மேட் — ஆட்டம் சமநிலை.';
      else if (CENTER_SQUARES.has(move.to)) base += ' மையக் கட்டுப்பாட்டிற்கு உதவுகிறது.';
      else if (developsMinor) base += ' காயை சுறுசுறுப்பாக வெளியே கொண்டு வருகிறது.';
      return base;
    }

    if (language === 'thanglish') {
      let base = `${actor} ${pieceName} ${move.from}-la irundhu ${move.to}-ku move pannudhu.`;
      if (isKingsideCastle) base = `${actor} kingside castle pannirukku — king ippo safer.`;
      else if (isQueensideCastle) base = `${actor} queenside castle pannirukku — king ippo safer.`;
      else if (isEnPassant) base = `${actor} ${move.from}-la irundhu ${move.to}-ku en passant capture pannudhu.`;
      else if (capturedName) base = `${actor} ${pieceName} ${move.from}-la irundhu ${move.to}-ku poi ${capturedName}-ah capture pannudhu.`;
      if (promoName) base += ` Pawn ${promoName}-aa promote aagiduchu.`;
      if (isMate) base += ' Checkmate! Game over.';
      else if (isCheck) base += ' Check!';
      else if (isStalemate) base += ' Stalemate — draw.';
      else if (CENTER_SQUARES.has(move.to)) base += ' Center control-ku nalla move.';
      else if (developsMinor) base += ' Piece active-aa develop aagudhu.';
      return base;
    }

    // English
    let base = `${actor} moved the ${pieceName} from ${move.from} to ${move.to}.`;
    if (isKingsideCastle) {
      base = `${actor} castled kingside (${move.from} to ${move.to}), tucking the king into safety and activating the rook.`;
    } else if (isQueensideCastle) {
      base = `${actor} castled queenside (${move.from} to ${move.to}), safeguarding the king and connecting the rooks.`;
    } else if (isEnPassant) {
      base = `${actor} captured en passant with the pawn from ${move.from} to ${move.to}.`;
    } else if (capturedName) {
      base = `${actor} moved the ${pieceName} from ${move.from} to ${move.to}, capturing the ${capturedName}.`;
    }
    if (promoName) {
      base += ` The pawn promoted to a ${promoName}.`;
    }
    if (isMate) {
      base += ' Checkmate — game over!';
    } else if (isCheck) {
      base += ' Check!';
    } else if (isStalemate) {
      base += ' Stalemate — the game is drawn.';
    } else if (CENTER_SQUARES.has(move.to)) {
      base += ' This fights for the center.';
    } else if (developsMinor) {
      base += ' This develops a piece into the game.';
    }
    return base;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Browser Speech Synthesis (instant zero-latency fallback)
// ---------------------------------------------------------------------------
let speechSessionId = 0;
let keepAliveTimer: number | null = null;

function clearKeepAlive(): void {
  if (keepAliveTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(keepAliveTimer);
    keepAliveTimer = null;
  }
}

export function splitSpeechSentences(raw: string, maxChars = 165): string[] {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];

  const sentences = cleaned.split(/(?<=[.!?])\s+/);
  const chunks: string[] = [];
  let current = '';

  for (const s of sentences) {
    if (!s) continue;
    if (s.length > maxChars) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      const subParts = s.split(/(?<=[,;:])\s+/);
      for (const sub of subParts) {
        if ((current ? `${current} ${sub}` : sub).length > maxChars) {
          if (current) chunks.push(current);
          current = sub.slice(0, maxChars);
        } else {
          current = current ? `${current} ${sub}` : sub;
        }
      }
    } else if ((current ? `${current} ${s}` : s).length > maxChars) {
      chunks.push(current);
      current = s;
    } else {
      current = current ? `${current} ${s}` : s;
    }
  }

  if (current) chunks.push(current);
  return chunks;
}

export interface BrowserSpeechSession {
  pause: () => void;
  resume: () => void;
  stop: () => void;
  setRate: (rate: number) => void;
  seekRatio: (ratio: number) => void;
  isPaused: () => boolean;
}

export function startBrowserSpeechSession(params: {
  text: string;
  language: SupportedLanguage;
  rate?: number;
  startRatio?: number;
  onProgress?: (ratio: number) => void;
  onEnd?: () => void;
}): BrowserSpeechSession | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    params.onEnd?.();
    return null;
  }

  const parts = splitSpeechSentences(params.text, 165);
  if (parts.length === 0) {
    params.onEnd?.();
    return null;
  }

  const activeSession = ++speechSessionId;
  let currentRate = Math.max(0.5, Math.min(2.5, params.rate ?? 1));
  let currentIdx = Math.min(
    parts.length - 1,
    Math.max(0, Math.floor((params.startRatio ?? 0) * parts.length)),
  );
  let paused = false;
  let stopped = false;

  clearKeepAlive();
  window.speechSynthesis.cancel();

  keepAliveTimer = window.setInterval(() => {
    if (stopped || activeSession !== speechSessionId) {
      clearKeepAlive();
      return;
    }
    if (!paused && window.speechSynthesis.speaking && window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
    }
  }, 6000);

  const speakAt = (idx: number) => {
    if (stopped || paused || activeSession !== speechSessionId) return;
    if (idx >= parts.length) {
      clearKeepAlive();
      params.onProgress?.(1);
      params.onEnd?.();
      return;
    }
    currentIdx = idx;
    params.onProgress?.(idx / parts.length);

    const utterance = new SpeechSynthesisUtterance(parts[idx]);
    utterance.lang =
      params.language === 'ta' ? 'ta-IN' : params.language === 'thanglish' ? 'en-IN' : 'en-US';
    utterance.rate = currentRate;
    utterance.onend = () => {
      if (stopped || paused || activeSession !== speechSessionId) return;
      speakAt(idx + 1);
    };
    utterance.onerror = () => {
      if (stopped || paused || activeSession !== speechSessionId) return;
      speakAt(idx + 1);
    };
    window.speechSynthesis.speak(utterance);
  };

  speakAt(currentIdx);

  return {
    pause: () => {
      if (stopped || paused || activeSession !== speechSessionId) return;
      paused = true;
      window.speechSynthesis.cancel();
    },
    resume: () => {
      if (stopped || !paused || activeSession !== speechSessionId) return;
      paused = false;
      speakAt(currentIdx);
    },
    stop: () => {
      stopped = true;
      paused = false;
      if (activeSession === speechSessionId) {
        speechSessionId += 1;
      }
      clearKeepAlive();
      window.speechSynthesis.cancel();
    },
    setRate: (rate: number) => {
      currentRate = Math.max(0.5, Math.min(2.5, rate));
      if (!stopped && !paused && activeSession === speechSessionId) {
        window.speechSynthesis.cancel();
        speakAt(currentIdx);
      }
    },
    seekRatio: (ratio: number) => {
      const clamped = Math.max(0, Math.min(0.999, ratio));
      currentIdx = Math.min(parts.length - 1, Math.floor(clamped * parts.length));
      params.onProgress?.(currentIdx / parts.length);
      if (!stopped && !paused && activeSession === speechSessionId) {
        window.speechSynthesis.cancel();
        speakAt(currentIdx);
      }
    },
    isPaused: () => paused,
  };
}

export function speakWithBrowserFallback(
  text: string,
  language: SupportedLanguage,
  onEnd?: () => void,
  rate = 1,
): boolean {
  const session = startBrowserSpeechSession({
    text,
    language,
    rate,
    onEnd,
  });
  return session !== null;
}

export function stopBrowserSpeech(): void {
  speechSessionId += 1;
  clearKeepAlive();
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}
