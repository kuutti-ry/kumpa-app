import * as Sentry from "@sentry/react-native";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import { ApiError } from "@/lib/api";
import { attest } from "@/lib/app-attest";
import { clearSession, currentSession, saveSession } from "@/lib/session";
import { exportFileName, SessionProvider, useSession } from "./session";

// Whether this device is signed in (#35, #51): read from the store at start,
// the exchange of the bank login's one-time code, the three ways out, the
// export, and a store change from elsewhere (a refresh refused) followed.

const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
// Any well-formed verifier of the attempt (ADR-027): 64 lowercase hex characters.
const VERIFIER = "5a1e".repeat(16);
const SESSION_ID = "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b";
const tokens = (seed = "a", sessionId = SESSION_ID) => ({
  sessionId,
  accessToken: token(`access${seed}`),
  accessExpiresAt: "2030-01-01T00:15:00.000Z",
  refreshToken: `${token("family")}.${token(`refresh${seed}`)}`,
  refreshExpiresAt: "2030-04-01T00:00:00.000Z",
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const refusal = (code: string, status: number) =>
  json({ error: { code, message: "x", requestId: "r" } }, status);

type Seen = { method: string; path: string; body: unknown };
/** Answers by "METHOD /path"; a missing route is a network failure. */
function serve(routes: Record<string, () => Response | Promise<Response>>) {
  const seen: Seen[] = [];
  globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const path = new URL(request.url).pathname;
    const text = request.method === "GET" ? "" : await request.text();
    seen.push({ method: request.method, path, body: text ? JSON.parse(text) : undefined });
    const route = routes[`${request.method} ${path}`];
    if (!route) throw new TypeError("Network request failed");
    return route();
  }) as unknown as typeof fetch;
  return seen;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** The provider as the root layout gives it, with what a logout the API did not take calls. */
async function session(onLogoutUnheard?: () => Promise<void>) {
  const view = await renderHook(() => useSession(), {
    wrapper: ({ children }) => (
      <SessionProvider onLogoutUnheard={onLogoutUnheard}>{children}</SessionProvider>
    ),
  });
  await waitFor(() => expect(view.result.current.status).not.toBe("loading"));
  return view;
}

// The phone's App Attest key (ADR-069), whose own tests are lib/app-attest.test.ts:
// it attests what a test tells it to, and nothing unless told.
jest.mock("@/lib/app-attest", () => ({ attest: jest.fn() }));
const attestMock = attest as jest.Mock;

beforeEach(async () => {
  attestMock.mockReset().mockResolvedValue(null);
  await clearSession();
});
afterEach(() => jest.restoreAllMocks());

describe("SessionProvider: starting", () => {
  it("is signed out with nothing stored", async () => {
    serve({});
    const { result } = await session();
    expect(result.current.status).toBe("signed-out");
  });

  it("is signed in with the stored session, without an outcome", async () => {
    await saveSession(tokens());
    serve({});
    const { result } = await session();
    expect(result.current).toMatchObject({ status: "signed-in", sessionId: SESSION_ID });
    expect(result.current).not.toHaveProperty("outcome");
  });

  it("lets a read of the stored session that ends after the provider has gone change nothing", async () => {
    await saveSession(tokens());
    serve({});
    let answer: (stored: string | null) => void = () => undefined;
    const getItem = jest
      .spyOn(SecureStore, "getItemAsync")
      .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const error = jest.spyOn(console, "error");
    const view = await renderHook(() => useSession(), { wrapper: SessionProvider });
    expect(view.result.current.status).toBe("loading");
    expect(getItem).toHaveBeenCalledWith("kuutti.session");
    await view.unmount();
    await act(async () => answer(null));
    expect(error).not.toHaveBeenCalled();
  });

  it("follows a store change made elsewhere, such as a refused refresh signing the device out", async () => {
    await saveSession(tokens());
    serve({});
    const { result } = await session();
    await act(async () => clearSession());
    expect(result.current.status).toBe("signed-out");
  });
});

describe("SessionProvider: signing in", () => {
  it("exchanges the code with its attempt's verifier, stores the session and reports whether the account is new", async () => {
    const seen = serve({ "POST /auth/exchange": () => json({ ...tokens(), outcome: "created" }) });
    const { result } = await session();
    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current.signIn(token("code"), VERIFIER);
    });
    expect(outcome).toBe("created");
    expect(seen[0]).toEqual({
      method: "POST",
      path: "/auth/exchange",
      body: { code: token("code"), verifier: VERIFIER },
    });
    expect(result.current).toMatchObject({
      status: "signed-in",
      sessionId: SESSION_ID,
      outcome: "created",
    });
    expect(currentSession()).toEqual(tokens());
  });

  it("sends an iPhone's attestation over the code with the exchange, and keeps the key's identifier with the session (ADR-069)", async () => {
    const attestation = { keyId: `${"k".repeat(43)}=`, attestation: "o2NmbXRv+/8=" };
    attestMock.mockResolvedValueOnce(attestation);
    const seen = serve({ "POST /auth/exchange": () => json({ ...tokens(), outcome: "resumed" }) });
    const { result } = await session();
    await act(async () => {
      await result.current.signIn(token("code"), VERIFIER);
    });
    expect(attestMock).toHaveBeenCalledWith(token("code"));
    expect(seen[0]?.body).toEqual({ code: token("code"), verifier: VERIFIER, attestation });
    expect(currentSession()).toEqual({ ...tokens(), attestKeyId: attestation.keyId });
    expect(result.current).toMatchObject({ status: "signed-in", outcome: "resumed" });
  });

  it("keeps no key when the API refuses the exchange for its attestation, and says which refusal it was", async () => {
    attestMock.mockResolvedValueOnce({ keyId: `${"k".repeat(43)}=`, attestation: "AAAA" });
    serve({ "POST /auth/exchange": () => refusal("attestation_refused", 403) });
    const { result } = await session();
    let error: unknown;
    await act(async () => {
      error = await result.current
        .signIn(token("code"), VERIFIER)
        .catch((caught: unknown) => caught);
    });
    expect(error).toMatchObject({ status: 403, code: "attestation_refused" });
    expect(result.current.status).toBe("signed-out");
    expect(currentSession()).toBeNull();
  });

  it("keeps the outcome through a later store change of the same session, not of another", async () => {
    serve({ "POST /auth/exchange": () => json({ ...tokens(), outcome: "resumed" }) });
    const { result } = await session();
    await act(async () => {
      await result.current.signIn(token("code"), VERIFIER);
    });
    // A refresh stores a new pair for the same session.
    await act(async () => saveSession(tokens("b")));
    expect(result.current).toMatchObject({ sessionId: SESSION_ID, outcome: "resumed" });
    // Another session is another sign-in: the outcome is not carried over.
    const other = "7f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b";
    await act(async () => saveSession(tokens("c", other)));
    expect(result.current).toMatchObject({ status: "signed-in", sessionId: other });
    expect(result.current).not.toHaveProperty("outcome");
  });

  it("throws the API's refusal with its code and stays signed out", async () => {
    serve({ "POST /auth/exchange": () => refusal("code_expired", 400) });
    const { result } = await session();
    let error: unknown;
    await act(async () => {
      error = await result.current
        .signIn(token("code"), VERIFIER)
        .catch((caught: unknown) => caught);
    });
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 400, code: "code_expired" });
    expect(result.current.status).toBe("signed-out");
    expect(currentSession()).toBeNull();
  });

  it("gives up on an exchange the API never answers after the code's minute, and saves nothing of a late answer", async () => {
    const late = deferred<Response>();
    const { result } = await session();
    jest.useFakeTimers();
    try {
      serve({ "POST /auth/exchange": () => late.promise });
      let error: unknown;
      await act(async () => {
        void result.current.signIn(token("code"), VERIFIER).catch((caught: unknown) => {
          error = caught;
        });
      });
      await act(async () => {
        jest.advanceTimersByTime(59_999);
      });
      expect(error).toBeUndefined();
      expect(result.current.signingIn).toBe(true);
      await act(async () => {
        jest.advanceTimersByTime(1);
      });
      // Over with the wait, so the screens offer again what they held back meanwhile.
      expect(result.current.signingIn).toBe(false);
      // Without a status or a code, as when the network fails: the screen says its own words.
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ status: undefined, code: undefined });

      await act(async () => late.resolve(json({ ...tokens(), outcome: "created" })));
      expect(result.current.status).toBe("signed-out");
      expect(currentSession()).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it("signs in with an answer that comes within the code's minute", async () => {
    const slow = deferred<Response>();
    const { result } = await session();
    jest.useFakeTimers();
    try {
      serve({ "POST /auth/exchange": () => slow.promise });
      await act(async () => {
        void result.current.signIn(token("code"), VERIFIER);
      });
      await act(async () => {
        jest.advanceTimersByTime(59_999);
      });
      await act(async () => slow.resolve(json({ ...tokens(), outcome: "resumed" })));
      expect(result.current).toMatchObject({ status: "signed-in", outcome: "resumed" });
      // The wait ended with the answer: nothing is left to run out later.
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      expect(result.current.status).toBe("signed-in");
      expect(currentSession()).toEqual(tokens());
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([
    {
      end: "is signed in",
      answer: () => json({ ...tokens(), outcome: "resumed" }),
      status: "signed-in",
    },
    {
      end: "is refused",
      answer: () => refusal("auth_code_used", 401),
      status: "signed-out",
    },
    {
      end: "meets no network",
      answer: () => {
        throw new TypeError("Network request failed");
      },
      status: "signed-out",
    },
  ])("says a sign-in is under way from its start until it $end", async ({ answer, status }) => {
    const asked = deferred<void>();
    serve({
      "POST /auth/exchange": async () => {
        await asked.promise;
        return answer();
      },
    });
    const { result } = await session();
    expect(result.current.signingIn).toBe(false);
    let ended!: Promise<unknown>;
    await act(async () => {
      ended = result.current.signIn(token("code"), VERIFIER).catch(() => undefined);
    });
    expect(result.current.signingIn).toBe(true);
    await act(async () => {
      asked.resolve();
      await ended;
    });
    expect(result.current).toMatchObject({ signingIn: false, status });
  });

  it("says a sign-in is under way before an iPhone's attestation is asked, not only while the API is", async () => {
    const attesting = deferred<null>();
    attestMock.mockReturnValue(attesting.promise);
    const seen = serve({ "POST /auth/exchange": () => refusal("auth_code_used", 401) });
    const { result } = await session();
    let ended!: Promise<unknown>;
    await act(async () => {
      ended = result.current.signIn(token("code"), VERIFIER).catch(() => undefined);
    });
    expect(seen).toEqual([]);
    expect(result.current.signingIn).toBe(true);
    await act(async () => {
      attesting.resolve(null);
      await ended;
    });
    expect(result.current.signingIn).toBe(false);
  });

  it("says the newer sign-in is still under way when an earlier one ends first", async () => {
    const answers = [deferred<Response>(), deferred<Response>()];
    let exchanges = 0;
    serve({ "POST /auth/exchange": () => (answers[exchanges++] as (typeof answers)[0]).promise });
    const { result } = await session();
    const ends: Promise<unknown>[] = [];
    for (const code of ["old-code", "new-code"]) {
      await act(async () => {
        ends.push(result.current.signIn(token(code), VERIFIER).catch(() => undefined));
      });
    }
    await waitFor(() => expect(exchanges).toBe(2));
    await act(async () => {
      answers[0]?.resolve(refusal("auth_code_used", 401));
      await ends[0];
    });
    expect(result.current.signingIn).toBe(true);
    await act(async () => {
      answers[1]?.resolve(refusal("auth_code_used", 401));
      await ends[1];
    });
    expect(result.current.signingIn).toBe(false);
  });

  it("keeps the newer sign-in's tokens and outcome when an earlier exchange finishes last", async () => {
    const first = deferred<Response>();
    const started = deferred<void>();
    const replacement = tokens("new", "7f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b");
    let exchanges = 0;
    serve({
      "POST /auth/exchange": () => {
        exchanges += 1;
        if (exchanges === 1) {
          started.resolve();
          return first.promise;
        }
        return json({ ...replacement, outcome: "resumed" });
      },
    });
    const { result } = await session();
    let earlier!: Promise<unknown>;
    await act(async () => {
      earlier = result.current.signIn(token("old-code"), VERIFIER).catch(() => undefined);
      await started.promise;
    });
    await act(async () => {
      await result.current.signIn(token("new-code"), VERIFIER);
    });
    await act(async () => {
      first.resolve(json({ ...tokens("old"), outcome: "created" }));
      await earlier;
    });
    expect(currentSession()).toEqual(replacement);
    expect(result.current).toMatchObject({
      status: "signed-in",
      sessionId: replacement.sessionId,
      outcome: "resumed",
    });
    expect(result.current).not.toHaveProperty("notice");
  });
});

describe("SessionProvider: an operation's session", () => {
  it.each([
    { action: "signOut", path: "/auth/logout", clearFirst: false },
    { action: "signOutEverywhere", path: "/auth/logout-all", clearFirst: true },
    { action: "deleteAccount", path: "/account/delete", clearFirst: false },
    { action: "pauseAccount", path: "/account/pause", clearFirst: true },
  ] as const)(
    "keeps the replacement session signed in without a stale notice when an earlier $action finishes",
    async ({ action, path, clearFirst }) => {
      await saveSession(tokens());
      const response = deferred<Response>();
      const started = deferred<void>();
      serve({
        [`POST ${path}`]: () => {
          started.resolve();
          return response.promise;
        },
      });
      const unheard = jest.fn(async () => undefined);
      const { result } = await session(unheard);
      let earlier!: Promise<unknown>;
      await act(async () => {
        const operation =
          action === "signOut" ? result.current.signOut("lock") : result.current[action]();
        earlier = operation.catch(() => undefined);
        await started.promise;
      });
      // Clearing makes a new lifecycle even if the next sign-in reuses its id.
      const replacement = tokens(
        "new",
        clearFirst ? SESSION_ID : "7f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
      );
      await act(async () => {
        if (clearFirst) await clearSession();
        await saveSession(replacement);
      });
      await act(async () => {
        response.resolve(new Response(null, { status: action === "signOut" ? 503 : 204 }));
        await earlier;
      });
      expect(currentSession()).toEqual(replacement);
      expect(result.current).toMatchObject({
        status: "signed-in",
        sessionId: replacement.sessionId,
      });
      expect(result.current).not.toHaveProperty("notice");
      expect(unheard).not.toHaveBeenCalled();
    },
  );

  it("still completes a pause after the same session's tokens rotate", async () => {
    await saveSession(tokens());
    const response = deferred<Response>();
    const started = deferred<void>();
    serve({
      "POST /account/pause": () => {
        started.resolve();
        return response.promise;
      },
    });
    const { result } = await session();
    let pause!: Promise<void>;
    await act(async () => {
      pause = result.current.pauseAccount();
      await started.promise;
    });
    await act(async () => saveSession(tokens("rotated")));
    await act(async () => {
      response.resolve(new Response(null, { status: 204 }));
      await pause;
    });
    expect(currentSession()).toBeNull();
    expect(result.current).toMatchObject({ status: "signed-out", notice: "paused" });
  });
});

describe("SessionProvider: signing out", () => {
  it("ends the session on the API and on the device", async () => {
    await saveSession(tokens());
    const seen = serve({ "POST /auth/logout": () => new Response(null, { status: 204 }) });
    const { result } = await session();
    await act(async () => result.current.signOut());
    expect(seen.map((s) => s.path)).toEqual(["/auth/logout"]);
    expect(result.current.status).toBe("signed-out");
    // A plain log out has nothing for the sign-in screen to say.
    expect(result.current).not.toHaveProperty("notice");
    expect(currentSession()).toBeNull();
  });

  it("signs the device out without the network too", async () => {
    await saveSession(tokens());
    serve({});
    const { result } = await session();
    await act(async () => result.current.signOut());
    expect(result.current.status).toBe("signed-out");
    expect(result.current).not.toHaveProperty("notice");
  });

  it("names the lock as the reason when the lock's way out signs the device out (#418)", async () => {
    await saveSession(tokens());
    const seen = serve({ "POST /auth/logout": () => new Response(null, { status: 204 }) });
    const { result } = await session();
    await act(async () => result.current.signOut("lock"));
    // The same log out as any other: the API's session ends, and the device's.
    expect(seen.map((s) => `${s.method} ${s.path}`)).toEqual(["POST /auth/logout"]);
    expect(result.current).toMatchObject({ status: "signed-out", notice: "lock" });
    expect(currentSession()).toBeNull();
  });

  it("keeps the lock's notice when the API cannot be reached, signed out all the same", async () => {
    await saveSession(tokens());
    serve({});
    const { result } = await session();
    await act(async () => result.current.signOut("lock"));
    expect(result.current).toMatchObject({ status: "signed-out", notice: "lock" });
    expect(currentSession()).toBeNull();
  });

  it("keeps the lock's notice when the session's own refused refresh ended it during the logout", async () => {
    await saveSession(tokens());
    const seen = serve({
      "POST /auth/logout": () => refusal("unauthenticated", 401),
      "POST /auth/refresh": () => refusal("session_revoked", 401),
    });
    const unheard = jest.fn(async () => undefined);
    const { result } = await session(unheard);
    await act(async () => result.current.signOut("lock"));
    // The store signed the device out before the logout's answer was back.
    expect(seen.map((s) => `${s.method} ${s.path}`)).toEqual([
      "POST /auth/logout",
      "POST /auth/refresh",
    ]);
    expect(result.current).toMatchObject({ status: "signed-out", notice: "lock" });
    expect(currentSession()).toBeNull();
    expect(unheard).toHaveBeenCalledTimes(1);
  });

  it("signs the device out within five seconds when the API never answers the logout", async () => {
    await saveSession(tokens());
    const { result } = await session();
    jest.useFakeTimers();
    try {
      globalThis.fetch = jest.fn(
        () => new Promise<Response>(() => undefined),
      ) as unknown as typeof fetch;
      let done = false;
      await act(async () => {
        void result.current.signOut("lock").then(() => {
          done = true;
        });
      });
      await act(async () => {
        jest.advanceTimersByTime(4_999);
      });
      expect(done).toBe(false);
      await act(async () => {
        jest.advanceTimersByTime(1);
      });
      expect(done).toBe(true);
      expect(result.current).toMatchObject({ status: "signed-out", notice: "lock" });
      expect(currentSession()).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it("leaves the phone's push alone after a logout the API took", async () => {
    await saveSession(tokens());
    serve({ "POST /auth/logout": () => new Response(null, { status: 204 }) });
    const unheard = jest.fn(async () => undefined);
    const { result } = await session(unheard);
    await act(async () => result.current.signOut());
    expect(result.current.status).toBe("signed-out");
    expect(unheard).not.toHaveBeenCalled();
  });

  it.each([
    ["could not reach the API", {}],
    ["was refused", { "POST /auth/logout": () => refusal("internal_error", 500) }],
  ])(
    "has the phone drop its push once signed out, when the logout %s (#102)",
    async (_, routes) => {
      await saveSession(tokens());
      serve(routes);
      // Whether the device's session was gone by the time it was called.
      const signedIn: boolean[] = [];
      const unheard = jest.fn(async () => {
        signedIn.push(currentSession() !== null);
      });
      const { result } = await session(unheard);
      await act(async () => result.current.signOut("lock"));
      expect(result.current).toMatchObject({ status: "signed-out", notice: "lock" });
      expect(unheard).toHaveBeenCalledTimes(1);
      expect(signedIn).toEqual([false]);
    },
  );

  it("has the phone drop its push when the API never answers the logout (#102)", async () => {
    await saveSession(tokens());
    const unheard = jest.fn(async () => undefined);
    const { result } = await session(unheard);
    jest.useFakeTimers();
    try {
      globalThis.fetch = jest.fn(
        () => new Promise<Response>(() => undefined),
      ) as unknown as typeof fetch;
      await act(async () => {
        void result.current.signOut();
      });
      await act(async () => {
        jest.advanceTimersByTime(4_999);
      });
      expect(unheard).not.toHaveBeenCalled();
      await act(async () => {
        jest.advanceTimersByTime(1);
      });
      expect(result.current.status).toBe("signed-out");
      expect(unheard).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it("drops an earlier notice at the next sign-in", async () => {
    await saveSession(tokens());
    serve({ "POST /auth/exchange": () => json({ ...tokens("b"), outcome: "resumed" }) });
    const { result } = await session();
    await act(async () => result.current.signOut("lock"));
    expect(result.current).toMatchObject({ notice: "lock" });
    await act(async () => {
      await result.current.signIn(token("code"), VERIFIER);
    });
    expect(result.current).toMatchObject({ status: "signed-in", outcome: "resumed" });
    expect(result.current).not.toHaveProperty("notice");
  });

  it("ends every session of the account, and treats one already over as done", async () => {
    await saveSession(tokens());
    serve({ "POST /auth/logout-all": () => new Response(null, { status: 204 }) });
    const { result } = await session();
    await act(async () => result.current.signOutEverywhere());
    expect(result.current.status).toBe("signed-out");

    await act(async () => saveSession(tokens()));
    // Logged out everywhere already: the one refresh is refused as well.
    serve({
      "POST /auth/logout-all": () => refusal("session_revoked", 401),
      "POST /auth/refresh": () => refusal("session_revoked", 401),
    });
    await act(async () => result.current.signOutEverywhere());
    expect(result.current.status).toBe("signed-out");
  });

  it("stays signed in and throws when ending every session fails", async () => {
    await saveSession(tokens());
    serve({ "POST /auth/logout-all": () => refusal("internal_error", 500) });
    const { result } = await session();
    let error: unknown;
    await act(async () => {
      error = await result.current.signOutEverywhere().catch((caught: unknown) => caught);
    });
    expect(error).toMatchObject({ status: 500, message: "log out everywhere answered 500" });
    expect(result.current.status).toBe("signed-in");
    expect(currentSession()).not.toBeNull();
  });
});

describe("SessionProvider: a way out the keychain has not answered yet", () => {
  // The delete of the stored session is a native call that waits its turn, and
  // on 26/12/2026 an iPhone simulator kept it waiting for 13 seconds and more.
  // The phone holds no token from the moment the session ends, so the screens
  // are signed out from that moment too, with what the sign-in screen says.
  const { __store: store } = jest.requireMock("expo-secure-store") as {
    __store: Map<string, string>;
  };
  const KEY = "kuutti.session";
  const deleteItem = SecureStore.deleteItemAsync as jest.Mock;
  type Api = ReturnType<typeof useSession>;
  const WAYS = [
    { way: "a log out", path: "/auth/logout", leave: (s: Api) => s.signOut() },
    {
      way: "the lock's way out",
      path: "/auth/logout",
      leave: (s: Api) => s.signOut("lock"),
      notice: "lock",
    },
    {
      way: "a log out everywhere",
      path: "/auth/logout-all",
      leave: (s: Api) => s.signOutEverywhere(),
    },
    { way: "a deletion", path: "/account/delete", leave: (s: Api) => s.deleteAccount() },
    {
      way: "a break",
      path: "/account/pause",
      leave: (s: Api) => s.pauseAccount(),
      notice: "paused",
    },
  ];
  const noticeOf = (state: Api) => (state as { notice?: string }).notice;

  it.each(WAYS)(
    "signs the screens out at $way while the keychain still holds the session",
    async ({ path, leave, notice }) => {
      await saveSession(tokens());
      serve({ [`POST ${path}`]: () => new Response(null, { status: 204 }) });
      const { result } = await session();
      const entered = deferred<void>();
      const release = deferred<void>();
      deleteItem.mockImplementationOnce(async (key: string) => {
        entered.resolve();
        await release.promise;
        store.delete(key);
      });
      let leaving!: Promise<void>;
      await act(async () => {
        leaving = leave(result.current);
        await entered.promise;
      });
      const whilePending = {
        token: currentSession(),
        stored: store.has(KEY),
        status: result.current.status,
        notice: noticeOf(result.current),
      };
      await act(async () => {
        release.resolve();
        await leaving;
      });

      // The API had answered and the phone held no token; only the keychain was still to come.
      expect(whilePending).toEqual({ token: null, stored: true, status: "signed-out", notice });
      expect(store.has(KEY)).toBe(false);
      expect(result.current.status).toBe("signed-out");
      expect(noticeOf(result.current)).toBe(notice);
    },
  );

  it.each(WAYS.filter(({ path }) => path === "/auth/logout"))(
    "signs the screens out at $way when the keychain refuses the delete, reports it and leaves the caller nothing to catch",
    async ({ path, leave, notice }) => {
      await saveSession(tokens());
      serve({ [`POST ${path}`]: () => new Response(null, { status: 204 }) });
      const { result } = await session();
      const report = Sentry.captureException as jest.Mock;
      report.mockClear();
      const failure = new Error("synthetic secure-store failure");
      deleteItem.mockImplementationOnce(async () => {
        throw failure;
      });
      await act(async () => {
        await expect(leave(result.current)).resolves.toBeUndefined();
      });
      expect(report.mock.calls).toEqual([[failure]]);
      expect(currentSession()).toBeNull();
      expect(result.current.status).toBe("signed-out");
      expect(noticeOf(result.current)).toBe(notice);
    },
  );

  it.each(WAYS.filter(({ path }) => path !== "/auth/logout"))(
    "signs the screens out at $way when the keychain refuses the delete, and tells the caller",
    async ({ path, leave, notice }) => {
      await saveSession(tokens());
      serve({ [`POST ${path}`]: () => new Response(null, { status: 204 }) });
      const { result } = await session();
      const failure = new Error("synthetic secure-store failure");
      deleteItem.mockImplementationOnce(async () => {
        throw failure;
      });
      let error: unknown;
      await act(async () => {
        error = await leave(result.current).catch((caught: unknown) => caught);
      });
      expect(error).toBe(failure);
      expect(currentSession()).toBeNull();
      expect(result.current.status).toBe("signed-out");
      expect(noticeOf(result.current)).toBe(notice);
    },
  );

  it("has the phone drop its push after a logout the API did not take, without waiting for the keychain (#102)", async () => {
    await saveSession(tokens());
    serve({});
    const unheard = jest.fn(async () => undefined);
    const { result } = await session(unheard);
    const entered = deferred<void>();
    const release = deferred<void>();
    deleteItem.mockImplementationOnce(async (key: string) => {
      entered.resolve();
      await release.promise;
      store.delete(key);
    });
    let leaving!: Promise<void>;
    await act(async () => {
      leaving = result.current.signOut();
      await entered.promise;
    });
    const askedWhilePending = unheard.mock.calls.length;
    await act(async () => {
      release.resolve();
      await leaving;
    });
    expect(askedWhilePending).toBe(1);
    expect(unheard).toHaveBeenCalledTimes(1);
  });
});

describe("SessionProvider: the account", () => {
  it("exports everything the API holds as the zip it sent, under the name it gave", async () => {
    await saveSession(tokens());
    const bytes = new Uint8Array([0x50, 0x4b, 0x05, 0x06, 1, 2, 3]);
    serve({
      "GET /account/export": () =>
        new Response(bytes, {
          status: 200,
          headers: {
            "content-type": "application/zip",
            "content-disposition": 'attachment; filename="kumpa-tiedot-2026-10-13.zip"',
          },
        }),
    });
    const { result } = await session();
    let exported: { name: string; bytes: Uint8Array } | undefined;
    await act(async () => {
      exported = await result.current.exportData();
    });
    expect(exported?.name).toBe("kumpa-tiedot-2026-10-13.zip");
    expect(Array.from(exported?.bytes ?? [])).toEqual(Array.from(bytes));
  });

  it.each([
    [null, "kumpa-data.zip"],
    ["inline", "kumpa-data.zip"],
    ['attachment; filename="kumpa-data-2026-10-13.zip"', "kumpa-data-2026-10-13.zip"],
    ['attachment; filename="../a b/kuutti.zip"', ".._a_b_kuutti.zip"],
  ])("names the file from the header %s as %s", (header, name) => {
    expect(exportFileName(header)).toBe(name);
  });

  it("throws the refusal of an export with its code", async () => {
    await saveSession(tokens());
    serve({ "GET /account/export": () => refusal("export_busy", 429) });
    const { result } = await session();
    let error: unknown;
    await act(async () => {
      error = await result.current.exportData().catch((caught: unknown) => caught);
    });
    expect(error).toMatchObject({ status: 429, code: "export_busy" });
  });

  it("deletes the account with the confirmation and signs the device out", async () => {
    await saveSession(tokens());
    const seen = serve({ "POST /account/delete": () => new Response(null, { status: 204 }) });
    const { result } = await session();
    await act(async () => result.current.deleteAccount());
    expect(seen[0]).toEqual({ method: "POST", path: "/account/delete", body: { confirm: true } });
    expect(result.current.status).toBe("signed-out");
  });

  it("keeps the session and throws when the deletion is refused", async () => {
    await saveSession(tokens());
    serve({ "POST /account/delete": () => refusal("internal_error", 500) });
    const { result } = await session();
    let error: unknown;
    await act(async () => {
      error = await result.current.deleteAccount().catch((caught: unknown) => caught);
    });
    expect(error).toMatchObject({ status: 500, code: "internal_error" });
    expect(result.current.status).toBe("signed-in");
  });
});

describe("SessionProvider: the break (#170)", () => {
  it("pauses the account with the confirmation, signs the device out and keeps the notice for the sign-in screen", async () => {
    await saveSession(tokens());
    const seen = serve({ "POST /account/pause": () => new Response(null, { status: 204 }) });
    const { result } = await session();
    await act(async () => result.current.pauseAccount());
    expect(seen[0]).toEqual({ method: "POST", path: "/account/pause", body: { confirm: true } });
    expect(result.current).toMatchObject({ status: "signed-out", notice: "paused" });
    expect(currentSession()).toBeNull();
  });

  it("keeps the session and throws when the break is refused", async () => {
    await saveSession(tokens());
    serve({ "POST /account/pause": () => refusal("not_active", 409) });
    const { result } = await session();
    let error: unknown;
    await act(async () => {
      error = await result.current.pauseAccount().catch((caught: unknown) => caught);
    });
    expect(error).toMatchObject({ status: 409, code: "not_active" });
    expect(result.current.status).toBe("signed-in");
  });

  it("reports a login that ended a break as unpaused", async () => {
    const seen = serve({
      "POST /auth/exchange": () => json({ ...tokens("b"), outcome: "unpaused" }),
    });
    const { result } = await session();
    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.signIn("c".repeat(43), VERIFIER);
    });
    expect(outcome).toBe("unpaused");
    expect(seen[0]?.path).toBe("/auth/exchange");
    expect(result.current).toMatchObject({ status: "signed-in", outcome: "unpaused" });
  });
});

describe("useSession", () => {
  it("refuses to be used outside its provider", async () => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(renderHook(() => useSession())).rejects.toThrow(
      "useSession needs a SessionProvider above it",
    );
  });
});
