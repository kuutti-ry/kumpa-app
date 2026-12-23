import { REVIEW_PASSWORD_MAX } from "@kuutti/schema";
import { createApp } from "../app.ts";
import { errorCode } from "../test/answers.ts";
import { captureLogger, count, describe, expect, test, testConfig } from "../test/harness.ts";

// The reviewers' way in (#560, ADR-081, features/identity/review.feature): the
// password of a store's review notes, checked by the build's own API. Each
// request's address is the one Traefik reports (ADR-008 §5), from the
// documentation ranges, so no test's address is anybody's.

const PASSWORD = `review-${"k7".repeat(16)}`;
const NEXT_PASSWORD = `review-${"m4".repeat(16)}`;
const GUESS = `review-${"zz".repeat(16)}`;
const HERE = "203.0.113.7";
const THERE = "198.51.100.23";
const HOLDING = { REVIEW_PASSWORD: PASSWORD, TRUSTED_PROXY: "traefik" };

type Db = { client: Parameters<typeof createApp>[0]["db"] };

async function appWith(ctx: Db, config: Record<string, string | undefined> = HOLDING) {
  const captured = await captureLogger();
  const app = createApp({ config: testConfig(config), logger: captured.logger, db: ctx.client });
  return { app, logs: captured.lines };
}

const send = (app: ReturnType<typeof createApp>, body: string, address = HERE) =>
  app.request("/review/unlock", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": address },
    body,
  });

const unlock = (app: ReturnType<typeof createApp>, password: unknown, address = HERE) =>
  send(app, JSON.stringify({ password }), address);

/** The rows a sign-in would leave: none of them is the lock's to write. */
const rows = async (ctx: Parameters<typeof count>[0]) => ({
  identities: await count(ctx, "SELECT count(*) FROM identity"),
  accounts: await count(ctx, "SELECT count(*) FROM account"),
  sessions: await count(ctx, "SELECT count(*) FROM session"),
  attempts: await count(ctx, "SELECT count(*) FROM auth_request"),
});

describe("the reviewers' way in (ADR-081)", () => {
  test("The reviewers' password is accepted and nothing is created", async ({ ctx }) => {
    const { app, logs } = await appWith(ctx);
    const before = await rows(ctx);

    const res = await unlock(app, PASSWORD);

    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
    expect(await rows(ctx)).toEqual(before);
    // The one trace that a review came this way: the fact, with the request's id and nobody's address.
    const accepted = logs().filter((l) => l.msg === "the reviewers' password was accepted");
    expect(accepted).toHaveLength(1);
    expect(accepted[0]?.requestId).toEqual(res.headers.get("x-request-id"));
    expect(JSON.stringify(logs())).not.toContain(PASSWORD);
    expect(JSON.stringify(logs())).not.toContain(HERE);
  });

  test("Another password is refused and no log line holds what was typed", async ({ ctx }) => {
    const { app, logs } = await appWith(ctx);

    const res = await unlock(app, GUESS);

    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("review_refused");
    const written = JSON.stringify(logs());
    expect(written).not.toContain(GUESS);
    expect(written).not.toContain(PASSWORD);
    expect(logs().filter((l) => l.msg === "the reviewers' password was accepted")).toEqual([]);
    expect(logs()).toContainEqual(expect.objectContaining({ level: 40, code: "review_refused" }));
  });

  test("An environment with no reviewers' password has no way in", async ({ ctx }) => {
    const { app } = await appWith(ctx, { TRUSTED_PROXY: "traefik" });
    for (const password of [PASSWORD, GUESS, "x"]) {
      const res = await unlock(app, password);
      expect(res.status).toBe(404);
      expect(await errorCode(res)).toBe("not_found");
    }
  });

  test("Guessing the reviewers' password is limited by the address", async ({ ctx }) => {
    const { app, logs } = await appWith(ctx, { ...HOLDING, SIGN_IN_RATE_LIMIT_PER_MINUTE: "2" });
    expect((await unlock(app, GUESS)).status).toBe(403);
    expect((await unlock(app, `${GUESS}-again`)).status).toBe(403);

    // Past the window nothing is compared: the right password is refused like any other.
    for (const password of [GUESS, PASSWORD]) {
      const refused = await unlock(app, password);
      expect(refused.status).toBe(429);
      expect(await errorCode(refused)).toBe("rate_limited");
      const wait = Number(refused.headers.get("retry-after"));
      expect(wait).toBeGreaterThan(0);
      expect(wait).toBeLessThanOrEqual(60);
    }
    expect(logs().filter((l) => l.msg === "the reviewers' password was accepted")).toEqual([]);

    // Another address has a window of its own.
    expect((await unlock(app, PASSWORD, THERE)).status).toBe(204);
    expect(JSON.stringify(logs())).not.toMatch(/203\.0\.113|198\.51\.100/);
  });

  test("While one password replaces another, both are accepted", async ({ ctx }) => {
    const { app } = await appWith(ctx, {
      ...HOLDING,
      REVIEW_PASSWORD: `${PASSWORD} ${NEXT_PASSWORD}`,
    });
    expect((await unlock(app, PASSWORD)).status).toBe(204);
    expect((await unlock(app, NEXT_PASSWORD)).status).toBe(204);
    expect((await unlock(app, GUESS)).status).toBe(403);
    // The two as one line are neither of them.
    expect((await unlock(app, `${PASSWORD} ${NEXT_PASSWORD}`)).status).toBe(403);
  });

  test.for([
    ["a part of it", PASSWORD.slice(0, -1)],
    ["it with a letter more", `${PASSWORD}k`],
    ["it in capitals", PASSWORD.toUpperCase()],
    ["it with a space after", `${PASSWORD} `],
    ["it with a line break before", `\n${PASSWORD}`],
  ] as const)("%s is not the password", async ([, password], { ctx }) => {
    const { app } = await appWith(ctx);
    const res = await unlock(app, password);
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("review_refused");
  });

  test.for([
    ["no password", JSON.stringify({})],
    ["an empty one", JSON.stringify({ password: "" })],
    ["one past the longest", JSON.stringify({ password: "p".repeat(REVIEW_PASSWORD_MAX + 1) })],
    ["a number", JSON.stringify({ password: 12345678 })],
    ["a list", JSON.stringify({ password: [PASSWORD] })],
    ["nothing where it should be", JSON.stringify({ password: null })],
    ["a key the contract does not know", JSON.stringify({ password: PASSWORD, as: "admin" })],
    ["no object at all", JSON.stringify(PASSWORD)],
  ] as const)(
    "%s is refused by the validation, and the log keeps none of it",
    async ([, body], { ctx }) => {
      const { app, logs } = await appWith(ctx);
      const res = await send(app, body);
      expect(res.status).toBe(400);
      expect(await errorCode(res)).toBe("validation_failed");
      expect(JSON.stringify(logs())).not.toContain(PASSWORD);
      expect(logs().filter((l) => l.msg === "the reviewers' password was accepted")).toEqual([]);
    },
  );

  test("a body that is no JSON is refused before the contract, the right password in it or not", async ({
    ctx,
  }) => {
    const { app, logs } = await appWith(ctx);
    const res = await send(app, `{"password": "${PASSWORD}"`);
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe("http_error");
    expect(JSON.stringify(logs())).not.toContain(PASSWORD);
    expect(logs().filter((l) => l.msg === "the reviewers' password was accepted")).toEqual([]);
  });

  test("the longest password the contract takes is compared like any other", async ({ ctx }) => {
    const longest = "p".repeat(REVIEW_PASSWORD_MAX);
    const { app } = await appWith(ctx, { ...HOLDING, REVIEW_PASSWORD: longest });
    expect((await unlock(app, longest)).status).toBe(204);
    expect((await unlock(app, longest.slice(1))).status).toBe(403);
  });

  test("only a POST is answered, and a session makes no difference to it", async ({ ctx }) => {
    const { app } = await appWith(ctx);
    for (const method of ["GET", "PUT", "DELETE"]) {
      const res = await app.request("/review/unlock", { method });
      expect(res.status).toBe(404);
    }
    // No guard stands before it: a token that opens no session changes nothing.
    const res = await app.request("/review/unlock", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": HERE,
        authorization: `Bearer ${"t".repeat(43)}`,
      },
      body: JSON.stringify({ password: PASSWORD }),
    });
    expect(res.status).toBe(204);
  });

  test("one home's IPv6 addresses share the tries, as at the sign-in doors, and the next home has its own", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx, { ...HOLDING, SIGN_IN_RATE_LIMIT_PER_MINUTE: "1" });
    // 2001:db8:4711:ab00::/56 holds the /64s 2001:db8:4711:ab00 to 2001:db8:4711:abff (ADR-026 §4).
    expect((await unlock(app, GUESS, "2001:db8:4711:ab00::1")).status).toBe(403);
    expect((await unlock(app, PASSWORD, "2001:db8:4711:abff::9")).status).toBe(429);
    expect((await unlock(app, PASSWORD, "2001:db8:4711:ac00::1")).status).toBe(204);
  });

  test("a validation's refusal still spends the window", async ({ ctx }) => {
    const { app } = await appWith(ctx, { ...HOLDING, SIGN_IN_RATE_LIMIT_PER_MINUTE: "1" });
    expect((await send(app, JSON.stringify({}))).status).toBe(400);
    expect((await unlock(app, PASSWORD)).status).toBe(429);
  });
});
