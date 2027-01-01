import { VOICE_ONLY_KEYS, VOICE_QUESTION_KEYS, type VoiceQuestionKey } from "@kuutti/schema";
import type { ReactNode } from "react";
import { OtherQuestions } from "@/components/OtherQuestions";
import { useQuestionDeck } from "@/lib/question-deck";

/** The seven questions the designers draw, in their order: four of the written ones and the voice's own three. */
const DRAWN: readonly VoiceQuestionKey[] = [
  "sunday",
  "first_date",
  "last_laugh",
  "ask_me",
  ...VOICE_ONLY_KEYS,
];
/**
 * How many stand on the page at a time: as many as leave the recorder under
 * them in sight on an average phone (the maintainer, 01/01/2027).
 */
const AT_A_TIME = 6;
/** Every question there is, the drawn ones first: one list for good, which a phone's deck counts on. */
const QUESTIONS: readonly VoiceQuestionKey[] = [
  ...DRAWN,
  ...VOICE_QUESTION_KEYS.filter((key) => !DRAWN.includes(key)),
];

/**
 * The questions offered to be answered aloud, a few at a time, and the button
 * that brings others, which a page draws in its corner, as it does over the
 * written ones (`usePrompts`). The first to come are those the designers draw;
 * the rest come in an order of this phone's own (`question-deck.ts`). The one
 * picked stays in sight whatever others are brought.
 */
export function useVoiceQuestions(
  question: VoiceQuestionKey | null,
  /** Questions answered in writing already: they are not offered again. */
  taken: readonly string[],
): { offered: readonly VoiceQuestionKey[]; others: ReactNode } {
  const { page, others } = useQuestionDeck({
    kept: "voiceDeck",
    keys: QUESTIONS,
    shown: AT_A_TIME,
    standing: DRAWN.length,
    taken,
  });
  const next = page ?? [];
  return {
    offered:
      question === null || next.includes(question)
        ? next
        : [question, ...next.slice(0, AT_A_TIME - 1)],
    others: <OtherQuestions disabled={page === null} onOthers={others} />,
  };
}
