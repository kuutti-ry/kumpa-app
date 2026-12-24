import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

/**
 * The API this build was made for. EXPO_PUBLIC_API_URL wins (set per EAS
 * profile and environment); in local dev it is derived from the Metro host so
 * a phone on the same network reaches the API on the developer's machine.
 * Never a secret: EXPO_PUBLIC_* is public by definition.
 */
export function ownApiUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv) {
    // Session tokens travel in the header (#35): a release build never talks plain http.
    if (!__DEV__ && !fromEnv.startsWith("https://")) {
      throw new Error("EXPO_PUBLIC_API_URL must be https in a release build");
    }
    return fromEnv.replace(/\/$/, "");
  }
  const host = Constants.expoConfig?.hostUri?.split(":")[0];
  if (host) return `http://${host}:3000`;
  // A release bundle without the variable would silently talk to nothing;
  // EAS environments and CI both set it (apps/mobile/README.md, API URLs).
  if (!__DEV__) throw new Error("EXPO_PUBLIC_API_URL is not set for this build");
  return "http://localhost:3000";
}

/**
 * The test environment's API, which the reviewers' password turns a phone to
 * (#560, ADR-081): EXPO_PUBLIC_REVIEW_API_URL, public like the build's own.
 * Null where the build names none, and the signed-out screens then carry no
 * lock. A release build takes https alone, and anything else reads as none: a
 * slip in a build's settings costs the lock, never the app. A development
 * build that names none uses its own API, so the path can be walked on a
 * developer's machine.
 */
export function reviewApiUrl(): string | null {
  const fromEnv = process.env.EXPO_PUBLIC_REVIEW_API_URL;
  if (!fromEnv) return __DEV__ ? ownApiUrl() : null;
  if (!__DEV__ && !fromEnv.startsWith("https://")) return null;
  return fromEnv.replace(/\/$/, "");
}

/**
 * Where the phone keeps that it was turned to the test environment: a mark,
 * no secret, written and removed by `lib/review.ts`. The web preview keeps it
 * in localStorage, as it keeps the preferences.
 */
export const REVIEW_MARK = "kuutti.review";

function marked(): boolean {
  try {
    if (Platform.OS === "web") return globalThis.localStorage?.getItem(REVIEW_MARK) != null;
    // Synchronous: the client and the session's store ask as their modules load.
    return SecureStore.getItem(REVIEW_MARK) !== null;
  } catch {
    // A mark that cannot be read is no mark: the build's own API, and the
    // session kept for the test environment stays where it is (lib/session.ts).
    return false;
  }
}

let turned: boolean | undefined;

/**
 * Whether this phone works against the test environment. Read once, and the
 * answer then holds for the life of this JavaScript: the client, the socket
 * and the session's store each took the address as they loaded, so the mark
 * changes only together with a restart (`lib/review.ts`). A build that names
 * no test environment is never in review, whatever the phone holds.
 */
export function inReview(): boolean {
  turned ??= reviewApiUrl() !== null && marked();
  return turned;
}

/**
 * The API everything talks to: the test environment's on a phone the
 * reviewers' password turned to it, the build's own on every other.
 */
export function apiBaseUrl(): string {
  return (inReview() ? reviewApiUrl() : null) ?? ownApiUrl();
}
