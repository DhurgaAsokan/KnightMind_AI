import { auth } from './firebase';
import type {
  AnalyzedLessonDraft,
  BotDifficulty,
  EngineEvaluation,
  GameAnalysisSummary,
  MoveExplainResult,
  SupportedLanguage,
  TranscriptStatus,
  TtsVoiceName,
} from '../types/chess';

const YT_CLIENT_CACHE_PREFIX = 'km_yt_cache_v6:';
const YT_CLIENT_CACHE_TTL_MS = 30 * 60 * 1000;

export class AnalysisApiError extends Error {
  transcriptStatus?: TranscriptStatus;
  canPasteManual?: boolean;
  videoId?: string;
  videoTitle?: string;
  code?: string;

  constructor(
    message: string,
    extra?: {
      transcriptStatus?: TranscriptStatus;
      canPasteManual?: boolean;
      videoId?: string;
      videoTitle?: string;
      code?: string;
    },
  ) {
    super(message);
    this.name = 'AnalysisApiError';
    this.transcriptStatus = extra?.transcriptStatus;
    this.canPasteManual = extra?.canPasteManual;
    this.videoId = extra?.videoId;
    this.videoTitle = extra?.videoTitle;
    this.code = extra?.code;
  }
}

function extractYoutubeIdClient(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0];
      return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
      const v = parsed.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && (parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live')) {
        return /^[a-zA-Z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function clearLegacyYoutubeCaches(): void {
  try {
    const keysToDelete: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('km_yt_cache_v') && !key.startsWith(YT_CLIENT_CACHE_PREFIX)) {
        keysToDelete.push(key);
      }
    }
    keysToDelete.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore storage errors
  }
}
clearLegacyYoutubeCaches();

function readClientYoutubeCache(url: string, language: SupportedLanguage): AnalyzedLessonDraft | null {
  try {
    const id = extractYoutubeIdClient(url);
    if (!id) return null;
    const cacheKey = `${YT_CLIENT_CACHE_PREFIX}${id}:${language}`;
    const raw = localStorage.getItem(cacheKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { expiresAt: number; lesson: AnalyzedLessonDraft };
    const lesson = parsed?.lesson;
    // Never reuse stale caches missing analysisId, verified transcript, or originalText segments
    if (
      !lesson ||
      Date.now() > parsed.expiresAt ||
      !lesson.analysisId ||
      !lesson.hasTranscript ||
      (lesson.transcriptStatus !== 'available' &&
        lesson.transcriptStatus !== 'gemini_video' &&
        lesson.transcriptStatus !== 'manual') ||
      lesson.language !== language ||
      !Array.isArray(lesson.steps) ||
      lesson.steps.length === 0
    ) {
      localStorage.removeItem(cacheKey);
      return null;
    }
    return { ...lesson, cached: true };
  } catch {
    return null;
  }
}

function writeClientYoutubeCache(
  url: string,
  language: SupportedLanguage,
  lesson: AnalyzedLessonDraft,
): void {
  try {
    const id = extractYoutubeIdClient(url);
    if (
      !id ||
      !lesson.analysisId ||
      !lesson.hasTranscript ||
      (lesson.transcriptStatus !== 'available' && lesson.transcriptStatus !== 'gemini_video') ||
      !lesson.steps ||
      lesson.steps.length === 0
    ) {
      return;
    }
    localStorage.setItem(
      `${YT_CLIENT_CACHE_PREFIX}${id}:${language}`,
      JSON.stringify({
        expiresAt: Date.now() + YT_CLIENT_CACHE_TTL_MS,
        lesson,
      }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

async function getAuthHeaders(requireToken = false): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const currentUser = auth?.currentUser;
  if (currentUser) {
    const token = await currentUser.getIdToken();
    headers.Authorization = `Bearer ${token}`;
  } else if (requireToken) {
    throw new Error('Please sign in to use KnightMind AI analysis, engine, and voice features.');
  }
  return headers;
}

function combineWithTimeout(
  parentSignal: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; didTimeout: () => boolean; cleanup: () => void } {
  const controller = new AbortController();
  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('REQUEST_TIMEOUT'));
  }, timeoutMs);
  const onParentAbort = () => controller.abort(parentSignal?.reason);
  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason);
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      window.clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
    },
  };
}

function isRetryableStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

async function postJson<T>(
  url: string,
  body: unknown,
  requireToken = false,
  signal?: AbortSignal,
  options?: { timeoutMs?: number; retries?: number },
): Promise<T> {
  const headers = await getAuthHeaders(requireToken);
  const timeoutMs = options?.timeoutMs ?? 28_000;
  const maxRetries = options?.retries ?? 1;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Request aborted', 'AbortError');
    }
    const reqTimeout = combineWithTimeout(signal, timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: reqTimeout.signal,
      });
      const data = (await res.json().catch(() => ({}))) as T & {
        error?: string;
        spokenScript?: string;
        transcriptStatus?: TranscriptStatus;
        canPasteManual?: boolean;
        videoId?: string;
        title?: string;
        code?: string;
      };
      if (!res.ok) {
        if (isRetryableStatus(res.status) && attempt < maxRetries && !signal?.aborted) {
          await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
          continue;
        }
        if (data.transcriptStatus || data.canPasteManual || data.code) {
          throw new AnalysisApiError(data.error || `Request failed (${res.status})`, {
            transcriptStatus: data.transcriptStatus,
            canPasteManual: data.canPasteManual,
            videoId: data.videoId,
            videoTitle: data.title,
            code: data.code,
          });
        }
        const err = new Error(data.error || `Request failed (${res.status})`) as Error & {
          spokenScript?: string;
        };
        if (data.spokenScript) {
          err.spokenScript = data.spokenScript;
        }
        throw err;
      }
      return data;
    } catch (err) {
      lastError = err;
      if (signal?.aborted) {
        throw new DOMException('Request aborted', 'AbortError');
      }
      if (reqTimeout.didTimeout()) {
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
          continue;
        }
        throw new Error('Request timed out. Please try again.');
      }
      const isNetworkErr =
        err instanceof TypeError || /failed to fetch|network/i.test((err as Error)?.message || '');
      if (isNetworkErr && attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
        continue;
      }
      throw err;
    } finally {
      reqTimeout.cleanup();
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Request failed.');
}

const EVAL_CACHE_TTL_MS = 20_000;
const EVAL_CACHE_MAX = 80;
const evalCache = new Map<string, { expiresAt: number; value: EngineEvaluation }>();
const evalInFlight = new Map<string, Promise<EngineEvaluation>>();

function setBoundedEvalCache(key: string, value: EngineEvaluation) {
  if (evalCache.size >= EVAL_CACHE_MAX) {
    const oldestKey = evalCache.keys().next().value;
    if (oldestKey) evalCache.delete(oldestKey);
  }
  evalCache.set(key, { expiresAt: Date.now() + EVAL_CACHE_TTL_MS, value });
}

export async function apiEvaluatePosition(
  fen: string,
  depth = 11,
  signal?: AbortSignal,
): Promise<EngineEvaluation> {
  const key = `${fen.trim()}|${depth}`;
  const cached = evalCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  // Only share in-flight promises when the caller didn't supply a private AbortSignal
  // so one cancelled view never aborts another view waiting on the same FEN.
  if (!signal) {
    const existing = evalInFlight.get(key);
    if (existing) return existing;
    const req = postJson<EngineEvaluation>('/api/engine/evaluate', { fen, depth }, true)
      .then((res) => {
        setBoundedEvalCache(key, res);
        return res;
      })
      .finally(() => {
        evalInFlight.delete(key);
      });
    evalInFlight.set(key, req);
    return req;
  }

  const res = await postJson<EngineEvaluation>('/api/engine/evaluate', { fen, depth }, true, signal);
  setBoundedEvalCache(key, res);
  return res;
}

export async function apiGetBotMove(
  fen: string,
  difficulty: BotDifficulty,
  signal?: AbortSignal,
): Promise<EngineEvaluation> {
  return postJson<EngineEvaluation>('/api/engine/move', { fen, difficulty }, true, signal);
}

export async function apiExtractVideo(url: string): Promise<{
  success: true;
  videoId: string;
  title: string;
  authorName?: string;
  sourceUrl: string;
  transcriptStatus: TranscriptStatus;
  transcript: string;
  timestamps: string[];
  detectedMoves: string[];
}> {
  return postJson('/api/videos/extract', { url }, true);
}

export async function apiFetchLessonByAnalysisId(id: string): Promise<AnalyzedLessonDraft> {
  const headers = await getAuthHeaders(true);
  const res = await fetch(`/api/lessons/${encodeURIComponent(id)}`, { headers });
  const data = (await res.json().catch(() => ({}))) as AnalyzedLessonDraft & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Failed to load lesson (${res.status})`);
  }
  return data;
}

export interface AnalyzeProgressEvent {
  stage: 'extracting' | 'cache_hit' | 'analyzing' | 'structuring' | 'complete' | 'error';
  message?: string;
}

export async function apiAnalyzeContentStream(
  params: {
    mode: 'youtube' | 'web' | 'pdf' | 'text';
    url?: string;
    manualTranscript?: string;
    pdfBase64?: string;
    sourceCacheKey?: string;
    fileName?: string;
    text?: string;
    title?: string;
    language?: SupportedLanguage;
    forceRefresh?: boolean;
  },
  onProgress?: (event: AnalyzeProgressEvent) => void,
  signal?: AbortSignal,
): Promise<AnalyzedLessonDraft> {
  const language: SupportedLanguage = params.language ?? 'en';
  if (
    params.mode === 'youtube' &&
    params.url &&
    !params.manualTranscript?.trim() &&
    !params.forceRefresh
  ) {
    const cached = readClientYoutubeCache(params.url, language);
    if (cached) {
      onProgress?.({ stage: 'cache_hit', message: 'Loaded verified cached analysis.' });
      return cached;
    }
  }

  const headers = await getAuthHeaders(true);
  const res = await fetch('/api/ai/analyze-content-stream', {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...params, language }),
    signal,
  });

  if (!res.ok || !res.body) {
    const fallbackData = (await res.json().catch(() => ({}))) as {
      error?: string;
      transcriptStatus?: TranscriptStatus;
      canPasteManual?: boolean;
      videoId?: string;
      title?: string;
      code?: string;
    };
    throw new AnalysisApiError(fallbackData.error || `Analysis request failed (${res.status})`, {
      transcriptStatus: fallbackData.transcriptStatus,
      canPasteManual: fallbackData.canPasteManual,
      videoId: fallbackData.videoId,
      videoTitle: fallbackData.title,
      code: fallbackData.code,
    });
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalLesson: AnalyzedLessonDraft | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n\n');
    buffer = lines.pop() ?? '';

    const processChunk = (chunk: string) => {
      const dataLine = chunk
        .split('\n')
        .find((line) => line.startsWith('data:'));
      if (!dataLine) return;

      const jsonText = dataLine.slice(5).trim();
      if (!jsonText) return;

      let event: {
        stage?: AnalyzeProgressEvent['stage'];
        message?: string;
        lesson?: AnalyzedLessonDraft;
        error?: string;
        transcriptStatus?: TranscriptStatus;
        canPasteManual?: boolean;
        videoId?: string;
        title?: string;
        code?: string;
      };
      try {
        event = JSON.parse(jsonText);
      } catch {
        return;
      }

      if (event.stage === 'error') {
        throw new AnalysisApiError(event.error || 'Failed to analyze submitted content.', {
          transcriptStatus: event.transcriptStatus,
          canPasteManual: event.canPasteManual,
          videoId: event.videoId,
          videoTitle: event.title,
          code: event.code,
        });
      }

      if (event.stage === 'complete' && event.lesson) {
        finalLesson = event.lesson;
        if (params.mode === 'youtube' && params.url && !params.manualTranscript?.trim()) {
          writeClientYoutubeCache(params.url, language, event.lesson);
        }
        onProgress?.({ stage: 'complete', message: 'Lesson ready.' });
      } else if (event.stage) {
        onProgress?.({ stage: event.stage, message: event.message });
      }
    };

    for (const chunk of lines) {
      processChunk(chunk);
    }
  }

  if (buffer.trim()) {
    const tailDataLine = buffer
      .split('\n')
      .find((line) => line.startsWith('data:'));
    if (tailDataLine) {
      const tailJson = tailDataLine.slice(5).trim();
      if (tailJson) {
        try {
          const event = JSON.parse(tailJson) as {
            stage?: AnalyzeProgressEvent['stage'];
            lesson?: AnalyzedLessonDraft;
            error?: string;
            transcriptStatus?: TranscriptStatus;
            canPasteManual?: boolean;
            videoId?: string;
            title?: string;
            code?: string;
          };
          if (event.stage === 'error') {
            throw new AnalysisApiError(event.error || 'Failed to analyze submitted content.', {
              transcriptStatus: event.transcriptStatus,
              canPasteManual: event.canPasteManual,
              videoId: event.videoId,
              videoTitle: event.title,
              code: event.code,
            });
          }
          if (event.stage === 'complete' && event.lesson) {
            finalLesson = event.lesson;
            if (params.mode === 'youtube' && params.url && !params.manualTranscript?.trim()) {
              writeClientYoutubeCache(params.url, language, event.lesson);
            }
            onProgress?.({ stage: 'complete', message: 'Lesson ready.' });
          }
        } catch (parseErr) {
          if (parseErr instanceof AnalysisApiError) throw parseErr;
        }
      }
    }
  }

  if (!finalLesson) {
    throw new Error('Analysis stream closed before returning the lesson.');
  }
  return finalLesson;
}

export async function apiAnalyzeContent(
  params: {
    mode: 'youtube' | 'web' | 'pdf' | 'text';
    url?: string;
    manualTranscript?: string;
    pdfBase64?: string;
    sourceCacheKey?: string;
    fileName?: string;
    text?: string;
    title?: string;
    language?: SupportedLanguage;
    forceRefresh?: boolean;
  },
  signal?: AbortSignal,
): Promise<AnalyzedLessonDraft> {
  const language: SupportedLanguage = params.language ?? 'en';
  if (
    params.mode === 'youtube' &&
    params.url &&
    !params.manualTranscript?.trim() &&
    !params.forceRefresh
  ) {
    const cached = readClientYoutubeCache(params.url, language);
    if (cached) return cached;
  }
  const lesson = await postJson<AnalyzedLessonDraft>(
    '/api/ai/analyze-content',
    { ...params, language },
    true,
    signal,
  );
  if (params.mode === 'youtube' && params.url && !params.manualTranscript?.trim()) {
    writeClientYoutubeCache(params.url, language, lesson);
  }
  return lesson;
}

const MOVE_EXPLAIN_CACHE_MAX = 80;
const moveExplainCache = new Map<string, MoveExplainResult>();

export async function apiExplainMove(
  params: {
    fenBefore: string;
    fenAfter: string;
    from: string;
    to: string;
    promotion?: string;
    actorLabel?: string;
    language: SupportedLanguage;
    voice?: TtsVoiceName;
    includeAudio?: boolean;
    lessonStepBestMoveSan?: string;
    lessonStepExplanation?: string;
  },
  signal?: AbortSignal,
): Promise<MoveExplainResult> {
  const cacheKey =
    !params.includeAudio && !params.lessonStepExplanation
      ? `${params.fenBefore}|${params.from}${params.to}${params.promotion || ''}|${params.language}|${params.actorLabel || ''}`
      : null;
  if (cacheKey) {
    const cached = moveExplainCache.get(cacheKey);
    if (cached) return cached;
  }

  const res = await postJson<MoveExplainResult>(
    '/api/ai/move-explain',
    params,
    true,
    signal,
    { timeoutMs: 20_000, retries: 1 },
  );

  if (cacheKey && res.explanation) {
    if (moveExplainCache.size >= MOVE_EXPLAIN_CACHE_MAX) {
      const oldest = moveExplainCache.keys().next().value;
      if (oldest) moveExplainCache.delete(oldest);
    }
    moveExplainCache.set(cacheKey, res);
  }
  return res;
}

export async function apiAskTutor(
  params: {
    question: string;
    fen: string;
    pgn?: string;
    language?: SupportedLanguage;
    history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  },
  signal?: AbortSignal,
): Promise<{
  answer: string;
  voiceSummary: string;
  engineEval: EngineEvaluation;
}> {
  return postJson('/api/coach/ask', params, true, signal, { timeoutMs: 32_000, retries: 0 });
}

export async function apiAnalyzeGameWithCoach(
  params: {
    pgn: string;
    language?: SupportedLanguage;
  },
  signal?: AbortSignal,
): Promise<{
  analysis: GameAnalysisSummary;
  coaching: {
    coachSummary: string;
    trainingFocus: string[];
    voiceSummary: string;
  };
}> {
  return postJson('/api/ai/analyze-coach', params, true, signal, {
    timeoutMs: 90_000,
    retries: 0,
  });
}

export async function apiGenerateTts(
  params: {
    text: string;
    language: SupportedLanguage;
    voice?: TtsVoiceName;
    analysisId?: string;
    stepId?: string;
    alreadyLocalized?: boolean;
  },
  signal?: AbortSignal,
): Promise<{ audioBase64: string; mimeType: string }> {
  return postJson('/api/voice/speak', params, true, signal, {
    timeoutMs: 38_000,
    retries: 0,
  });
}
