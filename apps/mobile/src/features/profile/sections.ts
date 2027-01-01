import type { PlainMessageKey } from "@kuutti/i18n";
import {
  FIELDS_FOR_COMPLETENESS,
  PAGE_FIELDS,
  type ProfileFieldKey,
  type ProfilePage,
} from "@kuutti/schema";

/**
 * What a section edits: a field of the registry, or one of the document's own
 * parts. The identity label is the gender screen's (#552, #912).
 */
export type SectionItem =
  Exclude<ProfileFieldKey, "identityLabel"> | "displayName" | "bio" | "prompts";

/**
 * The profile in sections (#227): each its own screen that saves on leaving,
 * one for each page of onboarding and asking what that page asks (#912; the
 * maintainer, 29/12/2026), but for the pages that have a screen of another
 * kind. Every field of the registry but the identity label is in exactly one
 * section (the test holds it), so a new field cannot be left off the profile.
 */
export type SectionId = Exclude<
  ProfilePage,
  "gender" | "home" | "seeks" | "ages" | "photos" | "voice"
>;

const ITEMS: Readonly<Record<SectionId, readonly SectionItem[]>> = {
  ...PAGE_FIELDS,
  name: ["displayName"],
  prompts: ["prompts"],
  bio: ["bio"],
};

export const SECTION_IDS = Object.keys(ITEMS) as readonly SectionId[];

export const sectionItems = (id: SectionId): readonly SectionItem[] => ITEMS[id];

/** Whether an address names a section: an old or a typed one may not. */
export const isSection = (id: string): id is SectionId =>
  (SECTION_IDS as readonly string[]).includes(id);

/** The section that holds an item; every item is in exactly one (the test holds it). */
export function sectionOf(item: SectionItem | ProfileFieldKey): SectionId {
  const id = SECTION_IDS.find((section) => (ITEMS[section] as readonly string[]).includes(item));
  if (!id) throw new Error(`no section holds ${item}`);
  return id;
}

const NEEDED: readonly SectionItem[] = [
  "displayName",
  ...FIELDS_FOR_COMPLETENESS,
  // A card is shown without these three, and a filter reads the silence (#958).
  "hasKids",
  "wantsKids",
  "smoking",
  "intent",
  "prompts",
];

/**
 * What everybody has to answer: onboarding's way on waits for it
 * (`walk/steps.ts` reads this too), and the profile stars it, on its row of the
 * list and on a page that asks more beside it (the maintainer, 01/01/2027).
 */
export const isNeeded = (item: SectionItem | ProfileFieldKey): boolean =>
  (NEEDED as readonly string[]).includes(item);

/** What one is here for: What you seek opens it, one door, so the profile's list has no row for it (#542). */
export const INTENT_SECTION = "intent" satisfies SectionId;

export const sectionPath = (id: SectionId) => `/profile/section/${id}` as const;

/** A section opened for one answer: its arrow goes back to the deal-breakers, and says so (#542). */
export const sectionAnswerPath = (id: SectionId) =>
  ({ pathname: "/profile/section/[id]", params: { id, once: "1" } }) as const;

/** A section's title: its row on the profile's list, and its screen's heading; What you seek asks onboarding's own question. */
export const SECTION_TITLES: Readonly<Record<SectionId, PlainMessageKey>> = {
  name: "profile.section.name.title",
  height: "profile.field.height",
  education: "onboarding.about.education",
  languages: "profile.field.languages",
  intent: "onboarding.intent.title",
  monogamy: "profile.field.monogamy",
  religion: "profile.field.religion",
  politics: "profile.section.politics.title",
  smoking: "onboarding.about.smoking",
  drinking: "onboarding.about.drinking",
  exercise: "profile.field.exercise",
  pets: "profile.field.pets",
  kids: "onboarding.about.kids",
  work: "onboarding.about.work",
  hobbies: "profile.field.hobbies",
  zodiac: "profile.field.zodiac",
  prompts: "profile.section.prompts.title",
  bio: "profile.section.bio.title",
};

/**
 * What a section's row says to a screen reader beyond its title: what it holds
 * (#581). Never drawn. One that asks what its title says has none.
 */
export const SECTION_HINTS: Readonly<Partial<Record<SectionId, PlainMessageKey>>> = {
  education: "profile.section.education.summary",
  politics: "profile.field.politics",
  smoking: "profile.section.smoking.summary",
  drinking: "profile.section.drinking.summary",
  work: "profile.section.work.summary",
  hobbies: "profile.section.hobbies.summary",
};
