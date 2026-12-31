import * as Sentry from "@sentry/react-native";
import { requireOptionalNativeModule } from "expo";
import { inReview } from "./api-url";
import { isProduction } from "./environment";
import { readPreference, writePreference } from "./preferences";
import { currentSession } from "./session";

/**
 * The phone's own star dialog (#886), asked for twice at most on a phone, at
 * the person's next return to home (`features/home/StoreRating.tsx`): after
 * they have opened a match's conversation, and once more after they have opened
 * that of a match made since, `SECOND_ASK_MONTHS` later at the earliest.
 * Nothing is asked or said before it, and nobody is left out for seeming
 * unhappy: both stores forbid it. Neither store tells whether the dialog was
 * shown or what became of it, so a request made is a request done, and the
 * second goes to whoever rated the app too.
 *
 * The native half is Expo's `expo-store-review`, reached by its module's name
 * and not imported, as App Attest's is (`app-attest.ts`): a build that does
 * not hold it, and the web preview, ask nothing.
 */
type StoreReview = {
  /** False in TestFlight, and on an Android phone without Play. */
  isAvailableAsync(): Promise<boolean>;
  requestReview(): Promise<void>;
};

/** How long after the first request the second may come, in calendar months (the maintainer, 31/12/2026). */
const SECOND_ASK_MONTHS = 4;

/** What the phone keeps once it was asked the second time; until then it keeps when it was asked first. */
const NO_MORE = "twice";

/**
 * The session that opened a conversation since the app started, and when the
 * newest match it opened was made, null while the API has not said (`matchedAt`).
 * In memory alone: a start of the app on home then asks nothing by itself, and
 * whoever signs in next on this phone is not asked for the last person's match.
 */
let opened: { sessionId: string; newest: number | null } | null = null;

/** The person has a match's conversation in front of them, of a match made at `matchedAt`. */
export function matchOpened(matchedAt?: string): void {
  const sessionId = currentSession()?.sessionId;
  if (!sessionId) {
    opened = null;
    return;
  }
  const before = opened?.sessionId === sessionId ? opened.newest : null;
  const made = matchedAt === undefined ? null : new Date(matchedAt).getTime();
  opened = { sessionId, newest: made === null ? before : Math.max(made, before ?? made) };
}

/** Only the store's own build asks, and not on a phone turned to the test environment (ADR-081). */
const due = (): boolean =>
  opened !== null &&
  opened.sessionId === currentSession()?.sessionId &&
  isProduction() &&
  !inReview();

/**
 * Whether a phone first asked at `first` may be asked again: the match opened
 * was made after that, and the months have passed. Anything but a date, as after
 * the second request, compares false: no more.
 */
function dueAgain(first: string, now: Date): boolean {
  const asked = new Date(first);
  const from = new Date(first);
  // In UTC, so that a clock put forward meanwhile takes no hour off.
  from.setUTCMonth(from.getUTCMonth() + SECOND_ASK_MONTHS);
  const later = opened?.newest ?? null;
  return later !== null && later > asked.getTime() && now >= from;
}

/**
 * Asks, if a match was opened and the phone was never asked before, or is due
 * the second time. A failure is reported and the person sees nothing.
 */
export async function askForRating(): Promise<void> {
  if (!due()) return;
  try {
    const native = requireOptionalNativeModule<StoreReview>("ExpoStoreReview");
    if (!native) return;
    const now = new Date();
    const first = await readPreference("ratingAsked");
    if (first !== null && !dueAgain(first, now)) return;
    if (!(await native.isAvailableAsync())) return;
    // Kept before the request, so that one that fails or never answers is not made again.
    await writePreference("ratingAsked", first === null ? now.toISOString() : NO_MORE);
    await native.requestReview();
  } catch (error) {
    Sentry.captureException(error);
  }
}
