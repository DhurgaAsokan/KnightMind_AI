import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  extractPdfContent,
  extractTextContent,
  extractWebPageContent,
  extractYoutubeContent,
  getCachedPdfSource,
  TranscriptExtractionError,
  type ExtractedSourceContent,
} from './server/contentExtractor.ts';
import {
  claimUsernameForUser,
  createUsernameLoginToken,
  requireAuth,
  type AuthenticatedRequest,
} from './server/firebaseAuth.ts';
import {
  analyzeExtractedChessContent,
  askChessTutor,
  explainGameAnalysis,
  explainPlayerMove,
  extractYoutubeVideoWithGemini,
  GeminiServiceError,
  generateSpeechAudio,
  getAnalyzedLessonById,
  hasCachedLessonAnalysis,
  isGeminiConfigured,
  TtsRateLimitError,
  type SupportedLanguage,
  type TtsVoiceName,
} from './server/geminiService.ts';
import { createRateLimiter } from './server/rateLimiter.ts';
import {
  analyzeGameWithStockfish,
  disposeStockfishPool,
  evaluatePosition,
  getBotMove,
  isStockfishAvailable,
  type BotDifficulty,
} from './server/stockfishEngine.ts';

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

const ALLOWED_LANGUAGES = new Set<SupportedLanguage>(['en', 'ta', 'thanglish']);
const ALLOWED_DIFFICULTIES = new Set<BotDifficulty>([
  'beginner',
  'intermediate',
  'advanced',
  'master',
]);
const ALLOWED_VOICES = new Set<TtsVoiceName>(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);

// Track which authenticated user owns each transient in-memory analysisId
const lessonOwnerMap = new Map<string, string>();
const MAX_LESSON_OWNERS = 500;
function recordLessonOwner(analysisId: string | undefined, uid: string | undefined): void {
  if (!analysisId || !uid) return;
  if (lessonOwnerMap.size >= MAX_LESSON_OWNERS) {
    const oldest = lessonOwnerMap.keys().next().value;
    if (oldest) lessonOwnerMap.delete(oldest);
  }
  lessonOwnerMap.set(analysisId, uid);
}

function parseLanguage(value: unknown): SupportedLanguage {
  return typeof value === 'string' && ALLOWED_LANGUAGES.has(value as SupportedLanguage)
    ? (value as SupportedLanguage)
    : 'en';
}

function parseVoice(value: unknown): TtsVoiceName | undefined {
  return typeof value === 'string' && ALLOWED_VOICES.has(value as TtsVoiceName)
    ? (value as TtsVoiceName)
    : undefined;
}

function formatEvalDisplay(evaluationCp: number, mateIn: number | null): string {
  if (mateIn !== null) {
    return mateIn > 0 ? `#${mateIn} (White mates)` : `#${Math.abs(mateIn)} (Black mates)`;
  }
  const pawns = (evaluationCp / 100).toFixed(2);
  return evaluationCp >= 0 ? `+${pawns}` : pawns;
}

function errorPayload(error: unknown): {
  status: number;
  body: Record<string, unknown>;
} {
  if (error instanceof TranscriptExtractionError) {
    return {
      status: error.httpStatus,
      body: {
        success: false,
        error: error.message,
        transcriptStatus: error.status,
        videoId: error.videoId,
        title: error.title,
        authorName: error.authorName,
        sourceUrl: error.sourceUrl,
        canPasteManual: error.canPasteManual,
      },
    };
  }
  if (error instanceof GeminiServiceError) {
    return {
      status: error.httpStatus,
      body: {
        success: false,
        error: error.message,
        code: error.code,
      },
    };
  }
  if (error instanceof TtsRateLimitError) {
    return {
      status: 429,
      body: {
        success: false,
        error: error.message,
        spokenScript: error.spokenScript,
      },
    };
  }
  // Never expose stack traces or raw low-level internal error dumps to users
  const rawMessage = error instanceof Error ? error.message : 'Unable to complete that request right now.';
  const isSafeMessage =
    rawMessage.length > 0 &&
    rawMessage.length <= 280 &&
    !/\n\s+at\s+|ECONN|ENOTFOUND|MODULE_NOT_FOUND|ENOENT|SyntaxError/i.test(rawMessage);
  if (!isSafeMessage) {
    console.error('[KnightMind API Error]:', rawMessage);
  }
  return {
    status: isSafeMessage ? 400 : 500,
    body: {
      success: false,
      error: isSafeMessage ? rawMessage : 'Unable to complete that request right now. Please try again.',
    },
  };
}

async function resolveYoutubeSource(params: {
  url: string;
  manualTranscript?: string;
  titleOverride?: string;
  forceRefresh?: boolean;
  onProgress?: (message: string) => void;
}): Promise<ExtractedSourceContent> {
  try {
    return await extractYoutubeContent(params.url, {
      manualTranscript: params.manualTranscript,
      titleOverride: params.titleOverride,
      bypassCache: params.forceRefresh,
    });
  } catch (err) {
    if (
      err instanceof TranscriptExtractionError &&
      !params.manualTranscript?.trim() &&
      err.status !== 'unavailable' &&
      isGeminiConfigured()
    ) {
      params.onProgress?.(
        `Direct captions unavailable (${err.status}). Analyzing public YouTube video directly with Gemini AI...`,
      );
      return extractYoutubeVideoWithGemini({
        videoId: err.videoId,
        sourceUrl: err.sourceUrl,
        title: err.title || `YouTube Chess Video (${err.videoId})`,
        authorName: err.authorName,
        bypassCache: params.forceRefresh,
      });
    }
    throw err;
  }
}

async function extractSourceFromBody(
  body: Record<string, unknown>,
  options?: { forceRefresh?: boolean; onProgress?: (message: string) => void },
): Promise<ExtractedSourceContent> {
  const mode = body.mode;
  if (mode === 'youtube') {
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    const manualTranscript =
      typeof body.manualTranscript === 'string' ? body.manualTranscript : undefined;
    const titleOverride = typeof body.title === 'string' ? body.title : undefined;
    if (!url) {
      throw new Error('Please provide a YouTube video URL.');
    }
    return resolveYoutubeSource({
      url,
      manualTranscript,
      titleOverride,
      forceRefresh: options?.forceRefresh,
      onProgress: options?.onProgress,
    });
  }
  if (mode === 'web') {
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    const titleOverride = typeof body.title === 'string' ? body.title : undefined;
    if (!url) {
      throw new Error('Please provide a website URL.');
    }
    return extractWebPageContent(url, {
      bypassCache: options?.forceRefresh,
      titleOverride,
    });
  }
  if (mode === 'pdf') {
    const sourceCacheKey =
      typeof body.sourceCacheKey === 'string' ? body.sourceCacheKey.trim() : '';
    if (sourceCacheKey && /^pdf:[a-f0-9]{64}$/.test(sourceCacheKey)) {
      const cached = getCachedPdfSource(sourceCacheKey);
      if (cached) {
        return cached;
      }
    }
    const pdfBase64 = typeof body.pdfBase64 === 'string' ? body.pdfBase64 : '';
    const fileName = typeof body.fileName === 'string' ? body.fileName : 'Uploaded Chess PDF';
    if (!pdfBase64) {
      if (sourceCacheKey) {
        throw new Error('The cached PDF session expired. Please upload the PDF file again to regenerate.');
      }
      throw new Error('Please upload a PDF file.');
    }
    return extractPdfContent({ fileName, base64Data: pdfBase64 });
  }
  if (mode === 'text') {
    const rawText = typeof body.text === 'string' ? body.text : '';
    const title = typeof body.title === 'string' ? body.title : undefined;
    return extractTextContent({ rawText, title });
  }
  throw new Error('Invalid analysis mode. Choose youtube, web, pdf, or text.');
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Tight default JSON body limit for standard endpoints
  const standardJsonParser = express.json({ limit: '256kb' });
  // Dedicated upload-sized parser strictly for PDF/content analysis routes
  const uploadJsonParser = express.json({ limit: '15mb' });

  // Rate limiters tiered by computational/quota cost
  const healthLimiter = createRateLimiter({ name: 'health', windowMs: 60_000, maxRequests: 60, keyBy: 'ip' });
  const lessonReadLimiter = createRateLimiter({ name: 'lesson lookup', windowMs: 60_000, maxRequests: 60 });
  const engineLimiter = createRateLimiter({ name: 'chess engine', windowMs: 60_000, maxRequests: 90 });
  const coachLimiter = createRateLimiter({ name: 'AI tutor', windowMs: 60_000, maxRequests: 25 });
  const ttsLimiter = createRateLimiter({ name: 'voice generation', windowMs: 60_000, maxRequests: 20 });
  const heavyAiLimiter = createRateLimiter({ name: 'content analysis', windowMs: 60_000, maxRequests: 10 });
  const usernameAuthLimiter = createRateLimiter({ name: 'username authentication', windowMs: 60_000, maxRequests: 8, keyBy: 'ip' });

  // Attach standard parser to all routes EXCEPT the dedicated PDF upload routes
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (
      req.path === '/api/ai/analyze-content' ||
      req.path === '/api/ai/analyze-content-stream'
    ) {
      next();
      return;
    }
    standardJsonParser(req, res, next);
  });

  // Translate oversized body or malformed JSON errors into clean responses
  app.use((err: Error & { status?: number; type?: string }, _req: Request, res: Response, next: NextFunction) => {
    if (err?.type === 'entity.too.large' || err?.status === 413) {
      res.status(413).json({
        success: false,
        error: 'Request payload exceeds the allowed size limit.',
      });
      return;
    }
    if (err instanceof SyntaxError && err?.status === 400) {
      res.status(400).json({
        success: false,
        error: 'Invalid JSON request payload.',
      });
      return;
    }
    next(err);
  });

  // Public lightweight health check
  app.get('/api/health', healthLimiter, (_req: Request, res: Response) => {
    const firebaseConfigExists = fs.existsSync(
      path.resolve(process.cwd(), 'firebase-applet-config.json'),
    );
    res.json({
      success: true,
      status: 'ok',
      geminiConfigured: isGeminiConfigured(),
      stockfishAvailable: isStockfishAvailable(),
      firebaseConfigured: firebaseConfigExists,
      timestamp: new Date().toISOString(),
    });
  });

  app.post('/api/auth/username', usernameAuthLimiter, requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      if (!req.user?.uid) {
        res.status(401).json({ success: false, error: 'Authentication required.' });
        return;
      }
      await claimUsernameForUser(req.body?.username, req.user.uid);
      res.json({ success: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to reserve username.';
      const status = /already in use|must be 3–24|valid username/i.test(message) ? 409 : 503;
      res.status(status).json({ success: false, error: message });
    }
  });

  app.post('/api/auth/username/login', usernameAuthLimiter, async (req: Request, res: Response) => {
    try {
      const token = await createUsernameLoginToken(req.body?.username, req.body?.password);
      res.json({ success: true, token });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      const invalidCredentials = /invalid username or password/i.test(message);
      res.status(invalidCredentials ? 401 : 503).json({
        success: false,
        error: invalidCredentials ? 'Invalid username or password.' : 'Username sign-in is temporarily unavailable.',
      });
    }
  });

  // Dedicated YouTube transcript extraction endpoint (authenticated + rate limited)
  app.post('/api/videos/extract', requireAuth, heavyAiLimiter, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      const manualTranscript =
        typeof req.body?.manualTranscript === 'string' ? req.body.manualTranscript : undefined;
      if (!url) {
        res.status(400).json({ success: false, error: 'Please provide a YouTube URL.' });
        return;
      }
      const forceRefresh = Boolean(req.body?.forceRefresh);
      const extracted = await resolveYoutubeSource({ url, manualTranscript, forceRefresh });
      res.json({
        success: true,
        sourceType: 'youtube',
        videoId: extracted.videoId,
        title: extracted.title,
        authorName: extracted.authorName,
        sourceUrl: extracted.sourceUrl,
        transcriptStatus: extracted.transcriptStatus,
        transcript: extracted.extractedText,
        sections: extracted.sections,
        timestamps: extracted.timestamps,
        detectedMoves: extracted.detectedMoves,
      });
    } catch (error) {
      const { status, body } = errorPayload(error);
      res.status(status).json(body);
    }
  });

  // Dedicated YouTube URL analysis endpoint returning full structured lesson
  app.post('/api/videos/analyze', requireAuth, heavyAiLimiter, async (req: AuthenticatedRequest, res: Response) => {
    const startTime = Date.now();
    try {
      const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      const manualTranscript =
        typeof req.body?.manualTranscript === 'string' ? req.body.manualTranscript : undefined;
      const titleOverride = typeof req.body?.title === 'string' ? req.body.title : undefined;
      const language = parseLanguage(req.body?.language);
      const forceRefresh = Boolean(req.body?.forceRefresh);

      if (!url) {
        res.status(400).json({ success: false, error: 'Please provide a YouTube URL.' });
        return;
      }

      const extractStart = Date.now();
      const source = await resolveYoutubeSource({ url, manualTranscript, titleOverride, forceRefresh });
      const extractMs = Date.now() - extractStart;

      const aiStart = Date.now();
      const lesson = await analyzeExtractedChessContent({
        source,
        language,
        forceRefresh,
      });
      const aiMs = Date.now() - aiStart;
      recordLessonOwner(lesson.analysisId, req.user?.uid);

      res.json({
        ...lesson,
        sourceCacheKey: source.cacheKey,
        timingMs: { extractMs, aiMs, totalMs: Date.now() - startTime },
      });
    } catch (error) {
      const { status, body } = errorPayload(error);
      res.status(status).json(body);
    }
  });

  // Retrieve completed analysis by analysisId (authenticated + ownership verified)
  app.get('/api/lessons/:id', requireAuth, lessonReadLimiter, (req: AuthenticatedRequest, res: Response) => {
    const id = String(req.params.id || '').trim();
    if (!id || id.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(id)) {
      res.status(400).json({ success: false, error: 'Valid lesson ID is required.' });
      return;
    }
    const lesson = getAnalyzedLessonById(id);
    if (!lesson) {
      res.status(404).json({ success: false, error: 'Lesson analysis not found or expired.' });
      return;
    }
    const ownerId = lessonOwnerMap.get(id);
    if (!ownerId || ownerId !== req.user?.uid) {
      res.status(403).json({ success: false, error: 'You do not have permission to access this lesson analysis.' });
      return;
    }
    res.json(lesson);
  });

  // Shared coach Q&A endpoint (authenticated + rate limited)
  const handleCoachAsk = async (req: AuthenticatedRequest, res: Response) => {
    try {
      const question = typeof req.body?.question === 'string' ? req.body.question.trim().slice(0, 1500) : '';
      const fen = typeof req.body?.fen === 'string' ? req.body.fen.trim() : '';
      const pgn = typeof req.body?.pgn === 'string' ? req.body.pgn.trim().slice(0, 16000) : undefined;
      const language = parseLanguage(req.body?.language);
      const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
      const history = rawHistory
        .filter(
          (item: unknown): item is { role: 'user' | 'assistant'; content: string } =>
            typeof item === 'object' &&
            item !== null &&
            ((item as { role?: unknown }).role === 'user' ||
              (item as { role?: unknown }).role === 'assistant') &&
            typeof (item as { content?: unknown }).content === 'string',
        )
        .map((item: { role: 'user' | 'assistant'; content: string }) => ({
          role: item.role,
          content: item.content.slice(0, 2000),
        }))
        .slice(-10);

      if (!question) {
        res.status(400).json({ success: false, error: 'Please enter a question for the chess tutor.' });
        return;
      }

      const engineEval = await evaluatePosition(fen, 10);
      const tutorRes = await askChessTutor({
        question,
        fen,
        pgn,
        bestMoveSan: engineEval.bestMoveSan,
        evalDisplay: formatEvalDisplay(engineEval.evaluationCp, engineEval.mateIn),
        pvLineSan: engineEval.pvLineSan,
        language,
        history,
      });

      res.json({
        success: true,
        answer: tutorRes.answer,
        voiceSummary: tutorRes.voiceSummary,
        engineEval,
      });
    } catch (error) {
      const { status, body } = errorPayload(error);
      res.status(status).json(body);
    }
  };

  app.post('/api/coach/ask', requireAuth, coachLimiter, handleCoachAsk);
  app.post('/api/ai/tutor', requireAuth, coachLimiter, handleCoachAsk);

  // Shared voice synthesis endpoint (authenticated + rate limited)
  const handleVoiceSpeak = async (req: AuthenticatedRequest, res: Response) => {
    try {
      const text = typeof req.body?.text === 'string' ? req.body.text.slice(0, 3800) : '';
      const language = parseLanguage(req.body?.language);
      const voice = parseVoice(req.body?.voice);
      const analysisId =
        typeof req.body?.analysisId === 'string' ? req.body.analysisId.slice(0, 128) : undefined;
      const stepId = typeof req.body?.stepId === 'string' ? req.body.stepId.slice(0, 128) : undefined;
      const alreadyLocalized = Boolean(req.body?.alreadyLocalized);

      const result = await generateSpeechAudio({
        text,
        language,
        voice,
        analysisId,
        stepId,
        alreadyLocalized,
      });
      res.json({
        success: true,
        ...result,
        language,
        voice: voice ?? 'Kore',
        analysisId,
        stepId,
      });
    } catch (error) {
      const { status, body } = errorPayload(error);
      res.status(status).json(body);
    }
  };

  app.post('/api/voice/speak', requireAuth, ttsLimiter, handleVoiceSpeak);
  app.post('/api/ai/tts', requireAuth, ttsLimiter, handleVoiceSpeak);

  // Stockfish engine routes (authenticated + rate limited)
  app.post('/api/engine/evaluate', requireAuth, engineLimiter, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const fen = typeof req.body?.fen === 'string' ? req.body.fen : '';
      const depth = typeof req.body?.depth === 'number' ? req.body.depth : 11;
      const result = await evaluatePosition(fen, depth);
      res.json(result);
    } catch (error) {
      const { status, body } = errorPayload(error);
      res.status(status).json(body);
    }
  });

  app.post('/api/engine/move', requireAuth, engineLimiter, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const fen = typeof req.body?.fen === 'string' ? req.body.fen : '';
      const rawDiff = req.body?.difficulty;
      const difficulty: BotDifficulty =
        typeof rawDiff === 'string' && ALLOWED_DIFFICULTIES.has(rawDiff as BotDifficulty)
          ? (rawDiff as BotDifficulty)
          : 'intermediate';
      const result = await getBotMove(fen, difficulty);
      res.json(result);
    } catch (error) {
      const { status, body } = errorPayload(error);
      res.status(status).json(body);
    }
  });

  // Streaming content analysis route (YouTube, Web, PDF, Text) — dedicated 15 MB upload limit
  app.post(
    '/api/ai/analyze-content-stream',
    requireAuth,
    heavyAiLimiter,
    uploadJsonParser,
    async (req: AuthenticatedRequest, res: Response) => {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const sendEvent = (payload: Record<string, unknown>) => {
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify(payload)}\n\n`);
        }
      };

      const startTime = Date.now();
      try {
        const bodyObj = (req.body ?? {}) as Record<string, unknown>;
        const language = parseLanguage(bodyObj.language);
        const forceRefresh = Boolean(bodyObj.forceRefresh);

        const extractMsg =
          bodyObj.mode === 'web'
            ? 'Extracting readable content from website URL...'
            : bodyObj.mode === 'pdf'
              ? 'Extracting text from PDF document...'
              : bodyObj.mode === 'text'
                ? 'Preparing text and detecting chess moves...'
                : 'Extracting YouTube video transcript...';
        sendEvent({ stage: 'extracting', message: extractMsg });
        const extractStart = Date.now();
        const source = await extractSourceFromBody(bodyObj, {
          forceRefresh,
          onProgress: (message) => sendEvent({ stage: 'extracting', message }),
        });
        const extractMs = Date.now() - extractStart;

        if (!forceRefresh && hasCachedLessonAnalysis(source.cacheKey, language)) {
          sendEvent({ stage: 'cache_hit', message: 'Loaded verified cached lesson analysis.' });
        } else {
          sendEvent({ stage: 'analyzing', message: 'Analyzing extracted content with Gemini AI...' });
        }

        const aiStart = Date.now();
        const lesson = await analyzeExtractedChessContent({
          source,
          language,
          forceRefresh,
          onProgress: ({ stage, message }) => {
            sendEvent({ stage, message });
          },
        });
        const aiMs = Date.now() - aiStart;
        const totalMs = Date.now() - startTime;
        recordLessonOwner(lesson.analysisId, req.user?.uid);

        sendEvent({
          stage: 'complete',
          message: 'Lesson ready.',
          lesson: {
            ...lesson,
            sourceCacheKey: source.cacheKey,
            timingMs: { extractMs, aiMs, totalMs },
          },
        });
      } catch (error) {
        const { body } = errorPayload(error);
        sendEvent({
          stage: 'error',
          ...body,
        });
      } finally {
        if (!res.writableEnded) {
          res.end();
        }
      }
    },
  );

  app.post(
    '/api/ai/analyze-content',
    requireAuth,
    heavyAiLimiter,
    uploadJsonParser,
    async (req: AuthenticatedRequest, res: Response) => {
      const startTime = Date.now();
      try {
        const bodyObj = (req.body ?? {}) as Record<string, unknown>;
        const language = parseLanguage(bodyObj.language);
        const forceRefresh = Boolean(bodyObj.forceRefresh);

        const extractStart = Date.now();
        const source = await extractSourceFromBody(bodyObj, { forceRefresh });
        const extractMs = Date.now() - extractStart;

        const aiStart = Date.now();
        const lesson = await analyzeExtractedChessContent({ source, language, forceRefresh });
        const aiMs = Date.now() - aiStart;
        recordLessonOwner(lesson.analysisId, req.user?.uid);

        res.json({
          ...lesson,
          sourceCacheKey: source.cacheKey,
          timingMs: { extractMs, aiMs, totalMs: Date.now() - startTime },
        });
      } catch (error) {
        const { status, body } = errorPayload(error);
        res.status(status).json(body);
      }
    },
  );

  app.post('/api/ai/move-explain', requireAuth, coachLimiter, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const fenBefore = typeof req.body?.fenBefore === 'string' ? req.body.fenBefore : '';
      const fenAfter = typeof req.body?.fenAfter === 'string' ? req.body.fenAfter : '';
      const from = typeof req.body?.from === 'string' ? req.body.from : '';
      const to = typeof req.body?.to === 'string' ? req.body.to : '';
      const promotion = typeof req.body?.promotion === 'string' ? req.body.promotion : undefined;
      const actorLabel = typeof req.body?.actorLabel === 'string' ? req.body.actorLabel.slice(0, 40) : undefined;
      const includeAudio = Boolean(req.body?.includeAudio);
      const lessonStepBestMoveSan =
        typeof req.body?.lessonStepBestMoveSan === 'string'
          ? req.body.lessonStepBestMoveSan.slice(0, 16)
          : undefined;
      const lessonStepExplanation =
        typeof req.body?.lessonStepExplanation === 'string'
          ? req.body.lessonStepExplanation.slice(0, 2000)
          : undefined;

      const result = await explainPlayerMove({
        fenBefore,
        fenAfter,
        from,
        to,
        promotion,
        actorLabel,
        language: parseLanguage(req.body?.language),
        voice: parseVoice(req.body?.voice),
        includeAudio,
        lessonStepBestMoveSan,
        lessonStepExplanation,
      });
      res.json(result);
    } catch (error) {
      const { status, body } = errorPayload(error);
      res.status(status).json(body);
    }
  });

  app.post('/api/ai/analyze-coach', requireAuth, heavyAiLimiter, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const pgn = typeof req.body?.pgn === 'string' ? req.body.pgn.trim() : '';
      const language = parseLanguage(req.body?.language);
      if (!pgn) {
        res.status(400).json({ success: false, error: 'Please provide a PGN to analyze.' });
        return;
      }
      const analysis = await analyzeGameWithStockfish(pgn);
      const coaching = await explainGameAnalysis({ analysis, language });
      res.json({ analysis, coaching });
    } catch (error) {
      const { status, body } = errorPayload(error);
      res.status(status).json(body);
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ success: false, error: 'API endpoint not found.' });
        return;
      }
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`KnightMind AI server listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = () => {
    disposeStockfishPool();
    server.close(() => {
      process.exit(0);
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  disposeStockfishPool();
  process.exit(1);
});
