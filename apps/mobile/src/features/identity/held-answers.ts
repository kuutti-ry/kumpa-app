import {
  DISPLAY_NAME_MAX,
  GENDERS,
  Gender,
  PostalCode,
  PROFILE_FIELDS,
  type ProfileFields,
} from "@kuutti/schema";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

/**
 * The answers given before there is an account (#681, ADR-010 §22): the name,
 * the gender with its label, whom one seeks with the consent for sensitive
 * answers, and the home's postal code. They stay on this phone until the bank
 * login saves them, and nothing of them leaves it before: no route, no log
 * line, no Sentry report. Kept as the lock is, in this phone's keychain or
 * keystore only, readable while it is unlocked, never in a backup or on
 * another phone, since whom one seeks is a sensitive answer (the maintainer,
 * 18/11/2026, reversing ADR-010 §13's choice of 10/10/2026). They go at the
 * save, at a refusal that lasts, on starting over and when the phone is
 * turned to the test environment or back (ADR-081 §4); an hour after the
 * last answer they can no longer be read, and the next read removes them (the
 * maintainer, 19/11/2026). The web target keeps them in memory.
 *
 * The consent for sensitive answers is no answer to keep for whoever picks the
 * phone up next: it is held in memory for this run, as the acceptances are
 * (ADR-010 §15), and goes when the app leaves the screen. One carried into a
 * bank attempt then stays for that attempt's exchange alone, and whoever comes
 * back is asked again; a link back from the bank frees it for the next try,
 * and one carried into another attempt is asked again. Whom one seeks is saved
 * only with it, so the person at the phone gives it (GDPR art. 9).
 */
export type HeldAnswers = {
  name?: string;
  gender?: Gender;
  /** Offered after a non-binary gender only (ADR-019 §1). */
  identityLabel?: ProfileFields["identityLabel"];
  seeks?: Gender[];
  /** The consent for sensitive answers given on the seeks screen in this run (memory only): the version read, in which language. */
  specialCategory?: SpecialCategory;
  postalCode?: string;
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

/** An hour after the last answer they are removed (the maintainer, 19/11/2026). */
export const HELD_ANSWERS_FOR_MS = 60 * 60 * 1000;

const KEY = "kuutti.heldAnswers";
const THIS_DEVICE = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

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

async function readRaw(): Promise<string | null> {
  if (Platform.OS === "web") return onWeb;
  return SecureStore.getItemAsync(KEY, THIS_DEVICE);
}

/** What the store keeps of the answers: everything but the consent. */
async function writeAnswers(answers: HeldAnswers | null): Promise<void> {
  if (answers === null) return writeRaw(null);
  const { specialCategory: _consent, ...kept } = answers;
  return writeRaw(JSON.stringify(kept));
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
  const stored = value as Record<string, unknown>;
  if (typeof stored.at !== "number" || !Number.isFinite(stored.at)) return null;
  const answers: HeldAnswers = { at: stored.at };
  const name = text(stored.name, DISPLAY_NAME_MAX);
  if (name !== undefined) answers.name = name;
  const gender = Gender.safeParse(stored.gender);
  if (gender.success) answers.gender = gender.data;
  const label = PROFILE_FIELDS.identityLabel.schema.safeParse(stored.identityLabel);
  if (label.success && label.data !== undefined) answers.identityLabel = label.data;
  const seeks: unknown[] = Array.isArray(stored.seeks) ? stored.seeks : [];
  if (
    seeks.length > 0 &&
    seeks.length <= GENDERS.length &&
    new Set(seeks).size === seeks.length &&
    seeks.every((one) => Gender.safeParse(one).success)
  ) {
    answers.seeks = seeks as Gender[];
  }
  const postalCode = PostalCode.safeParse(stored.postalCode);
  if (postalCode.success) answers.postalCode = postalCode.data;
  const attempt = text(stored.attempt, 128);
  if (attempt) answers.attempt = attempt;
  return answers;
}

/** What the store gave as the answers held at `now`, with the consent given in this run; null for none, or an hour old. */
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
 * are none, they are an hour old, or the store cannot be read: each of those
 * asks the questions again. Old ones are removed here, the consent with them.
 */
export async function readHeldAnswers(now = Date.now()): Promise<HeldAnswers | null> {
  let raw: string | null;
  try {
    raw = await readRaw();
  } catch {
    return null;
  }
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
 * in memory alone, so it waits for no keychain, and no answer's hour moves.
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
    await clear();
  }
  return removals === before ? { ...next, specialCategory: consentAtHand() } : null;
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
 * or null. They are removed either way, since the phone now has an account
 * signed in, and answers bound to another attempt are nobody's of it.
 */
export async function takeHeldAnswers(
  attempt: string,
  now = Date.now(),
): Promise<HeldAnswers | null> {
  const held = await readHeldAnswers(now);
  const given = consent?.attempt === attempt ? consent.given : undefined;
  await dropHeldAnswers();
  if (held?.attempt !== attempt) return null;
  const { specialCategory: _consent, ...answers } = held;
  return given === undefined ? answers : { ...answers, specialCategory: given };
}

/** Removes the answers and the consent: a refusal that lasts, starting over, the save, or a turn to the test environment or back. */
export async function dropHeldAnswers(): Promise<void> {
  removals += 1;
  await clear();
}

/** The removal itself, also of answers an hour old or not kept: no change under way ends for it. */
async function clear(): Promise<void> {
  consent = null;
  try {
    await writeRaw(null);
  } catch {
    // Unreadable is as good as gone: a read that fails asks the questions again.
  }
}

/** Whether all four questions are answered, so the terms come next. */
export const answeredAll = (held: HeldAnswers | null): boolean =>
  held !== null &&
  held.name !== undefined &&
  held.name.trim().length > 0 &&
  held.gender !== undefined &&
  held.seeks !== undefined &&
  held.specialCategory !== undefined &&
  held.postalCode !== undefined;
