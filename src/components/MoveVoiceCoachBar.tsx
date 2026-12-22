import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Pause, Play, RotateCcw, Sparkles, Square, Volume2, VolumeX } from 'lucide-react';
import { apiExplainMove } from '../lib/api';
import { VOICE_LANGUAGE_LABELS } from '../lib/i18n';
import {
  type BrowserSpeechSession,
  buildInstantMoveCommentary,
  claimGlobalVoicePlayback,
  fetchGeminiAudioShared,
  getCachedGeminiAudio,
  releaseGlobalVoicePlayback,
  startBrowserSpeechSession,
  TTS_VOICES,
} from '../lib/voicePlayback';
import type { MoveExplainResult, SupportedLanguage, TtsVoiceName } from '../types/chess';

export interface MoveTriggerPayload {
  fenBefore: string;
  fenAfter: string;
  from: string;
  to: string;
  promotion?: string;
  moveSan?: string;
  actorLabel?: string;
  lessonStepBestMoveSan?: string;
  lessonStepExplanation?: string;
}

interface MoveVoiceCoachBarProps {
  language: SupportedLanguage;
  onLanguageChange?: (lang: SupportedLanguage) => void;
  latestMoveTrigger: MoveTriggerPayload | null;
  compact?: boolean;
}

type CoachStage =
  | 'idle'
  | 'evaluating'
  | 'playing'
  | 'paused'
  | 'audio_ready'
  | 'audio_unavailable';

function withTimeoutSignal(parentSignal: AbortSignal, timeoutMs: number): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(new Error('REQUEST_TIMEOUT')), timeoutMs);
  const onParentAbort = () => controller.abort(parentSignal.reason);
  if (parentSignal.aborted) {
    controller.abort(parentSignal.reason);
  } else {
    parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      window.clearTimeout(timer);
      parentSignal.removeEventListener('abort', onParentAbort);
    },
  };
}

export function MoveVoiceCoachBar({
  language,
  onLanguageChange,
  latestMoveTrigger,
  compact = false,
}: MoveVoiceCoachBarProps) {
  const [autoVoice, setAutoVoice] = useState(true);
  const [voice, setVoice] = useState<TtsVoiceName>('Kore');
  const [loading, setLoading] = useState(false);
  const [stage, setStage] = useState<CoachStage>('idle');
  const [audioSource, setAudioSource] = useState<'gemini' | 'browser' | null>(null);
  const [geminiState, setGeminiState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [playing, setPlaying] = useState(false);
  const [paused, setPaused] = useState(false);
  const [instantText, setInstantText] = useState<string>('');
  const [result, setResult] = useState<MoveExplainResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const speechRef = useRef<BrowserSpeechSession | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef<number>(0);
  const completedKeyRef = useRef<string>('');
  const ownerIdRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const autoVoiceRef = useRef<boolean>(autoVoice);
  autoVoiceRef.current = autoVoice;

  const activeText = result?.explanation?.trim() || instantText;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const stopAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    if (speechRef.current) {
      speechRef.current.stop();
      speechRef.current = null;
    }
    releaseGlobalVoicePlayback(ownerIdRef.current);
    if (mountedRef.current) {
      setPlaying(false);
      setPaused(false);
      setStage((prev) => (prev === 'playing' || prev === 'paused' ? 'idle' : prev));
    }
  }, []);

  const startBrowserSpeechNow = useCallback(
    (text: string, seqId: number) => {
      if (!text.trim() || seqId !== requestSeqRef.current) return;
      stopAudio();
      ownerIdRef.current = claimGlobalVoicePlayback(stopAudio);
      const session = startBrowserSpeechSession({
        text,
        language,
        onEnd: () => {
          if (seqId !== requestSeqRef.current) return;
          speechRef.current = null;
          setPlaying(false);
          setPaused(false);
          setStage('idle');
          releaseGlobalVoicePlayback(ownerIdRef.current);
        },
      });
      if (session) {
        speechRef.current = session;
        setAudioSource('browser');
        setPlaying(true);
        setPaused(false);
        setStage('playing');
      } else {
        setVoiceError('Browser speech synthesis is unavailable in this browser.');
        setStage('audio_unavailable');
      }
    },
    [language, stopAudio],
  );

  const startGeminiObjectUrlNow = useCallback(
    (objectUrl: string, seqId: number, fallbackText: string) => {
      if (seqId !== requestSeqRef.current) return;
      stopAudio();
      ownerIdRef.current = claimGlobalVoicePlayback(stopAudio);
      const audio = new Audio(objectUrl);
      audioRef.current = audio;
      audio.onended = () => {
        if (seqId !== requestSeqRef.current) return;
        setPlaying(false);
        setPaused(false);
        setStage('audio_ready');
        releaseGlobalVoicePlayback(ownerIdRef.current);
      };
      audio.onerror = () => {
        if (seqId !== requestSeqRef.current) return;
        audioRef.current = null;
        setGeminiState('error');
        setVoiceError('AI audio could not play in this browser. Playing Browser Voice.');
        startBrowserSpeechNow(fallbackText, seqId);
      };
      setAudioSource('gemini');
      setVoiceError(null);
      setPlaying(true);
      setPaused(false);
      setStage('playing');
      void audio.play().catch(() => {
        if (seqId !== requestSeqRef.current) return;
        audioRef.current = null;
        setVoiceError('Autoplay blocked by browser. Using Browser Voice fallback.');
        startBrowserSpeechNow(fallbackText, seqId);
      });
    },
    [stopAudio, startBrowserSpeechNow],
  );

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      stopAudio();
    };
  }, [stopAudio]);

  useEffect(() => {
    if (!latestMoveTrigger) {
      abortRef.current?.abort();
      requestSeqRef.current += 1;
      completedKeyRef.current = '';
      stopAudio();
      setAudioSource(null);
      setGeminiState('idle');
      setInstantText('');
      setResult(null);
      setError(null);
      setVoiceError(null);
      setLoading(false);
      setStage('idle');
      return;
    }
    if (!latestMoveTrigger.fenBefore || latestMoveTrigger.fenBefore === latestMoveTrigger.fenAfter) {
      return;
    }

    const key = `${latestMoveTrigger.fenBefore}|${latestMoveTrigger.fenAfter}|${latestMoveTrigger.from}${latestMoveTrigger.to}${latestMoveTrigger.promotion || ''}|${language}|${voice}`;
    if (completedKeyRef.current === key) return;
    completedKeyRef.current = key;

    // 1) Immediately cancel any obsolete move evaluation or audio
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seqId = ++requestSeqRef.current;

    stopAudio();
    setAudioSource(null);
    setError(null);
    setVoiceError(null);
    setResult(null);
    setGeminiState('idle');

    // 2) Compute accurate local move description synchronously (0ms!)
    const immediateCommentary =
      buildInstantMoveCommentary(
        {
          fenBefore: latestMoveTrigger.fenBefore,
          from: latestMoveTrigger.from,
          to: latestMoveTrigger.to,
          promotion: latestMoveTrigger.promotion,
          actorLabel: latestMoveTrigger.actorLabel,
        },
        language,
      ) ||
      `${latestMoveTrigger.actorLabel || 'Player'} played ${latestMoveTrigger.moveSan || `${latestMoveTrigger.from} to ${latestMoveTrigger.to}`}.`;

    setInstantText(immediateCommentary);
    setLoading(true);
    setStage('evaluating');

    // 3) If Auto Voice is ON, speak IMMEDIATELY without waiting for Stockfish or Gemini!
    if (autoVoiceRef.current) {
      const cachedInstant = getCachedGeminiAudio(immediateCommentary, language, voice);
      if (cachedInstant) {
        setGeminiState('ready');
        startGeminiObjectUrlNow(cachedInstant.objectUrl, seqId, immediateCommentary);
      } else {
        startBrowserSpeechNow(immediateCommentary, seqId);
      }
    }

    // 4) Fetch full Stockfish + Gemini coaching explanation in background (never blocks board!)
    void (async () => {
      let explain: MoveExplainResult;
      try {
        const evalReq = withTimeoutSignal(controller.signal, 25000);
        try {
          explain = await apiExplainMove(
            {
              ...latestMoveTrigger,
              language,
              voice,
              includeAudio: false,
            },
            evalReq.signal,
          );
        } finally {
          evalReq.cleanup();
        }
        if (controller.signal.aborted || seqId !== requestSeqRef.current) return;
        setResult(explain);
        setLoading(false);
        setStage((prev) => (prev === 'evaluating' ? 'idle' : prev));
      } catch (err) {
        if (seqId !== requestSeqRef.current) return;
        setLoading(false);
        if (controller.signal.aborted) {
          setStage((prev) => (prev === 'evaluating' ? 'idle' : prev));
          return;
        }
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to evaluate move with Stockfish right now.',
        );
        setStage((prev) => (prev === 'evaluating' ? 'idle' : prev));
        return;
      }

      if (!explain.explanation.trim()) return;

      // 5) Check or warm shared Gemini TTS cache for the deeper Stockfish explanation
      const alreadyCached = getCachedGeminiAudio(explain.explanation, language, voice);
      if (alreadyCached) {
        setGeminiState('ready');
        return;
      }

      // Only pre-generate Gemini audio in background when Auto Voice is ON
      if (!autoVoiceRef.current) return;

      setGeminiState('loading');
      const res = await fetchGeminiAudioShared({
        text: explain.explanation,
        language,
        voice,
        alreadyLocalized: !latestMoveTrigger.lessonStepExplanation,
      });
      if (!mountedRef.current || seqId !== requestSeqRef.current) return;
      if (res.entry) {
        setGeminiState('ready');
        setVoiceError(null);
      } else {
        setGeminiState('error');
        setVoiceError(`AI voice unavailable: ${res.errorMessage || 'request failed'}.`);
      }
    })();

    return () => {
      controller.abort();
    };
  }, [latestMoveTrigger, language, voice, stopAudio, startBrowserSpeechNow, startGeminiObjectUrlNow]);

  const playActiveTextImmediate = (preferGeminiOnly = false) => {
    const text = activeText;
    if (!text) return;
    setVoiceError(null);
    const seqId = requestSeqRef.current;

    // 1) Synchronous cache hit inside click gesture -> instant Gemini WAV playback
    const cached = getCachedGeminiAudio(text, language, voice);
    if (cached) {
      setGeminiState('ready');
      startGeminiObjectUrlNow(cached.objectUrl, seqId, text);
      return;
    }

    // 2) Instant Browser Voice fallback (unless user explicitly clicked Play/Retry AI Voice)
    if (!preferGeminiOnly) {
      startBrowserSpeechNow(text, seqId);
    }

    // 3) Fetch & cache Gemini audio in background (deduplicated)
    setGeminiState('loading');
    void fetchGeminiAudioShared({
      text,
      language,
      voice,
      alreadyLocalized: true,
    }).then((res) => {
      if (!mountedRef.current || seqId !== requestSeqRef.current) return;
      if (res.entry) {
        setGeminiState('ready');
        setVoiceError(null);
        if (preferGeminiOnly) {
          startGeminiObjectUrlNow(res.entry.objectUrl, seqId, text);
        }
      } else {
        setGeminiState('error');
        setVoiceError(`AI voice unavailable: ${res.errorMessage || 'request failed'}.`);
        if (preferGeminiOnly) {
          startBrowserSpeechNow(text, seqId);
        }
      }
    });
  };

  const handleTogglePlayPause = () => {
    if (!activeText) return;
    if (playing) {
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
        setPlaying(false);
        setPaused(true);
        setStage('paused');
        return;
      }
      if (speechRef.current) {
        speechRef.current.pause();
        setPlaying(false);
        setPaused(true);
        setStage('paused');
        return;
      }
      stopAudio();
      return;
    }

    if (paused) {
      ownerIdRef.current = claimGlobalVoicePlayback(stopAudio);
      if (audioRef.current && audioRef.current.paused && !audioRef.current.ended) {
        setPlaying(true);
        setPaused(false);
        setStage('playing');
        void audioRef.current.play().catch(() => {
          playActiveTextImmediate(false);
        });
        return;
      }
      if (speechRef.current && speechRef.current.isPaused()) {
        speechRef.current.resume();
        setPlaying(true);
        setPaused(false);
        setStage('playing');
        return;
      }
    }

    playActiveTextImmediate(false);
  };

  const handleReplay = () => {
    if (!activeText) return;
    playActiveTextImmediate(false);
  };

  const cachedAiReady = Boolean(activeText && getCachedGeminiAudio(activeText, language, voice));

  const stageLabel =
    playing
      ? `Playing · ${
          audioSource === 'gemini'
            ? 'AI Voice'
            : 'Browser Voice'
        }`
      : paused
        ? `Paused · ${audioSource === 'gemini' ? 'AI Voice' : 'Browser Voice'}`
        : loading
          ? 'Updating evaluation'
          : cachedAiReady
            ? 'AI Voice Ready'
            : stage === 'audio_unavailable'
              ? 'Voice unavailable'
              : null;

  return (
    <div className="rounded-xl border border-[#CBD5E1] bg-white text-[#0B2545] p-4 space-y-2.5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-[#133C73]">
            Move Voice Coach
          </span>
          {latestMoveTrigger && (
            <span className="px-2 py-0.5 text-[11px] font-mono font-semibold rounded bg-[#FEF9EC] border border-[#D4AF37]/70 text-[#0B2545]">
              {latestMoveTrigger.actorLabel ? `${latestMoveTrigger.actorLabel}: ` : ''}
              {latestMoveTrigger.moveSan ? `${latestMoveTrigger.moveSan} ` : ''}
              ({latestMoveTrigger.from}→{latestMoveTrigger.to})
            </span>
          )}
          {result && (
            <span className="px-2 py-0.5 text-[11px] font-mono font-semibold rounded bg-[#EFF6FF] border border-[#BFDBFE] text-[#133C73]">
              {result.moveQuality} ·{' '}
              {result.mateIn !== null
                ? `M${Math.abs(result.mateIn)}`
                : `${result.evalCp >= 0 ? '+' : ''}${(result.evalCp / 100).toFixed(2)}`}
            </span>
          )}
          {stageLabel && (
            <span className="text-[11px] font-medium text-[#475569] inline-flex items-center gap-1">
              {(loading || geminiState === 'loading') && (
                <Loader2 className="w-3 h-3 animate-spin text-[#133C73]" />
              )}
              {stageLabel}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            const next = !autoVoice;
            setAutoVoice(next);
            if (!next) stopAudio();
          }}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
            autoVoice
              ? 'bg-[#D4AF37] text-[#0B2545] border-[#B58927]'
              : 'bg-[#F8FAFC] text-[#475569] border-[#CBD5E1] hover:border-[#0B2545]'
          }`}
        >
          {autoVoice ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
          <span>{autoVoice ? 'Auto Voice On' : 'Auto Voice Off'}</span>
        </button>
      </div>

      {activeText ? (
        <div className="space-y-1.5">
          <p className="text-xs text-[#1E293B] leading-relaxed">{activeText}</p>
        </div>
      ) : (
        <p className="text-xs text-[#64748B]">
          Make any move on the chessboard to hear immediate move commentary and Stockfish evaluation.
        </p>
      )}

      {error && <p className="text-xs font-medium text-[#B91C1C]">{error}</p>}

      {voiceError && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-md px-2.5 py-1.5">
          <span>{voiceError}</span>
          {activeText && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => playActiveTextImmediate(true)}
                className="px-2 py-1 text-[11px] font-semibold rounded bg-[#0B2545] text-white hover:bg-[#133C73] whitespace-nowrap"
              >
                Retry AI Voice
              </button>
              <button
                type="button"
                onClick={() => startBrowserSpeechNow(activeText, requestSeqRef.current)}
                className="px-2 py-1 text-[11px] font-semibold rounded bg-white border border-[#FCA5A5] text-[#7F1D1D] hover:bg-[#FEE2E2] whitespace-nowrap"
              >
                Use Browser Voice
              </button>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          onClick={handleTogglePlayPause}
          disabled={!activeText}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#0B2545] text-white text-xs font-semibold hover:bg-[#133C73] disabled:opacity-40 whitespace-nowrap shrink-0"
        >
          {playing ? (
            <Pause className="w-3.5 h-3.5 text-[#D4AF37]" />
          ) : (
            <Play className="w-3.5 h-3.5 text-[#D4AF37]" />
          )}
          <span>{playing ? 'Pause' : paused ? 'Resume' : 'Play'}</span>
        </button>

        <button
          type="button"
          onClick={stopAudio}
          disabled={!playing && !paused}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#F8FAFC] border border-[#CBD5E1] text-[#0B2545] text-xs font-medium hover:border-[#0B2545] disabled:opacity-40 whitespace-nowrap shrink-0"
        >
          <Square className="w-3 h-3 fill-[#0B2545] text-[#0B2545]" />
          <span>Stop</span>
        </button>

        <button
          type="button"
          onClick={handleReplay}
          disabled={!activeText}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#F8FAFC] border border-[#CBD5E1] text-[#0B2545] text-xs font-medium hover:border-[#1E40AF] disabled:opacity-40 whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5 text-[#B58927]" />
          <span>Replay</span>
        </button>

        {audioSource === 'browser' && cachedAiReady && (
          <button
            type="button"
            onClick={() => playActiveTextImmediate(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#EFF6FF] border border-[#1E40AF]/40 text-[#0B2545] text-xs font-bold hover:bg-[#DBEAFE] whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#B58927]" />
            <span>Play AI Voice</span>
          </button>
        )}

        {!compact && (
          <select
            aria-label="Voice speaker selection"
            value={voice}
            onChange={(e) => setVoice(e.target.value as TtsVoiceName)}
            className="px-2 py-1.5 text-xs rounded-md bg-[#F8FAFC] border border-[#CBD5E1] text-[#0B2545] focus:outline-none focus:border-[#1E40AF]"
          >
            {TTS_VOICES.map((v) => (
              <option key={v} value={v}>
                Voice: {v}
              </option>
            ))}
          </select>
        )}

        {onLanguageChange && (
          <select
            aria-label="Voice-over language"
            value={language}
            onChange={(e) => onLanguageChange(e.target.value as SupportedLanguage)}
            className="px-2 py-1.5 text-xs rounded-md bg-[#EFF6FF] border border-[#1E40AF]/30 text-[#0B2545] font-semibold focus:outline-none focus:border-[#1E40AF]"
          >
            {(Object.keys(VOICE_LANGUAGE_LABELS) as SupportedLanguage[]).map((lang) => (
              <option key={lang} value={lang}>
                {VOICE_LANGUAGE_LABELS[lang]}
              </option>
            ))}
          </select>
        )}
      </div>
    </div>
  );
}
