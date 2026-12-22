import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Chess } from 'chess.js';
import {
  Award,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Cloud,
  Compass,
  FlipVertical2,
  Gamepad2,
  HelpCircle,
  Lightbulb,
  Loader2,
  Lock,
  Play,
  Puzzle,
  RotateCcw,
  Search,
  Sparkles,
  Trophy,
  Undo2,
} from 'lucide-react';
import { ChessBoardWidget } from '../components/ChessBoardWidget';
import { KnightMark } from '../components/Navbar';
import { SyncedExplanationText } from '../components/SyncedExplanationText';
import { VoicePlayer, type VoiceSegment, type VoiceSyncState } from '../components/VoicePlayer';
import { useAuth } from '../context/AuthContext';
import {
  CHESS_BASICS_LESSONS,
  CHESS_GLOSSARY,
  computeBasicsBadges,
  computeLearningPath,
  DAILY_BEGINNER_PUZZLES,
  getTodaysPuzzleIndex,
  GUIDED_FIRST_GAME,
  PIECE_MOVE_RULES,
  PIECE_NAMES,
  type BasicsLesson,
} from '../data/chessBasicsData';
import { apiGetBotMove } from '../lib/api';
import {
  type BasicsProgressRecord,
  fetchBasicsProgress,
  isFirebaseConfigured,
  saveBasicsProgress,
} from '../lib/firebase';
import { stopAllActiveVoicePlayback } from '../lib/voicePlayback';
import type { SupportedLanguage } from '../types/chess';

const LOCAL_STORAGE_KEY = 'knightmind_basics_progress_v1';
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

type BasicsTab = 'lessons' | 'guided' | 'practice' | 'glossary';
type PieceSelection = {
  square: string;
  type: 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
  color: 'w' | 'b';
  legalTargets: Array<{ to: string; captured: boolean; promotion?: string; flags: string }>;
};

const DEFAULT_PROGRESS: BasicsProgressRecord = {
  completedLessonIds: [],
  quizScores: {},
  solvedPuzzleIds: [],
  lastLessonId: 'intro',
};

const LANG_OPTIONS: Array<{ value: SupportedLanguage; label: string }> = [
  { value: 'en', label: 'English' },
  { value: 'ta', label: 'தமிழ்' },
  { value: 'thanglish', label: 'Thanglish' },
];

const GLOSSARY_CATEGORIES: Array<'All' | 'Board' | 'Pieces' | 'Rules' | 'Strategy' | 'Tactics'> = [
  'All',
  'Board',
  'Pieces',
  'Rules',
  'Strategy',
  'Tactics',
];

function readLocalProgress(): BasicsProgressRecord {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return DEFAULT_PROGRESS;
    const parsed = JSON.parse(raw) as Partial<BasicsProgressRecord>;
    return {
      completedLessonIds: Array.isArray(parsed.completedLessonIds) ? parsed.completedLessonIds : [],
      quizScores: parsed.quizScores && typeof parsed.quizScores === 'object' ? parsed.quizScores : {},
      solvedPuzzleIds: Array.isArray(parsed.solvedPuzzleIds) ? parsed.solvedPuzzleIds : [],
      lastLessonId: typeof parsed.lastLessonId === 'string' ? parsed.lastLessonId : 'intro',
    };
  } catch {
    return DEFAULT_PROGRESS;
  }
}

function writeLocalProgress(progress: BasicsProgressRecord): void {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Ignore storage quota errors
  }
}

function describePositionStatus(fen: string, language: SupportedLanguage): {
  label: string;
  tone: 'neutral' | 'check' | 'mate' | 'draw';
} {
  try {
    const c = new Chess(fen);
    if (c.isCheckmate()) {
      const winner = c.turn() === 'w' ? 'Black' : 'White';
      return {
        label:
          language === 'ta'
            ? `செக்மேட்! ${winner === 'White' ? 'வெள்ளை' : 'கருப்பு'} வெற்றி`
            : language === 'thanglish'
              ? `Checkmate! ${winner} win!`
              : `Checkmate! ${winner} wins`,
        tone: 'mate',
      };
    }
    if (c.isStalemate()) {
      return {
        label:
          language === 'ta'
            ? 'ஸ்டேல்மேட் — சமநிலை (Draw)'
            : language === 'thanglish'
              ? 'Stalemate — Draw!'
              : 'Stalemate — Draw',
        tone: 'draw',
      };
    }
    if (c.isDraw()) {
      return {
        label: language === 'ta' ? 'சமநிலை (Draw)' : 'Draw',
        tone: 'draw',
      };
    }
    if (c.inCheck()) {
      const side = c.turn() === 'w' ? 'White' : 'Black';
      return {
        label:
          language === 'ta'
            ? `${side === 'White' ? 'வெள்ளை' : 'கருப்பு'} அரசனுக்கு செக்!`
            : language === 'thanglish'
              ? `${side} King check-la irukku!`
              : `${side} is in Check!`,
        tone: 'check',
      };
    }
    const turnSide = c.turn() === 'w' ? 'White' : 'Black';
    return {
      label:
        language === 'ta'
          ? `${turnSide === 'White' ? 'வெள்ளை' : 'கருப்பு'} நகரும் முறை`
          : language === 'thanglish'
            ? `${turnSide} turn`
            : `${turnSide} to move`,
      tone: 'neutral',
    };
  } catch {
    return { label: 'White to move', tone: 'neutral' };
  }
}

function describeMoveResult(
  move: { from: string; to: string; san: string; fen: string; promotion?: string },
  language: SupportedLanguage,
): string {
  const status = describePositionStatus(move.fen, language);
  const extras: string[] = [];
  if (move.san === 'O-O' || move.san === 'O-O-O') {
    extras.push(
      language === 'ta'
        ? 'Castling செய்தீர்கள்! அரசனும் யானையும் பாதுகாப்பாக நகர்ந்தன.'
        : language === 'thanglish'
          ? 'Castling super! King safe aagiduchu, Rook jump panni vandhuruchu.'
          : 'You castled! Your King tucked to safety and your Rook jumped into play.',
    );
  }
  if (move.promotion) {
    extras.push(
      language === 'ta'
        ? `சிப்பாய் ${move.promotion.toUpperCase()} ஆக பதவி உயர்வு பெற்றது!`
        : language === 'thanglish'
          ? `Pawn ${move.promotion.toUpperCase()}-aa promote aagiduchu!`
          : `Pawn promoted to ${move.promotion.toUpperCase()}!`,
    );
  }
  if (move.san.includes('x') && move.from[0] !== move.to[0]) {
    try {
      const cAfter = new Chess(move.fen);
      if (move.san.includes('#')) {
        extras.push(status.label);
      } else if (cAfter.inCheck()) {
        extras.push(status.label);
      }
    } catch {
      // Ignore
    }
  } else if (status.tone === 'mate' || status.tone === 'check' || status.tone === 'draw') {
    extras.push(status.label);
  }
  const base =
    language === 'ta'
      ? `நகர்வு: ${move.san} (${move.from} → ${move.to})`
      : language === 'thanglish'
        ? `Move: ${move.san} (${move.from} → ${move.to})`
        : `Played ${move.san} (${move.from} → ${move.to}).`;
  return extras.length > 0 ? `${base} ${extras.join(' ')}` : base;
}

function GuidedGamePanel({ language }: { language: SupportedLanguage }) {
  const [stepIdx, setStepIdx] = useState(0);
  const [freePlay, setFreePlay] = useState(false);
  const [freeFen, setFreeFen] = useState(START_FEN);
  const [freeLastMove, setFreeLastMove] = useState<{ from: string; to: string } | null>(null);
  const [freeFeedback, setFreeFeedback] = useState<string | null>(null);
  const [orientation, setOrientation] = useState<'w' | 'b'>('w');

  const guidedSnapshot = useMemo(() => {
    const chess = new Chess();
    let lastMove: { from: string; to: string } | null = null;
    for (let i = 0; i < stepIdx && i < GUIDED_FIRST_GAME.length; i++) {
      const res = chess.move(GUIDED_FIRST_GAME[i].san);
      if (res) lastMove = { from: res.from, to: res.to };
    }
    return { fen: chess.fen(), lastMove };
  }, [stepIdx]);

  const activeFen = freePlay ? freeFen : guidedSnapshot.fen;
  const activeLastMove = freePlay ? freeLastMove : guidedSnapshot.lastMove;
  const currentStep = stepIdx > 0 ? GUIDED_FIRST_GAME[stepIdx - 1] : null;
  const posStatus = useMemo(() => describePositionStatus(activeFen, language), [activeFen, language]);

  const handleEnterFreePlay = () => {
    setFreeFen(guidedSnapshot.fen);
    setFreeLastMove(guidedSnapshot.lastMove);
    setFreeFeedback(null);
    setFreePlay(true);
  };

  const handleRestart = () => {
    setFreePlay(false);
    setStepIdx(0);
    setFreeFen(START_FEN);
    setFreeLastMove(null);
    setFreeFeedback(null);
  };

  const handleFreeMove = useCallback(
    (move: { from: string; to: string; san: string; fen: string; promotion?: string }) => {
      setFreeFen(move.fen);
      setFreeLastMove({ from: move.from, to: move.to });
      setFreeFeedback(describeMoveResult(move, language));
    },
    [language],
  );

  return (
    <div className="rounded-2xl border border-[#CBD5E1] bg-white p-4 sm:p-6 shadow-sm space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-display font-bold text-[#0B2545]">
            {language === 'ta'
              ? 'உங்கள் முதல் வழிகாட்டப்பட்ட ஆட்டம் (Scholar’s Mate)'
              : language === 'thanglish'
                ? 'First Guided Game (Scholar’s Mate)'
                : 'Your First Guided Game (Scholar’s Mate)'}
          </h3>
          <p className="text-xs sm:text-sm text-[#475569] mt-0.5">
            {language === 'ta'
              ? 'வெள்ளை எப்போதும் முதலில் நகரும். Back / Next மூலம் நகர்வுகளைக் கற்றுவிட்டு Free Play முயற்சிக்கவும்.'
              : language === 'thanglish'
                ? 'White always first move pannum. Back / Next click panni kathutu apram Free Play try pannunga.'
                : 'White starts on ranks 1–2 and always moves first. Step through each move or switch to Free Legal Play.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`px-2.5 py-1 rounded-full text-xs font-bold border ${
              posStatus.tone === 'mate'
                ? 'bg-[#D4AF37] text-[#0B2545] border-[#B58927]'
                : posStatus.tone === 'check'
                  ? 'bg-[#FEF9EC] text-[#0B2545] border-[#D4AF37]'
                  : posStatus.tone === 'draw'
                    ? 'bg-[#EFF6FF] text-[#1E40AF] border-[#BFDBFE]'
                    : 'bg-[#F8FAFC] text-[#0B2545] border-[#CBD5E1]'
            }`}
          >
            {posStatus.label}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,440px)_1fr] gap-6 items-start">
        <div className="space-y-3">
          <ChessBoardWidget
            fen={activeFen}
            orientation={orientation}
            interactive={freePlay}
            allowedColor="both"
            lastMove={activeLastMove}
            maxWidthClass="w-full max-w-[440px]"
            onMove={handleFreeMove}
          />
          <div className="flex flex-wrap items-center justify-center gap-2">
            {!freePlay ? (
              <>
                <button
                  type="button"
                  onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                  disabled={stepIdx === 0}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B2545] hover:bg-[#F8FAFC] disabled:opacity-40"
                >
                  <ChevronLeft className="w-4 h-4" />
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => setStepIdx((i) => Math.min(GUIDED_FIRST_GAME.length, i + 1))}
                  disabled={stepIdx >= GUIDED_FIRST_GAME.length}
                  className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-[#D4AF37] border border-[#B58927] text-xs font-bold text-[#0B2545] hover:bg-[#E2C258] disabled:opacity-40"
                >
                  Next Move
                  <ChevronRight className="w-4 h-4" />
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setFreePlay(false)}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#1E40AF]/30 bg-[#EFF6FF] text-xs font-semibold text-[#0B2545]"
              >
                Exit Free Play
              </button>
            )}
            <button
              type="button"
              onClick={handleRestart}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B2545] hover:bg-[#F8FAFC]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restart
            </button>
            <button
              type="button"
              onClick={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B2545] hover:bg-[#F8FAFC]"
              title="Flip board"
            >
              <FlipVertical2 className="w-3.5 h-3.5" />
              Flip
            </button>
          </div>
        </div>

        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {GUIDED_FIRST_GAME.map((m, i) => {
              const active = !freePlay && stepIdx === i + 1;
              return (
                <button
                  key={m.san + i}
                  type="button"
                  onClick={() => {
                    setFreePlay(false);
                    setStepIdx(i + 1);
                  }}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-mono font-bold border transition-colors ${
                    active
                      ? 'bg-[#D4AF37] border-[#B58927] text-[#0B2545]'
                      : stepIdx > i + 1 && !freePlay
                        ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#133C73]'
                        : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#334155] hover:bg-[#EFF6FF]'
                  }`}
                >
                  {Math.floor(i / 2) + 1}.{m.color === 'b' ? '..' : ''} {m.san}
                </button>
              );
            })}
          </div>

          <div className="rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-4 space-y-2">
            {freePlay ? (
              <>
                <p className="text-sm font-bold text-[#0B2545]">Free Legal Play Active</p>
                <p className="text-sm text-[#334155] leading-relaxed">
                  {freeFeedback ||
                    (language === 'ta'
                      ? 'இப்போது எந்த சட்டப்பூர்வ நகர்வையும் நீங்களே விளையாடிப் பார்க்கலாம்!'
                      : language === 'thanglish'
                        ? 'Ippo neengale endha legal move-um board-la try panni vilaiyaadalam!'
                        : 'Click or drag any piece for the side to move to practice real legal moves.')}
                </p>
              </>
            ) : currentStep ? (
              <>
                <p className="text-xs font-bold uppercase tracking-wider text-[#B58927]">
                  Step {stepIdx} of {GUIDED_FIRST_GAME.length}
                </p>
                <h4 className="text-base font-display font-bold text-[#0B2545]">
                  {currentStep.title[language]}
                </h4>
                <p className="text-sm text-[#334155] leading-relaxed">
                  {currentStep.explanation[language]}
                </p>
              </>
            ) : (
              <>
                <p className="text-xs font-bold uppercase tracking-wider text-[#B58927]">
                  Starting Setup
                </p>
                <h4 className="text-base font-display font-bold text-[#0B2545]">
                  {language === 'ta'
                    ? 'இரண்டு படைகளும் தயார்!'
                    : language === 'thanglish'
                      ? 'Rendu Sides-um Ready!'
                      : 'Both Armies Are Ready'}
                </h4>
                <p className="text-sm text-[#334155] leading-relaxed">
                  {language === 'ta'
                    ? 'வெள்ளை கீழே (1–2 வரிசைகள்) மற்றும் கருப்பு மேலே (7–8 வரிசைகள்) தொடங்குகின்றன. Next Move அழுத்தி ஆட்டத்தைத் தொடங்குங்கள்.'
                    : language === 'thanglish'
                      ? 'White ranks 1–2-la irukku, Black ranks 7–8-la irukku. White dhaan first move — Next Move click pannunga!'
                      : 'White begins on ranks 1–2, Black on ranks 7–8, with a light square on each player’s bottom-right corner. Press Next Move to see White play 1. e4.'}
                </p>
              </>
            )}
          </div>

          {!freePlay && (
            <button
              type="button"
              onClick={handleEnterFreePlay}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#0B2545] text-white text-xs font-bold hover:bg-[#133C73] transition-colors"
            >
              <Gamepad2 className="w-4 h-4 text-[#D4AF37]" />
              Free Legal Play From Here
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function ChessBasicsPage() {
  const { user, language, setLanguage } = useAuth();
  const [activeTab, setActiveTab] = useState<BasicsTab>('lessons');
  const [progress, setProgress] = useState<BasicsProgressRecord>(() => readLocalProgress());
  const [syncStatus, setSyncStatus] = useState<'local' | 'loading' | 'synced' | 'error'>(
    user && isFirebaseConfigured ? 'loading' : 'local',
  );
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const [activeLessonId, setActiveLessonId] = useState<string>(() => readLocalProgress().lastLessonId || 'intro');
  const [activePresetId, setActivePresetId] = useState<string>('');
  const [boardFen, setBoardFen] = useState<string>(START_FEN);
  const [boardLastMove, setBoardLastMove] = useState<{ from: string; to: string } | null>(null);
  const [boardOrientation, setBoardOrientation] = useState<'w' | 'b'>('w');
  const [selectedPiece, setSelectedPiece] = useState<PieceSelection | null>(null);
  const [moveFeedback, setMoveFeedback] = useState<string | null>(null);

  const [quizDraft, setQuizDraft] = useState<Record<string, string>>({});
  const [quizSubmitted, setQuizSubmitted] = useState(false);
  const [lessonSync, setLessonSync] = useState<VoiceSyncState | null>(null);

  // Puzzle state
  const todayIdx = useMemo(() => getTodaysPuzzleIndex(), []);
  const [puzzleIdx, setPuzzleIdx] = useState<number>(todayIdx);
  const activePuzzle = DAILY_BEGINNER_PUZZLES[puzzleIdx] ?? DAILY_BEGINNER_PUZZLES[0];
  const [puzzleFen, setPuzzleFen] = useState<string>(activePuzzle.fen);
  const [puzzleLastMove, setPuzzleLastMove] = useState<{ from: string; to: string } | null>(null);
  const [puzzleHintShown, setPuzzleHintShown] = useState(false);
  const [puzzleStatus, setPuzzleStatus] = useState<'playing' | 'solved' | 'wrong'>('playing');
  const [puzzleMessage, setPuzzleMessage] = useState<string | null>(null);

  // Beginner Practice vs Stockfish state
  const [practiceFen, setPracticeFen] = useState<string>(START_FEN);
  const [practiceHistory, setPracticeHistory] = useState<Array<{ fen: string; lastMove: { from: string; to: string } | null; san: string }>>([]);
  const [practiceLastMove, setPracticeLastMove] = useState<{ from: string; to: string } | null>(null);
  const [practiceOrientation, setPracticeOrientation] = useState<'w' | 'b'>('w');
  const [botThinking, setBotThinking] = useState(false);
  const [practiceError, setPracticeError] = useState<string | null>(null);
  const botAbortRef = useRef<AbortController | null>(null);

  // Glossary state
  const [glossaryQuery, setGlossaryQuery] = useState('');
  const [glossaryCategory, setGlossaryCategory] = useState<(typeof GLOSSARY_CATEGORIES)[number]>('All');

  const activeLessonIndex = useMemo(() => {
    const idx = CHESS_BASICS_LESSONS.findIndex((l) => l.id === activeLessonId);
    return idx >= 0 ? idx : 0;
  }, [activeLessonId]);
  const activeLesson: BasicsLesson = CHESS_BASICS_LESSONS[activeLessonIndex];
  const activePreset = useMemo(() => {
    if (activeLesson.presets.length === 0) return null;
    return activeLesson.presets.find((p) => p.id === activePresetId) ?? activeLesson.presets[0];
  }, [activeLesson, activePresetId]);

  const completedSet = useMemo(() => new Set(progress.completedLessonIds), [progress.completedLessonIds]);
  const completedCount = completedSet.size;
  const progressPercent = Math.round((completedCount / CHESS_BASICS_LESSONS.length) * 100);
  const learningPath = useMemo(() => computeLearningPath(completedCount), [completedCount]);
  const badges = useMemo(
    () =>
      computeBasicsBadges({
        completedLessonIds: progress.completedLessonIds,
        quizScores: progress.quizScores,
        solvedPuzzleIds: progress.solvedPuzzleIds,
      }),
    [progress],
  );

  // Load cloud progress when signed in
  useEffect(() => {
    let cancelled = false;
    if (!user || !isFirebaseConfigured) {
      setSyncStatus('local');
      setSyncMessage(null);
      return;
    }
    setSyncStatus('loading');
    fetchBasicsProgress(user.uid)
      .then((cloud) => {
        if (cancelled) return;
        const local = readLocalProgress();
        if (cloud) {
          // Merge safely without wiping real earned progress
          const merged: BasicsProgressRecord = {
            completedLessonIds: Array.from(new Set([...cloud.completedLessonIds, ...local.completedLessonIds])),
            quizScores: { ...local.quizScores, ...cloud.quizScores },
            solvedPuzzleIds: Array.from(new Set([...cloud.solvedPuzzleIds, ...local.solvedPuzzleIds])),
            lastLessonId: cloud.lastLessonId || local.lastLessonId || 'intro',
          };
          setProgress(merged);
          writeLocalProgress(merged);
          setActiveLessonId(merged.lastLessonId || 'intro');
        } else {
          setProgress(local);
        }
        setSyncStatus('synced');
        setSyncMessage(null);
      })
      .catch(() => {
        if (cancelled) return;
        setSyncStatus('error');
        setSyncMessage('Cloud sync unavailable right now; progress is saved in this browser.');
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const persistProgress = useCallback(
    (updater: (prev: BasicsProgressRecord) => BasicsProgressRecord) => {
      setProgress((prev) => {
        const next = updater(prev);
        writeLocalProgress(next);
        if (user && isFirebaseConfigured) {
          saveBasicsProgress(user.uid, next)
            .then(() => {
              setSyncStatus('synced');
              setSyncMessage(null);
            })
            .catch(() => {
              setSyncStatus('error');
              setSyncMessage('Could not sync to cloud; progress saved in this browser.');
            });
        }
        return next;
      });
    },
    [user],
  );

  // Stop audio & bot request on unmount
  useEffect(() => {
    return () => {
      stopAllActiveVoicePlayback();
      botAbortRef.current?.abort();
    };
  }, []);

  // Sync preset & board whenever active lesson changes
  useEffect(() => {
    stopAllActiveVoicePlayback();
    setLessonSync(null);
    setQuizDraft({});
    setQuizSubmitted(false);
    setMoveFeedback(null);
    setSelectedPiece(null);
    setBoardLastMove(null);
    const firstPreset = activeLesson.presets[0];
    if (firstPreset) {
      setActivePresetId(firstPreset.id);
      setBoardFen(firstPreset.fen);
    } else {
      setActivePresetId('');
      setBoardFen(START_FEN);
    }
  }, [activeLesson]);

  // Reset puzzle board only when the selected puzzle changes
  useEffect(() => {
    setPuzzleFen(activePuzzle.fen);
    setPuzzleLastMove(null);
    setPuzzleHintShown(false);
    const alreadySolved = progress.solvedPuzzleIds.includes(activePuzzle.id);
    setPuzzleStatus(alreadySolved ? 'solved' : 'playing');
    setPuzzleMessage(alreadySolved ? activePuzzle.solutionExplanation[language] : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePuzzle.id]);

  // Keep solved explanation localized without wiping wrong-move state
  useEffect(() => {
    if (puzzleStatus === 'solved') {
      setPuzzleMessage(activePuzzle.solutionExplanation[language]);
    }
  }, [language, puzzleStatus, activePuzzle]);

  const selectLesson = useCallback(
    (lessonId: string) => {
      stopAllActiveVoicePlayback();
      setActiveLessonId(lessonId);
      setActiveTab('lessons');
      persistProgress((prev) =>
        prev.lastLessonId === lessonId ? prev : { ...prev, lastLessonId: lessonId },
      );
    },
    [persistProgress],
  );

  const handleSelectPreset = (presetId: string, fen: string) => {
    setActivePresetId(presetId);
    setBoardFen(fen);
    setBoardLastMove(null);
    setSelectedPiece(null);
    setMoveFeedback(null);
  };

  const handleTabChange = (tab: BasicsTab) => {
    stopAllActiveVoicePlayback();
    if (tab !== 'practice') {
      botAbortRef.current?.abort();
      setBotThinking(false);
    }
    setActiveTab(tab);
  };

  const handleLanguageChange = (nextLang: SupportedLanguage) => {
    stopAllActiveVoicePlayback();
    void setLanguage(nextLang);
  };

  const handleContinueLearning = () => {
    const firstIncomplete = CHESS_BASICS_LESSONS.find((l) => !completedSet.has(l.id));
    selectLesson(firstIncomplete ? firstIncomplete.id : progress.lastLessonId || 'intro');
  };

  const handleToggleCompleted = () => {
    persistProgress((prev) => {
      const nextSet = new Set(prev.completedLessonIds);
      if (nextSet.has(activeLesson.id)) nextSet.delete(activeLesson.id);
      else nextSet.add(activeLesson.id);
      return { ...prev, completedLessonIds: Array.from(nextSet), lastLessonId: activeLesson.id };
    });
  };

  const handleLessonMove = useCallback(
    (move: { from: string; to: string; san: string; fen: string; promotion?: string }) => {
      setBoardFen(move.fen);
      setBoardLastMove({ from: move.from, to: move.to });
      setSelectedPiece(null);
      setMoveFeedback(describeMoveResult(move, language));
    },
    [language],
  );

  const handleCheckQuiz = () => {
    if (activeLesson.quiz.length === 0) return;
    let correct = 0;
    for (const q of activeLesson.quiz) {
      if (quizDraft[q.id] === q.correctOptionId) correct += 1;
    }
    const score = Math.round((correct / activeLesson.quiz.length) * 100);
    setQuizSubmitted(true);
    persistProgress((prev) => ({
      ...prev,
      quizScores: {
        ...prev.quizScores,
        [activeLesson.id]: Math.max(prev.quizScores[activeLesson.id] ?? 0, score),
      },
    }));
  };

  const voiceSegments = useMemo<VoiceSegment[]>(() => {
    const stepsText = activeLesson.steps[language]
      .map((s, idx) => `${idx + 1}. ${s}`)
      .join(' ');
    return [
      {
        title: activeLesson.title[language],
        text: activeLesson.explanation[language],
        stepIndex: 0,
        stepId: `${activeLesson.id}-exp`,
      },
      {
        title:
          language === 'ta'
            ? 'படிப்படியான வழிமுறைகள்'
            : language === 'thanglish'
              ? 'Step-by-step instructions'
              : 'Step-by-step instructions',
        text: stepsText,
        stepIndex: 1,
        stepId: `${activeLesson.id}-steps`,
      },
    ];
  }, [activeLesson, language]);

  const lessonBoardStatus = useMemo(
    () => describePositionStatus(boardFen, language),
    [boardFen, language],
  );

  const handlePuzzleMove = useCallback(
    (move: { from: string; to: string; san: string; fen: string }) => {
      const stripCheck = (s: string) => s.replace(/[+#!?]/g, '');
      const isMatch = activePuzzle.acceptedMovesSan.some(
        (target) => target === move.san || stripCheck(target) === stripCheck(move.san),
      );
      if (isMatch) {
        setPuzzleFen(move.fen);
        setPuzzleLastMove({ from: move.from, to: move.to });
        setPuzzleStatus('solved');
        setPuzzleMessage(activePuzzle.solutionExplanation[language]);
        persistProgress((prev) => ({
          ...prev,
          solvedPuzzleIds: Array.from(new Set([...prev.solvedPuzzleIds, activePuzzle.id])),
        }));
      } else {
        setPuzzleStatus('wrong');
        setPuzzleMessage(
          language === 'ta'
            ? `${move.san} சரியான தீர்வு அல்ல. மீண்டும் முயற்சிக்கவும் அல்லது Hint பார்க்கவும்!`
            : language === 'thanglish'
              ? `${move.san} correct solution illa. Try again or Hint paarunga!`
              : `${move.san} is legal, but not the mate in 1. Try again or click Hint!`,
        );
      }
    },
    [activePuzzle, language, persistProgress],
  );

  const triggerBotReply = useCallback(async (fenAfterUser: string) => {
    try {
      const check = new Chess(fenAfterUser);
      if (check.isGameOver()) return;
    } catch {
      return;
    }
    botAbortRef.current?.abort();
    const controller = new AbortController();
    botAbortRef.current = controller;
    setBotThinking(true);
    setPracticeError(null);
    try {
      const res = await apiGetBotMove(fenAfterUser, 'beginner', controller.signal);
      if (controller.signal.aborted) return;
      const chess = new Chess(fenAfterUser);
      const played = res.bestMoveSan
        ? chess.move(res.bestMoveSan)
        : res.bestMoveUci
          ? chess.move({
              from: res.bestMoveUci.slice(0, 2),
              to: res.bestMoveUci.slice(2, 4),
              promotion: res.bestMoveUci[4] || undefined,
            })
          : null;
      if (played) {
        const nextFen = chess.fen();
        const nextLast = { from: played.from, to: played.to };
        setPracticeFen(nextFen);
        setPracticeLastMove(nextLast);
        setPracticeHistory((prev) => [...prev, { fen: nextFen, lastMove: nextLast, san: played.san }]);
      } else {
        setPracticeError('Engine returned an unrecognized move. Click Retry Bot Move.');
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setPracticeError(err instanceof Error ? err.message : 'Unable to reach Stockfish beginner engine.');
    } finally {
      if (!controller.signal.aborted) {
        setBotThinking(false);
      }
    }
  }, []);

  const handlePracticeMove = useCallback(
    (move: { from: string; to: string; san: string; fen: string }) => {
      const nextLast = { from: move.from, to: move.to };
      setPracticeFen(move.fen);
      setPracticeLastMove(nextLast);
      setPracticeHistory((prev) => [...prev, { fen: move.fen, lastMove: nextLast, san: move.san }]);
      setPracticeError(null);
      void triggerBotReply(move.fen);
    },
    [triggerBotReply],
  );

  const handlePracticeUndo = () => {
    botAbortRef.current?.abort();
    setBotThinking(false);
    setPracticeError(null);
    setPracticeHistory((prev) => {
      if (prev.length === 0) return prev;
      // Undo both bot reply and player move if it's White's turn, else just 1 ply
      const chessNow = new Chess(prev[prev.length - 1].fen);
      const popCount = chessNow.turn() === 'w' && prev.length >= 2 ? 2 : 1;
      const next = prev.slice(0, prev.length - popCount);
      const tail = next[next.length - 1];
      setPracticeFen(tail ? tail.fen : START_FEN);
      setPracticeLastMove(tail ? tail.lastMove : null);
      return next;
    });
  };

  const handlePracticeRestart = () => {
    botAbortRef.current?.abort();
    setBotThinking(false);
    setPracticeError(null);
    setPracticeHistory([]);
    setPracticeFen(START_FEN);
    setPracticeLastMove(null);
  };

  const practiceStatus = useMemo(
    () => describePositionStatus(practiceFen, language),
    [practiceFen, language],
  );

  const filteredGlossary = useMemo(() => {
    const q = glossaryQuery.trim().toLowerCase();
    return CHESS_GLOSSARY.filter((item) => {
      if (glossaryCategory !== 'All' && item.category !== glossaryCategory) return false;
      if (!q) return true;
      return (
        item.term.toLowerCase().includes(q) ||
        item.definition.en.toLowerCase().includes(q) ||
        item.definition.ta.toLowerCase().includes(q) ||
        item.definition.thanglish.toLowerCase().includes(q)
      );
    });
  }, [glossaryCategory, glossaryQuery]);

  const quizCorrectCount = useMemo(
    () =>
      activeLesson.quiz.reduce(
        (sum, q) => sum + (quizDraft[q.id] === q.correctOptionId ? 1 : 0),
        0,
      ),
    [activeLesson.quiz, quizDraft],
  );
  const allQuizAnswered = activeLesson.quiz.every((q) => Boolean(quizDraft[q.id]));
  const quizPercent =
    activeLesson.quiz.length > 0 ? Math.round((quizCorrectCount / activeLesson.quiz.length) * 100) : 0;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6 overflow-x-hidden">
      {/* Hero / Progress Header */}
      <section className="rounded-2xl bg-[#0B2545] border border-[#1E3A5F] text-white p-5 sm:p-7 shadow-lg space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#D4AF37]">
              <BookOpen className="w-4 h-4" />
              <span>
                <span className="km-brand-ai-on-dark">KnightMind Academy</span> · 10 Step-by-Step Lessons
              </span>
            </div>
            <div className="flex items-center gap-3">
              <KnightMark className="w-10 h-10 shrink-0" />
              <h1 className="km-brand-title-on-dark text-2xl sm:text-3xl font-extrabold tracking-wide leading-tight">
                Chess Basics
              </h1>
            </div>
            <p className="text-sm text-[#CBD5E1] leading-relaxed">
              Learn chess from scratch with interactive move highlighting, English / Tamil / Thanglish voice explanations, quick quizzes, a guided first game, daily puzzles, and beginner practice.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div className="inline-flex rounded-xl bg-[#101D2D] border border-[#243B5A] p-1">
              {LANG_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleLanguageChange(opt.value)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    language === opt.value
                      ? 'bg-[#D4AF37] text-[#0B2545]'
                      : 'text-[#CBD5E1] hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleContinueLearning}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#D4AF37] border border-[#B58927] text-[#0B2545] text-xs font-bold hover:bg-[#E2C258] transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5 fill-[#0B2545]" />
              Continue Learning
            </button>
          </div>
        </div>

        {/* Progress Bar & Learning Path */}
        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-4 pt-2 border-t border-white/10 items-center">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-white">
                {completedCount} of {CHESS_BASICS_LESSONS.length} Lessons Completed ({progressPercent}%)
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#CBD5E1]">
                {syncStatus === 'synced' ? (
                  <>
                    <Cloud className="w-3.5 h-3.5 text-[#D4AF37]" />
                    Cloud synced
                  </>
                ) : syncStatus === 'loading' ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D4AF37]" />
                    Loading progress...
                  </>
                ) : (
                  <>
                    <span>Saved in this browser</span>
                    {!user && isFirebaseConfigured && (
                      <Link to="/login?redirect=/basics" className="text-[#D4AF37] underline hover:text-[#E2C258]">
                        Sign in to sync
                      </Link>
                    )}
                  </>
                )}
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-white/15 overflow-hidden">
              <div
                className="h-full bg-[#D4AF37] transition-[width] duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
            {syncMessage && <p className="text-[11px] text-[#FDE68A]">{syncMessage}</p>}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(['Beginner', 'Basic Player', 'Intermediate'] as const).map((tier) => {
              const active = learningPath === tier;
              return (
                <span
                  key={tier}
                  className={`px-3 py-1 rounded-full text-xs font-semibold border whitespace-nowrap ${
                    active
                      ? 'bg-[#D4AF37] text-[#0B2545] border-[#B58927]'
                      : 'bg-white/5 text-[#CBD5E1] border-white/15'
                  }`}
                >
                  {tier}
                </span>
              );
            })}
          </div>
        </div>
      </section>

      {/* Primary Sub-Navigation */}
      <nav aria-label="Chess Basics sections" className="flex overflow-x-auto gap-2 pb-1">
        {(
          [
            { id: 'lessons', label: 'Lessons (1–10)', icon: BookOpen },
            { id: 'guided', label: 'Guided Game', icon: Compass },
            { id: 'practice', label: 'Puzzle & Practice', icon: Puzzle },
            { id: 'glossary', label: 'Glossary & Badges', icon: Award },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleTabChange(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-[#0B2545] text-white border-[#0B2545]'
                  : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F8FAFC]'
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? 'text-[#D4AF37]' : 'text-[#133C73]'}`} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* TAB 1: 10 LESSONS */}
      {activeTab === 'lessons' && (
        <div className="grid grid-cols-1 lg:grid-cols-[290px_minmax(0,1fr)] gap-6 items-start">
          {/* Mobile Lesson Strip */}
          <div className="flex lg:hidden overflow-x-auto gap-2 pb-1">
            {CHESS_BASICS_LESSONS.map((lesson) => {
              const isSelected = lesson.id === activeLesson.id;
              const isDone = completedSet.has(lesson.id);
              return (
                <button
                  key={lesson.id}
                  type="button"
                  onClick={() => selectLesson(lesson.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'bg-[#D4AF37] border-[#B58927] text-[#0B2545]'
                      : isDone
                        ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#133C73]'
                        : 'bg-white border-[#CBD5E1] text-[#334155]'
                  }`}
                >
                  {isDone ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <span>{lesson.number}.</span>
                  )}
                  <span>{lesson.title[language].split(' ').slice(0, 2).join(' ')}</span>
                </button>
              );
            })}
          </div>

          {/* Desktop Lesson Sidebar */}
          <aside className="hidden lg:flex flex-col gap-1.5 rounded-2xl border border-[#CBD5E1] bg-white p-3 shadow-sm">
            <h2 className="px-2 py-1 text-xs font-bold uppercase tracking-wider text-[#64748B]">
              Course Outline
            </h2>
            {CHESS_BASICS_LESSONS.map((lesson) => {
              const isSelected = lesson.id === activeLesson.id;
              const isDone = completedSet.has(lesson.id);
              const score = progress.quizScores[lesson.id];
              return (
                <button
                  key={lesson.id}
                  type="button"
                  onClick={() => selectLesson(lesson.id)}
                  className={`w-full text-left flex items-start gap-2.5 px-3 py-2.5 rounded-xl border transition-colors ${
                    isSelected
                      ? 'bg-[#0B2545] text-white border-[#0B2545]'
                      : 'bg-white text-[#0B2545] border-transparent hover:bg-[#F8FAFC] hover:border-[#E2E8F0]'
                  }`}
                >
                  <span className="mt-0.5 shrink-0">
                    {isDone ? (
                      <CheckCircle2 className="w-4 h-4 text-[#D4AF37]" />
                    ) : (
                      <Circle className={`w-4 h-4 ${isSelected ? 'text-[#CBD5E1]' : 'text-[#94A3B8]'}`} />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold truncate">
                        {lesson.number}. {lesson.title[language]}
                      </span>
                    </div>
                    <div
                      className={`flex items-center gap-2 text-[11px] mt-0.5 ${
                        isSelected ? 'text-[#CBD5E1]' : 'text-[#64748B]'
                      }`}
                    >
                      <span>{lesson.level}</span>
                      {typeof score === 'number' && (
                        <span className={isSelected ? 'text-[#D4AF37] font-semibold' : 'text-[#133C73] font-semibold'}>
                          · Quiz {score}%
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </aside>

          {/* Active Lesson Detail */}
          <article className="min-w-0 space-y-5">
            <div className="rounded-2xl border border-[#CBD5E1] bg-white p-5 sm:p-6 shadow-sm space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                    <span className="px-2.5 py-0.5 rounded-full bg-[#EFF6FF] text-[#133C73] border border-[#BFDBFE]">
                      Lesson {activeLesson.number} of {CHESS_BASICS_LESSONS.length}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-[#FEF9EC] text-[#0B2545] border border-[#D4AF37]">
                      {activeLesson.level}
                    </span>
                  </div>
                  <h2 className="text-xl sm:text-2xl font-display font-bold text-[#0B2545]">
                    {activeLesson.title[language]}
                  </h2>
                  <p className="text-sm text-[#475569]">{activeLesson.summary[language]}</p>
                </div>

                <button
                  type="button"
                  onClick={handleToggleCompleted}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold transition-colors shrink-0 ${
                    completedSet.has(activeLesson.id)
                      ? 'bg-[#D4AF37] border-[#B58927] text-[#0B2545]'
                      : 'bg-white border-[#CBD5E1] text-[#0B2545] hover:bg-[#F8FAFC]'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {completedSet.has(activeLesson.id) ? 'Completed' : 'Mark as Completed'}
                </button>
              </div>

              {/* Voice Player reusing existing KnightMind AI TTS */}
              <VoicePlayer
                key={activeLesson.id}
                segments={voiceSegments}
                alreadyLocalized={true}
                language={language}
                onLanguageChange={handleLanguageChange}
                showVoiceSelect={true}
                label="Play Lesson"
                onSyncStateChange={setLessonSync}
              />

              {/* Synced Explanation */}
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
                  Lesson Explanation
                </h3>
                <SyncedExplanationText
                  text={activeLesson.explanation[language]}
                  active={lessonSync?.activeStepIndex === 0}
                  activeSentenceIndex={
                    lessonSync?.activeStepIndex === 0 ? lessonSync.sentenceIndex : -1
                  }
                  completed={Boolean(lessonSync?.completedStepIndices.includes(0))}
                  className="text-sm sm:text-[15px] leading-relaxed"
                />
              </div>

              {/* Step-by-Step Instructions */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
                  Step-by-Step Guide
                </h3>
                <ol
                  className={`space-y-2 rounded-xl border p-4 transition-colors ${
                    lessonSync?.activeStepIndex === 1
                      ? 'border-[#D4AF37] bg-[#FEF9EC]'
                      : 'border-[#E2E8F0] bg-white'
                  }`}
                >
                  {activeLesson.steps[language].map((stepText, idx) => (
                    <li key={idx} className="flex items-start gap-3 text-sm text-[#334155]">
                      <span className="mt-0.5 w-6 h-6 rounded-full bg-[#0B2545] text-[#D4AF37] text-xs font-bold flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <span className="leading-relaxed">{stepText}</span>
                    </li>
                  ))}
                </ol>
              </div>
            </div>

            {/* Interactive Board or Guided First Game (Lesson 10) */}
            {activeLesson.isGuidedGame ? (
              <GuidedGamePanel language={language} />
            ) : (
              activePreset && (
                <section className="rounded-2xl border border-[#CBD5E1] bg-white p-5 sm:p-6 shadow-sm space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base sm:text-lg font-display font-bold text-[#0B2545]">
                        Interactive Practice Board
                      </h3>
                      {activePreset.goal && (
                        <p className="text-xs sm:text-sm text-[#475569] mt-0.5">
                          {activePreset.goal[language]}
                        </p>
                      )}
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full text-xs font-bold border ${
                        lessonBoardStatus.tone === 'mate'
                          ? 'bg-[#D4AF37] text-[#0B2545] border-[#B58927]'
                          : lessonBoardStatus.tone === 'check'
                            ? 'bg-[#FEF9EC] text-[#0B2545] border-[#D4AF37]'
                            : lessonBoardStatus.tone === 'draw'
                              ? 'bg-[#EFF6FF] text-[#1E40AF] border-[#BFDBFE]'
                              : 'bg-[#F8FAFC] text-[#0B2545] border-[#CBD5E1]'
                      }`}
                    >
                      {lessonBoardStatus.label}
                    </span>
                  </div>

                  {activeLesson.presets.length > 1 && (
                    <div className="flex flex-wrap gap-2">
                      {activeLesson.presets.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => handleSelectPreset(preset.id, preset.fen)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                            activePreset.id === preset.id
                              ? 'bg-[#D4AF37] border-[#B58927] text-[#0B2545]'
                              : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#334155] hover:bg-[#EFF6FF]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,440px)_1fr] gap-6 items-start">
                    <div className="space-y-3">
                      <ChessBoardWidget
                        fen={boardFen}
                        orientation={boardOrientation}
                        interactive={true}
                        allowedColor="both"
                        lastMove={boardLastMove}
                        maxWidthClass="w-full max-w-[440px]"
                        onMove={handleLessonMove}
                        onSelectPiece={setSelectedPiece}
                      />
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleSelectPreset(activePreset.id, activePreset.fen)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B2545] hover:bg-[#F8FAFC]"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Reset Board
                        </button>
                        <button
                          type="button"
                          onClick={() => setBoardOrientation((o) => (o === 'w' ? 'b' : 'w'))}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B2545] hover:bg-[#F8FAFC]"
                        >
                          <FlipVertical2 className="w-3.5 h-3.5" />
                          Flip Board
                        </button>
                      </div>
                    </div>

                    <div className="space-y-3">
                      {/* Piece movement live explanation */}
                      <div className="rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-4 space-y-2">
                        <h4 className="text-xs font-bold uppercase tracking-wider text-[#64748B] flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-[#D4AF37]" />
                          Why Squares Are Legal
                        </h4>
                        {selectedPiece ? (
                          <div className="space-y-2 text-sm text-[#334155]">
                            <p className="font-bold text-[#0B2545]">
                              {selectedPiece.color === 'w' ? 'White' : 'Black'}{' '}
                              {PIECE_NAMES[selectedPiece.type][language]} on {selectedPiece.square}
                            </p>
                            <p className="leading-relaxed">
                              {PIECE_MOVE_RULES[selectedPiece.type][language]}
                            </p>
                            {selectedPiece.legalTargets.length === 0 ? (
                              <p className="text-xs font-semibold text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-3 py-2">
                                0 legal moves from {selectedPiece.square} — this piece is either blocked or pinned to its King!
                              </p>
                            ) : (
                              <div className="text-xs text-[#475569] space-y-1 pt-1">
                                <p>
                                  <span className="font-bold text-[#0B2545]">
                                    {selectedPiece.legalTargets.length} legal move(s):
                                  </span>{' '}
                                  {Array.from(new Set(selectedPiece.legalTargets.map((t) => t.to))).join(', ')}
                                </p>
                                {selectedPiece.legalTargets.some((t) => t.captured) && (
                                  <p className="text-[#133C73] font-semibold">
                                    Capture targets:{' '}
                                    {Array.from(
                                      new Set(
                                        selectedPiece.legalTargets
                                          .filter((t) => t.captured)
                                          .map((t) => t.to),
                                      ),
                                    ).join(', ')}
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        ) : (
                          <p className="text-sm text-[#475569] leading-relaxed">
                            Tap any piece for the side to move on the board to highlight its legal destinations and see why those squares are allowed.
                          </p>
                        )}
                      </div>

                      {moveFeedback && (
                        <div className="rounded-xl border border-[#D4AF37] bg-[#FEF9EC] p-3.5 text-sm font-medium text-[#0B2545]">
                          {moveFeedback}
                        </div>
                      )}
                    </div>
                  </div>
                </section>
              )
            )}

            {/* Lesson Quiz */}
            {activeLesson.quiz.length > 0 && (
              <section className="rounded-2xl border border-[#CBD5E1] bg-white p-5 sm:p-6 shadow-sm space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <HelpCircle className="w-5 h-5 text-[#D4AF37]" />
                    <h3 className="text-base sm:text-lg font-display font-bold text-[#0B2545]">
                      Quick Knowledge Check
                    </h3>
                  </div>
                  {typeof progress.quizScores[activeLesson.id] === 'number' && (
                    <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-[#EFF6FF] text-[#133C73] border border-[#BFDBFE]">
                      Best Score: {progress.quizScores[activeLesson.id]}%
                    </span>
                  )}
                </div>

                <div className="space-y-4">
                  {activeLesson.quiz.map((q, qIdx) => {
                    const picked = quizDraft[q.id];
                    const isRight = picked === q.correctOptionId;
                    return (
                      <div key={q.id} className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-3">
                        <p className="text-sm font-bold text-[#0B2545]">
                          {qIdx + 1}. {q.question[language]}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {q.options.map((opt) => {
                            const selected = picked === opt.id;
                            let style =
                              'bg-white border-[#CBD5E1] text-[#334155] hover:bg-[#EFF6FF]';
                            if (quizSubmitted) {
                              if (opt.id === q.correctOptionId) {
                                style = 'bg-[#ECFDF5] border-[#10B981] text-[#065F46] font-bold';
                              } else if (selected && !isRight) {
                                style = 'bg-[#FEF2F2] border-[#EF4444] text-[#991B1B]';
                              }
                            } else if (selected) {
                              style = 'bg-[#0B2545] border-[#0B2545] text-white font-semibold';
                            }
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                disabled={quizSubmitted}
                                onClick={() =>
                                  setQuizDraft((prev) => ({ ...prev, [q.id]: opt.id }))
                                }
                                className={`px-3.5 py-2 rounded-lg border text-xs sm:text-sm transition-colors ${style}`}
                              >
                                {opt.text[language]}
                              </button>
                            );
                          })}
                        </div>
                        {quizSubmitted && (
                          <p
                            className={`text-xs font-medium leading-relaxed ${
                              isRight ? 'text-[#065F46]' : 'text-[#991B1B]'
                            }`}
                          >
                            {isRight ? 'Correct! ' : 'Not quite. '}
                            {q.explanation[language]}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  {!quizSubmitted ? (
                    <button
                      type="button"
                      disabled={!allQuizAnswered}
                      onClick={handleCheckQuiz}
                      className="px-4 py-2.5 rounded-xl bg-[#D4AF37] border border-[#B58927] text-xs font-bold text-[#0B2545] hover:bg-[#E2C258] disabled:opacity-40"
                    >
                      Check Quiz Answers
                    </button>
                  ) : (
                    <>
                      <span className="text-sm font-bold text-[#0B2545]">
                        Score: {quizCorrectCount}/{activeLesson.quiz.length} ({quizPercent}%)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setQuizSubmitted(false);
                          setQuizDraft({});
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B2545] hover:bg-[#F8FAFC]"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Retake Quiz
                      </button>
                    </>
                  )}
                </div>
              </section>
            )}

            {/* Previous / Next Navigation */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <button
                type="button"
                disabled={activeLessonIndex === 0}
                onClick={() => selectLesson(CHESS_BASICS_LESSONS[activeLessonIndex - 1].id)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#CBD5E1] bg-white text-xs sm:text-sm font-semibold text-[#0B2545] hover:bg-[#F8FAFC] disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" />
                Previous Lesson
              </button>
              <button
                type="button"
                disabled={activeLessonIndex >= CHESS_BASICS_LESSONS.length - 1}
                onClick={() => selectLesson(CHESS_BASICS_LESSONS[activeLessonIndex + 1].id)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0B2545] text-white text-xs sm:text-sm font-semibold hover:bg-[#133C73] disabled:opacity-40"
              >
                Next Lesson
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </article>
        </div>
      )}

      {/* TAB 2: GUIDED FIRST GAME */}
      {activeTab === 'guided' && <GuidedGamePanel language={language} />}

      {/* TAB 3: DAILY PUZZLE & BEGINNER PRACTICE */}
      {activeTab === 'practice' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
          {/* Daily Beginner Puzzle */}
          <section className="rounded-2xl border border-[#CBD5E1] bg-white p-5 sm:p-6 shadow-sm space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#B58927]">
                  <Puzzle className="w-3.5 h-3.5" />
                  <span>{puzzleIdx === todayIdx ? 'Today’s Beginner Puzzle' : 'Practice Puzzle'}</span>
                </div>
                <h2 className="text-lg font-display font-bold text-[#0B2545] mt-0.5">
                  {activePuzzle.title} · {activePuzzle.theme}
                </h2>
                <p className="text-xs sm:text-sm text-[#475569] mt-0.5">
                  {activePuzzle.prompt[language]}
                </p>
              </div>
              {progress.solvedPuzzleIds.includes(activePuzzle.id) && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#D4AF37] text-[#0B2545] text-xs font-bold">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Solved
                </span>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {DAILY_BEGINNER_PUZZLES.map((pz, idx) => {
                const solved = progress.solvedPuzzleIds.includes(pz.id);
                return (
                  <button
                    key={pz.id}
                    type="button"
                    onClick={() => setPuzzleIdx(idx)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border ${
                      idx === puzzleIdx
                        ? 'bg-[#0B2545] text-white border-[#0B2545]'
                        : solved
                          ? 'bg-[#EFF6FF] text-[#133C73] border-[#BFDBFE]'
                          : 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1]'
                    }`}
                  >
                    {solved && <CheckCircle2 className="w-3 h-3 text-[#D4AF37]" />}
                    <span>#{idx + 1}</span>
                  </button>
                );
              })}
            </div>

            <ChessBoardWidget
              fen={puzzleFen}
              orientation={activePuzzle.fen.includes(' b ') ? 'b' : 'w'}
              interactive={puzzleStatus !== 'solved'}
              allowedColor={activePuzzle.fen.includes(' b ') ? 'b' : 'w'}
              lastMove={puzzleLastMove}
              maxWidthClass="w-full max-w-[420px]"
              onMove={handlePuzzleMove}
            />

            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setPuzzleHintShown((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#D4AF37] bg-[#FEF9EC] text-xs font-semibold text-[#0B2545]"
              >
                <Lightbulb className="w-3.5 h-3.5 text-[#B58927]" />
                {puzzleHintShown ? 'Hide Hint' : 'Show Hint'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPuzzleFen(activePuzzle.fen);
                  setPuzzleLastMove(null);
                  setPuzzleStatus('playing');
                  setPuzzleMessage(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B2545] hover:bg-[#F8FAFC]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Puzzle
              </button>
            </div>

            {puzzleHintShown && (
              <div className="rounded-xl border border-[#D4AF37] bg-[#FEF9EC] p-3 text-xs sm:text-sm text-[#0B2545]">
                <span className="font-bold">Hint: </span>
                {activePuzzle.hint[language]}
              </div>
            )}

            {puzzleMessage && (
              <div
                className={`rounded-xl border p-3 text-xs sm:text-sm font-medium ${
                  puzzleStatus === 'solved'
                    ? 'bg-[#ECFDF5] border-[#10B981] text-[#065F46]'
                    : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                }`}
              >
                {puzzleMessage}
              </div>
            )}
          </section>

          {/* Beginner Practice vs Stockfish */}
          <section className="rounded-2xl border border-[#CBD5E1] bg-white p-5 sm:p-6 shadow-sm space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#133C73]">
                  <Gamepad2 className="w-3.5 h-3.5" />
                  <span>Beginner Practice Mode</span>
                </div>
                <h2 className="text-lg font-display font-bold text-[#0B2545] mt-0.5">
                  Play vs Stockfish (Beginner)
                </h2>
                <p className="text-xs sm:text-sm text-[#475569] mt-0.5">
                  Play White with real legal move rules, castling, en passant, promotion, undo, and restart.
                </p>
              </div>
              <span
                className={`px-2.5 py-1 rounded-full text-xs font-bold border ${
                  practiceStatus.tone === 'mate'
                    ? 'bg-[#D4AF37] text-[#0B2545] border-[#B58927]'
                    : practiceStatus.tone === 'check'
                      ? 'bg-[#FEF9EC] text-[#0B2545] border-[#D4AF37]'
                      : practiceStatus.tone === 'draw'
                        ? 'bg-[#EFF6FF] text-[#1E40AF] border-[#BFDBFE]'
                        : 'bg-[#F8FAFC] text-[#0B2545] border-[#CBD5E1]'
                }`}
              >
                {botThinking ? 'Bot thinking...' : practiceStatus.label}
              </span>
            </div>

            <ChessBoardWidget
              fen={practiceFen}
              orientation={practiceOrientation}
              interactive={!botThinking}
              allowedColor="w"
              lastMove={practiceLastMove}
              maxWidthClass="w-full max-w-[420px]"
              onMove={handlePracticeMove}
            />

            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                disabled={practiceHistory.length === 0}
                onClick={handlePracticeUndo}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B2545] hover:bg-[#F8FAFC] disabled:opacity-40"
              >
                <Undo2 className="w-3.5 h-3.5" />
                Undo
              </button>
              <button
                type="button"
                onClick={handlePracticeRestart}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B2545] hover:bg-[#F8FAFC]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restart
              </button>
              <button
                type="button"
                onClick={() => setPracticeOrientation((o) => (o === 'w' ? 'b' : 'w'))}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B2545] hover:bg-[#F8FAFC]"
              >
                <FlipVertical2 className="w-3.5 h-3.5" />
                Flip
              </button>
            </div>

            {practiceError && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
                <span>{practiceError}</span>
                <button
                  type="button"
                  onClick={() => void triggerBotReply(practiceFen)}
                  className="px-2.5 py-1 rounded-lg bg-[#0B2545] text-white font-semibold"
                >
                  Retry Bot Move
                </button>
              </div>
            )}

            {practiceHistory.length > 0 && (
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B] mb-1.5">
                  Moves Played
                </p>
                <div className="flex flex-wrap gap-1.5 font-mono text-xs text-[#0B2545]">
                  {practiceHistory.map((h, i) => (
                    <span
                      key={i}
                      className="px-2 py-0.5 rounded bg-white border border-[#E2E8F0]"
                    >
                      {i % 2 === 0 ? `${Math.floor(i / 2) + 1}. ` : ''}
                      {h.san}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 4: GLOSSARY & REAL BADGES */}
      {activeTab === 'glossary' && (
        <div className="space-y-6">
          {/* Badges */}
          <section className="rounded-2xl border border-[#CBD5E1] bg-white p-5 sm:p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Trophy className="w-5 h-5 text-[#D4AF37]" />
                <h2 className="text-lg font-display font-bold text-[#0B2545]">
                  Achievement Badges
                </h2>
              </div>
              <span className="text-xs font-semibold text-[#475569]">
                {badges.filter((b) => b.unlocked).length}/{badges.length} Unlocked
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {badges.map((badge) => (
                <div
                  key={badge.id}
                  className={`rounded-xl border p-4 space-y-1.5 ${
                    badge.unlocked
                      ? 'bg-[#FEF9EC] border-[#D4AF37]'
                      : 'bg-[#F8FAFC] border-[#E2E8F0]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#0B2545]">{badge.title}</span>
                    {badge.unlocked ? (
                      <Award className="w-4 h-4 text-[#B58927] shrink-0" />
                    ) : (
                      <Lock className="w-4 h-4 text-[#94A3B8] shrink-0" />
                    )}
                  </div>
                  <p className="text-xs text-[#475569] leading-relaxed">{badge.description}</p>
                  <p
                    className={`text-[11px] font-bold ${
                      badge.unlocked ? 'text-[#B58927]' : 'text-[#64748B]'
                    }`}
                  >
                    {badge.unlocked ? 'Unlocked' : badge.requirementLabel}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* Searchable Glossary */}
          <section className="rounded-2xl border border-[#CBD5E1] bg-white p-5 sm:p-6 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h2 className="text-lg font-display font-bold text-[#0B2545]">
                Beginner Chess Glossary ({filteredGlossary.length})
              </h2>
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={glossaryQuery}
                  onChange={(e) => setGlossaryQuery(e.target.value)}
                  placeholder="Search chess terms..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-sm text-[#0B2545] focus:outline-none focus:border-[#1E40AF]"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {GLOSSARY_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setGlossaryCategory(cat)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    glossaryCategory === cat
                      ? 'bg-[#0B2545] text-white border-[#0B2545]'
                      : 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1] hover:bg-[#EFF6FF]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            {filteredGlossary.length === 0 ? (
              <p className="text-sm text-[#64748B] py-4 text-center">
                No glossary terms match "{glossaryQuery}".
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {filteredGlossary.map((item) => (
                  <div
                    key={item.term}
                    className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-[#0B2545]">{item.term}</h3>
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#EFF6FF] text-[#133C73]">
                        {item.category}
                      </span>
                    </div>
                    <p className="text-xs text-[#334155] leading-relaxed">
                      {item.definition[language]}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

export default ChessBasicsPage;
