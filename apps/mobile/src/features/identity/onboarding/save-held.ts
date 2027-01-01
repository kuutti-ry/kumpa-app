import {
  AGE_MAX,
  AGE_MIN,
  FIELDS_FOR_COMPLETENESS,
  type OnboardingStatus,
  type OnboardingStep,
  PROFILE_FIELDS,
  PROMPTS_FOR_COMPLETENESS,
  type PreferencesUpdate,
  type ProfileFieldKey,
  SPECIAL_CATEGORY_FIELDS,
  STARTS_OFF_CARD,
} from "@kuutti/schema";
import {
  fetchVoice,
  forgetRecording,
  forgetRecordings,
  type RecordedAnswer,
  saveVoice,
} from "@/features/media";
import { inTurn, type ProfileChanges, saveWhereMissing } from "@/features/profile";
import { codeOf, statusOf } from "@/lib/api";
import { isCurrentSession, onSessionChange, sessionGeneration } from "@/lib/session";
import { forgetPhotos, type HeldAnswers, type HeldPhoto } from "../held-answers";
import { fetchOnboarding, giveConsent } from "./client";

/** What the phone asks a new account for: onboarding's steps, and the two pages the API waits for nowhere (ADR-010 §28). */
type Given = OnboardingStep | "kids" | "smoking";

/**
 * What a sign-in brings from the phone, in memory for onboarding, and whose
 * session brought it: the answers that are not saved yet (the terms did not
 * land, the account could not be read, or a save did not get through), the
 * photos until onboarding has them up, the voice answer until it is up
 * (ADR-086), and that it brought any. They are one person's, and nothing of
 * them is given to another session (#880).
 */
let brought: {
  owner: number;
  waiting: HeldAnswers | null;
  /** The consent for sensitive answers, until it is the account's or taken back in Settings. */
  consent: HeldAnswers["specialCategory"] | null;
  /** What the person had answered before the bank, which is not asked again (#922). */
  given: ReadonlySet<Given>;
  /** The terms and the privacy notice were the account's when it was last read: nothing is sent before. */
  agreed: boolean;
  /** How many tries in a row saved nothing, which is how long the next one waits. */
  tries: number;
  /** Calls off the next try; null while none is set. */
  callOff: (() => void) | null;
  photos: HeldPhoto[];
  /** Onboarding has the photos and is sending them. */
  taken: boolean;
  voice: RecordedAnswer | null;
  /** Its upload is under way. */
  voiceGoing: boolean;
  arrived: boolean;
  /** The account had a name before anything of this was saved: a profile of its own. Null until it was read. */
  had: boolean | null;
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

/** Whether whoever brought these answers had a profile already, which was kept as it was. */
export const hadProfile = (): boolean => own()?.had === true;

/** The steps the person answered before the bank, saved or not: onboarding asks none of them again (#922). */
export const givenBeforeBank = (): ReadonlySet<Given> => own()?.given ?? NONE;
const NONE: ReadonlySet<Given> = new Set();

/** Which of onboarding's steps and pages the phone's answers give. */
function stepsGiven(held: HeldAnswers): Set<Given> {
  const fields = held.fields ?? {};
  const given: Partial<Record<Given, boolean>> = {
    name: (held.name ?? "").trim() !== "",
    gender: held.gender !== undefined,
    home: held.postalCode !== undefined,
    // Whom one seeks is saved under its consent alone, so without it the question is open.
    seeks: held.seeks !== undefined && held.specialCategory !== undefined,
    age_window: held.ageWindow !== undefined,
    intent: fields.intent !== undefined,
    ...Object.fromEntries(FIELDS_FOR_COMPLETENESS.map((key) => [key, fields[key] !== undefined])),
    kids: fields.hasKids !== undefined && fields.wantsKids !== undefined,
    smoking: fields.smoking !== undefined,
    photos: (held.photos?.length ?? 0) > 0 || held.withoutPhotos === true,
    prompts: (held.prompts?.length ?? 0) >= PROMPTS_FOR_COMPLETENESS,
  };
  return new Set((Object.keys(given) as Given[]).filter((step) => given[step]));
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

/**
 * Whether the API read what was sent and would not have it: another try would
 * end the same. A 403 is none: a consent taken back on another phone since the
 * account was read is one, and the next try leaves out what needed it.
 */
const refused = (error: unknown): boolean =>
  [400, 409, 413, 415, 422].includes(statusOf(error) ?? 0);

/**
 * How long a screen waits for the answers to be saved before it goes on: a
 * phone's own fetch sets no limit. What is still on its way then lands behind
 * the next screen, which asks none of it again (#922).
 */
export const SAVING_WAIT_MS = 15_000;

/** How long what did not get through waits for its next try: a hiccup is over in seconds, an outage is not. */
const AGAIN_AFTER_MS = [3_000, 15_000, 60_000, 300_000];

/**
 * Tries again by itself what did not get through, for as long as the session
 * it came with lasts (#922). It is in memory alone, so an app closed before it
 * lands has lost it, and the person fills in what is missing from the profile.
 */
function tryAgain(mine: NonNullable<typeof brought>): void {
  if (mine.callOff !== null) return;
  const wait = AGAIN_AFTER_MS[Math.min(mine.tries, AGAIN_AFTER_MS.length - 1)];
  mine.tries += 1;
  const timer = setTimeout(() => {
    mine.callOff?.();
    void saveWaitingAnswers().then(sendHeldVoice);
  }, wait);
  const stop = onSessionChange((session) => {
    if (session === null) mine.callOff?.();
  });
  mine.callOff = () => {
    clearTimeout(timer);
    stop();
    mine.callOff = null;
  };
}

/**
 * The voice answer brought from before the bank, up through the API (rule 4)
 * once the terms are the account's, behind whatever the person is reading: it
 * is optional, so nothing waits for it. An account that has one keeps its own,
 * as with every other answer. What does not get through is tried again by
 * itself, and once the photos are up; the profile lists it as not recorded
 * until then.
 */
export async function sendHeldVoice(): Promise<void> {
  const mine = own();
  if (mine === null || mine.voice === null || mine.voiceGoing || !mine.agreed) return;
  const { owner, voice } = mine;
  mine.voiceGoing = true;
  try {
    const has = (await fetchVoice()) !== null;
    if (!has && isCurrentSession(owner)) await saveVoice(voice);
  } catch (error) {
    mine.voiceGoing = false;
    // Kept for the next try: no network, or an API that could not take it now.
    if (!refused(error) && isCurrentSession(owner)) {
      tryAgain(mine);
      return;
    }
  }
  mine.voice = null;
  forgetRecording(voice);
}

/** The changes without the words a person typed, the name apart: what the plain-text rule reads. */
const withoutWords = ({ bio: _b, prompts: _q, ...rest }: ProfileChanges) => ({
  ...rest,
  fields: Object.fromEntries(
    Object.entries(rest.fields ?? {}).filter(
      ([key]) => PROFILE_FIELDS[key as ProfileFieldKey].kind !== "text",
    ),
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
 * that does not get through is kept in memory and tried again by itself: the
 * person is asked nothing twice, and home opens meanwhile (#922). The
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
  brought?.callOff?.();
  brought = {
    owner,
    waiting: held,
    consent: held?.specialCategory ?? null,
    given: held === null ? new Set() : stepsGiven(held),
    agreed: false,
    tries: 0,
    callOff: null,
    photos: held?.photos ?? [],
    taken: false,
    voice: held?.voice ?? null,
    voiceGoing: false,
    arrived: held !== null,
    had: null,
  };
  coming = null;
  tell();
  if (agreed) await agreed;
  if (isCurrentSession(owner)) await saveWaitingAnswers();
}

type Saves = Parameters<Parameters<typeof inTurn>[0]>[0];

/**
 * Whether the account's age window is the one it was made with, 18 to 99
 * (#958), which says nothing of the person yet. Ages an app from before then
 * asked before the bank take its place.
 */
const untouched = (ages: OnboardingStatus["preferences"]["ageWindow"]): boolean =>
  ages === null || (ages.min === AGE_MIN && ages.max === AGE_MAX);

/** Whether answers from the phone still wait for a save: the terms were not in, or something did not get through. */
export function answersWaiting(): boolean {
  return (own()?.waiting ?? null) !== null;
}

/**
 * The consent for sensitive answers is taken back in Settings: one that still
 * waits for its save is not given after that, by a try under way either, and
 * what needs it goes with it.
 */
export function forgetWaitingConsent(): void {
  const mine = own();
  if (mine !== null) mine.consent = null;
}

/**
 * Saves what of the phone's answers the account lacks, once the terms are its
 * own, and tells the screens open once anything landed. What did not get through
 * waits for another try, which this sets; what the API refused for good is
 * dropped, and home says that it is missing (#922).
 */
export async function saveWaitingAnswers(): Promise<void> {
  const mine = own();
  const held = mine?.waiting ?? null;
  if (mine === null || held === null) return;
  // Taken while the saves run, so that a second call does not send them twice.
  mine.waiting = null;
  mine.callOff?.();
  const { owner } = mine;
  let landed = false;
  /** What another try may still save. */
  let left: Partial<HeldAnswers> = {};
  /** One save. One that did not get through leaves `answers` for the next try, one refused for good leaves nothing. */
  const tried = async (
    answers: Partial<HeldAnswers>,
    save: () => Promise<unknown>,
  ): Promise<boolean> => {
    if (!isCurrentSession(owner)) return false;
    try {
      await save();
      landed = true;
      return true;
    } catch (error) {
      if (!refused(error)) {
        left = { ...left, ...answers, fields: { ...left.fields, ...answers.fields } };
      }
      return false;
    }
  };

  const { gender, seeks, ageWindow, postalCode, showArea, hiddenFields } = held;
  const fields: Record<string, unknown> = { ...held.fields };
  /** The account's own answers, where it has none. */
  const fillIn = async (status: OnboardingStatus, save: Saves) => {
    // The gender in more detail goes with the gender it was asked after
    // (ADR-019 §1), once that is saved: by this try, or by an earlier one,
    // which then holds no gender.
    let labelled = gender === undefined ? status.gender : null;
    if (status.gender === null && gender !== undefined) {
      const { identityLabel } = held.fields ?? {};
      const waits = { gender, ...(identityLabel ? { fields: { identityLabel } } : {}) };
      if (await tried(waits, () => save.gender(gender))) labelled = gender;
    }
    if (labelled !== "non_binary") delete fields.identityLabel;
    const wantsSeeks = status.preferences.seeks === null && seeks !== undefined;
    const sensitive =
      wantsSeeks || SPECIAL_CATEGORY_FIELDS.some((key) => fields[key] !== undefined);
    let consented = status.consents.specialCategory !== null;
    // Read here and not before: it may have been taken back since this try began.
    const { consent } = mine;
    if (!consented && sensitive && consent) {
      const waits: Partial<HeldAnswers> = wantsSeeks ? { seeks } : {};
      const answers = Object.fromEntries(
        SPECIAL_CATEGORY_FIELDS.flatMap((key) =>
          fields[key] === undefined ? [] : [[key, fields[key]]],
        ),
      );
      if (Object.keys(answers).length > 0) waits.fields = answers;
      consented = await tried(waits, () =>
        giveConsent("special_category", consent.version, consent.locale),
      );
    }
    // The account's now: one taken back on another phone after this is not given again.
    if (consented) mine.consent = null;
    else for (const key of SPECIAL_CATEGORY_FIELDS) delete fields[key];

    const preferences: PreferencesUpdate = {};
    if (wantsSeeks && consented) preferences.seeks = seeks;
    if (ageWindow && untouched(status.preferences.ageWindow)) preferences.ageWindow = ageWindow;
    if (preferences.seeks || preferences.ageWindow) {
      await tried(preferences, () => save.preferences(preferences));
    }
    if (status.home === null && postalCode) {
      const home = { postalCode, ...(showArea ? { showArea } : {}) };
      await tried(home, () => save.home(home));
    }
  };

  // Read and filled in as one save, so that an answer the person gives from the
  // profile meanwhile is either read here or goes after these (#922).
  const status = await inTurn(async (save) => {
    const read = await fetchOnboarding();
    const { terms, privacy } = read.consents;
    if (terms !== null && privacy !== null) await fillIn(read, save);
    return read;
  }).catch(() => null);
  if (status === null) {
    mine.waiting = held;
    if (isCurrentSession(owner)) tryAgain(mine);
    return;
  }
  // The first read alone says it: a later one finds what an earlier try saved.
  mine.had ??= !status.missing.includes("name");
  // Onboarding's welcome step asks for these, and saves the rest once it has them.
  if (status.consents.terms === null || status.consents.privacy === null) {
    mine.waiting = held;
    return;
  }
  mine.agreed = true;
  const missing = new Set(status.missing);
  // An account that has its photos takes none, as with every other answer,
  // and onboarding, which uploads them, may never open for it: they go here,
  // unless onboarding has them, whose own first ones may be why none is missing,
  // or the session ended while the account was read: the files may be the next
  // person's by now.
  if (!missing.has("photos") && heldPhotosWait() && isCurrentSession(owner)) forgetHeldPhotos();

  const name = missing.has("name") && held.name?.trim() ? held.name.trim() : undefined;
  const { bio, prompts } = held;
  const changes: ProfileChanges = {
    ...(name !== undefined ? { displayName: name } : {}),
    ...(bio !== undefined ? { bio } : {}),
    ...(prompts !== undefined ? { prompts } : {}),
    fields,
    // Those that start off the card are said either way: a box ticked in the walk shows them (#960).
    hidden: Object.fromEntries([
      ...STARTS_OFF_CARD.map((key) => [key, false]),
      ...(hiddenFields ?? []).map((key) => [key, true]),
    ]),
  };
  const words = bio !== undefined || prompts !== undefined;
  if (name !== undefined || words || Object.keys(fields).length > 0) {
    const waiting: Partial<HeldAnswers> = {
      ...(name !== undefined ? { name } : {}),
      ...(bio !== undefined ? { bio } : {}),
      ...(prompts !== undefined ? { prompts } : {}),
      fields,
    };
    // One save, since the API takes the document whole. The phone held every
    // text to the plain-text rule as it was typed; an API whose rule has grown
    // stricter since the build refuses the save as one, so it goes once more
    // without the words, which keeps every choice.
    await tried(waiting, () =>
      saveWhereMissing(changes).catch((error: unknown) => {
        if (codeOf(error) !== "text_contact_details") throw error;
        if (!isCurrentSession(owner)) throw error;
        return saveWhereMissing(withoutWords(changes));
      }),
    );
  }

  if (Object.keys(left).length > 0 && isCurrentSession(owner)) {
    // Off the card when they are saved later, as they were to be now.
    mine.waiting = { ...left, ...(hiddenFields ? { hiddenFields } : {}), at: held.at };
    if (landed) mine.tries = 0;
    tryAgain(mine);
  }
  if (landed && isCurrentSession(owner)) tell();
  void sendHeldVoice();
}
