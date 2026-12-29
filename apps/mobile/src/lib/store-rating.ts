import * as Sentry from "@sentry/react-native";
import { requireOptionalNativeModule } from "expo";
import { inReview } from "./api-url";
import { isProduction } from "./environment";
import { readPreference, writePreference } from "./preferences";
import { currentSession } from "./session";

/**
 * The phone's own star dialog (#886), asked for once on a phone: after the
 * person has opened a match's conversation, at their next return to home
 * (`features/home/StoreRating.tsx`). Nothing is asked or said before it, and
 * nobody is left out for seeming unhappy: both stores forbid it. Neither store
 * tells whether the dialog was shown or what became of it, so a request made
 * is a request done.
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

/**
 * The session that opened a conversation since the app started. In memory
 * alone: a start of the app on home then asks nothing by itself, and whoever
 * signs in next on this phone is not asked for the last person's match.
 */
let openedIn: string | null = null;

/** The person has a match's conversation in front of them. */
export function matchOpened(): void {
  openedIn = currentSession()?.sessionId ?? null;
}

/** Only the store's own build asks, and not on a phone turned to the test environment (ADR-081). */
const due = (): boolean =>
  openedIn === currentSession()?.sessionId && isProduction() && !inReview();

/**
 * Asks, if a match was opened and this phone was never asked before. A failure
 * is reported and the person sees nothing.
 */
export async function askForRating(): Promise<void> {
  if (!due()) return;
  try {
    const native = requireOptionalNativeModule<StoreReview>("ExpoStoreReview");
    if (!native || (await readPreference("ratingAsked")) !== null) return;
    if (!(await native.isAvailableAsync())) return;
    // Kept before the request, so that one that fails or never answers is not made again.
    await writePreference("ratingAsked", "true");
    await native.requestReview();
  } catch (error) {
    Sentry.captureException(error);
  }
}
