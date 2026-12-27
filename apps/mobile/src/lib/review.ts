import { reloadAppAsync } from "expo";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { REVIEW_MARK } from "./api-url";
import { clearSession, currentSession, sessionForgotten } from "./session";

/**
 * Turning a phone to the test environment and back (#560, ADR-081). A store's
 * reviewer has no Finnish bank, so the reviewers' password, once the build's
 * own API has said yes to it, marks the phone, and from then on everything
 * that asks for the API's address gets the test environment's (`apiBaseUrl`).
 *
 * The mark and the JavaScript change together: every module took the address
 * as it loaded, and nothing held in memory, a client, a cache, a socket,
 * belongs to both environments, so each turn restarts the JavaScript. The
 * mark is no secret and holds nothing of the password. It stays on this phone
 * (never in a backup or a transfer), and a build that names no test
 * environment ignores it.
 */
const THIS_DEVICE = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

/** The app again from its first line. False when the phone would not, and the person has to do it. */
async function restart(): Promise<boolean> {
  try {
    await reloadAppAsync("review");
    return true;
  } catch {
    return false;
  }
}

/**
 * No session is left alive behind a turn (ADR-081 §5). The screens read as
 * signed out from the moment a session ends, which can be before the keychain
 * has let it go, or without it ever doing so, and where the start could not
 * read the one it holds. So a turn deletes whatever is still stored, each time
 * it is asked, and waits for the keychain: a refusal says to try again, and
 * trying again must be able to work. Refused while the keychain keeps the
 * session, which the other environment's start would otherwise strip of what a
 * signed-out phone forgets (the app's lock). Refused too over somebody signed
 * in, before the delete and after it: a sign-in can finish while the password
 * is checked or the keychain answers, and its session is not a turn's to end.
 */
async function nothingKept(): Promise<void> {
  const kept = "the keychain still holds a session";
  if (currentSession() !== null) throw new Error(kept);
  await clearSession();
  if (!(await sessionForgotten()) || currentSession() !== null) throw new Error(kept);
}

/**
 * Marks the phone and restarts into the test environment. Called only with
 * no session on the phone: the lock that leads here draws itself for a
 * signed-out phone alone (`features/identity/review/`). Fails when the
 * keychain would not let a session go, or the mark could not be written;
 * answers false when it was written and the restart was not, which the next
 * start of the app makes good.
 */
export async function turnToReview(): Promise<boolean> {
  await nothingKept();
  if (Platform.OS === "web") globalThis.localStorage?.setItem(REVIEW_MARK, "1");
  else await SecureStore.setItemAsync(REVIEW_MARK, "1", THIS_DEVICE);
  return restart();
}

/** Removes the mark and restarts into the build's own environment. Called only with no session on the phone, as the turn is: the card draws itself for a signed-out phone alone. Fails as the turn does. */
export async function leaveReview(): Promise<boolean> {
  await nothingKept();
  if (Platform.OS === "web") globalThis.localStorage?.removeItem(REVIEW_MARK);
  else await SecureStore.deleteItemAsync(REVIEW_MARK);
  return restart();
}
