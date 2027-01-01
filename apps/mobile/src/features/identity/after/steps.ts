import {
  PAGE_FIELDS,
  PART_OF,
  PROFILE_PARTS,
  type ProfileFieldKey,
  type ProfilePage,
  SPECIAL_CATEGORY_FIELDS,
} from "@kuutti/schema";

/**
 * The screens after the bank (#958; the maintainer, 31/12/2026): what nobody
 * has to answer, in the order of the maintainer's sheet of 01/01/2027, the
 * most useful first, so that whoever stops half-way has left those; the voice
 * answer, third there, comes before the last since that day, on their word.
 */
export const AFTER_STEPS = [
  "ages",
  "monogamy",
  ...PROFILE_PARTS.more,
  "voice",
  "bio",
] as const satisfies readonly ProfilePage[];
export type AfterStep = (typeof AFTER_STEPS)[number];
/** Where somebody stands: on one of them, or before the first, where "Identity verified" comes. */
export type AfterAt = "start" | AfterStep;

/**
 * The questions a screen draws, in their order: none where it asks something
 * that is no field of the profile, and a part of another answer inside that one.
 */
export const fieldsOf = (step: AfterStep): readonly ProfileFieldKey[] =>
  step in PAGE_FIELDS
    ? PAGE_FIELDS[step as keyof typeof PAGE_FIELDS].filter((field) => PART_OF[field] === undefined)
    : [];

/** What this person is asked depends on. */
export type Asking = {
  /** The consent for sensitive answers is the account's: the API refuses a religion and the parties without it (ADR-019 §4). */
  consented: boolean;
  /** The account has a voice answer already, from an app that asked for it before the bank. */
  voiced: boolean;
};

const isOn = (step: AfterStep, { consented, voiced }: Asking): boolean =>
  step === "voice"
    ? !voiced
    : consented || !fieldsOf(step).some((field) => SPECIAL_CATEGORY_FIELDS.includes(field));

/** The screens this person is asked; the one they stand on stays among them whatever changed meanwhile. */
export const wayOf = (asking: Asking, standing?: AfterStep): readonly AfterStep[] =>
  AFTER_STEPS.filter((step) => step === standing || isOn(step, asking));

/** Where the screens open: the one they stood on, or the next this person is asked. The last is asked of everybody. */
export const openAt = (at: AfterAt, asking: Asking): AfterStep =>
  AFTER_STEPS.slice(at === "start" ? 0 : AFTER_STEPS.indexOf(at)).find((step) =>
    isOn(step, asking),
  ) ?? "bio";
