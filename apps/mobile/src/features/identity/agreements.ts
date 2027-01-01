import type { realLocale } from "@kuutti/i18n";
import { sessionCheck } from "@/lib/api";
import { readPreference, writePreference } from "@/lib/preferences";
import { agreeTo } from "./onboarding/client";

/**
 * What a person answered on the screen before the bank login (#418,
 * ADR-010 §15): that they agreed to the terms and the privacy notice, kept as
 * the language the screen was shown in. Before the exchange there is no
 * account to bind a row to, so the answers wait in this process's memory and
 * become rows right after it. Lost with the process (Android may end it while
 * the browser is open), they are asked again on onboarding's welcome step.
 * `sensitive` says that the consent for sensitive answers was given with them:
 * it is held with the answers (`held-answers.ts`), which outlive this run, so
 * this is what tells one given by whoever is at the phone now.
 */
export type Agreements = { locale: ReturnType<typeof realLocale>; sensitive?: boolean };

/**
 * How long held answers wait for their exchange: a bank login attempt's ten
 * minutes, as the pending login mark (src/lib/session.ts), counted from the
 * attempt. Older, they may be somebody else's who walked away from the phone.
 */
const HELD_FOR_MS = 10 * 60 * 1000;

/**
 * The answers, when they were given or their attempt started, and the
 * attempt they belong to: the challenge of the bank login they were carried
 * into, null until the bank is opened. Only that attempt's exchange posts them.
 */
let held: { agreements: Agreements; at: number; attempt: string | null } | null = null;

/** The held answers while they are fresh; stale ones are dropped. */
function fresh(): Agreements | null {
  if (held === null) return null;
  const age = Date.now() - held.at;
  if (age < 0 || age > HELD_FOR_MS) held = null;
  return held?.agreements ?? null;
}

export function holdAgreements(agreements: Agreements): void {
  held = { agreements, at: Date.now(), attempt: null };
}

export function heldAgreements(): Agreements | null {
  return fresh();
}

/**
 * The answers go with the bank attempt about to start (its challenge), timed
 * from now. Answers already carried into another attempt are dropped and
 * false is answered: a second attempt is asked again, since the person at the
 * phone may not be the one who answered (#418). The consent for sensitive
 * answers is that attempt's from here on, so no screen shows it as given.
 */
export function bindAgreements(attempt: string, at = Date.now()): boolean {
  const agreements = fresh();
  if (agreements === null || held === null) return false;
  if (held.attempt !== null && held.attempt !== attempt) {
    held = null;
    return false;
  }
  held = { agreements: { locale: agreements.locale }, at, attempt };
  return true;
}

/** The held answers, once, for the attempt they were carried into and no other. */
export function takeAgreements(attempt: string): Agreements | null {
  const agreements = fresh();
  const bound = held?.attempt ?? null;
  held = null;
  return bound === attempt ? agreements : null;
}

/** Answers not yet carried into a bank attempt end when the app leaves the screen: whoever comes back answers again. */
export function dropUnboundAgreements(): boolean {
  if (held === null || held.attempt !== null) return false;
  held = null;
  return true;
}

/**
 * A refused sign-in ends what was held for it: the next attempt asks again,
 * so whoever signs in next on this phone never inherits answers somebody
 * else gave (#418). With its `attempt` it ends those alone: one that fails
 * late leaves what was given for a newer one (#870).
 */
export function dropAgreements(attempt?: string): void {
  if (attempt === undefined || held?.attempt === attempt) held = null;
}

/**
 * Whether this phone has recorded an agreement to the terms and the privacy
 * notice, after an earlier bank login: then the screens before the bank are
 * not shown again (#418, the maintainer's proposal 2). A text that has changed
 * since is asked after the bank, on the welcome step (§26).
 */
export async function agreedOnThisPhone(): Promise<boolean> {
  return (await readPreference("agreedVersions")) !== null;
}

/**
 * Remembered once the rows are there: answers that never landed are asked
 * again, here or on the welcome step. The name of the preference is from when
 * it held the versions, which a phone may still have there.
 */
export function rememberAgreed(): Promise<void> {
  return writePreference("agreedVersions", "true");
}

/**
 * The answers become rows right after the exchange, through the same route
 * the welcome step uses: the API records a consent it already has once
 * (#418, proposal 3). A refusal (the day's cap, no network) is left to the
 * welcome step, which asks for the terms and the privacy notice again.
 */
export async function recordAgreements(agreements: Agreements): Promise<void> {
  try {
    await giveAgreements(agreements);
  } catch {
    // The welcome step asks again.
  }
}

/**
 * The terms and the privacy notice agreed to, in that order, then remembered on
 * this phone, so that the next sign-in here goes straight to the bank (#418):
 * right after the exchange, and on the welcome step. Both are of one person:
 * the second is not given once the session changed under the first (#880).
 */
export async function giveAgreements(agreements: Agreements): Promise<void> {
  const requireOwner = sessionCheck();
  await agreeTo("terms", agreements.locale);
  requireOwner();
  await agreeTo("privacy", agreements.locale);
  await rememberAgreed();
}
