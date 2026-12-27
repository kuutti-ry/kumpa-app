import { AuthExchangeResponse } from "@kuutti/schema";
import * as Sentry from "@sentry/react-native";
import * as React from "react";
import { readAnswer } from "@/lib/answer";
import { ApiError, api } from "@/lib/api";
import { attest } from "@/lib/app-attest";
import {
  clearSession,
  currentSession,
  isCurrentSession,
  loadSession,
  onSessionChange,
  type StoredSession,
  saveSession,
  sessionGeneration,
} from "@/lib/session";
import { within } from "@/lib/within";

/**
 * Whether this device is signed in (#35). "loading" until the stored session
 * has been read; the sign-in screen and the deep-link handler (#36) call
 * signIn with the one-time code and the verifier of the attempt it belongs to
 * (ADR-027); a refresh the API refuses flips the state to signed-out on its
 * own, wherever the app is.
 */
type AuthOutcome = AuthExchangeResponse["outcome"];

export type SessionState =
  | { status: "loading" }
  /**
   * `notice` is what the sign-in screen says next: "paused" right after a
   * break began on this device (#170), "lock" right after the app's lock
   * signed it out (#418).
   */
  | { status: "signed-out"; notice?: "paused" | "lock" }
  | { status: "signed-in"; sessionId: string; outcome?: AuthOutcome };

/** The export as the API answers it (#237): a zip, named by the API, nothing about the person in the name. */
export type ExportFile = { name: string; bytes: Uint8Array };

const DEFAULT_EXPORT_NAME = "kumpa-data.zip";

/** How long a logout waits for the API before the phone signs out anyway. */
const LOGOUT_WAIT_MS = 5_000;

/**
 * How long a sign-in waits for the exchange: the minute its one-time code
 * lives. A phone's own fetch sets no limit, and the screen offers no way off
 * while it waits.
 */
const EXCHANGE_WAIT_MS = 60_000;

/**
 * The name from `Content-Disposition: attachment; filename="..."`, or the
 * default when the header says nothing. The API's stems are ASCII; the
 * replacement keeps the name a file name whatever a later catalogue says,
 * since it becomes a path on the phone.
 */
export function exportFileName(disposition: string | null): string {
  const match = disposition?.match(/filename="([^"]+)"/);
  return match?.[1]?.replace(/[^\w.-]/g, "_") ?? DEFAULT_EXPORT_NAME;
}

type SessionApi = SessionState & {
  /**
   * A bank login's code is being exchanged, on whatever screen its link
   * opened: the signed-out screens beside it offer no turn to the other
   * environment meanwhile (ADR-081 §5, #870). It ends with a refusal, the
   * exchange's time limit, or the session kept in the keychain.
   */
  signingIn: boolean;
  signIn: (code: string, verifier: string) => Promise<AuthOutcome>;
  /** Log out on this device; the lock's way out names itself, for the sign-in screen to say (#418). */
  signOut: (notice?: "lock") => Promise<void>;
  signOutEverywhere: () => Promise<void>;
  /** Everything Kuutti holds about the person (#51), as the API answers it: the zip and its name. */
  exportData: () => Promise<ExportFile>;
  /** Erasure per TD-7 (#51); the device is signed out locally at once. */
  deleteAccount: () => Promise<void>;
  /** Taking a break (#170, ADR-022): the API pauses the account and ends every session; the device is signed out locally with the notice. */
  pauseAccount: () => Promise<void>;
};

const SessionContext = React.createContext<SessionApi | null>(null);

const fromStored = (session: StoredSession | null): SessionState =>
  session ? { status: "signed-in", sessionId: session.sessionId } : { status: "signed-out" };

/**
 * A completed action can end only the lifecycle that started it. `ended` runs
 * in the same turn as the end itself, which the screens hear at once (the
 * store's `persist`): what the sign-in screen is to say is there with the
 * first signed-out render, and neither waits for the keychain nor is lost
 * when the keychain refuses, which the returned promise then rejects with.
 */
async function clearOwnedSession(owner: number, ended?: () => void): Promise<void> {
  if (!isCurrentSession(owner)) {
    // Its own refused refresh may already have ended it while the request
    // was pending. Preserve the sign-out notice in that case.
    if (currentSession() === null && sessionGeneration() === owner + 1) ended?.();
    return;
  }
  const clearing = clearSession();
  ended?.();
  await clearing;
}

export function SessionProvider({
  children,
  onLogoutUnheard,
}: {
  children: React.ReactNode;
  /**
   * Called after a sign-out whose logout the API did not answer with a 2xx:
   * the server's session lives on until it expires, and with it this phone's
   * push token (#102). The notifications slice's, handed over by the root
   * layout, so this slice never imports it. Reports its own failure and
   * never rejects.
   */
  onLogoutUnheard?: () => Promise<void>;
}) {
  const [state, setState] = React.useState<SessionState>({ status: "loading" });
  const [signingIn, setSigningIn] = React.useState(false);
  const signInAttempt = React.useRef(0);

  React.useEffect(() => {
    let mounted = true;
    void loadSession().then(() => {
      if (mounted) setState(fromStored(currentSession()));
    });
    // Unsubscribed in the same cleanup that ends `mounted`: no call comes after it.
    const unsubscribe = onSessionChange((session) => {
      setState((previous) => merge(previous, fromStored(session)));
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  const signIn = React.useCallback(async (code: string, verifier: string) => {
    const owner = sessionGeneration();
    const attempt = ++signInAttempt.current;
    setSigningIn(true);
    try {
      // An iPhone whose build can says with Apple's word that it is the app
      // (ADR-069 §2), over the code itself; anything else signs in without.
      const attestation = await attest(code);
      const answer = await within(
        EXCHANGE_WAIT_MS,
        api.POST("/auth/exchange", {
          body: { code, verifier, ...(attestation ? { attestation } : {}) },
        }),
      );
      if (!answer) throw new ApiError("sign-in was not answered in time");
      const { data, error, response } = answer;
      if (!data) {
        throw new ApiError(
          `sign-in answered ${response.status}`,
          response.status,
          error?.error.code,
        );
      }
      const { outcome, ...tokens } = readAnswer(AuthExchangeResponse, data);
      if (!isCurrentSession(owner) || signInAttempt.current !== attempt) {
        throw new ApiError("sign-in was superseded", 401, "session_revoked");
      }
      const saving = saveSession(
        attestation ? { ...tokens, attestKeyId: attestation.keyId } : tokens,
      );
      const saved = sessionGeneration();
      await saving;
      if (!isCurrentSession(saved) || signInAttempt.current !== attempt) {
        throw new ApiError("sign-in was superseded", 401, "session_revoked");
      }
      setState({ status: "signed-in", sessionId: tokens.sessionId, outcome });
      return outcome;
    } finally {
      // An earlier attempt's end says nothing of the one that took its place.
      if (signInAttempt.current === attempt) setSigningIn(false);
    }
  }, []);

  // Ending the session locally waits for the API a few seconds at most: a
  // phone without network still signs out, and the row expires or is swept
  // later. The lock's way out counts on it ending (ADR-045 §3, §6). A logout
  // the API did not take leaves the session's push token live, so the phone
  // is then told to drop its device token (`onLogoutUnheard`), not waited
  // for: the sign-out is done once the device's session is gone. A keychain
  // that refuses to let it go is reported and fails nobody: the screens are
  // signed out already, the callers have nothing to say or undo, and the
  // app's lock stays for the session the next start may find (ADR-045 §2).
  const signOut = React.useCallback(
    async (notice?: "lock") => {
      const owner = sessionGeneration();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const heard = await Promise.race([
        api.POST("/auth/logout").then(
          ({ response }) => response.ok,
          () => false,
        ),
        new Promise<boolean>((done) => {
          timer = setTimeout(() => done(false), LOGOUT_WAIT_MS);
        }),
      ]);
      clearTimeout(timer);
      await clearOwnedSession(owner, () => {
        if (notice) setState({ status: "signed-out", notice });
        if (!heard) void onLogoutUnheard?.();
      }).catch((error: unknown) => {
        Sentry.captureException(error);
      });
    },
    [onLogoutUnheard],
  );

  const signOutEverywhere = React.useCallback(async () => {
    const owner = sessionGeneration();
    const { response } = await api.POST("/auth/logout-all");
    if (!response.ok && response.status !== 401) {
      throw new ApiError(`log out everywhere answered ${response.status}`, response.status);
    }
    await clearOwnedSession(owner);
  }, []);

  const exportData = React.useCallback(async (): Promise<ExportFile> => {
    const { data, error, response } = await api.GET("/account/export", {
      parseAs: "arrayBuffer",
    });
    if (!data) {
      throw new ApiError(`export answered ${response.status}`, response.status, error?.error.code);
    }
    return {
      name: exportFileName(response.headers.get("content-disposition")),
      bytes: new Uint8Array(data),
    };
  }, []);

  // The API has already ended every token of the account when it answers 204;
  // the local store follows. A failure leaves the session in place.
  const deleteAccount = React.useCallback(async () => {
    const owner = sessionGeneration();
    const { error, response } = await api.POST("/account/delete", { body: { confirm: true } });
    if (!response.ok) {
      throw new ApiError(
        `deletion answered ${response.status}`,
        response.status,
        error?.error.code,
      );
    }
    await clearOwnedSession(owner);
  }, []);

  // Like the deletion, but nothing is gone: the sign-in screen says so, once,
  // from the notice; the store's own change arrives first and this state after it.
  const pauseAccount = React.useCallback(async () => {
    const owner = sessionGeneration();
    const { error, response } = await api.POST("/account/pause", { body: { confirm: true } });
    if (!response.ok) {
      throw new ApiError(`break answered ${response.status}`, response.status, error?.error.code);
    }
    await clearOwnedSession(owner, () => setState({ status: "signed-out", notice: "paused" }));
  }, []);

  const value = React.useMemo<SessionApi>(
    () => ({
      ...state,
      signingIn,
      signIn,
      signOut,
      signOutEverywhere,
      exportData,
      deleteAccount,
      pauseAccount,
    }),
    [state, signingIn, signIn, signOut, signOutEverywhere, exportData, deleteAccount, pauseAccount],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

/** A store change during sign-in keeps the outcome the exchange reported. */
function merge(previous: SessionState, next: SessionState): SessionState {
  if (
    previous.status === "signed-in" &&
    next.status === "signed-in" &&
    previous.sessionId === next.sessionId
  ) {
    return previous;
  }
  return next;
}

export function useSession(): SessionApi {
  const value = React.useContext(SessionContext);
  if (!value) throw new Error("useSession needs a SessionProvider above it");
  return value;
}
