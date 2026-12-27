import { type HomeSummary, type PreferencesUpdate, SPECIAL_CATEGORY_FIELDS } from "@kuutti/schema";
import {
  type ProfileChanges,
  saveGender,
  saveHome,
  savePreferences,
  saveWhereMissing,
} from "@/features/profile";
import { codeOf } from "@/lib/api";
import { forgetPhotos, type HeldAnswers, type HeldPhoto } from "../held-answers";
import { fetchOnboarding, giveConsent } from "./client";

/** The home saved from the phone, for onboarding to show once what the card says of it. */
let savedHome: HomeSummary | null = null;

/** Answers taken from the phone that could not be saved yet: the terms did not land, or the account could not be read. */
let waiting: HeldAnswers | null = null;

/** The photos taken from the phone, for onboarding to upload. */
let photos: HeldPhoto[] = [];

/** Whether the last sign-in brought answers from the phone. */
let arrived = false;

/**
 * Whether the sign-in that just ended brought answers from the phone, once:
 * onboarding then walks as a first time, and says the answers are saved.
 */
export function takeArrival(): boolean {
  const was = arrived;
  arrived = false;
  return was;
}

/** The home the last save from the phone set, once: onboarding's step of what the card shows. */
export function takeSavedHome(): HomeSummary | null {
  const home = savedHome;
  savedHome = null;
  return home;
}

/**
 * The photos the person picked before the bank, once: onboarding uploads them
 * through the API (rule 4). They are in memory from the exchange on, so an
 * app closed before they are up asks for photos again.
 */
export function takeHeldPhotos(): HeldPhoto[] {
  const taken = photos;
  photos = [];
  return taken;
}

/** A save that may fail: what did not land, onboarding asks again. */
async function tried<T>(save: () => Promise<T>): Promise<T | null> {
  try {
    return await save();
  } catch {
    return null;
  }
}

/** The changes without the words a person typed, the name apart: what the plain-text rule reads. */
const withoutWords = ({ bio: _b, bioPreset: _p, prompts: _q, ...rest }: ProfileChanges) => ({
  ...rest,
  fields: Object.fromEntries(
    Object.entries(rest.fields ?? {}).filter(([key]) => key !== "occupationTitle"),
  ),
});

/**
 * The profile's part in one save, since the API takes the document whole. The
 * phone held every text to the plain-text rule as it was typed; an API whose
 * rule has grown stricter since the build refuses the save as one, so it goes
 * once more without the words, which keeps every choice.
 */
async function saveProfilePart(changes: ProfileChanges): Promise<void> {
  try {
    await saveWhereMissing(changes);
  } catch (error) {
    if (codeOf(error) === "text_contact_details") {
      await tried(() => saveWhereMissing(withoutWords(changes)));
    }
    // Anything else is left to onboarding, which asks what is still missing.
  }
}

/**
 * Right after the exchange (#863, ADR-010 §23; the four answers of #681
 * before it): everything held on the phone saved through the routes that
 * exist, as the acceptances are (`POST /consents`), so the sign-in itself does
 * not change. Only what the account lacks is filled: somebody with an account
 * who walked the questions anyway keeps the account's answers, since a gender
 * changes once in 30 days (#147) and a change of whom one seeks moves likes
 * and cards (#542). The consent for sensitive answers goes before whom one
 * seeks, a religion and the parties, which the API refuses without it (ADR-010
 * §16, ADR-019 §4); without it they are not sent. Nothing is saved before the
 * terms and the privacy notice in force are the account's: an acceptance that
 * did not land keeps the answers in memory for onboarding's welcome step to
 * save once it has (`saveWaitingAnswers`). Each save stands alone, and one
 * that fails is left to onboarding, which asks what is still missing. The
 * photos wait in memory for onboarding to upload. Never throws: the sign-in
 * is done whatever this finds. Every exchange comes through here, with
 * nothing held too, so nothing of the last person on the phone reaches the
 * next.
 */
export async function saveHeldAnswers(held: HeldAnswers | null): Promise<void> {
  savedHome = null;
  waiting = held;
  photos = held?.photos ?? [];
  arrived = held !== null;
  await saveWaitingAnswers();
}

/** Whether answers from the phone still wait for a save: the terms were not in, or the status could not be read. */
export function answersWaiting(): boolean {
  return waiting !== null;
}

/** Saves what `saveHeldAnswers` had to leave waiting, once the terms are the account's. */
export async function saveWaitingAnswers(): Promise<void> {
  const held = waiting;
  if (held === null) return;
  // Taken while the saves run, so that a second call does not send them twice.
  waiting = null;
  const status = await tried(fetchOnboarding);
  if (
    status === null ||
    status.consents.terms !== status.currentVersions.terms ||
    status.consents.privacy !== status.currentVersions.privacy
  ) {
    waiting = held;
    return;
  }
  const missing = new Set(status.missing);
  // An account that has its photos takes none, as with every other answer,
  // and onboarding, which uploads them, may never open for it: they go here.
  if (!missing.has("photos") && photos.length > 0) {
    photos = [];
    forgetPhotos();
  }
  const freshGender = status.gender === null && held.gender !== undefined;
  if (freshGender && held.gender) {
    const gender = held.gender;
    await tried(() => saveGender(gender));
  }

  const fields: Record<string, unknown> = { ...held.fields };
  // The label goes with the gender it was offered after (ADR-019 §1).
  if (!(freshGender && held.gender === "non_binary")) delete fields.identityLabel;
  const wantsSeeks = status.preferences.seeks === null && held.seeks !== undefined;
  const sensitive = wantsSeeks || SPECIAL_CATEGORY_FIELDS.some((key) => fields[key] !== undefined);
  let consented = status.consents.specialCategory !== null;
  if (!consented && sensitive && held.specialCategory) {
    const { version, locale } = held.specialCategory;
    consented = (await tried(() => giveConsent("special_category", version, locale))) !== null;
  }
  if (!consented) for (const key of SPECIAL_CATEGORY_FIELDS) delete fields[key];

  const preferences: PreferencesUpdate = {};
  if (wantsSeeks && consented) preferences.seeks = held.seeks;
  if (status.preferences.ageWindow === null && held.ageWindow) {
    preferences.ageWindow = held.ageWindow;
  }
  if (preferences.seeks || preferences.ageWindow) await tried(() => savePreferences(preferences));

  const name = missing.has("name") && held.name?.trim() ? held.name.trim() : undefined;
  const changes: ProfileChanges = {
    ...(name !== undefined ? { displayName: name } : {}),
    ...(held.bio !== undefined ? { bio: held.bio } : {}),
    ...(held.bioPreset !== undefined ? { bioPreset: held.bioPreset } : {}),
    ...(held.prompts !== undefined ? { prompts: held.prompts } : {}),
    fields,
    hidden: Object.fromEntries((held.hiddenFields ?? []).map((key) => [key, true])),
  };
  const words =
    held.bio !== undefined || held.bioPreset !== undefined || held.prompts !== undefined;
  if (name !== undefined || words || Object.keys(fields).length > 0) await saveProfilePart(changes);

  if (status.home === null && held.postalCode) {
    const postalCode = held.postalCode;
    savedHome = await tried(() => saveHome({ postalCode }));
  }
}
