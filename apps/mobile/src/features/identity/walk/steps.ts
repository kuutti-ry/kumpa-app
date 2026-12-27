import { PHOTOS_FOR_COMPLETENESS, type ProfileFieldKey } from "@kuutti/schema";
import type { HeldAnswers } from "../held-answers";

/**
 * The walk before the bank, in the designers' order (#863, ADR-010 §23): what
 * the app cannot be used without, then nine screens nobody has to answer,
 * then the photos and one's own words. The identity label shares the gender's
 * number and is asked after a non-binary gender only (ADR-019 §1); the offer
 * stands between the first part and the second and has no number.
 */
const FIRST_STEPS = [
  "name",
  "gender",
  "seeks",
  "ages",
  "intent",
  "monogamy",
  "height",
  "home",
] as const;
const ABOUT_STEPS = [
  "religion",
  "politics",
  "lifestyle",
  "kids",
  "education",
  "work",
  "languages",
  "hobbies",
  "zodiac",
] as const;
const WORD_STEPS = ["prompts", "bio"] as const;

type FirstStep = (typeof FIRST_STEPS)[number];
type AboutStep = (typeof ABOUT_STEPS)[number];
type WordStep = (typeof WORD_STEPS)[number];
export type WalkStep = FirstStep | "identityLabel" | "offer" | AboutStep | "photos" | WordStep;

const ORDER: readonly WalkStep[] = [
  "name",
  "gender",
  "identityLabel",
  "seeks",
  "ages",
  "intent",
  "monogamy",
  "height",
  "home",
  "offer",
  ...ABOUT_STEPS,
  "photos",
  ...WORD_STEPS,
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

/** The screens a person may leave with "Ask me later". */
export const OPTIONAL_STEPS: ReadonlySet<WalkStep> = new Set<WalkStep>([
  "monogamy",
  "height",
  ...ABOUT_STEPS,
  ...WORD_STEPS,
]);

/** What the walk knows beyond the answers: whether the offer to finish the profile was turned down. */
type Way = { gender: HeldAnswers["gender"] | null; skipped: boolean };

/** Whether a screen is on this person's way at all. */
function onTheWay(step: WalkStep, { gender, skipped }: Way): boolean {
  if (step === "identityLabel") return gender === "non_binary";
  if (!skipped) return true;
  // "Not now" at the offer passes everything nobody has to answer: the nine and the words.
  return (
    !(ABOUT_STEPS as readonly WalkStep[]).includes(step) && step !== "prompts" && step !== "bio"
  );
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

/** The walk's last screen: the photos after "Not now" at the offer, else the person's own words. */
const lastOf = (skipped: boolean): WalkStep => (skipped ? "photos" : "bio");

/**
 * Where a walk picks up again: the screen it stood on, as long as everything
 * the screens before it must have is still held; otherwise the first of those
 * without an answer. A walk that was done opens at its last screen, which is
 * where Back from the terms leads. Past the photos with fewer than two, it is
 * the photos, whose own Continue waits for two. The consent for sensitive
 * answers sends nobody back: the terms ask it where the run no longer has it.
 */
export function startOf(held: HeldAnswers | null): WalkStep {
  const open: WalkStep | null = !held?.name?.trim()
    ? "name"
    : !held.gender
      ? "gender"
      : !held.seeks
        ? "seeks"
        : !held.ageWindow
          ? "ages"
          : held.fields?.intent === undefined
            ? "intent"
            : !held.postalCode
              ? "home"
              : null;
  const marked = walkDone(held)
    ? lastOf(held?.passed === true)
    : (ORDER as readonly string[]).includes(held?.step ?? "")
      ? (held?.step as WalkStep)
      : null;
  if (open !== null) {
    return marked !== null && ORDER.indexOf(marked) < ORDER.indexOf(open) ? marked : open;
  }
  if (marked === null) return "offer";
  const short = (held?.photos?.length ?? 0) < PHOTOS_FOR_COMPLETENESS;
  return short && ORDER.indexOf(marked) > ORDER.indexOf("photos") ? "photos" : marked;
}

/** Which numbered counter a screen stands under, and where in it. */
export function counterOf(
  step: WalkStep,
): { kind: "step" | "about" | "words"; step: number; total: number } | null {
  const first = FIRST_STEPS.indexOf((step === "identityLabel" ? "gender" : step) as FirstStep);
  if (first >= 0) return { kind: "step", step: first + 1, total: FIRST_STEPS.length };
  const about = ABOUT_STEPS.indexOf(step as AboutStep);
  if (about >= 0) return { kind: "about", step: about + 1, total: ABOUT_STEPS.length };
  const words = WORD_STEPS.indexOf(step as WordStep);
  if (words >= 0) return { kind: "words", step: words + 1, total: WORD_STEPS.length };
  return null;
}
