import {
  PHOTOS_FOR_COMPLETENESS,
  PROMPTS_FOR_COMPLETENESS,
  type ProfileFieldKey,
} from "@kuutti/schema";
import type { HeldAnswers } from "../held-answers";

/**
 * The walk before the bank in its four parts (#863, ADR-010 §23; the
 * maintainer, 28/12/2026): about oneself and whom one looks for, which a card
 * is not shown without, but for the structure of the relationship; seven
 * screens nobody has to answer; and what others see, read and hear, the last
 * of these (ADR-086) theirs to pass too.
 */
const PARTS = {
  about: ["name", "gender", "height", "home", "education", "languages"],
  seek: ["seeks", "ages", "intent", "monogamy"],
  more: ["religion", "politics", "lifestyle", "kids", "work", "hobbies", "zodiac"],
  words: ["photos", "prompts", "voice", "bio"],
} as const;

type Part = keyof typeof PARTS;
/**
 * The identity label shares the gender's number and is asked after a
 * non-binary gender only (ADR-019 §1); the offer to go on to what can be left
 * out stands before the third part and has no number.
 */
export type WalkStep = (typeof PARTS)[Part][number] | "identityLabel" | "offer";

const ORDER: readonly WalkStep[] = [
  "name",
  "gender",
  "identityLabel",
  "height",
  "home",
  "education",
  "languages",
  ...PARTS.seek,
  "offer",
  ...PARTS.more,
  ...PARTS.words,
];

/** The profile's answers a screen asks, in the order it asks them. */
export const STEP_FIELDS: Partial<Record<WalkStep, readonly ProfileFieldKey[]>> = {
  identityLabel: ["identityLabel"],
  intent: ["intent"],
  monogamy: ["monogamy"],
  height: ["height"],
  religion: ["religion"],
  politics: ["politics"],
  lifestyle: ["smoking", "nicotine", "drinking", "drugsAttitude", "exercise", "pets"],
  kids: ["hasKids", "wantsKids"],
  education: ["education", "university", "guild"],
  work: ["status", "field", "hideFromField", "occupationTitle"],
  languages: ["languages"],
  hobbies: ["hobbies"],
  zodiac: ["zodiac"],
};

/** What "Not now" at the offer passes: everything nobody has to answer from there on. */
const PASSED: ReadonlySet<WalkStep> = new Set<WalkStep>([...PARTS.more, "voice", "bio"]);

/** The screens a person may leave with "Ask me later". */
export const OPTIONAL_STEPS: ReadonlySet<WalkStep> = new Set<WalkStep>(["monogamy", ...PASSED]);

/** What the walk knows beyond the answers: whether the offer to tell more was turned down. */
type Way = { gender: HeldAnswers["gender"] | null; skipped: boolean };

/** Whether a screen is on this person's way at all. */
function onTheWay(step: WalkStep, { gender, skipped }: Way): boolean {
  if (step === "identityLabel") return gender === "non_binary";
  return !skipped || !PASSED.has(step);
}

/** The screen after this one, or "done" after the last: the terms come next. */
export function stepAfter(step: WalkStep, way: Way): WalkStep | "done" {
  for (let at = ORDER.indexOf(step) + 1; at < ORDER.length; at += 1) {
    const next = ORDER[at];
    if (next !== undefined && onTheWay(next, way)) return next;
  }
  return "done";
}

/** The screen before this one, or null before the first: the app's first screen. */
export function stepBefore(step: WalkStep, way: Way): WalkStep | null {
  for (let at = ORDER.indexOf(step) - 1; at >= 0; at -= 1) {
    const before = ORDER[at];
    if (before !== undefined && onTheWay(before, way)) return before;
  }
  return null;
}

/**
 * What a walk walked to its end holds as the screen to go on from: the terms
 * come next, and no screen of the walk.
 */
export const WALK_DONE = "terms";

/**
 * Whether the walk was walked to its end. Two photos alone do not say so: an
 * app the phone closed under the photo picker still has the photos' screen to
 * leave and, where the offer was taken, the person's own words to ask (seen
 * on an iPhone, 27/12/2026: the first screen's Continue went past both).
 */
export const walkDone = (held: HeldAnswers | null): boolean => held?.step === WALK_DONE;

/** The walk's last screen: the questions after "Not now" at the offer, else the few words about oneself. */
const lastOf = (skipped: boolean): WalkStep => (skipped ? "prompts" : "bio");

/**
 * What each screen must leave before the walk goes past it, in the walk's
 * order: a card is shown to nobody without it. The consent for sensitive
 * answers is not among them: the terms ask it where the run no longer has it.
 */
const MUST: readonly (readonly [WalkStep, (held: HeldAnswers) => boolean])[] = [
  ["name", (held) => (held.name ?? "").trim().length > 0],
  ["gender", (held) => held.gender !== undefined],
  ["height", (held) => held.fields?.height !== undefined],
  ["home", (held) => held.postalCode !== undefined],
  ["education", (held) => held.fields?.education !== undefined],
  ["languages", (held) => held.fields?.languages !== undefined],
  ["seeks", (held) => held.seeks !== undefined],
  ["ages", (held) => held.ageWindow !== undefined],
  ["intent", (held) => held.fields?.intent !== undefined],
  ["photos", (held) => (held.photos?.length ?? 0) >= PHOTOS_FOR_COMPLETENESS],
  ["prompts", (held) => (held.prompts?.length ?? 0) >= PROMPTS_FOR_COMPLETENESS],
];

/** The first screen whose answer is still to give, or undefined with every one held. */
const openStep = (held: HeldAnswers | null) =>
  MUST.find(([, has]) => held === null || !has(held))?.[0];

/** Whether everything a card is not shown without is answered, so the terms come next. */
export const answeredAll = (held: HeldAnswers | null): boolean => openStep(held) === undefined;

const placeOf = (step: WalkStep): number => ORDER.indexOf(step);

/**
 * Where a walk picks up again: the screen it stood on, as long as everything
 * the screens before it must have is still held; otherwise the first of those
 * without an answer. A walk that was done opens at its last screen, which is
 * where Back from the terms leads. One that names no screen of the walk goes
 * on from the offer, once the parts before it are answered.
 */
export function startOf(held: HeldAnswers | null): WalkStep {
  const marked = walkDone(held)
    ? lastOf(held?.passed === true)
    : (ORDER.find((step) => step === held?.step) ?? "offer");
  const open = openStep(held);
  return open !== undefined && placeOf(open) < placeOf(marked) ? open : marked;
}

/** Which part of the walk a screen is of, and where in it, counting the screens on this person's way. */
export function counterOf(
  step: WalkStep,
  skipped: boolean,
): { kind: Part; step: number; total: number } | null {
  const counted = step === "identityLabel" ? "gender" : step;
  for (const kind of Object.keys(PARTS) as Part[]) {
    const steps = (PARTS[kind] as readonly WalkStep[]).filter((one) =>
      onTheWay(one, { gender: null, skipped }),
    );
    const at = steps.indexOf(counted);
    if (at >= 0) return { kind, step: at + 1, total: steps.length };
  }
  return null;
}
