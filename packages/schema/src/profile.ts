import { z } from "zod";
import { GUILD_OPTIONS, UNIVERSITY_ABROAD, universityOfGuild } from "./guilds.ts";
import { PhotoCaption, PhotoDescription, PhotoId } from "./media.ts";
import { Gender, HomeSummary, PlaceName } from "./onboarding.ts";
import { onOneLine } from "./plain-text.ts";
import {
  HiddenField,
  PROFILE_FIELDS,
  type ProfileFieldKey,
  ProfileFields,
} from "./profile-fields.ts";
import { PromptKey } from "./prompts.ts";
import { SCHOOLS } from "./schools.ts";
import { CardVoice } from "./voice.ts";

/**
 * The profile as the person writes it and the card as others see it (#47,
 * TD-16, ADR-009). Everything the person types is short and passes the
 * plain-text rule (no contact details) at the API; everything else is a
 * choice from the registry (profile-fields.ts). The card carries the
 * subject's account id and nothing of anyone else, never a like or exposure
 * count (rules/schema.md).
 */

export const DISPLAY_NAME_MAX = 20;
export const BIO_MAX = 500;
export const PROMPT_ANSWER_MAX = 160;
/** The most prompts a person answers: six (#891; three until 28/12/2026). */
export const PROMPTS_MAX = 6;
/**
 * Answered prompts a profile needs before it is complete: three (the
 * maintainer, 28/12/2026, #891), where #681 had asked for no words at all
 * since 18/11/2026. Whoever has three keeps three: a save that would leave
 * fewer is refused. The bio stays the person's to write or to leave.
 */
export const PROMPTS_FOR_COMPLETENESS = 3;
/** Approved photos in sight a profile needs before it is complete (#47; two since #56): a hidden one does not count. */
export const PHOTOS_FOR_COMPLETENESS = 2;
/**
 * The answers of the registry a profile needs before it is complete, in the
 * order they are asked (the maintainer, 28/12/2026). What one is here for is
 * asked for as well, by the queue's builder and by onboarding: a hard filter,
 * which no screen lets go of.
 */
export const FIELDS_FOR_COMPLETENESS = [
  "height",
  "education",
  "languages",
] as const satisfies readonly ProfileFieldKey[];
export type FieldForCompleteness = (typeof FIELDS_FOR_COMPLETENESS)[number];

/** Whether one of those is answered: a list with nothing in it is no answer. */
export function fieldAnswered(fields: ProfileFields, key: FieldForCompleteness): boolean {
  const answer = fields[key];
  return Array.isArray(answer) ? answer.length > 0 : answer !== undefined;
}

export const PromptAnswer = z
  .object({
    key: PromptKey,
    answer: z.string().overwrite(onOneLine).trim().min(1).max(PROMPT_ANSWER_MAX),
  })
  .strict()
  .meta({ id: "PromptAnswer" });
export type PromptAnswer = z.infer<typeof PromptAnswer>;

const distinctPrompts = (prompts: { key: string }[]) =>
  new Set(prompts.map((p) => p.key)).size === prompts.length;

/**
 * A guild belongs to a school the person named (#677): the app clears a
 * school's guilds with the school, and the contract refuses what is left
 * over. Only what the person sends is held to it: a card whose school is
 * hidden carries the guild alone.
 */
const guildsOfNamedSchools = (fields: ProfileFields) =>
  (fields.guild ?? []).every((guild) => fields.university?.includes(universityOfGuild(guild)));

/** The typed name of a school abroad goes with that answer (#960), as a guild goes with its school. */
const nameOfSchoolAbroad = (fields: ProfileFields) =>
  fields.universityAbroad === undefined || fields.university?.includes(UNIVERSITY_ABROAD) === true;

/** The hobby the person typed goes with "Something else" the same way (#958). */
const wordsOfAnotherHobby = (fields: ProfileFields) =>
  fields.hobbyOther === undefined || fields.hobbies?.includes("other") === true;

/** What the person sends: the whole profile every time, so the row is the document. */
export const ProfileUpdate = z
  .object({
    /**
     * Empty while the person has given none, so that every other answer can be
     * saved before the name is (#922); a card waits for one (`completeness`).
     * A name once saved is not taken away: the API refuses the save.
     */
    displayName: z.string().overwrite(onOneLine).trim().max(DISPLAY_NAME_MAX),
    bio: z.string().overwrite(onOneLine).trim().min(1).max(BIO_MAX).nullable(),
    fields: ProfileFields,
    prompts: z.array(PromptAnswer).max(PROMPTS_MAX),
    /** The fields kept off the card (#515). Left out, what is stored stays: an app from before them must not put a hidden answer back on a card. */
    hiddenFields: z.array(HiddenField).max(HiddenField.options.length).optional(),
    /**
     * The app shows the level of education with a "Show on my card" box of its
     * own (#958). One from before says under it that it is never on a card, and
     * names the fields to hide without it: a save with no such word keeps it off.
     */
    educationBox: z.literal(true).optional(),
    /**
     * The app shows "Prefer not to say" on kids and on smoking with that box
     * (#973). One from before says that it isn't on the card, and names the
     * fields to hide without them: a save with no such word keeps it off.
     */
    refusalBox: z.literal(true).optional(),
    // The special-category consent is not part of the document: it is given
    // once at the seeks step and withdrawn in Settings (the consent routes),
    // and the API reads it from the consent rows (ADR-019 §4, #204).
  })
  .strict()
  .refine((p) => distinctPrompts(p.prompts), {
    message: "each prompt at most once",
    path: ["prompts"],
  })
  .refine((p) => guildsOfNamedSchools(p.fields), {
    message: "a guild of a school that was not named",
    path: ["fields", "guild"],
  })
  .refine((p) => nameOfSchoolAbroad(p.fields), {
    message: "a name for a school abroad that was not named",
    path: ["fields", "universityAbroad"],
  })
  .refine((p) => wordsOfAnotherHobby(p.fields), {
    message: "a hobby in words without something else among the hobbies",
    path: ["fields", "hobbyOther"],
  })
  .meta({ id: "ProfileUpdate" });
export type ProfileUpdate = z.infer<typeof ProfileUpdate>;

/** What is still missing before the profile can enter a queue, in the order it is asked (#47; the tips of #56 read it). */
export const CompletenessItem = z
  .enum(["display_name", ...FIELDS_FOR_COMPLETENESS, "seeks", "age_window", "photos", "prompts"])
  .meta({ id: "CompletenessItem" });
export type CompletenessItem = z.infer<typeof CompletenessItem>;

export const Completeness = z
  .object({
    complete: z.boolean(),
    missing: z.array(CompletenessItem).max(CompletenessItem.options.length),
  })
  .meta({ id: "Completeness" });
export type Completeness = z.infer<typeof Completeness>;

/** The stored profile, as the owner reads it back. */
export const ProfileDocument = z
  .object({
    displayName: z.string().max(DISPLAY_NAME_MAX),
    bio: z.string().max(BIO_MAX).nullable(),
    fields: ProfileFields,
    prompts: z.array(PromptAnswer).max(PROMPTS_MAX),
    /** The fields kept off the card (#515); the owner's alone, never on anybody's card. */
    hiddenFields: z.array(HiddenField).max(HiddenField.options.length).default([]),
    /** The special-category consent as the consent rows hold it: the current wording's version and when it was given, or null (ADR-019 §4). Read-only here. */
    specialCategoryConsent: z
      .object({ version: z.string().max(40), at: z.iso.datetime() })
      .nullable(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "ProfileDocument" });
export type ProfileDocument = z.infer<typeof ProfileDocument>;

export const ProfileResponse = z
  .object({
    /** Null until the first save. */
    profile: ProfileDocument.nullable(),
    completeness: Completeness,
    /** The home as its owner reads it (ADR-061 §3): read-only here, since a home is written by its own route and never by the document. */
    home: HomeSummary.nullable(),
  })
  .meta({ id: "ProfileResponse" });
export type ProfileResponse = z.infer<typeof ProfileResponse>;

/** A photo on a card: enough to paint and to ask GET /photos/{id}/{variant} for the bytes, never a URL. */
export const CardPhoto = z
  .object({
    id: PhotoId,
    blurhash: z.string().min(6).max(200),
    width: z.int().positive(),
    height: z.int().positive(),
    /** The owner's line under the photo (#296), shown in the viewer's language; null when absent, as on Photo. */
    caption: PhotoCaption.nullable().default(null),
    /** What the photo check saw (#296), rendered in the viewer's language and read after the caption; null when absent, as on Photo. */
    description: PhotoDescription.nullable().default(null),
  })
  .meta({ id: "CardPhoto" });
export type CardPhoto = z.infer<typeof CardPhoto>;

/**
 * What another person sees. The age is whole years from the bank-verified
 * year and month; the card shows it beside the name and does not say it was
 * verified, since every account is (#239). Nothing else about the person is
 * verified by anyone.
 */
export const ProfileCard = z
  .object({
    accountId: z.uuid(),
    displayName: z.string().max(DISPLAY_NAME_MAX),
    age: z.object({
      years: z.int().min(18).max(130),
      verifiedByBank: z.literal(true),
    }),
    /** Self-declared (#146), display only (ADR-019 §1); null before the gender step. The identity label, if any, is in `fields`. */
    gender: Gender.nullable(),
    /** The name the person's home shows (ADR-061 §3): the nearest town, or their area where they chose it, never digits; null without a home. */
    place: PlaceName.nullable(),
    photos: z.array(CardPhoto).max(50),
    /** The info and hard fields of the registry (ADR-019 §2), less what the person hides (#150, #515). */
    fields: ProfileFields,
    bio: z.string().max(BIO_MAX).nullable(),
    prompts: z.array(PromptAnswer).max(PROMPTS_MAX),
    /** The question the person answered aloud (ADR-086), once it may be heard; null without one, and when absent, so an app that is newer than its API still reads the card. */
    voice: CardVoice.nullable().default(null),
    /**
     * What both the viewer and the subject answered (#150), from what the card shows, so never a hidden answer (#515): marked in words on the card, never a count. Empty on the owner's preview.
     * A school and a guild both named are marked too (#677), never an answer that names none: "another guild", a school abroad, another vocational school, a hobby outside the list (#958).
     */
    shared: z.object({
      hobbies: z.array(z.string().max(40)).max(PROFILE_FIELDS.hobbies.options.length),
      languages: z.array(z.string().max(40)).max(PROFILE_FIELDS.languages.options.length),
      university: z.array(z.string().max(40)).max(SCHOOLS.length),
      guild: z.array(z.string().max(80)).max(GUILD_OPTIONS.length),
    }),
  })
  .meta({ id: "ProfileCard" });
export type ProfileCard = z.infer<typeof ProfileCard>;

/** The owner's preview of their own card, complete or not, with what is missing. */
export const CardPreviewResponse = z
  .object({
    card: ProfileCard.nullable(),
    completeness: Completeness,
  })
  .meta({ id: "CardPreviewResponse" });
export type CardPreviewResponse = z.infer<typeof CardPreviewResponse>;
