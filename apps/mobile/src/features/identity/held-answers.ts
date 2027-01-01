import {
  AgeWindow,
  BIO_MAX,
  DISPLAY_NAME_MAX,
  GENDERS,
  Gender,
  HIDDEN_FIELD_KEYS,
  type HiddenField,
  PhotoCaption,
  PostalCode,
  PROFILE_FIELD_KEYS,
  PROFILE_FIELDS,
  PROMPTS_MAX,
  type ProfileFields,
  PromptAnswer,
  UNIVERSITY_ABROAD,
  universityOfGuild,
  VOICE_MAX_SECONDS,
  VoiceQuestionKey,
} from "@kuutti/schema";
import { Directory, File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { forgetRecordings, type RecordedAnswer, recordingToday } from "@/features/media";

/**
 * Everything a newcomer answers before there is an account (#863, #958,
 * ADR-010 §23): the name, the gender, whom one seeks with the consent for
 * sensitive answers, the home's postal code with what the card shows of it,
 * the answers of the profile with what of them the card leaves out, the photos
 * with their captions and the questions. An app from before #958 asked what
 * can wait here too, the ages, the question answered aloud (ADR-086), the words
 * about oneself and every other answer, and what it held is saved like the
 * rest. It all stays on this phone until the bank login saves it, and nothing
 * of it leaves the phone before: no route, no log line, no Sentry report. The
 * one exception is a photo's check where the API has it on (#959, ADR-090):
 * the picture alone is looked at there and kept by nobody
 * (`media/before-bank.ts`). The answers are kept as the lock is, in this phone's
 * keychain or keystore only, readable while it is unlocked, never on another
 * phone, since whom one seeks is a sensitive answer, as a religion and the
 * parties are (the maintainer, 18/11/2026). Neither phone's backup takes the
 * entry: an iPhone's by its accessibility, Android's by the rules
 * expo-secure-store's plugin puts in the manifest (app.json, #900). The photos are files in a
 * folder of the app's own cache, which no backup takes and no other app
 * reads, already resized and without their EXIF (rules/mobile.md Images);
 * the phone may clear its cache when it runs out of room, and a photo that is
 * gone is asked again. The recording lies the same way in a folder beside
 * theirs (`media/voice/files.ts`). All of it goes at the save, at a refusal that lasts,
 * on starting over and when the phone is turned to the test environment or
 * back (ADR-081 §4); thirty days after the last answer it can no longer be
 * read, and the next read removes it (the maintainer, 26/12/2026: "say for 30
 * days (then wipe), and they start afresh"; an hour until then, 19/11/2026).
 * The web target keeps it in memory.
 *
 * The consent for sensitive answers is no answer to keep for whoever picks the
 * phone up next: it is held in memory for this run, as the acceptances are
 * (ADR-010 §15), and goes when the app leaves the screen. One carried into a
 * bank attempt then stays for that attempt's exchange alone, and whoever comes
 * back is asked again; a link back from the bank frees it for the next try,
 * and one carried into another attempt is asked again. Whoever opens the bank
 * gives it: the terms' screen asks it where the run no longer has it. The
 * sensitive answers are saved only with it (GDPR art. 9).
 */
export type HeldAnswers = {
  name?: string;
  gender?: Gender;
  seeks?: Gender[];
  /** The consent for sensitive answers given in this run (memory only): the version read, in which language. */
  specialCategory?: SpecialCategory;
  /** The ages one seeks, from an app that asked them here (#958). */
  ageWindow?: AgeWindow;
  postalCode?: string;
  /** The card names the home's area, and not its town (ADR-061 §3). */
  showArea?: true;
  /**
   * The profile's answers as its document names them, the optional ones an app
   * from before #958 asked among them.
   */
  fields?: ProfileFields;
  /** The answers the card leaves out (#515): "Show on my card" unticked. */
  hiddenFields?: HiddenField[];
  /** The words about oneself, from an app that asked them here (#958). */
  bio?: string;
  prompts?: PromptAnswer[];
  /** The photos, in the card's order: files in the app's own folder. */
  photos?: HeldPhoto[];
  /** The photos' screen was left without the two it asks for, since the phone could not open or read them (#922). */
  withoutPhotos?: true;
  /** The question answered aloud, from an app that asked it here (#958): a file in the app's own folder. */
  voice?: RecordedAnswer;
  /** The screen the walk stands on, so that it goes on from there; the terms once it was walked to its end. */
  step?: string;
  /** When the last answer was given, in milliseconds. */
  at: number;
  /**
   * The bank attempt the answers go with, its challenge (ADR-027): set when
   * the bank is opened from the questions, so that answers left by somebody
   * who never signed in land in nobody else's account on a shared phone, as
   * the acceptances are bound (ADR-010 §15).
   */
  attempt?: string;
};

type SpecialCategory = { version: string; locale: "fi" | "sv" | "en" };

/** A photo waiting on the phone: what the upload needs, where the file lies, and the line picked for it (#296). */
export type HeldPhoto = {
  uri: string;
  width: number;
  height: number;
  mimeType: string;
  caption?: PhotoCaption;
};

/** Thirty days after the last answer they are removed (the maintainer, 26/12/2026). */
export const HELD_ANSWERS_FOR_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The most photos the phone holds before the bank. No rule of the product's:
 * how many a profile takes is the API's to say (`max_photos`), which a phone
 * with no account cannot ask, and what it refuses is not uploaded.
 */
export const HELD_PHOTOS_MAX = 6;

const KEY = "kuutti.heldAnswers";
const THIS_DEVICE = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const PHOTO_FOLDER = "kumpa-held-photos";
/** A held photo's file, as `keepPhoto` names it. */
const PHOTO_NAME = /^\d+-\d+\.jpg$/;

/** The web target's store: memory only, gone with the page. */
let onWeb: string | null = null;

/** The consent, never stored, the attempt it is carried into, and whether the app was left since. */
let consent: { given: SpecialCategory; attempt: string | null; left?: true } | null = null;

/** The consent of whoever is at the phone: one the app was left with is its attempt's exchange's alone. */
const consentAtHand = (): SpecialCategory | undefined =>
  consent === null || consent.left ? undefined : consent.given;

/** What is on its way to the store, null for a removal: `heldAnswersNow` reads ahead of it. */
let writing: { value: string | null } | null = null;

/** Moves as the answers are removed: a change that began before has nothing left to change. */
let removals = 0;

/** Moves as the app is left: a consent still on its way to being held then is not. */
let departures = 0;

/** Names the photo files apart within one run; the time before it tells runs apart. */
let photoCount = 0;

const photoFolder = (): Directory => new Directory(Paths.cache, PHOTO_FOLDER);

async function readRaw(): Promise<string | null> {
  if (Platform.OS === "web") return onWeb;
  return SecureStore.getItemAsync(KEY, THIS_DEVICE);
}

/**
 * The shape the store's answers are in. What says none is from an app before
 * #958, whose answers are read in today's words (`inTodaysWords`).
 */
const SHAPE = 2;

/** What the store keeps of the answers: everything but the consent, with the shape they are in. */
async function writeAnswers(answers: HeldAnswers | null): Promise<void> {
  if (answers === null) return writeRaw(null);
  const { specialCategory: _consent, ...kept } = answers;
  return writeRaw(JSON.stringify({ ...kept, version: SHAPE }));
}

async function writeRaw(value: string | null): Promise<void> {
  if (Platform.OS === "web") {
    onWeb = value;
    return;
  }
  const own = { value };
  writing = own;
  try {
    if (value === null) await SecureStore.deleteItemAsync(KEY, THIS_DEVICE);
    else await SecureStore.setItemAsync(KEY, value, THIS_DEVICE);
  } finally {
    // A later write is still on its way when this one lands.
    if (writing === own) writing = null;
  }
}

const text = (value: unknown, max: number): string | undefined =>
  typeof value === "string" && value.length <= max ? value : undefined;

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** A value's keys, or none where it is no object. */
const keysOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/**
 * What an app from before #958 stored, as this one would have: what migration
 * 0033 makes of the API's own answers. One's gender in more detail was a
 * single word, and is a list. Vaping was an answer on smoking, and is other
 * nicotine, off the card where smoking was, so how one smokes is asked again.
 * No card carried the level of education, and nobody was asked whether theirs
 * may, so it stays off.
 */
function inTodaysWords(stored: Record<string, unknown>): Record<string, unknown> {
  const { identityLabel: label, ...fields } = keysOf(stored.fields);
  if (label !== undefined) fields.identityLabel = [label];
  const hiddenFields = [...list(stored.hiddenFields), "education"];
  if (fields.smoking === "vaping") {
    delete fields.smoking;
    fields.nicotine = ["vaping", ...list(fields.nicotine).filter((one) => one !== "none")];
    if (hiddenFields.includes("smoking")) hiddenFields.push("nicotine");
  }
  return { ...stored, fields, hiddenFields };
}

/** Each answer of the profile on its own, and a guild only of a school that is named (#677). */
function parseFields(stored: unknown): ProfileFields | undefined {
  const given = keysOf(stored);
  const fields: Record<string, unknown> = {};
  for (const key of PROFILE_FIELD_KEYS) {
    const value = given[key];
    if (value === undefined) continue;
    const read = PROFILE_FIELDS[key].schema.safeParse(value);
    if (read.success && read.data !== undefined) fields[key] = read.data;
  }
  const answers = fields as ProfileFields;
  if (answers.guild) {
    const guilds = answers.guild.filter((guild) =>
      answers.university?.includes(universityOfGuild(guild)),
    );
    if (guilds.length > 0) answers.guild = guilds;
    else delete answers.guild;
  }
  // As with a guild: the API takes no name of a school the answers do not name,
  // and no hobby in words without "Something else".
  if (!answers.university?.includes(UNIVERSITY_ABROAD)) delete answers.universityAbroad;
  if (!answers.hobbies?.includes("other")) delete answers.hobbyOther;
  return Object.keys(fields).length > 0 ? answers : undefined;
}

/**
 * A photo whose file this app wrote and the phone still has; anything else is
 * left out. A caption that does not read leaves the photo without one.
 */
function parsePhotos(stored: unknown): HeldPhoto[] {
  const photos: HeldPhoto[] = [];
  for (const one of list(stored).slice(0, HELD_PHOTOS_MAX)) {
    if (!one || typeof one !== "object") continue;
    const { uri, width, height, mimeType, caption } = one as Record<string, unknown>;
    if (typeof uri !== "string" || typeof mimeType !== "string") continue;
    if (typeof width !== "number" || typeof height !== "number") continue;
    if (!(width > 0 && height > 0)) continue;
    const here = photoToday(uri);
    if (here === null) continue;
    const line = PhotoCaption.safeParse(caption);
    photos.push({
      uri: here,
      width,
      height,
      mimeType,
      ...(line.success ? { caption: line.data } : {}),
    });
  }
  return photos;
}

/** The recording with its question, where the phone still has the file; neither is anything alone. */
function parseVoice(stored: unknown): RecordedAnswer | undefined {
  if (!stored || typeof stored !== "object") return undefined;
  const { uri, question, durationMs } = stored as Record<string, unknown>;
  const asked = VoiceQuestionKey.safeParse(question);
  if (!asked.success || typeof uri !== "string" || typeof durationMs !== "number") return undefined;
  if (!(durationMs > 0 && durationMs <= VOICE_MAX_SECONDS * 1000)) return undefined;
  const here = recordingToday(uri);
  return here === null ? undefined : { uri: here, question: asked.data, durationMs };
}

/**
 * Where a held photo's file lies today, or null when the phone no longer has
 * it or it is no file this app wrote. It is found by its name in the app's
 * own folder, never by the address that was stored: an update of the app can
 * move that folder (an iPhone gives the app's data another path), and the
 * keychain's address is from before it. The web target has no folder.
 */
function photoToday(uri: string): string | null {
  if (Platform.OS === "web") return uri;
  const name = uri.slice(uri.lastIndexOf("/") + 1);
  if (!PHOTO_NAME.test(name)) return null;
  try {
    const file = new File(photoFolder(), name);
    return file.exists ? file.uri : null;
  } catch {
    return null;
  }
}

/**
 * What is stored, in the shape this app writes, each answer on its own: one
 * that does not read is left out, and is asked again. Whom one seeks is a hard
 * filter: a value this app no longer knows leaves the whole answer out rather
 * than narrowing it. Null for anything that is not an object with a time.
 */
function parse(raw: string): HeldAnswers | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const written = value as Record<string, unknown>;
  const stored = written.version === undefined ? inTodaysWords(written) : written;
  if (typeof stored.at !== "number" || !Number.isFinite(stored.at)) return null;
  const answers: HeldAnswers = { at: stored.at };
  const name = text(stored.name, DISPLAY_NAME_MAX);
  if (name !== undefined) answers.name = name;
  const gender = Gender.safeParse(stored.gender);
  if (gender.success) answers.gender = gender.data;
  const seeks = list(stored.seeks);
  if (
    seeks.length > 0 &&
    seeks.length <= GENDERS.length &&
    new Set(seeks).size === seeks.length &&
    seeks.every((one) => Gender.safeParse(one).success)
  ) {
    answers.seeks = seeks as Gender[];
  }
  const ageWindow = AgeWindow.safeParse(stored.ageWindow);
  if (ageWindow.success) answers.ageWindow = ageWindow.data;
  const postalCode = PostalCode.safeParse(stored.postalCode);
  if (postalCode.success) {
    answers.postalCode = postalCode.data;
    if (stored.showArea === true) answers.showArea = true;
  }
  const fields = parseFields(stored.fields);
  if (fields !== undefined) answers.fields = fields;
  const hidden = list(stored.hiddenFields).filter(
    (one, at, all): one is HiddenField =>
      (HIDDEN_FIELD_KEYS as readonly unknown[]).includes(one) && all.indexOf(one) === at,
  );
  if (hidden.length > 0) answers.hiddenFields = hidden;
  const bio = text(stored.bio, BIO_MAX);
  if (bio !== undefined && bio.trim().length > 0) answers.bio = bio;
  const prompts: PromptAnswer[] = [];
  for (const one of list(stored.prompts)) {
    const prompt = PromptAnswer.safeParse(one);
    if (!prompt.success || prompts.some((kept) => kept.key === prompt.data.key)) continue;
    if (prompts.length < PROMPTS_MAX) prompts.push(prompt.data);
  }
  if (prompts.length > 0) answers.prompts = prompts;
  const photos = parsePhotos(stored.photos);
  if (photos.length > 0) answers.photos = photos;
  if (stored.withoutPhotos === true) answers.withoutPhotos = true;
  const voice = parseVoice(stored.voice);
  if (voice !== undefined) answers.voice = voice;
  const step = text(stored.step, 40);
  if (step) answers.step = step;
  const attempt = text(stored.attempt, 128);
  if (attempt) answers.attempt = attempt;
  return answers;
}

/** What the store gave as the answers held at `now`, with the consent given in this run; null for none, or thirty days old. */
function heldAt(raw: string | null, now: number): HeldAnswers | null {
  const answers = raw === null ? null : parse(raw);
  if (answers === null || now - answers.at > HELD_ANSWERS_FOR_MS || answers.at > now) return null;
  const given = consentAtHand();
  return given === undefined ? answers : { ...answers, specialCategory: given };
}

/**
 * The answers held, for the first screen as it opens: what `readHeldAnswers`
 * gives, without waiting for it. Every awaited native call of an iPhone stands
 * in one queue, which another module can hold for seconds (the notification
 * settings, while iOS starts its notification service), and the first screen
 * drew nothing until its turn came (#867). This read stands in no queue, so it
 * can overtake a write that does: that write is then what is held. It removes
 * nothing; the screen's next read does.
 */
export function heldAnswersNow(now = Date.now()): HeldAnswers | null {
  if (Platform.OS === "web") return heldAt(onWeb, now);
  try {
    return heldAt(writing ? writing.value : SecureStore.getItem(KEY, THIS_DEVICE), now);
  } catch {
    // Not readable now, as in `readHeldAnswers`: the questions are asked again.
    return null;
  }
}

/**
 * The answers held, with the consent given in this run, or null when there
 * are none, they are thirty days old, or the store cannot be read: each of
 * those asks the questions again. Old ones are removed here, the consent and
 * the photos with them. With nothing stored the photo files are left alone:
 * right after the exchange they are the signed-in person's, on their way up.
 * Null too when the answers were removed while the keychain was asked: what it
 * gave then is nobody's to show or to bind.
 */
export async function readHeldAnswers(now = Date.now()): Promise<HeldAnswers | null> {
  const before = removals;
  let raw: string | null;
  try {
    raw = await readRaw();
  } catch {
    return null;
  }
  if (removals !== before) return null;
  if (raw === null) {
    consent = null;
    return null;
  }
  const answers = heldAt(raw, now);
  if (answers === null) await clear();
  return answers;
}

/**
 * The consent taken back, one an older attempt still carries too. At once and
 * in memory alone, so it waits for no keychain, and no answer's thirty days move.
 */
export function withdrawHeldConsent(): void {
  consent = null;
}

/**
 * The answers with `patch` put on them, kept from now; an answer set to
 * undefined is removed. The consent goes to memory alone, and
 * a new one is carried into no attempt yet; the answers given back have it only
 * while it is held, not when the app was left meanwhile. Null when the answers
 * were removed meanwhile: starting over takes an answer still waiting for the
 * keychain too.
 */
export async function holdAnswers(
  patch: Partial<Omit<HeldAnswers, "at" | "attempt">>,
  now = Date.now(),
): Promise<HeldAnswers | null> {
  const before = removals;
  const here = departures;
  const held = (await readHeldAnswers(now)) ?? { at: now };
  if (removals !== before) return null;
  if (patch.specialCategory) {
    consent = departures === here ? { given: patch.specialCategory, attempt: null } : null;
  }
  const next: HeldAnswers = { ...held, ...patch, at: now };
  for (const key of Object.keys(next) as (keyof HeldAnswers)[]) {
    if (next[key] === undefined) delete next[key];
  }
  try {
    await writeAnswers(next);
  } catch {
    // Not kept: what the store still holds is older than what the screen
    // shows, and could be what a bank attempt binds. Nothing is held then;
    // the screen goes on from what it shows, and onboarding asks the rest.
    // The photos' files and the recording's went with what was held, so the
    // screen shows none.
    await clear();
    delete next.photos;
    delete next.voice;
  }
  return removals === before ? { ...next, specialCategory: consentAtHand() } : null;
}

/**
 * A picked photo moved into the app's own folder, where it waits for the
 * bank: the picture as the phone resized it, under a name that says nothing.
 * On the web target the picture stays where the browser has it.
 */
export async function keepPhoto(photo: HeldPhoto, now = Date.now()): Promise<HeldPhoto> {
  if (Platform.OS === "web") return photo;
  const picked = new File(photo.uri);
  try {
    const folder = photoFolder();
    folder.create({ intermediates: true, idempotent: true });
    photoCount += 1;
    const kept = new File(folder, `${now}-${photoCount}.jpg`);
    await picked.copy(kept);
    return { ...photo, uri: kept.uri };
  } finally {
    // Kept or not, the picked file is needed no more (#884).
    try {
      picked.delete();
    } catch {
      // Left in the phone's cache, which the phone clears itself.
    }
  }
}

/** One photo's file removed: taken off the list, or uploaded. */
export function forgetPhoto(photo: HeldPhoto): void {
  if (Platform.OS === "web") return;
  try {
    const here = photoToday(photo.uri);
    if (here !== null) new File(here).delete();
  } catch {
    // Left in the cache: the folder goes whole with the answers, and the phone clears its cache itself.
  }
}

/**
 * Every photo file removed, the folder with them: with the answers, once the
 * uploads are done, and where a phone opens with nothing held, so that a file
 * left by an app the system ended on its way from the bank does not stay.
 */
export function forgetPhotos(): void {
  if (Platform.OS === "web") return;
  try {
    const folder = photoFolder();
    if (folder.exists) folder.delete();
  } catch {
    // Left in the cache, which no backup takes and the phone clears itself; the next removal tries again.
  }
}

/**
 * Binds the answers to the bank attempt about to open, and the consent with
 * them unless another attempt carries it already; false when there are none,
 * or they were removed meanwhile. To null when somebody signs in to an account:
 * the answers stay on the phone, no attempt's, and the consent goes. Left bound
 * to an older attempt they were taken for this person's own at a link back that
 * was no session, and saved on their account at the next try.
 */
export async function bindHeldAnswers(attempt: string | null, now = Date.now()): Promise<boolean> {
  const before = removals;
  // At once, so that it goes whatever the keychain answers.
  const free = consent?.attempt === null || consent?.attempt === attempt;
  if (attempt === null || !free) consent = null;
  const held = await readHeldAnswers(now);
  if (removals !== before) return false;
  if (held === null) {
    // None, or a store that cannot be read and may still name the older attempt: see below.
    if (attempt === null) await clear();
    return false;
  }
  if (consent !== null) consent = { ...consent, attempt };
  try {
    await writeAnswers({ ...held, attempt: attempt ?? undefined });
  } catch {
    // Still the older attempt's in the store: better none than on another's account.
    if (attempt === null) await clear();
    return false;
  }
  return true;
}

/**
 * A link back from the bank with a code: called as it arrives, and what it
 * gives once the keychain has said which attempt's the code is. The consent
 * that attempt carries is the person's who came back, unless the app was left
 * again while the keychain was asked.
 */
export function reclaimConsent(): (attempt: string) => void {
  const here = departures;
  return (attempt) => {
    if (departures === here && consent?.attempt === attempt) {
      consent = { given: consent.given, attempt };
    }
  };
}

/**
 * A link back from the bank that is not a session, or the end of `attempt`
 * alone: the consent it carried is the person's who came back, and may go with
 * the next try. One whose app was left while the attempt ended goes instead.
 */
export function releaseConsent(attempt?: string): void {
  if (consent === null || (attempt !== undefined && consent.attempt !== attempt)) return;
  consent = attempt !== undefined && consent.left ? null : { given: consent.given, attempt: null };
}

/** The app leaves the screen: a consent carried into no attempt goes, and one an attempt carries stays for its exchange alone. */
export function dropUnboundConsent(): void {
  departures += 1;
  if (consent !== null) consent = consent.attempt === null ? null : { ...consent, left: true };
}

/**
 * Whether a consent is held for the person at the phone. A screen shows a copy
 * of it, and two can be up at once, the bank's return over the first one: each
 * asks here, in memory, and so waits for no keychain (#874).
 */
export function consentHeld(): boolean {
  return consentAtHand() !== undefined;
}

/**
 * Right after the exchange: the answers bound to this attempt, for the save,
 * or null. They are removed from the store either way, since the phone now
 * has an account signed in, and answers bound to another attempt are nobody's
 * of it. The photos of this attempt's answers, and its recording, stay as files
 * until they are uploaded (`forgetPhoto`, `forgetRecording`); anybody else's go
 * here.
 */
export async function takeHeldAnswers(
  attempt: string,
  now = Date.now(),
): Promise<HeldAnswers | null> {
  const held = await readHeldAnswers(now);
  const given = consent?.attempt === attempt ? consent.given : undefined;
  if (held?.attempt !== attempt) {
    await dropHeldAnswers();
    return null;
  }
  removals += 1;
  await clearStore();
  const { specialCategory: _consent, ...answers } = held;
  return given === undefined ? answers : { ...answers, specialCategory: given };
}

/** Removes the answers, the photos, the recording and the consent: a refusal that lasts, starting over, or a turn to the test environment or back. */
export async function dropHeldAnswers(): Promise<void> {
  removals += 1;
  await clear();
}

/** The removal itself, also of answers thirty days old or not kept: no change under way ends for it. */
async function clear(): Promise<void> {
  forgetPhotos();
  forgetRecordings();
  await clearStore();
}

/** What the keychain holds and the consent, the files left alone: those of an attempt that became an account wait for their upload. */
async function clearStore(): Promise<void> {
  consent = null;
  try {
    await writeRaw(null);
  } catch {
    // Unreadable is as good as gone: a read that fails asks the questions again.
  }
}
