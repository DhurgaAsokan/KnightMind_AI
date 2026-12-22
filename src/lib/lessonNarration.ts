import type { VoiceSegment } from '../components/VoicePlayer';
import type { AnalyzedLessonDraft, ChessLesson, LessonStep } from '../types/chess';

function cleanSpokenSentence(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`#|>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function ensureSentenceEnding(text: string): string {
  const cleaned = cleanSpokenSentence(text);
  if (!cleaned) return '';
  return /[.!?।]$/.test(cleaned) ? cleaned : `${cleaned}.`;
}

function dedupeNormalize(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\u0B80-\u0BFF]/g, '');
}

/**
 * Builds chronological VoiceSegments directly from the exact displayed lesson text.
 * Guarantees audio always matches the displayed summary, step explanations, and takeaways.
 */
export function buildOrderedLessonNarration(
  lesson: Pick<
    AnalyzedLessonDraft | ChessLesson,
    | 'title'
    | 'summary'
    | 'mainConcept'
    | 'concepts'
    | 'advantagesDisadvantages'
    | 'tacticalIdeas'
    | 'mistakesToAvoid'
    | 'takeaways'
  > & {
    steps?: Array<
      Pick<LessonStep, 'stepIndex' | 'title' | 'bestMoveSan' | 'explanation' | 'voiceScript'> & {
        stepId?: string;
      }
    >;
  },
): VoiceSegment[] {
  const segments: VoiceSegment[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (
    title: string,
    rawLines: string[],
    stepIndex?: number,
    stepId?: string,
  ) => {
    const validLines = rawLines
      .map(ensureSentenceEnding)
      .filter((line) => {
        if (!line) return false;
        const norm = dedupeNormalize(line);
        if (!norm || seenKeys.has(norm)) return false;
        seenKeys.add(norm);
        return true;
      });
    if (validLines.length === 0) return;
    segments.push({
      title,
      text: validLines.join(' '),
      ...(typeof stepIndex === 'number' ? { stepIndex } : {}),
      ...(stepId ? { stepId } : {}),
    });
  };

  // Summary introduction matching displayed title & summary verbatim
  const introLines: string[] = [];
  if (lesson.title?.trim()) {
    introLines.push(cleanSpokenSentence(lesson.title));
  }
  if (lesson.summary?.trim()) {
    introLines.push(lesson.summary);
  }
  pushUnique('Lesson Summary', introLines, undefined, 'intro');

  // Main concept & principles if present
  const conceptLines: string[] = [];
  if (lesson.mainConcept?.trim()) {
    conceptLines.push(cleanSpokenSentence(lesson.mainConcept));
  }
  const principles = (lesson.concepts ?? []).map(cleanSpokenSentence).filter(Boolean);
  if (principles.length > 0) {
    conceptLines.push(principles.map(ensureSentenceEnding).join(' '));
  }
  pushUnique('Core Concepts', conceptLines, undefined, 'concepts');

  // Step-by-step explanations matching the EXACT displayed step explanation text
  const steps = lesson.steps ?? [];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const stepTitle = cleanSpokenSentence(step.title || `Step ${i + 1}`);
    const displayedExplanation = cleanSpokenSentence(step.explanation || '');
    if (!displayedExplanation) continue;

    pushUnique(
      step.bestMoveSan ? `${stepTitle} (${step.bestMoveSan})` : stepTitle,
      [displayedExplanation],
      step.stepIndex ?? i,
      step.stepId || `step-${i + 1}`,
    );
  }

  if (lesson.advantagesDisadvantages?.trim()) {
    pushUnique(
      'Strategic Balance',
      [cleanSpokenSentence(lesson.advantagesDisadvantages)],
      undefined,
      'balance',
    );
  }

  const tactical = (lesson.tacticalIdeas ?? []).map(cleanSpokenSentence).filter(Boolean);
  if (tactical.length > 0) {
    pushUnique(
      'Tactical Ideas',
      [tactical.map(ensureSentenceEnding).join(' ')],
      undefined,
      'tactics',
    );
  }

  const mistakes = (lesson.mistakesToAvoid ?? []).map(cleanSpokenSentence).filter(Boolean);
  if (mistakes.length > 0) {
    pushUnique(
      'Mistakes to Avoid',
      [mistakes.map(ensureSentenceEnding).join(' ')],
      undefined,
      'mistakes',
    );
  }

  const takeaways = (lesson.takeaways ?? []).map(cleanSpokenSentence).filter(Boolean);
  if (takeaways.length > 0) {
    pushUnique(
      'Key Takeaways',
      [takeaways.map(ensureSentenceEnding).join(' ')],
      undefined,
      'takeaways',
    );
  }

  return segments;
}
