import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { Chess } from 'chess.js';
import { hashKey, TtlCache } from './analysisCache.ts';
import {
  detectChessMovesInText,
  TranscriptExtractionError,
  type ExtractedSourceContent,
  type TranscriptSection,
  type TranscriptStatus,
} from './contentExtractor.ts';
import { evaluatePosition, type GameAnalysisSummary } from './stockfishEngine.ts';

export type SupportedLanguage = 'en' | 'ta' | 'thanglish';
export type TtsVoiceName = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';

let cachedAi: GoogleGenAI | null = null;
let cachedAudioAi: GoogleGenAI | null = null;

function requireGeminiApiKey(): string {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) {
    throw new GeminiServiceError(
      'GEMINI_API_KEY is not configured on the server. Add your Gemini API key in Settings > Secrets to enable AI analysis and voice generation.',
      503,
      'missing_api_key',
    );
  }
  return key;
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

function getAiClient(): GoogleGenAI {
  const apiKey = requireGeminiApiKey();
  if (!cachedAi) {
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedAi;
}

function getAudioAiClient(): GoogleGenAI {
  const apiKey = requireGeminiApiKey();
  if (!cachedAudioAi) {
    cachedAudioAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedAudioAi;
}

const youtubeGeminiSourceCache = new TtlCache<ExtractedSourceContent>(150, 60 * 60 * 1000);
const lessonCache = new TtlCache<AnalyzedChessLesson>(150, 60 * 60 * 1000);
const lessonByIdCache = new TtlCache<AnalyzedChessLesson>(200, 6 * 60 * 60 * 1000);
const narrationScriptCache = new TtlCache<string>(240, 60 * 60 * 1000);
const ttsAudioCache = new TtlCache<{ audioBase64: string; mimeType: string }>(
  240,
  60 * 60 * 1000,
);
const moveExplainCache = new TtlCache<MoveExplainResult>(200, 60 * 60 * 1000);

async function withServerTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('REQUEST_TIMEOUT')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export class GeminiServiceError extends Error {
  httpStatus: number;
  code: string;

  constructor(message: string, httpStatus = 500, code = 'gemini_error') {
    super(message);
    this.name = 'GeminiServiceError';
    this.httpStatus = httpStatus;
    this.code = code;
  }
}

export class TtsRateLimitError extends Error {
  spokenScript?: string;
  constructor(message: string, spokenScript?: string) {
    super(message);
    this.name = 'TtsRateLimitError';
    this.spokenScript = spokenScript;
  }
}

export interface AnalyzedLessonStep {
  stepId: string;
  stepNumber: number;
  stepIndex: number;
  title: string;
  fen: string;
  bestMoveSan: string;
  moves: string[];
  timestamp: string;
  originalText: string;
  explanation: string;
  voiceScript: string;
}

export interface AnalyzedChessLesson {
  success: true;
  analysisId: string;
  videoId?: string;
  title: string;
  sourceType: 'youtube' | 'web' | 'pdf' | 'text';
  sourceUrl: string;
  transcriptStatus: TranscriptStatus;
  transcript: string;
  language: SupportedLanguage;
  category: 'opening' | 'tactics' | 'endgame' | 'strategy' | 'youtube' | 'web' | 'pdf' | 'text';
  difficulty: 'beginner' | 'intermediate' | 'advanced';
  summary: string;
  extractedText: string;
  hasTranscript: boolean;
  hasChessMoves: boolean;
  initialFen: string;
  keyMoves: string[];
  concepts: string[];
  takeaways: string[];
  mainConcept?: string;
  advantagesDisadvantages?: string;
  tacticalIdeas?: string[];
  mistakesToAvoid?: string[];
  timestamps: string[];
  steps: AnalyzedLessonStep[];
  cached?: boolean;
  timingMs?: {
    extractMs: number;
    aiMs: number;
    totalMs: number;
  };
}

function classifyGeminiError(err: unknown): never {
  if (err instanceof GeminiServiceError || err instanceof TtsRateLimitError) {
    throw err;
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|PERMISSION_DENIED|\b401\b|\b403\b|invalid api key/i.test(msg)) {
    throw new GeminiServiceError(
      'Gemini API authentication failed. Please verify your GEMINI_API_KEY in Settings > Secrets.',
      401,
      'auth_failed',
    );
  }
  if (/NOT_FOUND|\b404\b|model.*not found|unsupported model/i.test(msg)) {
    throw new GeminiServiceError(
      'Configured Gemini model is unavailable or unsupported for this request.',
      404,
      'unsupported_model',
    );
  }
  if (/\b429\b|RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg)) {
    throw new GeminiServiceError(
      'Gemini API quota or rate limit was exceeded. Please wait briefly or check your billing quota.',
      429,
      'quota_exceeded',
    );
  }
  if (/abort|timeout/i.test(msg)) {
    throw new GeminiServiceError(
      'The AI request timed out. Please try again.',
      504,
      'timeout',
    );
  }
  if (/ENOTFOUND|ECONNRESET|ECONNREFUSED|fetch failed|network/i.test(msg)) {
    throw new GeminiServiceError(
      'Network error while connecting to Gemini AI. Please check connectivity and try again.',
      502,
      'network_error',
    );
  }
  throw new GeminiServiceError(
    `AI processing failed: ${msg.slice(0, 260)}`,
    502,
    'ai_failure',
  );
}

function isActualRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b429\b|RESOURCE_EXHAUSTED|quota exceeded|rate limit exceeded/i.test(msg);
}

function isPermanentGeminiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /API_KEY_INVALID|PERMISSION_DENIED|INVALID_ARGUMENT|\b400\b|\b401\b|\b403\b|\b404\b|NOT_FOUND|invalid api key/i.test(
    msg,
  );
}

function isTransientTtsFallbackError(err: unknown): boolean {
  if (isPermanentGeminiError(err)) return false;
  const msg = err instanceof Error ? err.message : String(err);
  return (
    isActualRateLimitError(err) ||
    /TTS_REQUEST_TIMEOUT|timeout|abort|\b500\b|\b502\b|\b503\b|\b504\b|overloaded|unavailable|ECONNRESET|fetch failed|empty_audio/i.test(
      msg,
    )
  );
}

function languageInstruction(language: SupportedLanguage): string {
  if (language === 'ta') {
    return `LANGUAGE REQUIREMENT (TAMIL):
- Write "summary", "mainConcept", "concepts", "advantagesDisadvantages", "tacticalIdeas", "mistakesToAvoid", "takeaways", and each step's "title" and "explanation" in natural, clear Tamil (தமிழ் script).
- Keep chess piece names, squares, and SAN move notation (e.g., e4, Nf3, Bc4, O-O) clearly preserved in Latin algebraic notation alongside Tamil explanations so learners can follow the board accurately.`;
  }
  if (language === 'thanglish') {
    return `LANGUAGE REQUIREMENT (THANGLISH):
- Write "summary", "mainConcept", "concepts", "advantagesDisadvantages", "tacticalIdeas", "mistakesToAvoid", "takeaways", and each step's "title" and "explanation" in natural, conversational Thanglish (spoken Tamil written phonetically in English Latin letters, NO Tamil Unicode script).
- Preserve all chess piece names, squares, chess concepts, and SAN move notation (e.g., e4, Nf3, Bc4, O-O) accurately.`;
  }
  return `LANGUAGE REQUIREMENT (ENGLISH):
- Write every output field in clear, concise, complete English sentences grounded strictly in the provided transcript.`;
}

function parseJsonSafely<T>(raw: string): T {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  const candidates = [cleaned];
  const firstBrace = cleaned.indexOf('{');
  if (firstBrace >= 0) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = firstBrace; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) {
        candidates.push(cleaned.slice(firstBrace, i + 1));
        break;
      }
    }
  }
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate.replace(/[\u0000-\u0019]/g, ' ').replace(/,\s*([}\]])/g, '$1')) as T;
    } catch {
      // Try the next bounded candidate; never invent missing lesson fields.
    }
  }
  throw new GeminiServiceError('AI returned malformed JSON while structuring the lesson. Please retry the analysis.', 502, 'invalid_json');
}

async function createFastJsonInteraction(params: {
  input: string;
  systemInstruction: string;
  maxOutputTokens?: number;
  onChunk?: (chars: number) => void;
}): Promise<string> {
  const ai = getAiClient();
  const text = await withServerTimeout(
    (async () => {
      const stream = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input: params.input,
        system_instruction: `${params.systemInstruction} Output ONLY raw valid JSON starting with { and ending with }. Never wrap in markdown code fences.`,
        generation_config: {
          thinking_level: 'minimal',
          max_output_tokens: params.maxOutputTokens ?? 2600,
        },
        stream: true,
        store: false,
      });
      let acc = '';
      let lastNotifiedAt = 0;
      for await (const event of stream) {
        if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
          acc += event.delta.text;
          if (params.onChunk && acc.length - lastNotifiedAt >= 280) {
            lastNotifiedAt = acc.length;
            params.onChunk(acc.length);
          }
        }
      }
      return acc.trim();
    })(),
    45_000,
  );
  return text;
}

let hydrogenRateLimitedUntil = 0;
let ttsLiteRateLimitedUntil = 0;
let ttsFlashRateLimitedUntil = 0;

async function runWithModelFallback<T>(
  primaryFn: (model: 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite') => Promise<T>,
): Promise<T> {
  try {
    return await primaryFn('gemini-3.5-flash-lite');
  } catch (err) {
    if (isActualRateLimitError(err) && Date.now() >= hydrogenRateLimitedUntil) {
      try {
        return await primaryFn('gemini-4-hydrogen');
      } catch (fallbackErr) {
        if (isActualRateLimitError(fallbackErr)) {
          hydrogenRateLimitedUntil = Date.now() + 15 * 60 * 1000;
        }
        throw fallbackErr;
      }
    }
    throw err;
  }
}

function buildSectionChunks(sections: TranscriptSection[], maxChunkChars = 9000): TranscriptSection[][] {
  if (sections.length === 0) return [];
  const chunks: TranscriptSection[][] = [];
  let current: TranscriptSection[] = [];
  let currentLen = 0;

  for (const sec of sections) {
    const secLen = sec.originalText.length + 40;
    if (current.length > 0 && currentLen + secLen > maxChunkChars) {
      chunks.push(current);
      current = [];
      currentLen = 0;
    }
    current.push(sec);
    currentLen += secLen;
  }
  if (current.length > 0) chunks.push(current);
  // Keep up to 8 chronological chunks so full lessons are preserved without dropping middle sections
  if (chunks.length <= 8) return chunks;
  const merged: TranscriptSection[][] = [];
  const groupSize = Math.ceil(chunks.length / 8);
  for (let i = 0; i < chunks.length; i += groupSize) {
    merged.push(chunks.slice(i, i + groupSize).flat());
  }
  return merged;
}

function verifyMoveSequenceFens(detectedMoves: string[]): Array<{ fenBefore: string; san: string }> {
  const result: Array<{ fenBefore: string; san: string }> = [];
  if (detectedMoves.length < 2) return result;
  const board = new Chess();
  for (const tok of detectedMoves.slice(0, 32)) {
    const fenBefore = board.fen();
    try {
      const moved = board.move(tok);
      if (!moved) break;
      result.push({ fenBefore, san: moved.san });
    } catch {
      break;
    }
  }
  return result;
}

function buildValidatedLessonSteps(
  sections: TranscriptSection[],
  verifiedSequence: Array<{ fenBefore: string; san: string }>,
  aiSteps: Array<{
    sectionIndex?: number;
    title?: string;
    timestamp?: string;
    explanation?: string;
    moves?: string[];
  }>,
): {
  hasChessMoves: boolean;
  initialFen: string;
  keyMoves: string[];
  steps: AnalyzedLessonStep[];
} {
  const startFen = new Chess().fen();
  const seenKeys = new Set<string>();
  const finalSteps: AnalyzedLessonStep[] = [];
  const allMoves = new Set<string>();

  for (const m of verifiedSequence) {
    allMoves.add(m.san);
  }

  for (let i = 0; i < aiSteps.length; i++) {
    const aiStep = aiSteps[i];
    const explanation = (aiStep.explanation ?? '').trim();
    if (!explanation) continue;

    const dedupeKey = explanation.toLowerCase().replace(/[^a-z0-9\u0B80-\u0BFF]/g, '').slice(0, 80);
    if (dedupeKey && seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const matchedSection =
      (typeof aiStep.sectionIndex === 'number' && sections[aiStep.sectionIndex]) ||
      sections[Math.min(i, Math.max(0, sections.length - 1))];

    const originalText = matchedSection?.originalText ?? '';
    const timestamp = (aiStep.timestamp?.trim() || matchedSection?.timestamp || '').slice(0, 24);

    // Only keep moves supported by the transcript section or AI output validated against the section text
    const sectionMoveSet = new Set(matchedSection?.detectedMoves ?? []);
    const candidateMoves = Array.isArray(aiStep.moves)
      ? aiStep.moves
          .map((m) => String(m).trim())
          .filter((m) => m && (sectionMoveSet.has(m) || (originalText && originalText.includes(m))))
      : [];
    const verifiedMoves = Array.from(new Set([...candidateMoves, ...sectionMoveSet])).slice(0, 10);
    for (const vm of verifiedMoves) {
      allMoves.add(vm);
    }

    // Reliably establish FEN from either section-local game sequence or full verified sequence
    let fen = startFen;
    let bestMoveSan = '';
    const sectionSeq = verifyMoveSequenceFens(verifiedMoves);
    if (sectionSeq.length >= 2) {
      // Show the culminating position before the final move (or start of the tactical climax)
      const climax = sectionSeq[Math.max(0, sectionSeq.length - 2)];
      fen = climax.fenBefore;
      bestMoveSan = climax.san;
    } else {
      const seqMatch =
        verifiedMoves.length > 0
          ? verifiedSequence.find((s) => verifiedMoves.includes(s.san))
          : undefined;
      if (seqMatch) {
        fen = seqMatch.fenBefore;
        bestMoveSan = seqMatch.san;
      } else if (verifiedMoves.length > 0) {
        try {
          const probe = new Chess();
          const legal = probe.move(verifiedMoves[0]);
          if (legal) {
            fen = startFen;
            bestMoveSan = legal.san;
          }
        } catch {
          bestMoveSan = '';
        }
      }
    }

    const stepNumber = finalSteps.length + 1;
    finalSteps.push({
      stepId: `step-${stepNumber}`,
      stepNumber,
      stepIndex: finalSteps.length,
      title: (aiStep.title?.trim() || `Section ${stepNumber}`).slice(0, 140),
      fen,
      bestMoveSan,
      moves: verifiedMoves,
      timestamp,
      originalText,
      explanation: explanation.slice(0, 3200),
      // Strictly mirror the exact displayed explanation so audio matches text verbatim
      voiceScript: explanation.slice(0, 3200),
    });
  }

  return {
    hasChessMoves: allMoves.size > 0,
    initialFen: finalSteps[0]?.fen || startFen,
    keyMoves: Array.from(allMoves).slice(0, 30),
    steps: finalSteps,
  };
}

export function hasCachedLessonAnalysis(cacheKey: string, language: SupportedLanguage = 'en'): boolean {
  return lessonCache.get(`${cacheKey}:${language}`) !== undefined;
}

export function getAnalyzedLessonById(analysisId: string): AnalyzedChessLesson | undefined {
  return lessonByIdCache.get(analysisId);
}

export function storeAnalyzedLesson(lesson: AnalyzedChessLesson): void {
  lessonByIdCache.set(lesson.analysisId, lesson);
}

interface ParsedChunkResponse {
  steps?: Array<{
    sectionIndex?: number;
    title?: string;
    timestamp?: string;
    explanation?: string;
    moves?: string[];
  }>;
  concepts?: string[];
  tacticalIdeas?: string[];
  mistakesToAvoid?: string[];
}

interface ParsedSynthesisResponse {
  title?: string;
  difficulty?: 'beginner' | 'intermediate' | 'advanced';
  summary?: string;
  mainConcept?: string;
  concepts?: string[];
  advantagesDisadvantages?: string;
  tacticalIdeas?: string[];
  mistakesToAvoid?: string[];
  takeaways?: string[];
  steps?: Array<{
    sectionIndex?: number;
    title?: string;
    timestamp?: string;
    explanation?: string;
    moves?: string[];
  }>;
}

function parseTimestampToSeconds(ts: string): number {
  const parts = ts
    .trim()
    .split(':')
    .map((p) => Number.parseInt(p, 10))
    .filter((n) => Number.isFinite(n) && n >= 0);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return 0;
}

export async function extractYoutubeVideoWithGemini(params: {
  videoId: string;
  sourceUrl: string;
  title: string;
  authorName?: string;
  bypassCache?: boolean;
}): Promise<ExtractedSourceContent> {
  const cacheKey = `yt-gemvid:${params.videoId}`;
  if (!params.bypassCache) {
    const cached = youtubeGeminiSourceCache.get(cacheKey);
    if (cached && cached.hasTranscript) {
      return cached;
    }
  }

  const ai = getAiClient();
  let rawOutput = '';
  try {
    const interaction = await Promise.race([
      ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input: [
          {
            type: 'video',
            uri: params.sourceUrl,
            mime_type: 'video/mp4',
          },
          {
            type: 'text',
            text: `Watch and listen to this actual public YouTube chess video ("${params.title}") chronologically from beginning to end.
Extract ALL meaningful sections, games, traps, or concepts actually presented in the video.

Return ONLY valid JSON matching this exact structure:
{
  "accessible": true,
  "sections": [
    {
      "timestamp": "MM:SS",
      "originalText": "Detailed factual description of what is actually spoken and shown on the chessboard in this section, including game names, players, and exact moves played.",
      "moves": ["Only exact SAN moves actually shown or spoken in this section"]
    }
  ]
}

STRICT RULES:
- Include EVERY distinct game, trap, opening line, or teaching segment in chronological order (do NOT stop after the first 2).
- Use real timestamps from the video (MM:SS or H:MM:SS).
- NEVER invent moves, openings, players, or explanations not actually present in the video.
- If the video is not accessible or has no viewable/audible chess content, return {"accessible": false, "sections": []}.`,
          },
        ],
        system_instruction:
          'You are KnightMind AI factual video analyzer. Only report content genuinely seen and heard in the provided YouTube video. Output raw valid JSON only.',
        response_format: { type: 'text', mime_type: 'application/json' },
        generation_config: {
          thinking_level: 'minimal',
          max_output_tokens: 6144,
        },
        store: false,
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('GEMINI_VIDEO_TIMEOUT')), 45000),
      ),
    ]);
    rawOutput = interaction.output_text?.trim() || '';
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === 'GEMINI_VIDEO_TIMEOUT') {
      throw new TranscriptExtractionError({
        status: 'timeout',
        httpStatus: 504,
        videoId: params.videoId,
        title: params.title,
        authorName: params.authorName,
        sourceUrl: params.sourceUrl,
        canPasteManual: true,
        message: `Timed out while analyzing "${params.title}". Click Retry or provide a transcript/PDF/PGN below.`,
      });
    }
    if (/403|permission|not found|404|unavailable|private/i.test(msg)) {
      throw new TranscriptExtractionError({
        status: 'unavailable',
        httpStatus: 404,
        videoId: params.videoId,
        title: params.title,
        authorName: params.authorName,
        sourceUrl: params.sourceUrl,
        canPasteManual: false,
        message: `This YouTube video ("${params.title}") is private, restricted, or unavailable for analysis.`,
      });
    }
    throw new TranscriptExtractionError({
      status: 'blocked',
      httpStatus: 422,
      videoId: params.videoId,
      title: params.title,
      authorName: params.authorName,
      sourceUrl: params.sourceUrl,
      canPasteManual: true,
      message: `Could not automatically access "${params.title}" (${msg.slice(0, 140)}). You can retry, paste/upload a transcript (.txt/.srt/.vtt), upload a PDF, or submit PGN notes.`,
    });
  }

  let parsed: {
    accessible?: boolean;
    sections?: Array<{ timestamp?: string; originalText?: string; moves?: string[] }>;
  };
  try {
    parsed = parseJsonSafely(rawOutput);
  } catch {
    throw new TranscriptExtractionError({
      status: 'empty',
      httpStatus: 422,
      videoId: params.videoId,
      title: params.title,
      authorName: params.authorName,
      sourceUrl: params.sourceUrl,
      canPasteManual: true,
      message: `Video extraction returned an unreadable result for "${params.title}". Click Retry or provide a transcript, PDF, or PGN below.`,
    });
  }

  if (parsed.accessible === false || !Array.isArray(parsed.sections) || parsed.sections.length === 0) {
    throw new TranscriptExtractionError({
      status: 'empty',
      httpStatus: 422,
      videoId: params.videoId,
      title: params.title,
      authorName: params.authorName,
      sourceUrl: params.sourceUrl,
      canPasteManual: true,
      message: `No usable chess content could be extracted from "${params.title}". You can paste/upload a transcript (.txt/.srt/.vtt), upload a PDF, or submit PGN notes.`,
    });
  }

  const sections: TranscriptSection[] = [];
  const allMoveTokens = new Set<string>();

  for (const rawSec of parsed.sections.slice(0, 24)) {
    const originalText = String(rawSec.originalText ?? '').trim();
    if (!originalText) continue;
    const timestamp = String(rawSec.timestamp ?? '').trim().slice(0, 16);
    const startSec = timestamp ? parseTimestampToSeconds(timestamp) : 0;
    const modelMoves = Array.isArray(rawSec.moves)
      ? rawSec.moves.map((m) => String(m).trim()).filter(Boolean).slice(0, 40)
      : [];
    const textMoves = detectChessMovesInText(originalText);
    const detectedMoves = Array.from(new Set([...modelMoves, ...textMoves])).slice(0, 40);
    detectedMoves.forEach((m) => allMoveTokens.add(m));

    sections.push({
      sectionIndex: sections.length,
      startSec,
      timestamp,
      originalText,
      detectedMoves,
    });
  }

  if (sections.length === 0) {
    throw new TranscriptExtractionError({
      status: 'empty',
      httpStatus: 422,
      videoId: params.videoId,
      title: params.title,
      authorName: params.authorName,
      sourceUrl: params.sourceUrl,
      canPasteManual: true,
      message: `No usable chess segments were returned for "${params.title}". Paste/upload a transcript, upload a PDF, or submit PGN notes.`,
    });
  }

  const fullText = sections
    .map((s) => (s.timestamp ? `[${s.timestamp}] ${s.originalText}` : s.originalText))
    .join('\n\n');
  const timestamps = sections
    .filter((s) => s.timestamp)
    .slice(0, 24)
    .map((s) => `[${s.timestamp}] ${s.originalText.slice(0, 100)}`);

  const extracted: ExtractedSourceContent = {
    sourceType: 'youtube',
    videoId: params.videoId,
    title: params.title.slice(0, 160),
    authorName: params.authorName,
    sourceUrl: params.sourceUrl,
    transcriptStatus: 'gemini_video',
    extractedText: fullText,
    sections,
    timestamps,
    hasTranscript: true,
    detectedMoves: Array.from(allMoveTokens).slice(0, 60),
    cacheKey,
  };

  youtubeGeminiSourceCache.set(cacheKey, extracted);
  return extracted;
}

export async function analyzeExtractedChessContent(params: {
  source: ExtractedSourceContent;
  language?: SupportedLanguage;
  forceRefresh?: boolean;
  onProgress?: (info: { stage: 'analyzing' | 'structuring'; message: string }) => void;
}): Promise<AnalyzedChessLesson> {
  const { source, onProgress } = params;
  const language: SupportedLanguage = params.language ?? 'en';

  if (!source.hasTranscript || !source.extractedText.trim()) {
    throw new GeminiServiceError(
      'Cannot analyze this source because no real transcript or text was extracted.',
      422,
      'missing_transcript',
    );
  }

  requireGeminiApiKey();

  const fullCacheKey = `${source.cacheKey}:${language}`;
  if (!params.forceRefresh) {
    const existing = lessonCache.get(fullCacheKey);
    if (existing) {
      storeAnalyzedLesson(existing);
      return { ...existing, cached: true };
    }
  }

  const sections: TranscriptSection[] =
    source.sections.length > 0
      ? source.sections
      : [
          {
            sectionIndex: 0,
            startSec: 0,
            timestamp: '',
            originalText: source.extractedText,
            detectedMoves: source.detectedMoves,
          },
        ];

  const chunks = buildSectionChunks(sections, 8500);
  const systemInstruction =
    'You are KnightMind AI, a strictly factual chess lesson analyzer. Base EVERY sentence exclusively on the provided source transcript. NEVER invent openings (such as Italian Game or Sicilian Defense), moves, examples, or timestamps that are not in the transcript. Output ONLY valid JSON.';

  try {
    let rawAiSteps: Array<{
      sectionIndex?: number;
      title?: string;
      timestamp?: string;
      explanation?: string;
      moves?: string[];
    }> = [];
    let summary = '';
    let title = source.title;
    let difficulty: 'beginner' | 'intermediate' | 'advanced' = 'intermediate';
    let mainConcept = '';
    let concepts: string[] = [];
    let advantagesDisadvantages = '';
    let tacticalIdeas: string[] = [];
    let mistakesToAvoid: string[] = [];
    let takeaways: string[] = [];

    if (chunks.length === 1) {
      const formattedSections = chunks[0]
        .map(
          (s) =>
            `[SECTION ${s.sectionIndex}${s.timestamp ? ` | ${s.timestamp}` : ''}]${
              s.detectedMoves.length ? ` (Detected moves: ${s.detectedMoves.join(', ')})` : ''
            }\n${s.originalText}`,
        )
        .join('\n\n');

      const prompt = `Analyze this actual ${source.sourceType.toUpperCase()} chess transcript and return ONLY valid JSON matching the schema below.

Video/Source Title: "${source.title}"
${source.authorName ? `Instructor: ${source.authorName}` : ''}
Detected Verified Move Sequence: ${source.detectedMoves.length > 0 ? source.detectedMoves.join(', ') : 'NONE'}

${languageInstruction(language)}

ACTUAL SOURCE TRANSCRIPT (CHRONOLOGICAL SECTIONS):
"""
${formattedSections}
"""

JSON SCHEMA:
{
  "title": "Accurate lesson title matching the actual transcript",
  "difficulty": "beginner" | "intermediate" | "advanced",
  "summary": "2-3 concise sentences summarizing ONLY what is actually taught in this transcript.",
  "mainConcept": "1-2 sentences describing the central concept taught in the transcript.",
  "concepts": ["Up to 5 important chess concepts actually taught in this transcript"],
  "advantagesDisadvantages": "Strategic pros/cons actually discussed in the transcript, or empty string if none.",
  "tacticalIdeas": ["Up to 4 tactical ideas or examples actually supported by the transcript, or []"],
  "mistakesToAvoid": ["Up to 3 mistakes explicitly warned about in the transcript, or []"],
  "takeaways": ["2-3 concise key takeaways grounded strictly in the transcript."],
  "steps": [
    {
      "sectionIndex": 0,
      "title": "Clear heading for this transcript section",
      "timestamp": "MM:SS copied from the section header, or \"\"",
      "moves": ["Only SAN chess moves explicitly mentioned in this section, or []"],
      "explanation": "2-4 clear sentences explaining the actual lesson content taught in THIS section, including strategic purpose and examples from the transcript."
    }
  ]
}

STRICT RULES:
- Produce steps in the EXACT chronological order of the source sections (use sectionIndex matching [SECTION N]).
- Create one step per meaningful section (between 1 and ${Math.min(16, Math.max(1, chunks[0].length))} steps) — include ALL distinct games, traps, openings, and concepts without stopping early.
- DO NOT invent moves, openings, games, or advice not supported by the transcript.
- Preserve SAN move notation (e.g., e4, Nf3, Bc4, O-O) cleanly even in Tamil or Thanglish.`;

      let notified = false;
      const rawJson = await createFastJsonInteraction({
        input: prompt,
        systemInstruction,
        maxOutputTokens: 3200,
        onChunk: () => {
          if (!notified && onProgress) {
            notified = true;
            onProgress({
              stage: 'structuring',
              message: 'Structuring chronological lesson steps from transcript...',
            });
          }
        },
      });

      const parsed = parseJsonSafely<ParsedSynthesisResponse>(rawJson);
      title = (parsed.title || source.title).slice(0, 160);
      difficulty =
        parsed.difficulty === 'beginner' ||
        parsed.difficulty === 'intermediate' ||
        parsed.difficulty === 'advanced'
          ? parsed.difficulty
          : 'intermediate';
      summary = (parsed.summary ?? '').trim();
      mainConcept = (parsed.mainConcept ?? '').trim();
      concepts = (parsed.concepts ?? []).map((c) => String(c).trim()).filter(Boolean).slice(0, 8);
      advantagesDisadvantages = (parsed.advantagesDisadvantages ?? '').trim();
      tacticalIdeas = (parsed.tacticalIdeas ?? []).map((t) => String(t).trim()).filter(Boolean).slice(0, 6);
      mistakesToAvoid = (parsed.mistakesToAvoid ?? []).map((m) => String(m).trim()).filter(Boolean).slice(0, 6);
      takeaways = (parsed.takeaways ?? []).map((t) => String(t).trim()).filter(Boolean).slice(0, 6);
      rawAiSteps = parsed.steps ?? [];
    } else {
      // Multi-chunk chronological processing for long transcripts
      for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
        onProgress?.({
          stage: 'analyzing',
          message: `Analyzing transcript part ${cIdx + 1} of ${chunks.length}...`,
        });
        const formattedChunk = chunks[cIdx]
          .map(
            (s) =>
              `[SECTION ${s.sectionIndex}${s.timestamp ? ` | ${s.timestamp}` : ''}]${
                s.detectedMoves.length ? ` (Detected moves: ${s.detectedMoves.join(', ')})` : ''
              }\n${s.originalText}`,
          )
          .join('\n\n');

        const chunkPrompt = `Analyze part ${cIdx + 1}/${chunks.length} of this chess transcript in strict chronological order.
Title: "${source.title}"
${languageInstruction(language)}

TRANSCRIPT PART ${cIdx + 1}:
"""
${formattedChunk}
"""

Return ONLY valid JSON:
{
  "steps": [
    {
      "sectionIndex": 0,
      "title": "Short heading for this section",
      "timestamp": "MM:SS or \"\"",
      "moves": ["Only moves actually mentioned in this section"],
      "explanation": "2-4 sentences grounded strictly in THIS section."
    }
  ],
  "concepts": ["Important concepts in this part"],
  "tacticalIdeas": ["Tactical ideas supported by this part"],
  "mistakesToAvoid": ["Mistakes warned about in this part"]
}`;
        const chunkRaw = await createFastJsonInteraction({
          input: chunkPrompt,
          systemInstruction,
          maxOutputTokens: 2200,
        });
        const parsedChunk = parseJsonSafely<ParsedChunkResponse>(chunkRaw);
        rawAiSteps.push(...(parsedChunk.steps ?? []).slice(0, 10));
        concepts.push(...(parsedChunk.concepts ?? []).map((x) => String(x).trim()).filter(Boolean));
        tacticalIdeas.push(
          ...(parsedChunk.tacticalIdeas ?? []).map((x) => String(x).trim()).filter(Boolean),
        );
        mistakesToAvoid.push(
          ...(parsedChunk.mistakesToAvoid ?? []).map((x) => String(x).trim()).filter(Boolean),
        );
      }

      onProgress?.({
        stage: 'structuring',
        message: 'Synthesizing full lesson summary and key takeaways...',
      });
      const digest = rawAiSteps
        .map((s, i) => `${i + 1}. ${s.timestamp ? `[${s.timestamp}] ` : ''}${s.title}: ${s.explanation}`)
        .join('\n');
      const synthRaw = await createFastJsonInteraction({
        input: `Based strictly on these chronologically extracted lesson steps from "${source.title}", write the overall lesson summary and takeaways.
${languageInstruction(language)}

EXTRACTED STEPS:
${digest}

Return ONLY valid JSON:
{
  "title": "Accurate lesson title",
  "difficulty": "beginner" | "intermediate" | "advanced",
  "summary": "2-3 concise sentences summarizing the whole video.",
  "mainConcept": "1-2 sentences describing the central concept.",
  "advantagesDisadvantages": "Strategic pros/cons if discussed, else \"\"",
  "takeaways": ["2-3 concise takeaways grounded strictly in the steps above."]
}`,
        systemInstruction,
        maxOutputTokens: 1200,
      });
      const synth = parseJsonSafely<ParsedSynthesisResponse>(synthRaw);
      title = (synth.title || source.title).slice(0, 160);
      difficulty =
        synth.difficulty === 'beginner' ||
        synth.difficulty === 'intermediate' ||
        synth.difficulty === 'advanced'
          ? synth.difficulty
          : 'intermediate';
      summary = (synth.summary ?? '').trim();
      mainConcept = (synth.mainConcept ?? '').trim();
      advantagesDisadvantages = (synth.advantagesDisadvantages ?? '').trim();
      takeaways = (synth.takeaways ?? []).map((t) => String(t).trim()).filter(Boolean).slice(0, 6);
      concepts = Array.from(new Set(concepts)).slice(0, 8);
      tacticalIdeas = Array.from(new Set(tacticalIdeas)).slice(0, 6);
      mistakesToAvoid = Array.from(new Set(mistakesToAvoid)).slice(0, 6);
    }

    const verifiedSequence = verifyMoveSequenceFens(source.detectedMoves);
    const validated = buildValidatedLessonSteps(sections, verifiedSequence, rawAiSteps);

    if (validated.steps.length === 0) {
      throw new GeminiServiceError(
        'AI could not produce valid structured lesson steps from the extracted transcript.',
        502,
        'empty_ai_steps',
      );
    }

    const analysisId = `an_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const lesson: AnalyzedChessLesson = {
      success: true,
      analysisId,
      videoId: source.videoId,
      title,
      sourceType: source.sourceType,
      sourceUrl: source.sourceUrl,
      transcriptStatus: source.transcriptStatus,
      transcript: source.extractedText,
      language,
      category: source.sourceType,
      difficulty,
      summary: summary || validated.steps[0].explanation,
      mainConcept: mainConcept || undefined,
      advantagesDisadvantages: advantagesDisadvantages || undefined,
      tacticalIdeas,
      mistakesToAvoid,
      extractedText: source.extractedText,
      hasTranscript: source.hasTranscript,
      hasChessMoves: validated.hasChessMoves,
      initialFen: validated.initialFen,
      keyMoves: validated.keyMoves,
      concepts,
      takeaways,
      timestamps: source.timestamps.slice(0, 20),
      steps: validated.steps,
    };

    lessonCache.set(fullCacheKey, lesson);
    storeAnalyzedLesson(lesson);
    return { ...lesson, cached: false };
  } catch (err) {
    classifyGeminiError(err);
  }
}

function expandChessNotationForSpeech(input: string): string {
  return input
    .replace(/<[^>]+>/g, ' ')
    .replace(/[*_`#]+/g, '')
    .replace(/\b(\d+)\.\.\.\s*/g, 'move $1 for Black, ')
    .replace(/\b(\d+)\.\s*/g, 'move $1, ')
    .replace(/\bO-O-O([+#])?/g, (_, suf) =>
      `queenside castling${suf === '#' ? ' with checkmate' : suf === '+' ? ' with check' : ''}`,
    )
    .replace(/\bO-O([+#])?/g, (_, suf) =>
      `kingside castling${suf === '#' ? ' with checkmate' : suf === '+' ? ' with check' : ''}`,
    )
    .replace(/\b([a-h])x([a-h][1-8])(=[QRBN])?([+#])?/g, (_, file, sq, promo, suf) => {
      const promoMap: Record<string, string> = {
        '=Q': ' promoting to Queen',
        '=R': ' promoting to Rook',
        '=B': ' promoting to Bishop',
        '=N': ' promoting to Knight',
      };
      return `${file}-pawn takes ${sq}${promo ? promoMap[promo] || '' : ''}${
        suf === '#' ? ', checkmate' : suf === '+' ? ', check' : ''
      }`;
    })
    .replace(/\b([KQRBN])([a-h]?[1-8]?)(x?)([a-h][1-8])(=[QRBN])?([+#])?/g, (_, p, dis, cap, sq, promo, suf) => {
      const pieceWord: Record<string, string> = {
        K: 'King',
        Q: 'Queen',
        R: 'Rook',
        B: 'Bishop',
        N: 'Knight',
      };
      const promoMap: Record<string, string> = {
        '=Q': ' promoting to Queen',
        '=R': ' promoting to Rook',
        '=B': ' promoting to Bishop',
        '=N': ' promoting to Knight',
      };
      const parts = [
        pieceWord[p] || p,
        dis ? dis : '',
        cap ? 'takes' : 'to',
        sq,
        promo ? promoMap[promo] || '' : '',
        suf === '#' ? 'checkmate' : suf === '+' ? 'with check' : '',
      ].filter(Boolean);
      return parts.join(' ');
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function containsTamilScript(text: string): boolean {
  return /[\u0B80-\u0BFF]/.test(text);
}

async function prepareVoiceNarrationScript(
  inputText: string,
  voiceLanguage: SupportedLanguage,
  alreadyLocalized = false,
): Promise<string> {
  const cleaned = inputText.trim().slice(0, 3800);
  if (!cleaned) return '';

  const expanded = expandChessNotationForSpeech(cleaned);
  if (voiceLanguage === 'en') {
    return expanded;
  }
  // If the displayed explanation is already generated in Tamil/Thanglish, speak it directly!
  if (alreadyLocalized || (voiceLanguage === 'ta' && containsTamilScript(expanded))) {
    return expanded;
  }

  const scriptKey = `${voiceLanguage}:${hashKey(expanded)}`;
  const { value } = await narrationScriptCache.getOrCompute(scriptKey, async () => {
    const ai = getAiClient();
    const targetInstruction =
      voiceLanguage === 'ta'
        ? `Translate the following chess explanation faithfully into natural, clear spoken Tamil (தமிழ் script) for voice-over narration.
Rules:
- Translate EVERY fact faithfully; do NOT add, invent, or remove any chess ideas or moves.
- Keep piece names, squares, and moves cleanly pronounced.
- Output ONLY the spoken Tamil text.`
        : `Translate the following chess explanation faithfully into natural conversational Thanglish (spoken Tamil written phonetically in English Latin letters) for voice-over narration.
Rules:
- Translate EVERY fact faithfully; do NOT add, invent, or remove any chess ideas or moves.
- Do NOT output Tamil Unicode characters; use clear English letters.
- Preserve all chess moves and square names.
- Output ONLY the spoken Thanglish text.`;

    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: `${targetInstruction}\n\nEXACT SOURCE EXPLANATION:\n${expanded}`,
      generation_config: { thinking_level: 'minimal', max_output_tokens: 2048 },
      store: false,
    });

    return interaction.output_text?.trim() || expanded;
  });

  return value;
}

export interface MoveExplainResult {
  explanation: string;
  moveQuality: 'Strong' | 'Solid' | 'Inaccuracy' | 'Mistake' | 'Checkmate';
  evalCp: number;
  mateIn: number | null;
  bestMoveSan: string;
  audioBase64?: string;
  mimeType?: string;
  audioError?: string;
}

const PIECE_NAMES: Record<string, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

export async function explainPlayerMove(params: {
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
}): Promise<MoveExplainResult> {
  if (!params.fenBefore || params.fenBefore === params.fenAfter) {
    throw new GeminiServiceError('No move occurred on the board.', 400, 'no_move');
  }

  if (!params.includeAudio && !params.lessonStepExplanation) {
    const cacheKey = `${params.fenBefore}|${params.from}${params.to}${params.promotion || ''}|${params.language}|${params.actorLabel || ''}`;
    const cached = moveExplainCache.get(cacheKey);
    if (cached) return cached;
  }

  const boardBefore = new Chess(params.fenBefore);
  const moveRes = boardBefore.move({
    from: params.from,
    to: params.to,
    promotion: params.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
  });
  if (!moveRes) {
    throw new GeminiServiceError('Illegal chess move.', 400, 'illegal_move');
  }

  const verifiedAfter = boardBefore.fen();
  const [evalBefore, evalAfter] = await Promise.all([
    evaluatePosition(params.fenBefore, 7),
    evaluatePosition(verifiedAfter, 7),
  ]);

  const moverColor = moveRes.color;
  const cpLoss =
    moverColor === 'w'
      ? Math.max(0, evalBefore.evaluationCp - evalAfter.evaluationCp)
      : Math.max(0, evalAfter.evaluationCp - evalBefore.evaluationCp);

  let moveQuality: MoveExplainResult['moveQuality'] = 'Solid';
  if (boardBefore.isCheckmate()) {
    moveQuality = 'Checkmate';
  } else if (evalBefore.bestMoveSan === moveRes.san || cpLoss <= 20) {
    moveQuality = 'Strong';
  } else if (cpLoss <= 85) {
    moveQuality = 'Solid';
  } else if (cpLoss <= 180) {
    moveQuality = 'Inaccuracy';
  } else {
    moveQuality = 'Mistake';
  }

  const matchesLessonStep =
    Boolean(params.lessonStepBestMoveSan) &&
    params.lessonStepBestMoveSan === moveRes.san &&
    Boolean(params.lessonStepExplanation?.trim());

  const pieceName = PIECE_NAMES[moveRes.piece] || 'piece';
  const actor = params.actorLabel || 'You';
  const events: string[] = [];
  if (moveRes.captured) events.push(`captured a ${PIECE_NAMES[moveRes.captured] || 'piece'}`);
  if (moveRes.flags.includes('k') || moveRes.flags.includes('q')) {
    events.push('castled to safeguard the king');
  }
  if (moveRes.promotion) {
    events.push(`promoted to a ${PIECE_NAMES[moveRes.promotion] || 'queen'}`);
  }
  if (boardBefore.isCheckmate()) events.push('delivered checkmate');
  else if (boardBefore.inCheck()) events.push('gave check');

  const evalText =
    evalAfter.mateIn !== null
      ? `Mate in ${Math.abs(evalAfter.mateIn)}`
      : `${evalAfter.evaluationCp >= 0 ? '+' : ''}${(evalAfter.evaluationCp / 100).toFixed(2)}`;

  const buildStockfishFallbackExplanation = (): string => {
    const eventNote = events.length > 0 ? `, which ${events.join(' and ')}` : '';
    const qualityNote =
      moveQuality === 'Checkmate'
        ? ' That wins the game immediately.'
        : moveQuality === 'Strong'
          ? ` Stockfish rates this as a strong move (eval ${evalText}).`
          : moveQuality === 'Solid'
            ? ` Stockfish rates this as a solid move (eval ${evalText}).`
            : ` Stockfish preferred ${evalBefore.bestMoveSan} here (eval ${evalText}).`;
    return `${actor} moved the ${pieceName} from ${moveRes.from} to ${moveRes.to} (${moveRes.san})${eventNote}.${qualityNote}`;
  };

  let explanation = '';

  if (matchesLessonStep && params.lessonStepExplanation) {
    explanation = params.lessonStepExplanation.trim();
  } else if (!isGeminiConfigured()) {
    explanation = buildStockfishFallbackExplanation();
  } else {
    const prompt = `Explain this exact chess move in 2 concise sentences.
${languageInstruction(params.language)}

Mover: ${actor} (${moverColor === 'w' ? 'White' : 'Black'})
Piece Moved: ${pieceName} from ${moveRes.from} to ${moveRes.to} (SAN: ${moveRes.san})
Special Events: ${events.length > 0 ? events.join(', ') : 'positional/tactical maneuver'}
Engine Assessment: ${moveQuality} (centipawn loss: ${cpLoss}; best move before was ${evalBefore.bestMoveSan}; resulting eval: ${evalText})
Resulting FEN: ${verifiedAfter}

Rules:
- Plain text only, no markdown, bullet points, or emojis.
- Clearly state the piece and squares (${moveRes.from} to ${moveRes.to}, SAN ${moveRes.san}).
- Explain the real strategic or tactical impact grounded in the Stockfish evaluation above.`;

    try {
      const ai = getAiClient();
      const interaction = await withServerTimeout(
        ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          input: prompt,
          system_instruction: 'You are KnightMind AI chess coach. Output plain coaching sentences grounded strictly in the provided move and Stockfish evaluation.',
          generation_config: { thinking_level: 'minimal' },
          store: false,
        }),
        12_000,
      );
      explanation = interaction.output_text?.trim() || buildStockfishFallbackExplanation();
    } catch (err) {
      // Log technical details server-side; gracefully return genuine Stockfish-grounded note
      console.warn('[move-explain] Gemini fallback to Stockfish summary:', err instanceof Error ? err.message : String(err));
      explanation = buildStockfishFallbackExplanation();
    }
  }

  let audioBase64: string | undefined;
  let mimeType: string | undefined;
  let audioError: string | undefined;
  if (params.includeAudio) {
    try {
      const tts = await generateSpeechAudio({
        text: explanation,
        language: params.language,
        voice: params.voice,
        alreadyLocalized: !matchesLessonStep,
      });
      audioBase64 = tts.audioBase64;
      mimeType = tts.mimeType;
    } catch (ttsErr) {
      audioError =
        ttsErr instanceof Error ? ttsErr.message : 'Unable to generate Gemini AI voice audio.';
    }
  }

  const result: MoveExplainResult = {
    explanation,
    moveQuality,
    evalCp: evalAfter.evaluationCp,
    mateIn: evalAfter.mateIn,
    bestMoveSan: evalAfter.bestMoveSan,
    audioBase64,
    mimeType,
    audioError,
  };

  if (!params.includeAudio && !params.lessonStepExplanation) {
    const cacheKey = `${params.fenBefore}|${params.from}${params.to}${params.promotion || ''}|${params.language}|${params.actorLabel || ''}`;
    moveExplainCache.set(cacheKey, result);
  }

  return result;
}

export async function askChessTutor(params: {
  question: string;
  fen: string;
  pgn?: string;
  bestMoveSan: string;
  evalDisplay: string;
  pvLineSan: string[];
  language?: SupportedLanguage;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
}): Promise<{ answer: string; voiceSummary: string }> {
  const ai = getAiClient();
  const language: SupportedLanguage = params.language ?? 'en';
  const historyText = (params.history ?? [])
    .slice(-6)
    .map((m) => `${m.role === 'user' ? 'Student' : 'KnightMind AI'}: ${m.content}`)
    .join('\n');

  const prompt = `Current Chess Position (FEN): ${params.fen}
Recent Moves (PGN): ${params.pgn || 'Custom / Starting Position'}
Stockfish Engine Evaluation: ${params.evalDisplay}
Stockfish Top Move: ${params.bestMoveSan || 'N/A'}
Stockfish Continuation: ${params.pvLineSan.join(' ') || 'N/A'}
${languageInstruction(language)}

${historyText ? `Recent Conversation:\n${historyText}\n` : ''}
Student Question: ${params.question}

Return ONLY valid JSON with:
{
  "answer": "Clear, thorough chess coaching answer referencing concrete squares, threats, plans, and Stockfish's top move (${params.bestMoveSan}).",
  "voiceSummary": "2-3 sentence spoken summary matching the answer above."
}`;

  try {
    const text = await runWithModelFallback(async (model) => {
      const interaction = await withServerTimeout(
        ai.interactions.create({
          model,
          input: prompt,
          system_instruction:
            'You are KnightMind AI, a precise chess tutor. Output ONLY valid JSON grounded in the provided FEN, PGN, and Stockfish evaluation.',
          generation_config: {
            thinking_level: model === 'gemini-3.5-flash-lite' ? 'minimal' : 'low',
            max_output_tokens: 2048,
          },
          response_format: { type: 'text', mime_type: 'application/json' },
          store: false,
        }),
        28_000,
      );
      return interaction.output_text?.trim() || '';
    });

    if (!text) {
      throw new GeminiServiceError('AI Chess Tutor did not return a response.', 502, 'empty_response');
    }

    const parsed = parseJsonSafely<{ answer?: string; voiceSummary?: string }>(text);
    const answer = (parsed.answer ?? '').trim();
    return {
      answer,
      voiceSummary: (parsed.voiceSummary ?? answer).trim(),
    };
  } catch (err) {
    classifyGeminiError(err);
  }
}

export async function explainGameAnalysis(params: {
  analysis: GameAnalysisSummary;
  language?: SupportedLanguage;
}): Promise<{ coachSummary: string; trainingFocus: string[]; voiceSummary: string }> {
  const ai = getAiClient();
  const lang: SupportedLanguage =
    params.language === 'ta' || params.language === 'thanglish' ? params.language : 'en';
  const langDirective =
    lang === 'ta'
      ? 'Natural, clear Tamil (தமிழ்) using chess terms where helpful'
      : lang === 'thanglish'
        ? 'Natural, conversational Thanglish (Tamil written in English letters mixed with simple chess English terms)'
        : 'Clear, encouraging English';

  const momentsText = params.analysis.criticalMoments
    .map(
      (m) =>
        `Move ${m.moveNumber}${m.color === 'w' ? '.' : '...'} ${m.san} (${m.classification}, -${m.cpLoss ?? 0} cp; best was ${m.bestMoveSan})`,
    )
    .join('\n');

  const whiteAccText =
    params.analysis.whiteAccuracy === null ? 'Unavailable' : `${params.analysis.whiteAccuracy}%`;
  const blackAccText =
    params.analysis.blackAccuracy === null ? 'Unavailable' : `${params.analysis.blackAccuracy}%`;
  const unavailableNote =
    params.analysis.unavailableMoves > 0
      ? `\nNote: ${params.analysis.unavailableMoves} move(s) had unavailable engine evaluations and were excluded from accuracy.`
      : '';

  const prompt = `Summarize this Stockfish chess game analysis clearly in ${langDirective} for the player.
White Accuracy: ${whiteAccText} (Blunders: ${params.analysis.whiteBlunders}, Mistakes: ${params.analysis.whiteMistakes}, Inaccuracies: ${params.analysis.whiteInaccuracies})
Black Accuracy: ${blackAccText} (Blunders: ${params.analysis.blackBlunders}, Mistakes: ${params.analysis.blackMistakes}, Inaccuracies: ${params.analysis.blackInaccuracies})${unavailableNote}
Critical Turning Points:
${momentsText || 'Clean game with minimal tactical errors.'}

Return ONLY valid JSON with all text strictly in ${langDirective}:
{
  "coachSummary": "Detailed summary of key mistakes and stronger alternatives.",
  "trainingFocus": ["3 concrete training priorities"],
  "voiceSummary": "2-3 sentence spoken summary."
}`;

  try {
    const text = await runWithModelFallback(async (model) => {
      const interaction = await withServerTimeout(
        ai.interactions.create({
          model,
          input: prompt,
          system_instruction: `You are KnightMind AI Game Analyst. Output ONLY valid JSON written strictly in ${langDirective}, grounded strictly in the Stockfish metrics provided.`,
          generation_config: {
            thinking_level: model === 'gemini-3.5-flash-lite' ? 'minimal' : 'low',
            max_output_tokens: 2048,
          },
          response_format: { type: 'text', mime_type: 'application/json' },
          store: false,
        }),
        28_000,
      );
      return interaction.output_text?.trim() || '';
    });

    if (!text) {
      throw new GeminiServiceError('Failed to generate post-game coaching summary.', 502, 'empty_response');
    }
    const parsed = parseJsonSafely<{
      coachSummary?: string;
      trainingFocus?: string[];
      voiceSummary?: string;
    }>(text);
    return {
      coachSummary: parsed.coachSummary ?? '',
      trainingFocus: (parsed.trainingFocus ?? []).slice(0, 4),
      voiceSummary: parsed.voiceSummary ?? parsed.coachSummary ?? '',
    };
  } catch (err) {
    classifyGeminiError(err);
  }
}

export async function generateSpeechAudio(params: {
  text: string;
  language: SupportedLanguage;
  voice?: TtsVoiceName;
  analysisId?: string;
  stepId?: string;
  alreadyLocalized?: boolean;
}): Promise<{ audioBase64: string; mimeType: string }> {
  const rawText = params.text.trim().slice(0, 3800);
  if (!rawText) {
    throw new GeminiServiceError('Text for voice generation cannot be empty.', 400, 'empty_text');
  }

  const audioAi = getAudioAiClient();

  const allowedVoices: TtsVoiceName[] = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'];
  const selectedVoice: TtsVoiceName =
    params.voice && allowedVoices.includes(params.voice) ? params.voice : 'Kore';

  const normalizedText = rawText.replace(/\s+/g, ' ').trim();
  const audioCacheKey = `${params.language}:${selectedVoice}:${hashKey(normalizedText)}`;

  const { value } = await ttsAudioCache.getOrCompute(audioCacheKey, async () => {
    const spokenScript = await prepareVoiceNarrationScript(
      rawText,
      params.language,
      Boolean(params.alreadyLocalized),
    );

    const languageCode =
      params.language === 'ta'
        ? 'ta-IN'
        : params.language === 'thanglish'
          ? 'en-IN'
          : 'en-US';
    const styleHint =
      params.language === 'ta'
        ? 'Warm, articulate Tamil chess instructor reading the exact explanation clearly and naturally'
        : params.language === 'thanglish'
          ? 'Natural, friendly Tamil chess coach speaking fluent conversational Thanglish clearly at a comfortable teaching pace'
          : 'Clear, encouraging, articulate chess instructor reading the exact explanation accurately';

    const deadlineAt = Date.now() + 36000;
    const baseTimeoutMs = Math.min(20000, Math.max(12000, 9000 + spokenScript.length * 20));

    const callTtsModel = async (
      model: 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts',
      maxAttempts: number,
    ) => {
      let lastErr: unknown;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const remainingMs = deadlineAt - Date.now();
        if (remainingMs < 3000) {
          throw new Error('TTS_REQUEST_TIMEOUT');
        }
        const attemptTimeoutMs = Math.min(
          model === 'gemini-3.8-flash-lite-tts' ? 12000 : baseTimeoutMs,
          remainingMs,
        );
        let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
        try {
          const interaction = await Promise.race([
            audioAi.interactions.create({
              model,
              input: [
                {
                  type: 'text',
                  text: spokenScript,
                  annotations: [
                    {
                      type: 'speech_metadata',
                      style: styleHint,
                    },
                  ],
                },
              ],
              response_format: { type: 'audio' },
              generation_config: {
                speech_config: [
                  {
                    language: languageCode,
                    voice: selectedVoice,
                  },
                ],
              },
              store: false,
            }),
            new Promise<never>((_, reject) => {
              timeoutHandle = setTimeout(
                () => reject(new Error('TTS_REQUEST_TIMEOUT')),
                attemptTimeoutMs,
              );
            }),
          ]);

          const audio = interaction.output_audio;
          if (!audio?.data) {
            throw new GeminiServiceError(
              'Voice generation model did not return playable audio data.',
              502,
              'empty_audio',
            );
          }
          return {
            audioBase64: audio.data,
            mimeType: audio.mime_type || 'audio/wav',
          };
        } catch (err) {
          lastErr = err;
          if (isPermanentGeminiError(err) || isActualRateLimitError(err)) {
            throw err;
          }
          if (attempt < maxAttempts - 1 && deadlineAt - Date.now() > 6000) {
            const delayMs = 600 * (attempt + 1);
            await new Promise((r) => setTimeout(r, delayMs));
            continue;
          }
          throw err;
        } finally {
          if (timeoutHandle) clearTimeout(timeoutHandle);
        }
      }
      throw lastErr;
    };

    const modelsInOrder: Array<'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts'> = [
      'gemini-3.8-flash-tts',
      'gemini-3.8-flash-lite-tts',
    ];

    const isCoolingDown = (m: 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts') =>
      m === 'gemini-3.8-flash-tts'
        ? Date.now() < ttsFlashRateLimitedUntil
        : Date.now() < ttsLiteRateLimitedUntil;

    const markCooldown = (
      m: 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts',
      ms: number,
    ) => {
      if (m === 'gemini-3.8-flash-tts') ttsFlashRateLimitedUntil = Date.now() + ms;
      else ttsLiteRateLimitedUntil = Date.now() + ms;
    };

    const availableModels = modelsInOrder.filter((m) => !isCoolingDown(m));
    const candidates = availableModels.length > 0 ? availableModels : modelsInOrder;
    let lastError: unknown = null;

    for (let i = 0; i < candidates.length; i++) {
      const model = candidates[i];
      const maxAttempts = i === 0 ? 2 : 1;
      try {
        return await callTtsModel(model, maxAttempts);
      } catch (err) {
        lastError = err;
        if (isPermanentGeminiError(err)) {
          classifyGeminiError(err);
        }
        // Only place a model in extended cooldown on real quota/rate-limit (429).
        // Do NOT banish a healthy primary model for 2 minutes after one transient timeout.
        if (isActualRateLimitError(err)) {
          markCooldown(model, 3 * 60 * 1000);
        } else if (!isTransientTtsFallbackError(err)) {
          classifyGeminiError(err);
        }
        if (i < candidates.length - 1 && deadlineAt - Date.now() > 4000) {
          continue;
        }
      }
    }

    if (lastError && isActualRateLimitError(lastError)) {
      throw new TtsRateLimitError(
        'Gemini TTS quota or rate limit reached. Wait briefly or switch to Browser Voice.',
        spokenScript,
      );
    }
    classifyGeminiError(lastError);
  });

  return value;
}
