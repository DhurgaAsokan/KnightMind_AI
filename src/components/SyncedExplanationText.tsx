import React, { useMemo } from 'react';

export function splitIntoSentences(text: string): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  const parts = cleaned.match(/[^.!?\n]+(?:[.!?]+|$)/g) ?? [cleaned];
  return parts.map((p) => p.trim()).filter(Boolean);
}

/**
 * Estimates which sentence index is currently being spoken from a 0..1 playback
 * ratio, weighted by each sentence's character length. Honest sentence-level
 * sync (not fake per-word timestamps).
 */
export function computeSentenceIndexFromRatio(sentences: string[], ratio: number): number {
  if (sentences.length <= 1) return 0;
  const clamped = Math.max(0, Math.min(1, ratio));
  if (clamped >= 0.999) return sentences.length - 1;
  const lengths = sentences.map((s) => Math.max(1, s.length));
  const total = lengths.reduce((sum, l) => sum + l, 0);
  const target = clamped * total;
  let acc = 0;
  for (let i = 0; i < lengths.length; i++) {
    acc += lengths[i];
    if (target < acc) return i;
  }
  return sentences.length - 1;
}

interface SyncedExplanationTextProps {
  text: string;
  /** When true, applies sentence-level highlighting and completed colors. */
  active: boolean;
  /** Index of the currently spoken sentence (0-based). -1 means not started yet. */
  activeSentenceIndex: number;
  /** Whether all sentences of this block have finished playing. */
  completed?: boolean;
  className?: string;
}

export function SyncedExplanationText({
  text,
  active,
  activeSentenceIndex,
  completed = false,
  className = 'text-sm leading-relaxed',
}: SyncedExplanationTextProps) {
  const sentences = useMemo(() => splitIntoSentences(text), [text]);

  if (!active && !completed) {
    return <p className={`${className} text-[#334155] whitespace-pre-line`}>{text}</p>;
  }

  return (
    <p className={`${className} space-x-1`}>
      {sentences.map((sentence, idx) => {
        const isCurrent = active && !completed && idx === activeSentenceIndex;
        const isDone = completed || (active && activeSentenceIndex >= 0 && idx < activeSentenceIndex);
        let stateClass = 'text-[#334155] transition-colors duration-200 rounded px-0.5';
        if (isCurrent) {
          stateClass =
            'synced-sentence-active bg-[#FEF3C7] text-[#0B2545] font-semibold ring-1 ring-[#D4AF37] rounded px-1 py-0.5 transition-colors duration-200';
        } else if (isDone) {
          stateClass =
            'synced-sentence-done bg-[#ECFDF5] text-[#065F46] rounded px-0.5 transition-colors duration-200';
        }
        return (
          <span key={`${idx}-${sentence.slice(0, 12)}`} className={stateClass}>
            {sentence}
          </span>
        );
      })}
    </p>
  );
}
