import { createHash, randomBytes } from "node:crypto";

/** How long the app has to exchange the code the deep link carried. */
export const ONE_TIME_CODE_TTL_MS = 60_000;
/**
 * How long the person has from /auth/start to the callback, and the callback
 * from its claim of the attempt to the code (ADR-026 §8).
 */
export const AUTH_REQUEST_TTL_MS = 10 * 60_000;
/**
 * The most rows auth_request holds (ADR-026 §6): a guard for the disk, not a
 * limit a person meets. Real use opens a couple of hundred attempts in a
 * launch hour; fifty thousand rows are some twelve megabytes with their
 * indexes. At the ceiling a start deletes the expired rows and then the oldest
 * attempts the bank has not answered yet (login.ts), so a flood shortens how
 * long an unanswered attempt lives instead of refusing everybody's start.
 * What it bounds is the table; who fills it is the doors' window per address.
 */
export const AUTH_REQUEST_CAP = 50_000;

/** 32 random bytes, base64url: the code goes to the app, only its hash is stored. */
export function newOneTimeCode(): { code: string; hash: string } {
  const code = randomBytes(32).toString("base64url");
  return { code, hash: hashOneTimeCode(code) };
}

/** SHA-256 as hex: how a one-time code is stored, and how the app's verifier becomes its challenge (ADR-027). */
export function hashOneTimeCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

/**
 * The app's own scheme (apps/mobile/app.json, held to this by links.test.ts):
 * the store identifier, a domain of the association's written in reverse, as
 * RFC 8252 §7.1 asks of a private scheme, since nobody owns a plain word
 * (ADR-074 §7). A build that claims another scheme gets no return from here.
 */
export const APP_SCHEME = "fi.kumpa";
const SCHEME_RETURN = `${APP_SCHEME}://auth`;

/**
 * Where the browser is sent after the bank, with the one-time code. On a
 * platform whose verified link this API serves (links.ts, ADR-074 §2) that is
 * the https address the system hands to Kumpa alone; otherwise, and from that
 * address when the phone kept it in the browser, the app's scheme.
 */
export function appReturnUrl(code: string, verified?: string): string {
  return `${verified ?? SCHEME_RETURN}?code=${encodeURIComponent(code)}`;
}

/**
 * Where a refused login sends the browser: back into the app with the error's
 * code, which the app has a text for, rather than a JSON envelope left in a
 * browser tab. The code is one of ours (never text from the request); the
 * cooldown's or the suspension's date rides along for the message, and a
 * suspension's or a ban's reason from the closed list with its case number
 * (#715, #929, ADR-073 §2).
 */
export function appErrorUrl(
  code: string,
  until?: string,
  reason?: string,
  caseNumber?: string,
): string {
  const url = new URL(SCHEME_RETURN);
  url.searchParams.set("error", code);
  if (until) url.searchParams.set("until", until);
  if (reason) url.searchParams.set("reason", reason);
  if (caseNumber) url.searchParams.set("case", caseNumber);
  return url.toString();
}
