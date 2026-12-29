import { type PreferencesUpdate, SPECIAL_CATEGORY_FIELDS } from "@kuutti/schema";
import {
  fetchVoice,
  forgetRecording,
  forgetRecordings,
  type RecordedAnswer,
  saveVoice,
} from "@/features/media";
import {
  type ProfileChanges,
  saveGender,
  saveHome,
  savePreferences,
  saveWhereMissing,
} from "@/features/profile";
import { codeOf, statusOf } from "@/lib/api";
import { isCurrentSession, sessionGeneration } from "@/lib/session";
import { forgetPhotos, type HeldAnswers, type HeldPhoto } from "../held-answers";
import { fetchOnboarding, giveConsent } from "./client";

/**
 * What a sign-in brings from the phone, in memory for onboarding, and whose
 * session brought it: the answers that could not be saved yet (the terms did
 * not land, or the account could not be read), the photos until onboarding has
 * them up, the voice answer until it is up (ADR-086), and that it brought any.
 * They are one person's, and nothing of them is given to another session
 * (#880).
 */
let brought: {
  owner: number;
  waiting: HeldAnswers | null;
  photos: HeldPhoto[];
  /** Onboarding has the photos and is sending them. */
  taken: boolean;
  voice: RecordedAnswer | null;
  /** Its upload is under way. */
  voiceGoing: boolean;
  arrived: boolean;
} | null = null;

/** That, while the session that brought it is the current one. */
const own = () => (brought !== null && isCurrentSession(brought.owner) ? brought : null);

/** The sign-in under way that has not handed over yet what the phone holds: it may bring photos. */
let coming: object | null = null;

const watching = new Set<() => void>();
const tell = () => {
  for (const look of watching) look();
};

/**
 * Calls `look` when a sign-in hands over what it brought, and again once it has
 * saved what it could: the person can swipe back while "Signing you in…"
 * stands, and an onboarding opened then has looked too early (#898).
 */
export function onBrought(look: () => void): () => void {
  watching.add(look);
  return () => void watching.delete(look);
}

/**
 * A sign-in is about to ask for its session: from here until it has handed over
 * what the phone holds, photos may be on their way, and the clean-up leaves the
 * files alone (#898). Called before its first request, since the session is
 * there before the phone has said what it holds. Gives back the call that ends
 * this for a sign-in that brings nothing; one that came later is left as it is.
 */
export function expectHeldAnswers(): () => void {
  const mine = {};
  coming = mine;
  return () => {
    if (coming === mine) coming = null;
  };
}

/**
 * Whether the sign-in that just ended brought answers from the phone, once:
 * onboarding then walks as a first time, and says the answers are saved.
 */
export function takeArrival(): boolean {
  const mine = own();
  if (mine === null) return false;
  const was = mine.arrived;
  mine.arrived = false;
  return was;
}

/** Whether photos picked before the bank wait for onboarding to take them. */
export function heldPhotosWait(): boolean {
  const mine = own();
  return mine !== null && !mine.taken && mine.photos.length > 0;
}

/**
 * The photos the person picked before the bank, once, as they go up: onboarding
 * uploads them through the API (rule 4). They are in memory from the exchange
 * on, so an app closed before they are up asks for photos again. Their files
 * stay until `forgetHeldPhotos`.
 */
export function takeHeldPhotos(): HeldPhoto[] {
  const mine = own();
  if (mine === null || mine.taken) return [];
  mine.taken = true;
  return mine.photos;
}

/**
 * Photos the API did not take, from an onboarding that is closed: the next one
 * sends them again, or one open already (#898). `owner` is the session they
 * were sent in: a screen can close late, once somebody else is signed in, and
 * one person's photos are never put among another's (#880).
 */
export function returnHeldPhotos(owner: number, photos: HeldPhoto[]): void {
  const mine = own();
  if (mine === null || mine.owner !== owner || photos.length === 0) return;
  mine.photos = photos;
  mine.taken = false;
  tell();
}

/** The photos are up, given up on or not needed: their files go. */
export function forgetHeldPhotos(): void {
  const mine = own();
  if (mine !== null) mine.photos = [];
  forgetPhotos();
}

/**
 * The clean-up as a screen opens: files left by an app the system ended on its
 * way from the bank go. Not while a sign-in may still bring photos or a
 * recording, nor before those it brought are up (#898).
 */
export function forgetStrayFiles(): void {
  if (coming !== null) return;
  const mine = own();
  if ((mine?.photos.length ?? 0) === 0) forgetPhotos();
  if ((mine?.voice ?? null) === null) forgetRecordings();
}

/** Whether the API read a recording and would not have it: another try would end the same. */
const refused = (error: unknown): boolean => [400, 413, 415, 422].includes(statusOf(error) ?? 0);

/**
 * The voice answer brought from before the bank, up through the API (rule 4)
 * once the terms are the account's, behind whatever the person is reading: it
 * is optional, so nothing waits for it. An account that has one keeps its own,
 * as with every other answer. What does not get through is tried again when
 * the photos are up.
 * shortcut: two tries and no word about a recording that failed both, which
 * the profile then lists as not recorded; a step of its own beside the photos'
 * upload if that turns out to happen.
 */
export async function sendHeldVoice(): Promise<void> {
  const mine = own();
  if (mine === null || mine.voice === null || mine.voiceGoing || mine.waiting !== null) return;
  const { owner, voice } = mine;
  mine.voiceGoing = true;
  try {
    const has = (await fetchVoice()) !== null;
    if (!has && isCurrentSession(owner)) await saveVoice(voice);
  } catch (error) {
    mine.voiceGoing = false;
    // Kept for the next call: no network, or an API that could not take it now.
    if (!refused(error) && isCurrentSession(owner)) return;
  }
  mine.voice = null;
  forgetRecording(voice);
}

/** The changes without the words a person typed, the name apart: what the plain-text rule reads. */
const withoutWords = ({ bio: _b, prompts: _q, ...rest }: ProfileChanges) => ({
  ...rest,
  fields: Object.fromEntries(
    Object.entries(rest.fields ?? {}).filter(([key]) => key !== "occupationTitle"),
  ),
});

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
 * photos wait in memory for onboarding to upload, and the voice answer goes up
 * by itself (`sendHeldVoice`). Never throws: the sign-in
 * is done whatever this finds. The answers are one person's: once the session
 * this began in is over, nothing more of them is sent, and what was saved or
 * waits in memory is given to nobody else (#880). `agreed` is the acceptances
 * on their way to the account: the answers are handed over at once and saved
 * after them, so that an onboarding opened meanwhile finds them (#898).
 */
export async function saveHeldAnswers(
  held: HeldAnswers | null,
  agreed?: Promise<void>,
): Promise<void> {
  const owner = sessionGeneration();
  brought = {
    owner,
    waiting: held,
    photos: held?.photos ?? [],
    taken: false,
    voice: held?.voice ?? null,
    voiceGoing: false,
    arrived: held !== null,
  };
  coming = null;
  tell();
  if (agreed) await agreed;
  if (!isCurrentSession(owner)) return;
  await saveWaitingAnswers();
  if (isCurrentSession(owner)) tell();
}

/** Whether answers from the phone still wait for a save: the terms were not in, or the status could not be read. */
export function answersWaiting(): boolean {
  return (own()?.waiting ?? null) !== null;
}

/** Saves what `saveHeldAnswers` had to leave waiting, once the terms are the account's. */
export async function saveWaitingAnswers(): Promise<void> {
  const mine = own();
  const held = mine?.waiting ?? null;
  if (mine === null || held === null) return;
  // Taken while the saves run, so that a second call does not send them twice.
  mine.waiting = null;
  const { owner } = mine;
  /** A save that may fail: what did not land, onboarding asks again. */
  const tried = async <T>(save: () => Promise<T>): Promise<T | null> => {
    if (!isCurrentSession(owner)) return null;
    try {
      return await save();
    } catch {
      return null;
    }
  };
  /**
   * The profile's part in one save, since the API takes the document whole. The
   * phone held every text to the plain-text rule as it was typed; an API whose
   * rule has grown stricter since the build refuses the save as one, so it goes
   * once more without the words, which keeps every choice.
   */
  const saveProfilePart = async (changes: ProfileChanges): Promise<void> => {
    if (!isCurrentSession(owner)) return;
    try {
      await saveWhereMissing(changes);
    } catch (error) {
      if (codeOf(error) === "text_contact_details") {
        await tried(() => saveWhereMissing(withoutWords(changes)));
      }
      // Anything else is left to onboarding, which asks what is still missing.
    }
  };
  const status = await tried(fetchOnboarding);
  if (
    status === null ||
    status.consents.terms !== status.currentVersions.terms ||
    status.consents.privacy !== status.currentVersions.privacy
  ) {
    mine.waiting = held;
    return;
  }
  const missing = new Set(status.missing);
  // An account that has its photos takes none, as with every other answer,
  // and onboarding, which uploads them, may never open for it: they go here,
  // unless onboarding has them, whose own first ones may be why none is missing,
  // or the session ended while the account was read: the files may be the next
  // person's by now.
  if (!missing.has("photos") && heldPhotosWait() && isCurrentSession(owner)) forgetHeldPhotos();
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
    ...(held.prompts !== undefined ? { prompts: held.prompts } : {}),
    fields,
    hidden: Object.fromEntries((held.hiddenFields ?? []).map((key) => [key, true])),
  };
  const words = held.bio !== undefined || held.prompts !== undefined;
  if (name !== undefined || words || Object.keys(fields).length > 0) await saveProfilePart(changes);

  if (status.home === null && held.postalCode) {
    const { postalCode, showArea } = held;
    await tried(() => saveHome({ postalCode, ...(showArea ? { showArea } : {}) }));
  }
  void sendHeldVoice();
}
