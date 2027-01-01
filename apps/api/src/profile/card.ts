import type { Queryable } from "@kuutti/db";
import {
  addsToGender,
  type CardPhoto,
  type Completeness,
  cardFields,
  guildName,
  isUnnamedSchool,
  PART_OF,
  type ProfileCard,
  type ProfileDocument,
  type ProfileFields,
  type School,
} from "@kuutti/schema";
import { homeSummary, shownPlace } from "@kuutti/schema/places";
import { AppError } from "../lib/errors.ts";
import type { Logger } from "../lib/logger.ts";
import { matchingConfigNumber } from "../lib/matching-config.ts";
import type { CardParts } from "../matching/index.ts";
import {
  dayWindow,
  findCardVoice,
  listApprovedPhotos,
  localYearMonth,
  recordCardServed,
  secondsUntil,
} from "../media/index.ts";
import { homeRules } from "../pond/index.ts";
import { completeness } from "./completeness.ts";
import * as repo from "./repo.ts";

const CARDS_PER_DAY_KEY = "exposure_cards_per_day";

/** What onboarding (#46) knows about the subject: the matching slice's readPreferences; without a reader nothing is complete. */
type PreferenceReader = (
  db: Queryable,
  accountId: string,
) => Promise<{ seeks: unknown | null; ageWindow: unknown | null }>;

/** Every refusal of a card, whatever the reason, so the answer tells none of them apart. */
const noCard = () => new AppError(404, "not_found", "No such card");

const noPreferencesYet: PreferenceReader = async () => ({ seeks: null, ageWindow: null });

/** The special-category consent as the identity slice's consent rows hold it (ADR-019 §4, #204); without a reader nothing special is stored and the document echoes none. */
export type SpecialCategoryConsent = { version: string; givenAt: Date } | null;
export type ConsentReader = (db: Queryable, accountId: string) => Promise<SpecialCategoryConsent>;

export const noConsentYet: ConsentReader = async () => null;

export type CardDeps = {
  db: Queryable;
  logger: Logger;
  now: () => Date;
  readPreferences?: PreferenceReader;
  specialCategoryConsent?: ConsentReader;
};

/**
 * What both the viewer and the subject answered (#150): the hobbies and
 * languages the card marks as shared (#644), and a school and a guild both
 * named (#677), "another guild" never, since two of those need not be one
 * guild. Nor, for the same reason, a school abroad (#863), another vocational
 * school or a hobby outside the list, whose words are each person's own
 * (#958). Computed at build time from the viewer's document and what the
 * subject's card shows, so a hidden answer is never told this way (#515);
 * never stored, never a count or a score (the matching document's invariant
 * 6); nothing for the owner's own preview.
 */
export function sharedAnswers(
  viewer: ProfileFields | null,
  subject: ProfileFields,
): ProfileCard["shared"] {
  const both = (key: "hobbies" | "languages" | "university"): string[] => {
    const mine: readonly string[] = viewer?.[key] ?? [];
    const theirs: readonly string[] = subject[key] ?? [];
    return theirs.filter((option) => mine.includes(option));
  };
  if (!viewer) return { hobbies: [], languages: [], university: [], guild: [] };
  return {
    hobbies: both("hobbies").filter((hobby) => hobby !== "other"),
    languages: both("languages"),
    university: both("university").filter((school) => !isUnnamedSchool(school as School)),
    guild: (subject.guild ?? []).filter(
      (guild) => guildName(guild) !== null && viewer.guild?.includes(guild),
    ),
  };
}

/**
 * The card's fields: the info and hard ones (ADR-019 §2), less what the person
 * hides: the answers they keep off it (#515), each with the part of it that
 * has no box of its own (the name of a school abroad goes with the school,
 * #960, a typed hobby with the hobbies, #958), and the field of study under
 * "hide me from my field" (#150). Less, too, what would say nothing (#958):
 * "Something else" among the hobbies until the person has typed what, and the
 * words for a gender that add nothing to it (`addsToGender`). The one reader of the hidden set: nothing in
 * matching asks it, so a hidden answer counts as a shown one does.
 */
export function fieldsOnCard({
  fields,
  hiddenFields,
}: Pick<ProfileDocument, "fields" | "hiddenFields">): ProfileFields {
  const out: Record<string, unknown> = { ...cardFields(fields) };
  for (const key of hiddenFields) delete out[key];
  for (const [part, whole] of Object.entries(PART_OF)) {
    if (hiddenFields.some((key) => key === whole)) delete out[part];
  }
  if (fields.hideFromField === true) delete out.field;
  if (out.hobbyOther === undefined) keepWords(out, "hobbies", (hobby) => hobby !== "other");
  keepWords(out, "identityLabel", addsToGender);
  return out as ProfileFields;
}

/** The list with the options that say something on a card, and no list at all when none does. */
function keepWords(
  fields: Record<string, unknown>,
  key: "hobbies" | "identityLabel",
  says: (option: string) => boolean,
): void {
  const named = ((fields[key] as string[] | undefined) ?? []).filter(says);
  if (named.length > 0) fields[key] = named;
  else delete fields[key];
}

/** Whole years from the bank-verified year and month, by the Finnish calendar (rule 3: never a day). */
export function ageInYears(birthYear: number, birthMonth: number, at: Date): number {
  const now = localYearMonth(at);
  const years = now.year - birthYear;
  return now.month >= birthMonth ? years : years - 1;
}

/** The subject's completeness from the rows: the owner's screen, the preview and the queue read the same answer. */
export async function completenessOf(
  deps: CardDeps,
  accountId: string,
  profile: repo.ProfileRow | null,
  approvedPhotos: number,
): Promise<Completeness> {
  const preferences = await (deps.readPreferences ?? noPreferencesYet)(deps.db, accountId);
  return completeness({
    displayName: profile?.displayName ?? null,
    fields: profile?.fields ?? {},
    answeredPrompts: profile?.prompts.length ?? 0,
    approvedPhotos,
    seeks: preferences.seeks,
    ageWindow: preferences.ageWindow,
  });
}

/**
 * The card (#47, ADR-009), one builder for two callers. For the owner it is
 * the preview: complete or not, nothing recorded. For anyone else (the queue
 * builder of M4; no route in M3) the subject must be live and complete, with
 * no block between the two (#84), the shown record is written for every
 * photo on the card and the card counts against matching_config
 * exposure_cards_per_day, both in one statement in the media slice (#52);
 * above the budget a 429 with Retry-After until the Finnish day rolls, said
 * in words and logged. Note for the route M4 adds:
 * completeness (404) is decided before the budget (429), so a viewer over
 * budget could tell a complete subject from the rest by the status; that
 * route answers 429 before the lookup, or 404 in both cases.
 */
export async function buildCard(
  deps: CardDeps,
  input: { viewerAccountId: string; subjectAccountId: string },
): Promise<{ card: ProfileCard | null; completeness: Completeness }> {
  const own = input.viewerAccountId === input.subjectAccountId;
  const subject = await repo.findCardSubject(deps.db, input);
  if (!subject || subject.state === "deleted") throw noCard();
  // For anyone but the owner only a live account is a card: a suspension or
  // a shadow ban holds at this gate too, whatever the caller filtered. A
  // block of either side holds here as well (rule 7, #84, ADR-030 §2), the
  // same answer as for anybody outside the pool, before anything is
  // recorded or counted.
  if (!own && (subject.state !== "active" || subject.blocked)) throw noCard();
  const [photos, voice, rules, viewer] = await Promise.all([
    listApprovedPhotos(deps.db, subject.accountId),
    findCardVoice(deps.db, subject.accountId),
    homeRules(deps.db),
    // The viewer's own answers, for what both answered; the owner previews without.
    own ? null : repo.findProfile(deps.db, input.viewerAccountId),
  ]);
  const done = await completenessOf(deps, subject.accountId, subject.profile, photos.length);
  const at = deps.now();
  if (!subject.profile || subject.birthYear === null || subject.birthMonth === null) {
    if (own) return { card: null, completeness: done };
    throw noCard();
  }
  if (!own) {
    if (!done.complete) throw noCard();
    const day = dayWindow(at);
    const limit = await matchingConfigNumber(deps.db, CARDS_PER_DAY_KEY);
    const served = await recordCardServed(deps.db, {
      viewerAccountId: input.viewerAccountId,
      subjectAccountId: subject.accountId,
      photoIds: photos.map((p) => p.id),
      at,
      since: day.start,
      limit,
    });
    // A block that landed after findCardSubject's look, or the viewer erased
    // meanwhile: the same 404, nothing written.
    if (served.blocked || !served.live) throw noCard();
    if (!served.recorded) {
      const retryAfterSeconds = secondsUntil(day.end, at);
      deps.logger.warn(
        {
          accountId: input.viewerAccountId,
          used: served.used,
          limit,
          retryAfterSeconds,
          reason: "card_budget",
        },
        "card refused",
      );
      throw new AppError(429, "card_budget_exceeded", "The day's cards are used up", {
        retryAfterSeconds,
      });
    }
    deps.logger.info(
      {
        accountId: input.viewerAccountId,
        subjectAccountId: subject.accountId,
        photos: photos.length,
      },
      "card served",
    );
  }
  const onCard = fieldsOnCard(subject.profile);
  // A name and never digits (ADR-061 §3). No band here: a band is the queue's entry's (§5).
  const home = homeSummary(subject.homePlace, subject.homeShowsArea, rules);
  const cardPhotos = photos.map(cardPhotoOf);
  return {
    card: {
      accountId: subject.accountId,
      displayName: subject.profile.displayName,
      age: { years: ageInYears(subject.birthYear, subject.birthMonth, at), verifiedByBank: true },
      gender: subject.gender,
      place: home && shownPlace(home),
      photos: cardPhotos,
      // What is there to be seen and what both sides matched on; a soft value or a setting stays on the profile (ADR-019 §2).
      fields: onCard,
      bio: subject.profile.bio,
      prompts: subject.profile.prompts,
      voice,
      shared: sharedAnswers(viewer?.fields ?? null, onCard),
    },
    completeness: done,
  };
}

/** A photo as a card carries it. */
function cardPhotoOf(p: Awaited<ReturnType<typeof listApprovedPhotos>>[number]): CardPhoto {
  return {
    id: p.id,
    blurhash: p.blurhash,
    width: p.width,
    height: p.height,
    caption: p.caption,
    description: p.description,
  };
}

/**
 * The parts of `subject`'s card a like may name (#463, ADR-077), as the card
 * `buildCard` gives `viewer` would show them now: the approved photos in sight,
 * the answered prompts, a bio, the voice answer, and the "you too" items. Nothing is recorded or counted, since no
 * card is served: a like checks its part against this, and the person liked and
 * the conversation draw the part from it. Null where there is no card: no
 * profile, an erased account, or a block either way (rule 7).
 */
export async function cardParts(
  db: Queryable,
  input: { viewerAccountId: string; subjectAccountId: string },
): Promise<CardParts | null> {
  const subject = await repo.findCardSubject(db, input);
  if (!subject?.profile || subject.state === "deleted" || subject.blocked) return null;
  const [photos, voice, viewer] = await Promise.all([
    listApprovedPhotos(db, subject.accountId),
    findCardVoice(db, subject.accountId),
    repo.findProfile(db, input.viewerAccountId),
  ]);
  const { profile } = subject;
  return {
    photos: photos.map(cardPhotoOf),
    prompts: profile.prompts.map((prompt) => prompt.key),
    bio: profile.bio !== null,
    shared: sharedAnswers(viewer?.fields ?? null, fieldsOnCard(profile)),
    voice,
  };
}
