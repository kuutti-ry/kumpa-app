import {
  PAGE_FIELDS,
  PHOTOS_FOR_COMPLETENESS,
  PROFILE_PARTS,
  PROMPTS_FOR_COMPLETENESS,
  type ProfileFieldKey,
  type ProfilePage,
} from "@kuutti/schema";
import type { HeldAnswers } from "../held-answers";

/**
 * The profile's pages nobody has to answer (#958; the maintainer, 31/12/2026).
 * They are asked after the bank (`identity/after`), and never before it.
 */
const LATER = [...PROFILE_PARTS.more, "ages", "monogamy", "voice", "bio"] as const;
type AskedPage = Exclude<ProfilePage, (typeof LATER)[number]>;

/**
 * The screens between two parts (#958; the maintainer, 31/12/2026): a picture
 * and what comes next. They ask nothing, have no number, and Back passes them.
 */
const BETWEEN_STEPS = ["toSeek", "toPhotos", "toBank"] as const;
export type BetweenStep = (typeof BETWEEN_STEPS)[number];

export type WalkStep = AskedPage | BetweenStep;

export const isBetween = (step: WalkStep): step is BetweenStep =>
  (BETWEEN_STEPS as readonly WalkStep[]).includes(step);

const asked = (pages: readonly ProfilePage[]): AskedPage[] =>
  pages.filter((page): page is AskedPage => !(LATER as readonly ProfilePage[]).includes(page));

type WalkPart = "about" | "seek" | "words";
/** The walk's three counted parts, in the profile's order (`PROFILE_PARTS`). */
const PARTS: Readonly<Record<WalkPart, readonly WalkStep[]>> = {
  about: asked(PROFILE_PARTS.about),
  seek: asked(PROFILE_PARTS.seek),
  words: asked(PROFILE_PARTS.words),
};

/**
 * The walk before the bank (#863, #958, ADR-010 §23): only what onboarding
 * waits for, about oneself, whom one looks for, then the photos and the
 * questions, with a screen to breathe after each part.
 */
const ORDER: readonly WalkStep[] = [
  ...PARTS.about,
  "toSeek",
  ...PARTS.seek,
  "toPhotos",
  ...PARTS.words,
  "toBank",
];

/** The profile's answers a screen asks, in the order it asks them. */
export const STEP_FIELDS: Partial<Record<WalkStep, readonly ProfileFieldKey[]>> = {
  height: PAGE_FIELDS.height,
  education: PAGE_FIELDS.education,
  languages: PAGE_FIELDS.languages,
  kids: PAGE_FIELDS.kids,
  smoking: PAGE_FIELDS.smoking,
  intent: PAGE_FIELDS.intent,
};

/**
 * Those of them its way on waits for; the rest may be left empty. Only this
 * walk waits for having kids, wanting them and smoking: a card without them is
 * shown, and a filter reads the silence (#958; the maintainer, 31/12/2026).
 * "Prefer not to say" is an answer.
 */
const NEEDED: Partial<Record<WalkStep, readonly ProfileFieldKey[]>> = {
  ...STEP_FIELDS,
  education: ["education"],
  smoking: ["smoking"],
};
export const neededOf = (step: WalkStep): readonly ProfileFieldKey[] => NEEDED[step] ?? [];

/** The screen after this one, or "done" after the last: the terms come next. */
export const stepAfter = (step: WalkStep): WalkStep | "done" =>
  ORDER[ORDER.indexOf(step) + 1] ?? "done";

/** The screen before this one that asks something, or null before the first: the app's first screen. */
export const stepBefore = (step: WalkStep): WalkStep | null =>
  ORDER.slice(0, ORDER.indexOf(step)).findLast((before) => !isBetween(before)) ?? null;

/**
 * What a walk walked to its end holds as the screen to go on from: the terms
 * come next, and no screen of the walk.
 */
export const WALK_DONE = "terms";

/**
 * Whether the walk was walked to its end. Two photos alone do not say so: an
 * app the phone closed under the photo picker still has the photos' screen to
 * leave (seen on an iPhone, 27/12/2026: the first screen's Continue went past it).
 */
export const walkDone = (held: HeldAnswers | null): boolean => held?.step === WALK_DONE;

/** The walk's last question, where Back from the terms leads. */
const LAST = "prompts" satisfies WalkStep;

const answers =
  (step: WalkStep) =>
  ({ fields }: HeldAnswers): boolean =>
    neededOf(step).every((field) => fields?.[field] !== undefined);

/**
 * What each screen must leave before the walk goes past it, in the walk's
 * order. Photos the phone could not open are the one thing the walk lets go of
 * (#922). The gender in more detail is not among them, since nobody has to give
 * it. The consent whom one seeks needs is no answer of the walk: the terms'
 * screen asks it (`AgreeScreen`).
 */
const MUST: readonly (readonly [WalkStep, (held: HeldAnswers) => boolean])[] = [
  ["name", (held) => (held.name ?? "").trim().length > 0],
  ["gender", (held) => held.gender !== undefined],
  ["height", answers("height")],
  ["home", (held) => held.postalCode !== undefined],
  ["education", answers("education")],
  ["languages", answers("languages")],
  ["kids", answers("kids")],
  ["smoking", answers("smoking")],
  ["seeks", (held) => held.seeks !== undefined],
  ["intent", answers("intent")],
  [
    "photos",
    (held) => (held.photos?.length ?? 0) >= PHOTOS_FOR_COMPLETENESS || held.withoutPhotos === true,
  ],
  ["prompts", (held) => (held.prompts?.length ?? 0) >= PROMPTS_FOR_COMPLETENESS],
];

/** The first screen whose answer is still to give, or undefined with every one held. */
const openStep = (held: HeldAnswers | null) =>
  MUST.find(([, has]) => held === null || !has(held))?.[0];

/** Whether everything the walk waits for is answered, so the terms come next. */
export const answeredAll = (held: HeldAnswers | null): boolean => openStep(held) === undefined;

const placeOf = (step: WalkStep): number => ORDER.indexOf(step);

/**
 * Where a walk picks up again: the screen it stood on, as long as everything
 * the screens before it must have is still held; otherwise the first of those
 * without an answer. A walk that was done opens at its last question, which is
 * where Back from the terms leads. One that names no screen of the walk, as the
 * offer, the ages and every optional one an app from before #958 stood on, and
 * the gender in more detail when it had a screen of its own, goes on from the
 * first answer still missing.
 */
export function startOf(held: HeldAnswers | null): WalkStep {
  const marked = ORDER.find((step) => step === held?.step) ?? LAST;
  const open = openStep(held);
  return open !== undefined && placeOf(open) < placeOf(marked) ? open : marked;
}

/** Which part of the walk a screen is of, and where in it. */
export function counterOf(step: WalkStep): { kind: WalkPart; step: number; total: number } | null {
  for (const kind of Object.keys(PARTS) as WalkPart[]) {
    const steps = PARTS[kind];
    const at = steps.indexOf(step);
    if (at >= 0) return { kind, step: at + 1, total: steps.length };
  }
  return null;
}
