import { CONSENT_VERSIONS } from "@kuutti/i18n";
import { waitFor } from "@testing-library/react-native";
import { clearSession, saveSession } from "@/lib/session";
import { deferred } from "@/test/deferred";
import {
  type Agreements,
  agreedOnThisPhone,
  bindAgreements,
  dropAgreements,
  dropUnboundAgreements,
  giveAgreements,
  heldAgreements,
  holdAgreements,
  recordAgreements,
  rememberAgreed,
  takeAgreements,
} from "./agreements";

// What a person answered before the bank login (#418, ADR-010 §15): the
// answers wait in memory for the exchange, become rows through POST /consents
// right after it, and the phone remembers it once the terms and the privacy
// notice have landed. Neither names a version: the texts are the website's (§26).

const { __store: store } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
};
const AGREED = "kuutti.preference.agreedVersions";
/** The website's versions as the API holds them: the app carries none of the terms and the privacy notice (#911). */
const TERMS = "2026-12-1";
const PRIVACY = "2026-12-3";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const refusal = (code: string, status: number) =>
  json({ error: { code, message: "x", requestId: "r" } }, status);
/** The API's answer to a consent given: the rows and the versions it holds now. */
const consents = () =>
  json({
    consents: [],
    currentVersions: {
      terms: TERMS,
      privacy: PRIVACY,
      special_category: String(CONSENT_VERSIONS.special_category),
    },
  });

type Posted = { kind: string; locale: string };
const routes: string[] = [];
/**
 * POST /consents answered per kind: a Response, or a thrown network failure.
 * Every route called is kept, and afterEach holds them to that one: an
 * assertion inside the mock would be swallowed with the post.
 */
function serve(answers: Partial<Record<string, () => Response>> = {}) {
  const posted: Posted[] = [];
  globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    routes.push(`${request.method} ${new URL(request.url).pathname}`);
    const body = (await request.json()) as Posted;
    posted.push(body);
    const answer = answers[body.kind];
    return answer ? answer() : consents();
  }) as unknown as typeof fetch;
  return posted;
}
const networkDown = () => {
  throw new TypeError("Network request failed");
};

const answers: Agreements = { locale: "sv" };
const later: Agreements = { locale: "fi" };

const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
/** A session of the person `who`, a or b. */
const sessionOf = (who: "a" | "b") => ({
  sessionId: `6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4${who}`,
  accessToken: token(who),
  accessExpiresAt: "2030-01-01T00:15:00.000Z",
  refreshToken: `${token("family")}.${token("refresh")}`,
  refreshExpiresAt: "2030-04-01T00:00:00.000Z",
});

beforeEach(() => {
  dropAgreements();
  store.delete(AGREED);
  routes.length = 0;
});
afterEach(async () => {
  await clearSession();
  jest.restoreAllMocks();
  expect(routes.filter((route) => route !== "POST /consents")).toEqual([]);
});

describe("the held answers", () => {
  const A = "attempt-a";
  const B = "attempt-b";

  it("hold nothing until answers are given", () => {
    expect(heldAgreements()).toBeNull();
    expect(takeAgreements(A)).toBeNull();
    expect(bindAgreements(A)).toBe(false);
  });

  it("are read as often as asked, and taken once by the attempt they were carried into", () => {
    holdAgreements(answers);
    expect(heldAgreements()).toEqual(answers);
    expect(heldAgreements()).toEqual(answers);
    expect(bindAgreements(A)).toBe(true);
    expect(takeAgreements(A)).toEqual(answers);
    expect(takeAgreements(A)).toBeNull();
    expect(heldAgreements()).toBeNull();
  });

  it("keep the consent for sensitive answers until a bank opens with them, and say it is given no more after", () => {
    holdAgreements({ locale: "fi", sensitive: true });
    expect(heldAgreements()).toEqual({ locale: "fi", sensitive: true });
    expect(bindAgreements(A)).toBe(true);
    expect(heldAgreements()).toEqual({ locale: "fi" });
    expect(takeAgreements(A)).toEqual({ locale: "fi" });
  });

  it("are the last answers given when given twice", () => {
    holdAgreements(answers);
    holdAgreements(later);
    bindAgreements(A);
    expect(takeAgreements(A)).toEqual(later);
  });

  it("go to no exchange before they were carried into an attempt, and are gone after it asks", () => {
    holdAgreements(answers);
    expect(takeAgreements(A)).toBeNull();
    expect(heldAgreements()).toBeNull();
  });

  it("go to no other attempt's exchange, and are gone after it asks", () => {
    holdAgreements(answers);
    bindAgreements(A);
    expect(takeAgreements(B)).toBeNull();
    expect(takeAgreements(A)).toBeNull();
  });

  it("stay with their attempt when it is opened again, and are dropped when another one starts", () => {
    holdAgreements(answers);
    expect(bindAgreements(A)).toBe(true);
    expect(bindAgreements(A)).toBe(true);
    expect(bindAgreements(B)).toBe(false);
    expect(heldAgreements()).toBeNull();
  });

  it("are gone once a refusal drops them", () => {
    holdAgreements(answers);
    dropAgreements();
    expect(heldAgreements()).toBeNull();
  });

  it("go with the end of the attempt they were carried into, and stay past another's", () => {
    holdAgreements(answers);
    bindAgreements(B);
    dropAgreements(A);
    expect(takeAgreements(B)).toEqual(answers);
    holdAgreements(answers);
    bindAgreements(A);
    dropAgreements(A);
    expect(heldAgreements()).toBeNull();
    // Given since, and carried into no attempt yet: not the ended one's.
    holdAgreements(answers);
    dropAgreements(A);
    expect(heldAgreements()).toEqual(answers);
    // With none held there is nothing to end.
    dropAgreements();
    dropAgreements(A);
    expect(heldAgreements()).toBeNull();
  });

  it("are dropped when the app leaves before they were carried to the bank, and kept after", () => {
    expect(dropUnboundAgreements()).toBe(false);
    holdAgreements(answers);
    expect(dropUnboundAgreements()).toBe(true);
    expect(heldAgreements()).toBeNull();
    holdAgreements(answers);
    bindAgreements(A);
    expect(dropUnboundAgreements()).toBe(false);
    expect(takeAgreements(A)).toEqual(answers);
  });

  it.each([
    ["ten minutes after", 10 * 60 * 1000, true],
    ["a moment past ten minutes", 10 * 60 * 1000 + 1, false],
    ["with the clock set back", -1, false],
  ])("wait for their exchange %s: %p", (_when, after, kept) => {
    const now = jest.spyOn(Date, "now").mockReturnValue(5_000_000);
    holdAgreements(answers);
    expect(bindAgreements(A)).toBe(true);
    now.mockReturnValue(5_000_000 + after);
    expect(heldAgreements()).toEqual(kept ? answers : null);
    expect(takeAgreements(A)).toEqual(kept ? answers : null);
    now.mockRestore();
  });

  it("count the ten minutes from the attempt, not from the answer", () => {
    const now = jest.spyOn(Date, "now").mockReturnValue(5_000_000);
    holdAgreements(answers);
    bindAgreements(A, 5_000_000 + 9 * 60 * 1000);
    now.mockReturnValue(5_000_000 + 18 * 60 * 1000);
    expect(takeAgreements(A)).toEqual(answers);
    now.mockRestore();
  });
});

describe("agreedOnThisPhone", () => {
  it("is false on a phone that never recorded anything", async () => {
    expect(await agreedOnThisPhone()).toBe(false);
  });

  it("is true once an agreement is remembered, as rememberAgreed writes it", async () => {
    await rememberAgreed();
    expect(await agreedOnThisPhone()).toBe(true);
  });

  it("is true on a phone where an app that still carried versions remembered them, whichever they were", async () => {
    store.set(AGREED, JSON.stringify({ terms: "2026-09-draft-1", privacy: "2026-12-2" }));
    expect(await agreedOnThisPhone()).toBe(true);
  });
});

describe("recordAgreements", () => {
  it("posts the terms, then the privacy summary, in the language shown, and nothing else", async () => {
    const posted = serve();
    await recordAgreements(answers);
    expect(posted).toEqual([
      { kind: "terms", locale: "sv" },
      { kind: "privacy", locale: "sv" },
    ]);
    expect(await agreedOnThisPhone()).toBe(true);
  });

  it("skips the privacy summary and the memory when the terms are refused", async () => {
    const posted = serve({ terms: () => refusal("too_many_changes", 429) });
    await expect(recordAgreements(answers)).resolves.toBeUndefined();
    expect(posted.map((p) => p.kind)).toEqual(["terms"]);
    expect(store.has(AGREED)).toBe(false);
    expect(await agreedOnThisPhone()).toBe(false);
  });

  it("does not remember the phone when the privacy summary is refused after the terms", async () => {
    const posted = serve({ privacy: () => refusal("rate_limited", 429) });
    await recordAgreements(later);
    expect(posted.map((p) => p.kind)).toEqual(["terms", "privacy"]);
    expect(store.has(AGREED)).toBe(false);
  });

  it("swallows a phone without network, and remembers nothing", async () => {
    const posted = serve({ terms: networkDown });
    await expect(recordAgreements(answers)).resolves.toBeUndefined();
    expect(posted.map((p) => p.kind)).toEqual(["terms"]);
    expect(store.has(AGREED)).toBe(false);
  });
});

describe("giveAgreements", () => {
  it("gives the terms, then the privacy summary, then remembers this phone", async () => {
    const posted = serve();
    await giveAgreements(answers);
    expect(posted).toEqual([
      { kind: "terms", locale: "sv" },
      { kind: "privacy", locale: "sv" },
    ]);
    expect(await agreedOnThisPhone()).toBe(true);
  });

  it("hands a refusal on to the step that asked, and remembers nothing", async () => {
    const posted = serve({ privacy: () => refusal("too_many_changes", 429) });
    await expect(giveAgreements(answers)).rejects.toMatchObject({
      code: "too_many_changes",
    });
    expect(posted.map((p) => p.kind)).toEqual(["terms", "privacy"]);
    expect(store.has(AGREED)).toBe(false);
  });

  it.each<[string, () => Promise<void>]>([
    ["nobody", () => clearSession()],
    ["somebody else", () => saveSession(sessionOf("b"))],
  ])(
    "gives no privacy summary when the terms are answered with %s signed in (#880)",
    async (_, change) => {
      await saveSession(sessionOf("a"));
      const answer = deferred<Response>();
      const posted = serve();
      const serving = globalThis.fetch;
      globalThis.fetch = (async (input: Request) => {
        await serving(input);
        return answer.promise;
      }) as typeof fetch;
      const given = expect(giveAgreements(answers)).rejects.toMatchObject({
        code: "session_revoked",
      });
      await waitFor(() => expect(posted).toHaveLength(1));
      await change();
      answer.resolve(consents());
      await given;
      expect(posted.map((p) => p.kind)).toEqual(["terms"]);
      expect(store.has(AGREED)).toBe(false);
    },
  );
});
