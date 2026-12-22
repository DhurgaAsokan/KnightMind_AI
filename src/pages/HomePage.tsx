import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BookOpen,
  ClipboardPaste,
  FileText,
  FolderOpen,
  Grid2x2,
  Lightbulb,
  Link2,
  Loader2,
  Mic,
  Play,
  RotateCcw,
  Search,
  Swords,
  TrendingUp,
  Trophy,
  Upload,
  Volume2,
  X,
  Youtube,
} from 'lucide-react';
import heroChessImg from '../assets/images/chess_hero_staunton_1797592699326.jpg';
import openingStudyImg from '../assets/images/chess_opening_study_1797592700696.jpg';
import coachingTableImg from '../assets/images/chess_coaching_table_1797592701698.jpg';
import tournamentClockImg from '../assets/images/chess_tournament_clock_1797592702405.jpg';
import { ChessBoardWidget } from '../components/ChessBoardWidget';
import { KnightMark } from '../components/Navbar';
import { SyncedExplanationText } from '../components/SyncedExplanationText';
import { VoicePlayer, type VoiceSyncState } from '../components/VoicePlayer';
import { useAuth } from '../context/AuthContext';
import { AnalysisApiError, apiAnalyzeContentStream } from '../lib/api';
import { fetchUserLessons, saveLessonWithSteps } from '../lib/firebase';
import { UI_COPY, VOICE_LANGUAGE_LABELS } from '../lib/i18n';
import { safeSessionRemove, safeSessionSet } from '../lib/storage';
import { stopAllActiveVoicePlayback } from '../lib/voicePlayback';
import type {
  AnalyzedLessonDraft,
  ChessLesson,
  SupportedLanguage,
  TtsVoiceName,
} from '../types/chess';

type AnalyzerMode = 'youtube' | 'web' | 'pdf' | 'text';

const SAMPLE_YOUTUBE_URL = 'https://www.youtube.com/watch?v=OCSbzArwB10';

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read the selected PDF file.'));
    reader.readAsDataURL(file);
  });
}

export function HomePage() {
  const { user, language, setLanguage } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const transcriptFileInputRef = useRef<HTMLInputElement | null>(null);
  const youtubeInputRef = useRef<HTMLInputElement | null>(null);
  const analyzerSectionRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const resultSectionRef = useRef<HTMLElement | null>(null);

  const [mode, setMode] = useState<AnalyzerMode>('youtube');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [webUrl, setWebUrl] = useState('');
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [textTitle, setTextTitle] = useState('');
  const [textInput, setTextInput] = useState('');

  const [analyzing, setAnalyzing] = useState(false);
  const [analysisStage, setAnalysisStage] = useState<string>('');
  const [analysisProgress, setAnalysisProgress] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [manualPrompt, setManualPrompt] = useState<{
    videoTitle?: string;
    url: string;
  } | null>(null);
  const [manualTranscript, setManualTranscript] = useState('');
  const requestIdRef = useRef(0);

  const [analyzedDraft, setAnalyzedDraft] = useState<AnalyzedLessonDraft | null>(null);
  const [savedLessonId, setSavedLessonId] = useState<string | undefined>(undefined);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const savingLessonRef = useRef<boolean>(false);
  const [activeStepIdx, setActiveStepIdx] = useState(0);
  const [lessonFen, setLessonFen] = useState<string | null>(null);
  const [voiceAutoPlaySignal, setVoiceAutoPlaySignal] = useState(0);
  const [voiceName, setVoiceName] = useState<TtsVoiceName>('Kore');
  const [showTranscript, setShowTranscript] = useState(false);
  const [recentLessons, setRecentLessons] = useState<ChessLesson[]>([]);
  const [lessonSync, setLessonSync] = useState<VoiceSyncState | null>(null);

  useEffect(() => {
    if (!user) {
      setRecentLessons([]);
      return;
    }
    void fetchUserLessons(user.uid)
      .then((list) => setRecentLessons(list.slice(0, 3)))
      .catch(() => setRecentLessons([]));
  }, [user]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const focusAnalyzer = () => {
    setMode('youtube');
    analyzerSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => youtubeInputRef.current?.focus(), 220);
  };

  const handlePasteLink = async (target: 'youtube' | 'web' = 'youtube') => {
    setError(null);
    try {
      if (navigator.clipboard?.readText) {
        const clip = await navigator.clipboard.readText();
        if (clip.trim()) {
          if (target === 'web') setWebUrl(clip.trim());
          else setYoutubeUrl(clip.trim());
          return;
        }
      }
      setError('Clipboard is empty. Paste a link directly into the field.');
    } catch {
      setError('Clipboard access was blocked. Use Ctrl+V or Cmd+V to paste the link.');
    }
  };

  const handlePdfSelect = (file: File | undefined) => {
    setError(null);
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setError('Please select a valid PDF (.pdf) document.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('PDF exceeds the 10 MB size limit. Choose a smaller document.');
      return;
    }
    setPdfFile(file);
  };

  const handleTranscriptFileSelect = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (file.size > 2 * 1024 * 1024) {
      setError('Transcript file exceeds the 2 MB size limit.');
      return;
    }
    try {
      const content = await file.text();
      if (content.trim().length < 20) {
        setError('The uploaded transcript file does not contain enough text.');
        return;
      }
      setManualTranscript(content.trim());
    } catch {
      setError('Unable to read the selected transcript file.');
    } finally {
      if (transcriptFileInputRef.current) transcriptFileInputRef.current.value = '';
    }
  };

  const handleClear = () => {
    setError(null);
    if (mode === 'youtube') setYoutubeUrl('');
    if (mode === 'web') setWebUrl('');
    if (mode === 'pdf') {
      setPdfFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
    if (mode === 'text') {
      setTextTitle('');
      setTextInput('');
    }
  };

  const handleCancelAnalysis = () => {
    requestIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setAnalyzing(false);
    setAnalysisStage('');
    setAnalysisProgress('');
  };

  const runAnalysis = async (override?: {
    manualTranscript?: string;
    targetLanguage?: SupportedLanguage;
    overrideUrl?: string;
    overrideTitle?: string;
    forceRefresh?: boolean;
  }) => {
    if (analyzing && !override?.targetLanguage) return;
    setError(null);

    const activeUrl =
      override?.overrideUrl ?? (mode === 'web' ? webUrl.trim() : youtubeUrl.trim());
    const activeManual = override?.manualTranscript?.trim();
    const targetLanguage = override?.targetLanguage ?? language;

    if (mode === 'youtube' && !activeUrl && !override?.targetLanguage) {
      setError('Please paste a YouTube chess video link to analyze.');
      return;
    }
    if (mode === 'web' && !activeUrl && !override?.targetLanguage) {
      setError('Please paste a public website URL to analyze.');
      return;
    }
    if (mode === 'pdf' && !pdfFile && !override?.targetLanguage) {
      setError('Please upload a PDF chess document to analyze.');
      return;
    }
    if (mode === 'text' && !textInput.trim() && !override?.targetLanguage) {
      setError('Please enter chess notes, transcript, or PGN notation.');
      return;
    }

    // Immediately stop previous audio and clear previous URL's analysis so stale content never leaks
    stopAllActiveVoicePlayback();
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++requestIdRef.current;
    // Prevent stuck processing forever if the upstream stream stalls
    const clientTimeout = window.setTimeout(() => {
      if (reqId === requestIdRef.current && !controller.signal.aborted) {
        controller.abort(new Error('ANALYSIS_TIMEOUT'));
      }
    }, 95_000);

    if (!override?.targetLanguage) {
      setAnalyzedDraft(null);
      setLessonFen(null);
      setSavedLessonId(undefined);
      setSaveStatus('idle');
      setSaveError(null);
      setActiveStepIdx(0);
      setShowTranscript(false);
      setManualPrompt(null);
      setLessonSync(null);
      safeSessionRemove('knightmind_active_analysis');
    }

    setAnalyzing(true);
    setAnalysisStage('extracting');
    setAnalysisProgress(
      mode === 'web'
        ? 'Extracting readable content from website URL...'
        : mode === 'pdf'
          ? 'Extracting text from PDF document...'
          : mode === 'text'
            ? 'Preparing text and detecting chess moves...'
            : 'Extracting YouTube video transcript...',
    );

    try {
      const sourceMode: AnalyzerMode =
        override?.targetLanguage && analyzedDraft?.sourceType === 'pdf'
          ? 'pdf'
          : override?.targetLanguage && analyzedDraft?.sourceType === 'text'
            ? 'text'
            : override?.targetLanguage && analyzedDraft?.sourceType === 'youtube'
              ? 'youtube'
              : override?.targetLanguage && analyzedDraft?.sourceType === 'web'
                ? 'web'
                : mode;

      let pdfBase64: string | undefined;
      if (sourceMode === 'pdf' && pdfFile && (!override?.targetLanguage || !analyzedDraft?.sourceCacheKey)) {
        pdfBase64 = await fileToBase64(pdfFile);
      }

      const sourceCacheKey =
        sourceMode === 'pdf' && override?.targetLanguage ? analyzedDraft?.sourceCacheKey : undefined;

      const draft = await apiAnalyzeContentStream(
        {
          mode: sourceMode,
          url:
            sourceMode === 'youtube' || sourceMode === 'web'
              ? override?.overrideUrl || analyzedDraft?.sourceUrl || activeUrl
              : undefined,
          manualTranscript: activeManual || undefined,
          pdfBase64,
          sourceCacheKey,
          fileName: pdfFile?.name || analyzedDraft?.title,
          text:
            sourceMode === 'text'
              ? override?.targetLanguage && analyzedDraft?.extractedText
                ? analyzedDraft.extractedText
                : textInput.trim()
              : undefined,
          title:
            override?.overrideTitle ||
            (sourceMode === 'text' && textTitle.trim() ? textTitle.trim() : undefined),
          language: targetLanguage,
          forceRefresh: override?.forceRefresh,
        },
        (evt) => {
          if (reqId === requestIdRef.current) {
            setAnalysisStage(evt.stage);
            if (evt.message) setAnalysisProgress(evt.message);
          }
        },
        controller.signal,
      );

      if (controller.signal.aborted || reqId !== requestIdRef.current) return;

      setManualPrompt(null);
      setManualTranscript('');
      setAnalyzedDraft(draft);
      setActiveStepIdx(0);
      setLessonFen(draft.initialFen);
      setShowTranscript(false);
      setLessonSync(null);
      safeSessionSet('knightmind_active_analysis', JSON.stringify(draft));

      if (!override?.targetLanguage) {
        window.setTimeout(() => {
          resultSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 60);
      }

      if (user && !override?.targetLanguage && !savingLessonRef.current) {
        void persistAnalyzedDraft(draft, targetLanguage, reqId);
      }
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      if ((err as Error)?.name === 'AbortError') {
        if (controller.signal.reason instanceof Error && controller.signal.reason.message === 'ANALYSIS_TIMEOUT') {
          setError('Analysis timed out after 95 seconds. Click Retry or try a shorter source.');
        }
        return;
      }
      const msg = err instanceof Error ? err.message : 'Unable to analyze this chess content.';
      setError(msg);
      if (err instanceof AnalysisApiError && err.canPasteManual && (activeUrl || youtubeUrl.trim())) {
        setManualPrompt({
          videoTitle: err.videoTitle,
          url: activeUrl || youtubeUrl.trim(),
        });
      }
    } finally {
      window.clearTimeout(clientTimeout);
      if (reqId === requestIdRef.current) {
        setAnalyzing(false);
        setAnalysisStage('');
        setAnalysisProgress('');
      }
    }
  };

  const persistAnalyzedDraft = async (
    draftToSave: AnalyzedLessonDraft,
    targetLang: SupportedLanguage,
    expectedReqId?: number,
  ) => {
    if (!user || savingLessonRef.current) return;
    if (draftToSave.id && savedLessonId === draftToSave.id) {
      setSaveStatus('saved');
      return;
    }
    savingLessonRef.current = true;
    setSaveStatus('saving');
    setSaveError(null);
    try {
      const newId = await saveLessonWithSteps(user.uid, {
        title: draftToSave.title,
        sourceUrl: draftToSave.sourceUrl,
        sourceType: draftToSave.sourceType,
        language: targetLang,
        category: draftToSave.category,
        difficulty: draftToSave.difficulty,
        summary: draftToSave.summary,
        extractedText: draftToSave.extractedText,
        initialFen: draftToSave.initialFen,
        keyMoves: draftToSave.keyMoves,
        concepts: draftToSave.concepts,
        takeaways: draftToSave.takeaways,
        timestamps: draftToSave.timestamps,
        steps: draftToSave.steps,
      });
      if (expectedReqId !== undefined && expectedReqId !== requestIdRef.current) return;
      setSavedLessonId(newId);
      setSaveStatus('saved');
      const withId = { ...draftToSave, id: newId };
      setAnalyzedDraft(withId);
      safeSessionSet('knightmind_active_analysis', JSON.stringify(withId));
      const list = await fetchUserLessons(user.uid);
      setRecentLessons(list.slice(0, 3));
    } catch (saveErr) {
      if (expectedReqId !== undefined && expectedReqId !== requestIdRef.current) return;
      console.error('Lesson save failed:', saveErr);
      setSaveStatus('error');
      setSaveError('Could not save this lesson to your library.');
    } finally {
      savingLessonRef.current = false;
    }
  };

  const handleLanguageSwitch = async (nextLang: SupportedLanguage) => {
    stopAllActiveVoicePlayback();
    await setLanguage(nextLang);
    if (
      analyzedDraft &&
      analyzedDraft.language !== nextLang &&
      analyzedDraft.hasTranscript &&
      (analyzedDraft.sourceType === 'youtube' ||
        analyzedDraft.sourceType === 'web' ||
        analyzedDraft.sourceType === 'text' ||
        analyzedDraft.sourceType === 'pdf')
    ) {
      await runAnalysis({
        targetLanguage: nextLang,
        overrideUrl:
          analyzedDraft.sourceType === 'youtube' || analyzedDraft.sourceType === 'web'
            ? analyzedDraft.sourceUrl
            : undefined,
        overrideTitle: analyzedDraft.title,
        manualTranscript:
          analyzedDraft.sourceType === 'youtube' && analyzedDraft.transcriptStatus === 'manual'
            ? analyzedDraft.transcript || analyzedDraft.extractedText
            : undefined,
      });
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runAnalysis();
  };

  const analyzeButtonLabel =
    mode === 'youtube'
      ? 'Analyze'
      : mode === 'web'
        ? 'Analyze URL'
        : mode === 'pdf'
          ? 'Analyze PDF'
          : 'Analyze Text';

  const activeLessonStep = analyzedDraft?.steps[activeStepIdx];
  const activeBoardFen = lessonFen || analyzedDraft?.initialFen || '';
  const hasVerifiedLessonMoves = Boolean(
    analyzedDraft?.steps.some((step) => Boolean(step.bestMoveSan)),
  );

  const selectLessonStep = (index: number, autoplay = true) => {
    if (!analyzedDraft || index < 0 || index >= analyzedDraft.steps.length) return;
    stopAllActiveVoicePlayback();
    setActiveStepIdx(index);
    setLessonFen(analyzedDraft.steps[index].fen || analyzedDraft.initialFen);
    if (autoplay) setVoiceAutoPlaySignal((signal) => signal + 1);
  };

  const handleLessonBoardMove = (move: {
    san: string;
    fen: string;
  }) => {
    setLessonFen(move.fen);
    const expectedMove = activeLessonStep?.bestMoveSan;
    if (expectedMove && move.san === expectedMove && analyzedDraft) {
      const nextIndex = activeStepIdx + 1;
      if (nextIndex < analyzedDraft.steps.length) {
        setActiveStepIdx(nextIndex);
        setVoiceAutoPlaySignal((signal) => signal + 1);
      }
    }
  };

  return (
    <div className="text-[#0B2545]">
      {/* Hero Banner: Crisp White Ground + Professional Blue Headline + Real DSLR Chess Photography */}
      <section className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-8 pb-7">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-6 space-y-5">
            <div className="inline-flex items-center gap-2.5 text-xs font-bold uppercase tracking-wider text-[#133C73]">
              <KnightMark className="w-7 h-7 shrink-0" />
              <span>
                <span className="km-brand-title text-sm font-extrabold normal-case">KnightMind</span>{' '}
                <span className="km-brand-ai text-sm font-extrabold normal-case">AI</span>{' '}
                <span className="text-[#475569]">· Chess Learning Academy</span>
              </span>
            </div>

            <h1 className="km-brand-font font-extrabold text-[#0B2545] text-3xl sm:text-5xl leading-[1.12] tracking-tight text-balance">
              Learn Chess with{' '}
              <span className="km-page-title underline decoration-[#06B6D4] decoration-4 underline-offset-6">
                AI-Powered
              </span>{' '}
              Guidance
            </h1>

            <p className="text-sm sm:text-base text-[#475569] leading-relaxed max-w-xl">
              Paste a YouTube chess lesson, upload a PDF, or enter PGN. Explore every move on an
              interactive board paired with complete voice coaching in English, Tamil, and Thanglish.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={focusAnalyzer}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#0B2545] text-white text-sm font-bold hover:bg-[#133C73] transition-colors shadow-md whitespace-nowrap"
              >
                <Play className="w-4 h-4 fill-[#D4AF37] text-[#D4AF37]" />
                <span>Analyze a Chess Video</span>
                <ArrowRight className="w-4 h-4 text-[#D4AF37]" />
              </button>

              <Link
                to="/workspace"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] text-[#0B2545] text-sm font-semibold hover:border-[#1E40AF] hover:bg-[#EFF6FF] transition-colors whitespace-nowrap"
              >
                <BookOpen className="w-4 h-4 text-[#B58927]" />
                <span>Open Interactive Workspace</span>
              </Link>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="relative aspect-[16/9] w-full rounded-2xl overflow-hidden border border-[#CBD5E1] bg-[#0B2545] shadow-xl">
              <img
                src={heroChessImg}
                alt="Handcrafted wooden Staunton chess king with subtle gold accents in sharp focus on a tournament chessboard"
                referrerPolicy="no-referrer"
                decoding="async"
                fetchPriority="high"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#0B2545]/90 via-[#0B2545]/45 to-transparent px-5 py-4 flex items-end justify-between gap-4">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#F3D27A]">
                    Interactive Chess Academy
                  </p>
                  <p className="text-sm font-display font-bold text-white">
                    Think · Learn · Master Every Position
                  </p>
                </div>
                <span className="text-xs font-mono font-semibold text-white bg-[#0B2545]/80 border border-[#D4AF37]/70 rounded-lg px-2.5 py-1 whitespace-nowrap">
                  Stockfish + Gemini
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Primary AI URL / PDF / Text Analyzer Card on First Screen */}
      <section className="max-w-[1280px] mx-auto px-4 sm:px-6 pb-8">
        <div
          ref={analyzerSectionRef}
          className="bg-[#0B2545] text-[#FFFFFF] rounded-2xl p-5 sm:p-6 shadow-xl border border-[#133C73]"
        >
          {/* Mode Tabs + Voice Language Selector */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#1D4073]">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 bg-[#071A33] border border-[#1D4073] rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setMode('youtube');
                  setError(null);
                }}
                className={`flex items-center justify-center gap-1.5 h-9 px-3 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                  mode === 'youtube'
                    ? 'bg-[#D4AF37] text-[#0B2545]'
                    : 'text-[#CBD5E1] hover:text-[#FFFFFF]'
                }`}
              >
                <Youtube className="w-4 h-4 shrink-0" />
                <span>YouTube URL</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMode('pdf');
                  setError(null);
                }}
                className={`flex items-center justify-center gap-1.5 h-9 px-3 rounded-md text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                  mode === 'pdf'
                    ? 'bg-[#D4AF37] text-[#0B2545]'
                    : 'text-[#CBD5E1] hover:text-[#FFFFFF]'
                }`}
              >
                <Upload className="w-4 h-4 shrink-0" />
                <span>PDF Upload</span>
              </button>

            </div>

            <div className="flex items-center gap-2 self-start sm:self-auto">
              <Volume2 className="w-4 h-4 text-[#D4AF37] shrink-0" />
              <label
                htmlFor="home-voice-lang"
                className="text-xs font-semibold text-[#E2E8F0] whitespace-nowrap"
              >
                Voice-Over:
              </label>
              <select
                id="home-voice-lang"
                value={language}
                onChange={(e) => void handleLanguageSwitch(e.target.value as SupportedLanguage)}
                className="h-9 px-2.5 text-xs font-semibold rounded-lg bg-[#071A33] border border-[#2B5288] text-[#F3D27A] focus:outline-none focus:border-[#D4AF37]"
              >
                {(Object.keys(VOICE_LANGUAGE_LABELS) as SupportedLanguage[]).map((lang) => (
                  <option key={lang} value={lang}>
                    {VOICE_LANGUAGE_LABELS[lang]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
            {mode === 'youtube' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="analyzer-youtube-url" className="text-xs font-semibold text-[#E2E8F0]">
                    YouTube Chess Video Link
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setYoutubeUrl(SAMPLE_YOUTUBE_URL);
                      setError(null);
                    }}
                    className="text-xs font-semibold text-[#F3D27A] hover:text-[#FFFFFF] hover:underline"
                  >
                    Try Sample Chess Video
                  </button>
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5 items-stretch">
                  <input
                    ref={youtubeInputRef}
                    id="analyzer-youtube-url"
                    type="url"
                    value={youtubeUrl}
                    onChange={(e) => setYoutubeUrl(e.target.value)}
                    placeholder={UI_COPY.youtubePlaceholder}
                    className="flex-1 h-11 px-4 text-sm bg-[#FFFFFF] border border-[#CBD5E1] rounded-lg text-[#0B2545] placeholder:text-[#64748B] focus:outline-none focus:border-[#D4AF37]"
                  />
                  <button
                    type="button"
                    onClick={() => void handlePasteLink('youtube')}
                    className="inline-flex items-center justify-center gap-1.5 h-11 px-4 text-xs font-semibold bg-[#133C73] border border-[#2B5288] text-[#FFFFFF] rounded-lg hover:border-[#D4AF37] transition-colors whitespace-nowrap shrink-0"
                  >
                    <ClipboardPaste className="w-4 h-4 text-[#D4AF37]" />
                    <span>{UI_COPY.pasteLink}</span>
                  </button>
                  <button
                    type="submit"
                    disabled={analyzing}
                    className="inline-flex items-center justify-center gap-2 h-11 px-6 text-sm font-bold rounded-lg bg-[#D4AF37] text-[#0B2545] hover:bg-[#E2C258] disabled:opacity-80 transition-colors whitespace-nowrap shrink-0"
                  >
                    {analyzing && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>{analyzeButtonLabel}</span>
                    {!analyzing && <ArrowRight className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {mode === 'web' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="analyzer-web-url" className="text-xs font-semibold text-[#E2E8F0]">
                    Website Article or Chess Guide URL
                  </label>
                  <span className="text-[11px] text-[#CBD5E1]">Public HTTP/HTTPS pages</span>
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5 items-stretch">
                  <input
                    id="analyzer-web-url"
                    type="url"
                    value={webUrl}
                    onChange={(e) => setWebUrl(e.target.value)}
                    placeholder="https://www.chess.com/terms/..."
                    className="flex-1 h-11 px-4 text-sm bg-[#FFFFFF] border border-[#CBD5E1] rounded-lg text-[#0B2545] placeholder:text-[#64748B] focus:outline-none focus:border-[#D4AF37]"
                  />
                  <button
                    type="button"
                    onClick={() => void handlePasteLink('web')}
                    className="inline-flex items-center justify-center gap-1.5 h-11 px-4 text-xs font-semibold bg-[#133C73] border border-[#2B5288] text-[#FFFFFF] rounded-lg hover:border-[#D4AF37] transition-colors whitespace-nowrap shrink-0"
                  >
                    <ClipboardPaste className="w-4 h-4 text-[#D4AF37]" />
                    <span>{UI_COPY.pasteLink}</span>
                  </button>
                  <button
                    type="submit"
                    disabled={analyzing}
                    className="inline-flex items-center justify-center gap-2 h-11 px-6 text-sm font-bold rounded-lg bg-[#D4AF37] text-[#0B2545] hover:bg-[#E2C258] disabled:opacity-80 transition-colors whitespace-nowrap shrink-0"
                  >
                    {analyzing && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>{analyzeButtonLabel}</span>
                    {!analyzing && <ArrowRight className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {mode === 'pdf' && (
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handlePdfSelect(e.dataTransfer.files?.[0]);
                }}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
                }}
                className="cursor-pointer rounded-lg border-2 border-dashed border-[#2B5288] bg-[#071A33] hover:border-[#D4AF37] p-5 text-center transition-colors"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={(e) => handlePdfSelect(e.target.files?.[0])}
                  className="hidden"
                />
                <Upload className="w-5 h-5 text-[#D4AF37] mx-auto mb-1.5" />
                {pdfFile ? (
                  <p className="text-sm font-semibold text-[#FFFFFF]">
                    {pdfFile.name}{' '}
                    <span className="text-xs font-normal text-[#CBD5E1] tabular-nums">
                      ({(pdfFile.size / 1024).toFixed(1)} KB)
                    </span>
                  </p>
                ) : (
                  <p className="text-sm font-medium text-[#E2E8F0]">
                    Click or drop a PDF chess document (max 10 MB)
                  </p>
                )}
              </div>
            )}

            {mode === 'text' && (
              <div className="space-y-2.5">
                <input
                  id="analyzer-text-title"
                  type="text"
                  value={textTitle}
                  onChange={(e) => setTextTitle(e.target.value)}
                  placeholder="Lesson Title (Optional)"
                  className="w-full h-10 px-3.5 text-sm bg-[#FFFFFF] border border-[#CBD5E1] rounded-lg text-[#0B2545] placeholder:text-[#64748B] focus:outline-none focus:border-[#D4AF37]"
                />
                <textarea
                  id="analyzer-text-body"
                  rows={3}
                  value={textInput}
                  onChange={(e) => setTextInput(e.target.value)}
                  placeholder="Paste chess notes, lecture transcript, or PGN (e.g., 1. e4 e5 2. Nf3 Nc6 3. Bb5 a6...)"
                  className="w-full px-3.5 py-2.5 text-sm bg-[#FFFFFF] border border-[#CBD5E1] rounded-lg text-[#0B2545] placeholder:text-[#64748B] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
            )}

            {analyzing && (
              <div className="p-3.5 rounded-lg bg-[#071A33] border border-[#2B5288] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#E2E8F0]">
                  <div className="flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D4AF37] shrink-0" />
                    <span>{analysisProgress || 'Processing content...'}</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCancelAnalysis}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-[#2B5288] bg-[#133C73] text-[#F3D27A] hover:border-[#D4AF37]"
                  >
                    <X className="w-3 h-3" />
                    <span>Cancel</span>
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[11px] font-semibold">
                  {[
                    { id: 'extracting', label: '1. Extracting' },
                    { id: 'analyzing', label: '2. Analyzing' },
                    { id: 'structuring', label: '3. Generating Explanation' },
                    { id: 'complete', label: '4. Preparing Voice' },
                  ].map((step) => {
                    const order = ['extracting', 'cache_hit', 'analyzing', 'structuring', 'complete'];
                    const currIdx = order.indexOf(analysisStage || 'extracting');
                    const stepIdx = order.indexOf(step.id);
                    const done = currIdx > stepIdx || analysisStage === 'cache_hit';
                    const active = step.id === analysisStage || (step.id === 'extracting' && !analysisStage);
                    return (
                      <div
                        key={step.id}
                        className={`px-2 py-1 rounded text-center border ${
                          active
                            ? 'bg-[#D4AF37]/20 border-[#D4AF37] text-[#F3D27A]'
                            : done
                              ? 'bg-[#103229]/60 border-[#34D399]/50 text-[#9CE8CE]'
                              : 'bg-[#0B2545] border-[#1D4073] text-[#94A3B8]'
                        }`}
                      >
                        {step.label}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {error && (
              <div className="p-3 rounded-lg bg-[#7F1D1D]/80 border border-[#FCA5A5] space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs text-[#FEE2E2]">{error}</p>
                  <button
                    type="button"
                    onClick={() => void runAnalysis({ forceRefresh: true })}
                    className="px-3 py-1.5 text-xs font-semibold bg-[#FFFFFF] text-[#7F1D1D] rounded hover:bg-[#FEE2E2] shrink-0"
                  >
                    Retry
                  </button>
                </div>

                {manualPrompt && (
                  <div className="pt-2 border-t border-[#FCA5A5]/40 space-y-2">
                    <label
                      htmlFor="manual-transcript-input"
                      className="block text-xs font-semibold text-[#FEE2E2]"
                    >
                      Paste the actual video transcript below
                      {manualPrompt.videoTitle ? ` for "${manualPrompt.videoTitle}"` : ''}:
                    </label>
                    <textarea
                      id="manual-transcript-input"
                      rows={4}
                      value={manualTranscript}
                      onChange={(e) => setManualTranscript(e.target.value)}
                      placeholder="Paste copied captions or transcript text (timestamps like 00:15 are supported)..."
                      className="w-full px-3 py-2 text-xs bg-[#FFFFFF] border border-[#CBD5E1] rounded-lg text-[#0B2545] placeholder:text-[#64748B] focus:outline-none focus:border-[#D4AF37]"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={analyzing || manualTranscript.trim().length < 20}
                        onClick={() =>
                          void runAnalysis({
                            overrideUrl: manualPrompt.url,
                            overrideTitle: manualPrompt.videoTitle,
                            manualTranscript: manualTranscript.trim(),
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold rounded-lg bg-[#D4AF37] text-[#0B2545] hover:bg-[#E2C258] disabled:opacity-50"
                      >
                        <span>Analyze Pasted Transcript</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>

                      <input
                        ref={transcriptFileInputRef}
                        type="file"
                        accept=".txt,.srt,.vtt,text/plain"
                        onChange={(e) => void handleTranscriptFileSelect(e.target.files?.[0])}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => transcriptFileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#FCA5A5]/60 bg-[#071A33]/70 text-[#FEE2E2] hover:border-[#D4AF37]"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Upload Transcript (.txt/.srt/.vtt)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMode('pdf');
                          setError(null);
                          setManualPrompt(null);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#FCA5A5]/60 bg-[#071A33]/70 text-[#FEE2E2] hover:border-[#D4AF37]"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>Upload PDF</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMode('text');
                          setError(null);
                          setManualPrompt(null);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#FCA5A5]/60 bg-[#071A33]/70 text-[#FEE2E2] hover:border-[#D4AF37]"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>Submit PGN / Notes</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
              <div className="flex items-center gap-3 text-xs text-[#CBD5E1]">
                <button
                  type="button"
                  onClick={handleClear}
                  disabled={analyzing}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium rounded-lg border border-[#2B5288] bg-[#133C73] text-[#E2E8F0] hover:border-[#D4AF37] hover:text-[#FFFFFF] disabled:opacity-40 transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
                <span className="hidden sm:inline text-[#CBD5E1]">
                  {language === 'ta'
                    ? 'Tamil'
                    : language === 'thanglish'
                      ? 'Thanglish'
                      : 'English'}{' '}
                  written lesson · {VOICE_LANGUAGE_LABELS[language]} ordered audio narration
                </span>
              </div>

              {mode !== 'youtube' && mode !== 'web' && (
                <button
                  type="submit"
                  disabled={analyzing}
                  className="inline-flex items-center justify-center gap-2 h-10 px-5 text-sm font-bold rounded-lg bg-[#D4AF37] text-[#0B2545] hover:bg-[#E2C258] disabled:opacity-80 transition-colors whitespace-nowrap shrink-0"
                >
                  {analyzing && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{analyzeButtonLabel}</span>
                  {!analyzing && <ArrowRight className="w-4 h-4" />}
                </button>
              )}
            </div>
          </form>

          {recentLessons.length > 0 && (
            <div className="mt-4 pt-3.5 border-t border-[#1D4073]">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-[#E2E8F0]">Recent Lessons</span>
                <Link
                  to="/dashboard"
                  className="text-xs font-semibold text-[#F3D27A] hover:underline inline-flex items-center gap-1"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Library</span>
                </Link>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {recentLessons.map((lesson) => (
                  <Link
                    key={lesson.id}
                    to={`/workspace?lessonId=${encodeURIComponent(lesson.id)}`}
                    className="px-3 py-2 rounded-lg bg-[#071A33] border border-[#1D4073] hover:border-[#D4AF37] transition-colors"
                  >
                    <p className="text-xs font-semibold text-[#FFFFFF] truncate">{lesson.title}</p>
                    <p className="text-[11px] text-[#CBD5E1] capitalize">
                      {lesson.sourceType} · {lesson.progressPercent}%
                    </p>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Analyzed Lesson Result Card on White Canvas with Ordered Voice-Over */}
      {analyzedDraft && (
        <section
          ref={resultSectionRef}
          className="max-w-[1280px] mx-auto px-4 sm:px-6 pb-8"
        >
          <div className="bg-[#FFFFFF] text-[#0B2545] rounded-2xl p-5 sm:p-7 shadow-lg border border-[#CBD5E1] space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#E2E8F0]">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#475569] mb-1">
                  <span className="font-bold text-[#1E40AF] capitalize">
                    {analyzedDraft.sourceType} Lesson
                  </span>
                  {analyzedDraft.transcriptStatus && (
                    <>
                      <span aria-hidden="true">·</span>
                    <span className="font-semibold text-[#133C73]">
                      {analyzedDraft.sourceType === 'web'
                        ? 'Webpage Extracted'
                        : analyzedDraft.transcriptStatus === 'gemini_video'
                          ? 'Gemini Video Analysis'
                          : analyzedDraft.transcriptStatus === 'manual'
                            ? 'Manual Transcript'
                            : 'Captions Extracted'}
                    </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="capitalize">{analyzedDraft.difficulty}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{analyzedDraft.steps.length} key steps</span>
                  {analyzedDraft.timingMs && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums font-semibold text-[#B58927]">
                        {analyzedDraft.cached
                          ? 'Cached'
                          : `${(analyzedDraft.timingMs.totalMs / 1000).toFixed(2)}s`}
                      </span>
                    </>
                  )}
                </div>
                <h2 className="font-display text-xl sm:text-2xl font-bold text-[#0B2545] truncate">
                  {analyzedDraft.title}
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                {user && saveStatus === 'saving' && (
                  <span className="text-[11px] font-medium text-[#475569] inline-flex items-center gap-1">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Savingâ€¦
                  </span>
                )}
                {user && saveStatus === 'saved' && (
                  <span className="text-[11px] font-semibold text-[#065F46]">Saved to Library</span>
                )}
                {user && saveStatus === 'error' && (
                  <button
                    type="button"
                    onClick={() => void persistAnalyzedDraft(analyzedDraft, analyzedDraft.language || language)}
                    title={saveError || 'Retry saving lesson'}
                    className="px-2.5 py-1.5 text-[11px] font-semibold text-[#991B1B] bg-[#FEF2F2] border border-[#FCA5A5] rounded-lg hover:border-[#991B1B]"
                  >
                    Retry Save
                  </button>
                )}
                <Link
                  to={
                    savedLessonId
                      ? `/workspace?lessonId=${encodeURIComponent(savedLessonId)}`
                      : '/workspace'
                  }
                  className="inline-flex items-center gap-2 px-4 py-2 bg-[#0B2545] text-white text-xs font-bold rounded-lg hover:bg-[#133C73] transition-colors whitespace-nowrap"
                >
                  <span>Open in Workspace</span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#D4AF37]" />
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    stopAllActiveVoicePlayback();
                    safeSessionRemove('knightmind_active_analysis');
                    setAnalyzedDraft(null);
                    setSavedLessonId(undefined);
                    setSaveStatus('idle');
                    setSaveError(null);
                    setLessonSync(null);
                  }}
                  className="px-3 py-2 text-xs font-medium text-[#475569] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg hover:border-[#0B2545]"
                >
                  Close
                </button>
              </div>
            </div>

            <p className="mb-5 max-w-4xl text-sm sm:text-base leading-relaxed text-[#1E293B]">
              {analyzedDraft.summary}
            </p>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start lg:items-stretch h-auto lg:h-[min(650px,calc(100dvh-310px))] min-h-0 max-h-[calc(100dvh-180px)] overflow-y-auto lg:overflow-hidden">
              <div className="lg:col-span-5 min-h-0 lg:overflow-y-auto pr-1 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#133C73]">
                    Interactive Board
                  </h3>
                  <span className="text-[11px] font-semibold text-[#64748B]">
                    {activeLessonStep?.bestMoveSan
                      ? `Source move: ${activeLessonStep.bestMoveSan}`
                      : hasVerifiedLessonMoves
                        ? 'Position for discussion · no move assigned to this step'
                        : 'Illustrative starting position · no verified source moves'}
                  </span>
                </div>

                <ChessBoardWidget
                  fen={activeBoardFen}
                  interactive
                  onMove={handleLessonBoardMove}
                  maxWidthClass="max-w-[min(100%,390px)] mx-auto"
                />

                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={activeStepIdx <= 0}
                    onClick={() => selectLessonStep(activeStepIdx - 1)}
                    className="px-2 py-2 text-xs font-semibold rounded-lg border border-[#CBD5E1] disabled:opacity-40 hover:border-[#1E40AF]"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      stopAllActiveVoicePlayback();
                      setActiveStepIdx(0);
                      setLessonFen(analyzedDraft.steps[0]?.fen || analyzedDraft.initialFen);
                      setVoiceAutoPlaySignal((signal) => signal + 1);
                    }}
                    className="px-2 py-2 text-xs font-semibold rounded-lg border border-[#CBD5E1] hover:border-[#1E40AF]"
                  >
                    Restart
                  </button>
                  <button
                    type="button"
                    disabled={activeStepIdx >= analyzedDraft.steps.length - 1}
                    onClick={() => selectLessonStep(activeStepIdx + 1)}
                    className="px-2 py-2 text-xs font-semibold rounded-lg border border-[#CBD5E1] disabled:opacity-40 hover:border-[#1E40AF]"
                  >
                    Next
                  </button>
                </div>

                {analyzedDraft.mainConcept && (
                  <div className="p-3 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] space-y-1">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#133C73]">Main Concept</h3>
                    <p className="text-xs text-[#0B2545] leading-relaxed">{analyzedDraft.mainConcept}</p>
                  </div>
                )}
                {analyzedDraft.concepts.length > 0 && (
                  <div className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-1.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#133C73]">Chess Principles</h3>
                    <ul className="space-y-1 text-xs text-[#334155]">
                      {analyzedDraft.concepts.slice(0, 5).map((concept, idx) => (
                        <li key={`${idx}-${concept}`} className="flex gap-2">
                          <span className="font-mono font-bold text-[#B58927]">0{idx + 1}.</span>
                          <span>{concept}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <div className="lg:col-span-7 min-h-0 lg:overflow-y-auto pr-1 space-y-4">
                {activeLessonStep ? (
                  <article className="p-4 sm:p-5 rounded-xl bg-[#EFF6FF] border-2 border-[#D4AF37] space-y-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[#64748B]">
                      <span className="font-bold text-[#133C73]">
                        Step {activeLessonStep.stepNumber ?? activeStepIdx + 1} of {analyzedDraft.steps.length}
                      </span>
                      {activeLessonStep.timestamp && <span>· {activeLessonStep.timestamp}</span>}
                      {activeLessonStep.bestMoveSan && (
                        <span className="font-bold text-[#9A7415]">Try {activeLessonStep.bestMoveSan}</span>
                      )}
                    </div>
                    <h3 className="font-display text-lg sm:text-xl font-bold text-[#0B2545]">
                      {activeLessonStep.title}
                    </h3>
                    <SyncedExplanationText
                      text={activeLessonStep.explanation}
                      active={lessonSync?.activeStepIndex === activeStepIdx && (lessonSync.playing || lessonSync.paused)}
                      activeSentenceIndex={lessonSync?.activeStepIndex === activeStepIdx ? lessonSync.sentenceIndex : -1}
                      completed={Boolean(lessonSync?.completedStepIndices.includes(activeStepIdx))}
                      className="text-sm leading-relaxed"
                    />
                    {activeLessonStep.bestMoveSan ? (
                      <p className="text-xs font-semibold text-[#133C73]">
                        Play {activeLessonStep.bestMoveSan} on the board to continue. Other legal moves stay in free play.
                      </p>
                    ) : (
                      <p className="text-xs text-[#64748B]">
                        {hasVerifiedLessonMoves
                          ? 'This section has no verified move to play. The current board position is for discussion.'
                          : 'No verified move sequence was found in the source. The board shows an illustrative starting position.'}
                      </p>
                    )}
                  </article>
                ) : (
                  <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-sm text-[#475569]">
                    No structured lesson steps were returned for this source.
                  </div>
                )}

                <VoicePlayer
                  segments={[
                    {
                      title: activeLessonStep?.title || 'Lesson Summary',
                      text: activeLessonStep?.explanation || analyzedDraft.summary,
                      stepIndex: activeStepIdx,
                      stepId: activeLessonStep?.stepId || `step-${activeStepIdx + 1}`,
                    },
                  ]}
                  analysisId={analyzedDraft.analysisId}
                  alreadyLocalized={analyzedDraft.language === language}
                  language={language}
                  onLanguageChange={(lang) => void handleLanguageSwitch(lang)}
                  voice={voiceName}
                  onVoiceChange={setVoiceName}
                  onSyncStateChange={setLessonSync}
                  autoPlaySignal={voiceAutoPlaySignal}
                  showVoiceSelect
                  label="Play step narration"
                />

                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    disabled={activeStepIdx <= 0}
                    onClick={() => selectLessonStep(activeStepIdx - 1)}
                    className="px-3 py-2 text-xs font-semibold rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] disabled:opacity-40"
                  >
                    Previous step
                  </button>
                  <span className="text-[11px] text-[#64748B]">Voice follows the selected step</span>
                  <button
                    type="button"
                    disabled={activeStepIdx >= analyzedDraft.steps.length - 1}
                    onClick={() => selectLessonStep(activeStepIdx + 1)}
                    className="px-3 py-2 text-xs font-semibold rounded-lg bg-[#0B2545] text-white disabled:opacity-40"
                  >
                    Next step
                  </button>
                </div>

                <details className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                  <summary className="cursor-pointer text-xs font-bold text-[#133C73]">Lesson notes and source</summary>
                  <div className="mt-3 space-y-3 text-xs text-[#334155]">
                    {analyzedDraft.keyMoves.length > 0 && (
                      <p><strong>Source moves:</strong> <span className="font-mono">{analyzedDraft.keyMoves.join(' · ')}</span></p>
                    )}
                    {analyzedDraft.advantagesDisadvantages && <p><strong>Strategic balance:</strong> {analyzedDraft.advantagesDisadvantages}</p>}
                    {analyzedDraft.tacticalIdeas?.length ? <p><strong>Tactical ideas:</strong> {analyzedDraft.tacticalIdeas.join(' · ')}</p> : null}
                    {analyzedDraft.mistakesToAvoid?.length ? <p><strong>Mistakes to avoid:</strong> {analyzedDraft.mistakesToAvoid.join(' · ')}</p> : null}
                    {analyzedDraft.takeaways.length > 0 && (
                      <div>
                        <strong>Key takeaways</strong>
                        <ul className="mt-1 list-disc pl-5">{analyzedDraft.takeaways.map((takeaway, idx) => <li key={`${idx}-${takeaway}`}>{takeaway}</li>)}</ul>
                      </div>
                    )}
                    {analyzedDraft.extractedText && (
                      <div>
                        <button type="button" onClick={() => setShowTranscript((visible) => !visible)} className="font-semibold text-[#133C73] hover:underline">
                          {showTranscript ? 'Hide source text' : 'View source text'}
                        </button>
                        {showTranscript && <div className="mt-2 max-h-44 overflow-y-auto p-3 rounded-lg bg-white border border-[#CBD5E1] whitespace-pre-wrap leading-relaxed">{analyzedDraft.extractedText}</div>}
                      </div>
                    )}
                  </div>
                </details>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* 5-Card Platform Capabilities Strip (Strict Blue + White + Gold) */}
      <section className="max-w-[1280px] mx-auto px-4 sm:px-6 pb-8">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
          {[
            {
              title: 'URL Analysis',
              desc: 'Learn from any chess YouTube link, PDF, or PGN.',
              icon: Youtube,
              onClick: focusAnalyzer,
            },
            {
              title: 'AI Voice Coach',
              desc: 'Ordered narration in English, Tamil & Thanglish.',
              icon: Mic,
              to: '/workspace',
            },
            {
              title: 'Interactive Board',
              desc: 'Explore every move with Stockfish evaluations.',
              icon: Grid2x2,
              to: '/workspace',
            },
            {
              title: 'Play & Practice',
              desc: 'Challenge Stockfish levels or play locally.',
              icon: Swords,
              to: '/play',
            },
            {
              title: 'Track Progress',
              desc: 'Monitor ELO growth and post-game accuracy.',
              icon: Trophy,
              to: '/performance',
            },
          ].map((item) => {
            const Icon = item.icon;
            const inner = (
              <div className="flex items-start gap-3">
                <span className="w-10 h-10 rounded-xl bg-[#0B2545] border border-[#D4AF37]/60 text-[#D4AF37] flex items-center justify-center shrink-0">
                  <Icon className="w-5 h-5" />
                </span>
                <div className="min-w-0">
                  <h3 className="font-display text-sm font-bold text-[#0B2545] leading-snug">
                    {item.title}
                  </h3>
                  <p className="text-xs text-[#475569] mt-1 leading-relaxed">{item.desc}</p>
                </div>
              </div>
            );

            if (item.to) {
              return (
                <Link
                  key={item.title}
                  to={item.to}
                  className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-4 hover:border-[#1E40AF] hover:bg-[#EFF6FF] transition-colors block"
                >
                  {inner}
                </Link>
              );
            }

            return (
              <button
                key={item.title}
                type="button"
                onClick={item.onClick}
                className="text-left bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-4 hover:border-[#1E40AF] hover:bg-[#EFF6FF] transition-colors w-full"
              >
                {inner}
              </button>
            );
          })}
        </div>
      </section>

      {/* Authentic Chess Academy Photography Gallery + 5-Step Journey */}
      <section className="max-w-[1280px] mx-auto px-4 sm:px-6 pb-12 space-y-8">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <Link
            to="/workspace"
            className="group rounded-2xl border border-[#CBD5E1] bg-white overflow-hidden shadow-sm hover:border-[#D4AF37] transition-colors"
          >
            <div className="aspect-[4/3] bg-[#0B2545] overflow-hidden">
              <img
                src={openingStudyImg}
                alt="Close-up photograph of wooden Staunton chess opening pieces on a walnut and maple tournament board"
                referrerPolicy="no-referrer"
                loading="lazy"
                decoding="async"
                className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
              />
            </div>
            <div className="p-4">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#1E40AF]">
                Interactive Study
              </p>
              <h3 className="font-display text-base font-bold text-[#0B2545] mt-0.5">
                Opening Principles &amp; Step Voice Sync
              </h3>
              <p className="text-xs text-[#475569] mt-1 leading-relaxed">
                Follow every key move step-by-step on the board while hearing full strategic explanations.
              </p>
            </div>
          </Link>

          <Link
            to="/play"
            className="group rounded-2xl border border-[#CBD5E1] bg-white overflow-hidden shadow-sm hover:border-[#D4AF37] transition-colors"
          >
            <div className="aspect-[4/3] bg-[#0B2545] overflow-hidden">
              <img
                src={tournamentClockImg}
                alt="Editorial photograph of a classic wooden tournament chessboard alongside an analog chess clock"
                referrerPolicy="no-referrer"
                loading="lazy"
                decoding="async"
                className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
              />
            </div>
            <div className="p-4">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#1E40AF]">
                Play &amp; Practice
              </p>
              <h3 className="font-display text-base font-bold text-[#0B2545] mt-0.5">
                Calibrated Stockfish &amp; Friend Games
              </h3>
              <p className="text-xs text-[#475569] mt-1 leading-relaxed">
                Play matches at your skill level and get automatic spoken feedback after each move.
              </p>
            </div>
          </Link>

          <Link
            to="/tutor"
            className="group rounded-2xl border border-[#CBD5E1] bg-white overflow-hidden shadow-sm hover:border-[#D4AF37] transition-colors"
          >
            <div className="aspect-[4/3] bg-[#0B2545] overflow-hidden">
              <img
                src={coachingTableImg}
                alt="Sunlit chess coaching study table with Staunton wooden pieces and an open notation notebook"
                referrerPolicy="no-referrer"
                loading="lazy"
                decoding="async"
                className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
              />
            </div>
            <div className="p-4">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#1E40AF]">
                Personal AI Coach
              </p>
              <h3 className="font-display text-base font-bold text-[#0B2545] mt-0.5">
                Position &amp; PGN Coaching Thread
              </h3>
              <p className="text-xs text-[#475569] mt-1 leading-relaxed">
                Load any FEN or PGN game to inspect concrete lines, mistakes, and winning ideas.
              </p>
            </div>
          </Link>
        </div>

        {/* How It Works */}
        <div className="rounded-2xl border border-[#CBD5E1] bg-[#F8FAFC] p-6 sm:p-7">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-9 space-y-5">
              <div className="flex items-center gap-4">
                <h2 className="km-brand-font text-xl sm:text-2xl font-extrabold text-[#0B2545] whitespace-nowrap">
                  How <span className="km-brand-title">KnightMind</span>{' '}
                  <span className="km-brand-ai">AI</span>{' '}
                  <span className="text-[#0284C7]">Works</span>
                </h2>
                <div className="h-px flex-1 bg-gradient-to-r from-[#D4AF37] to-transparent" />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 items-start">
                {[
                  { num: '1. Enter URL', desc: 'Paste a YouTube, PDF, or PGN', icon: Link2 },
                  { num: '2. Analyze', desc: 'AI extracts moves & principles', icon: Search },
                  { num: '3. Learn', desc: 'Step through board positions', icon: Lightbulb },
                  { num: '4. Listen', desc: 'Play full ordered voice coach', icon: Volume2 },
                  { num: '5. Improve', desc: 'Practice & track accuracy', icon: TrendingUp },
                ].map((step, i) => {
                  const Icon = step.icon;
                  return (
                    <div key={step.num} className="relative flex flex-col items-center text-center">
                      <div className="w-12 h-12 rounded-full bg-[#0B2545] border-2 border-[#D4AF37] flex items-center justify-center text-[#FFFFFF] mb-2.5 shadow-sm">
                        <Icon className="w-5 h-5 text-[#D4AF37]" />
                      </div>
                      {i < 4 && (
                        <ArrowRight
                          className="hidden sm:block w-4 h-4 text-[#B58927] absolute -right-2.5 top-4"
                          aria-hidden="true"
                        />
                      )}
                      <h3 className="text-xs sm:text-sm font-bold text-[#0B2545]">{step.num}</h3>
                      <p className="text-[11px] text-[#475569] mt-1 leading-snug max-w-[140px]">
                        {step.desc}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-3">
              <Link
                to="/tutor"
                className="block rounded-2xl border border-[#0B2545] bg-[#0B2545] p-6 text-center hover:border-[#D4AF37] transition-colors shadow-lg"
              >
                <BarChart3 className="w-7 h-7 text-[#D4AF37] mx-auto mb-2.5" />
                <p className="font-display text-lg font-bold text-[#F3D27A] leading-snug">
                  Your Journey to Chess Mastery Starts Here
                </p>
                <span className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-[#FFFFFF]">
                  <span>Open AI Tutor</span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#D4AF37]" />
                </span>
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
