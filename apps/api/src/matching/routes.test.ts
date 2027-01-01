import type { Queryable } from "@kuutti/db";
import { DealBreakersResponse, PreferencesResponse } from "@kuutti/schema";
import { describe, expect } from "vitest";
import { createApp } from "../app.ts";
import { consentedAccount, signedInAccount, withMatchingConfig } from "../test/account.ts";
import {
  captureLogger,
  jsonHeaders as json,
  type TestContext,
  test,
  testConfig,
} from "../test/harness.ts";
import { people } from "../test/people.ts";
import {
  deletePreferencesOfAccount,
  deleteSensitivePreferences,
  nextChangeFrom,
  readPreferences,
  startWithEveryAge,
} from "./preferences.ts";

// The preference routes' remaining branches (#46, #147, #149): every way the
// guard refuses, a save that meets an erasure, rows that no longer parse, and
// a withdrawn seek answer. The hard rows are rule 7's: what is stored here is
// what the queue's builder never crosses, in either direction.

/** Where each band of the distance ends, as the first version of matching_config has it (#960). */
const distanceKm = { nearby: 5, close: 15, around: 50 };

/** What every account has from its sign-in (#958), and a refused save leaves as it is. */
const AGES = { field: "age_window", value: { min: 18, max: 99 } };

const errorCode = async (res: Response) =>
  ((await res.json()) as { error: { code: string } }).error.code;

/** An app on the test's transaction, optionally through a database that does something first. */
async function appWith(ctx: TestContext, db?: Queryable) {
  const { logger, lines } = await captureLogger();
  return { app: createApp({ config: testConfig(), logger, db: db ?? ctx.client }), logs: lines };
}

/**
 * The test's transaction, except that the account is erased the moment the
 * statement matching `when` is about to run: the erasure that commits after
 * the guard let the request in.
 */
function erasedBefore(ctx: TestContext, accountId: string, when: RegExp): Queryable {
  let erased = false;
  return {
    async query(text: string, values?: unknown[]) {
      if (!erased && when.test(text)) {
        erased = true;
        await ctx.client.query(
          "UPDATE account SET state = 'deleted', deleted_at = now() WHERE id = $1",
          [accountId],
        );
      }
      return ctx.client.query(text, values);
    },
  } as Queryable;
}

/**
 * The same, for the withdrawal that took the account row's lock first: the
 * consent is withdrawn and the answer gone the moment `when` is about to run.
 */
function withdrawnBefore(ctx: TestContext, accountId: string, when: RegExp): Queryable {
  let withdrawn = false;
  return {
    async query(text: string, values?: unknown[]) {
      if (!withdrawn && when.test(text)) {
        withdrawn = true;
        await ctx.client.query(
          "UPDATE consent SET withdrawn_at = now() WHERE account_id = $1 AND kind = 'special_category'",
          [accountId],
        );
        await ctx.client.query(
          "DELETE FROM preferences WHERE account_id = $1 AND field IN ('seeks', 'religion')",
          [accountId],
        );
      }
      return ctx.client.query(text, values);
    },
  } as Queryable;
}

async function refusedCallers(ctx: TestContext) {
  const ended = await signedInAccount(ctx.client);
  await ctx.client.query("UPDATE session SET revoked_at = now() WHERE id = $1", [ended.sessionId]);
  const expired = await signedInAccount(ctx.client);
  await ctx.client.query(
    "UPDATE session SET access_expires_at = now() - interval '1 minute' WHERE id = $1",
    [expired.sessionId],
  );
  const erased = await signedInAccount(ctx.client);
  await ctx.client.query("UPDATE account SET state = 'deleted', deleted_at = now() WHERE id = $1", [
    erased.accountId,
  ]);
  return [
    ["no token", {}, "unauthenticated"],
    ["a token nobody issued", { authorization: `Bearer ${"C".repeat(43)}` }, "unauthenticated"],
    ["an ended session", ended.headers, "session_revoked"],
    ["the session of an erased account", erased.headers, "session_revoked"],
    ["an expired access token", expired.headers, "session_expired"],
  ] as const;
}

async function rowsOf(ctx: TestContext, accountId: string) {
  const { rows } = await ctx.client.query<{ field: string; value: unknown }>(
    "SELECT field, value FROM preferences WHERE account_id = $1 ORDER BY field",
    [accountId],
  );
  return rows;
}

describe("the preference routes' guard", () => {
  test("every refused caller gets its own code on all four routes, and nothing is written", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    for (const [what, headers, code] of await refusedCallers(ctx)) {
      for (const res of [
        await app.request("/preferences", { headers }),
        await app.request("/preferences", {
          method: "PUT",
          headers: json(headers),
          body: JSON.stringify({ seeks: ["woman"] }),
        }),
        await app.request("/preferences/deal-breakers", { headers }),
        await app.request("/preferences/deal-breakers", {
          method: "PUT",
          headers: json(headers),
          body: JSON.stringify({ dealBreakers: [] }),
        }),
      ]) {
        expect(res.status, what).toBe(401);
        expect(await errorCode(res), what).toBe(code);
      }
    }
    const { rows } = await ctx.client.query("SELECT DISTINCT field, value FROM preferences");
    expect(rows).toEqual([AGES]);
  });
});

describe("a save that meets an erasure", () => {
  test("PUT /preferences for an account erased after the guard is a 404 and writes no row", async ({
    ctx,
  }) => {
    const me = await signedInAccount(ctx.client);
    const { app, logs } = await appWith(
      ctx,
      erasedBefore(ctx, me.accountId, /^SELECT 1 FROM account WHERE id = \$1 AND state <> /),
    );
    const res = await app.request("/preferences", {
      method: "PUT",
      headers: json(me.headers),
      body: JSON.stringify({ seeks: ["woman"], ageWindow: { min: 25, max: 35 } }),
    });
    expect(res.status).toBe(404);
    expect(await errorCode(res)).toBe("not_found");
    expect(await rowsOf(ctx, me.accountId)).toEqual([AGES]);
    expect(logs().some((l) => l.msg === "preferences saved")).toBe(false);
  });

  test("PUT /preferences/deal-breakers for an account erased after the guard is a 404 and writes no row", async ({
    ctx,
  }) => {
    await withMatchingConfig(ctx.client, { deal_breakers_max: 2 });
    const me = await signedInAccount(ctx.client);
    await ctx.client.query(
      `INSERT INTO profile (account_id, display_name, bio, fields, prompts)
       VALUES ($1, 'Aino', null, '{"smoking": "never"}'::jsonb, '[]'::jsonb)`,
      [me.accountId],
    );
    const { app, logs } = await appWith(
      ctx,
      erasedBefore(
        ctx,
        me.accountId,
        /^SELECT 1 FROM account WHERE id = \$1 AND state <> 'deleted' FOR UPDATE/,
      ),
    );
    const res = await app.request("/preferences/deal-breakers", {
      method: "PUT",
      headers: json(me.headers),
      body: JSON.stringify({
        dealBreakers: [{ field: "smoking", accept: ["never"], includeUnknown: false }],
      }),
    });
    expect(res.status).toBe(404);
    expect(await errorCode(res)).toBe("not_found");
    expect(await rowsOf(ctx, me.accountId)).toEqual([AGES]);
    expect(logs().some((l) => l.msg === "deal-breakers saved")).toBe(false);
  });
});

describe("validation of the deal-breakers body", () => {
  test.for([
    ["no list", {}],
    ["a list that is no list", { dealBreakers: "smoking" }],
    [
      "an entry without includeUnknown",
      { dealBreakers: [{ field: "smoking", accept: ["never"] }] },
    ],
    [
      "an entry accepting nothing",
      { dealBreakers: [{ field: "smoking", accept: [], includeUnknown: false }] },
    ],
  ] as const)("%s is refused as validation_failed", async ([, body], { ctx }) => {
    const { app } = await appWith(ctx);
    const me = await signedInAccount(ctx.client);
    const res = await app.request("/preferences/deal-breakers", {
      method: "PUT",
      headers: json(me.headers),
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(400);
    expect(await errorCode(res)).toBe("validation_failed");
    expect(await rowsOf(ctx, me.accountId)).toEqual([AGES]);
  });

  test("an empty set removes every deal-breaker and leaves onboarding's rows", async ({ ctx }) => {
    await withMatchingConfig(ctx.client, { deal_breakers_max: 2 });
    const { app } = await appWith(ctx);
    const me = await signedInAccount(ctx.client);
    await ctx.client.query(
      `INSERT INTO preferences (account_id, field, value, mode, include_unknown)
       VALUES ($1, 'seeks', '["woman"]', 'hard', false), ($1, 'smoking', '["never"]', 'hard', false)`,
      [me.accountId],
    );
    const res = await app.request("/preferences/deal-breakers", {
      method: "PUT",
      headers: json(me.headers),
      body: JSON.stringify({ dealBreakers: [] }),
    });
    expect(res.status).toBe(200);
    expect(DealBreakersResponse.parse(await res.json())).toEqual({
      dealBreakers: [],
      max: 2,
      distanceKm,
    });
    expect((await rowsOf(ctx, me.accountId)).map((r) => r.field)).toEqual(["age_window", "seeks"]);
  });
});

describe("rows that no longer parse", () => {
  test("a stored seek or window the contract no longer accepts reads as unset", async ({ ctx }) => {
    const { app } = await appWith(ctx);
    const me = await signedInAccount(ctx.client);
    await ctx.client.query(
      `INSERT INTO preferences (account_id, field, value, mode, include_unknown)
       VALUES ($1, 'seeks', '["robot"]', 'hard', false),
              ($1, 'age_window', '{"min": 40, "max": 30}', 'hard', false)
       ON CONFLICT (account_id, field) DO UPDATE SET value = EXCLUDED.value`,
      [me.accountId],
    );
    const res = await app.request("/preferences", { headers: me.headers });
    expect(PreferencesResponse.parse(await res.json())).toEqual({ seeks: null, ageWindow: null });
  });

  test("a deal-breaker row whose value is not a list of answers reads as none", async ({ ctx }) => {
    await withMatchingConfig(ctx.client, { deal_breakers_max: 2 });
    const { app } = await appWith(ctx);
    const me = await signedInAccount(ctx.client);
    await ctx.client.query(
      `INSERT INTO preferences (account_id, field, value, mode, include_unknown)
       VALUES ($1, 'smoking', '"never"', 'hard', false), ($1, 'hasKids', '["no"]', 'hard', true)`,
      [me.accountId],
    );
    const res = await app.request("/preferences/deal-breakers", { headers: me.headers });
    expect(DealBreakersResponse.parse(await res.json())).toEqual({
      dealBreakers: [{ field: "hasKids", accept: ["no"], includeUnknown: true, paused: true }],
      max: 2,
      distanceKm,
    });
  });
});

describe("a save that meets a withdrawal", () => {
  test("A save of whom one seeks that waited behind a withdrawal stores nothing", async ({
    ctx,
  }) => {
    const me = await consentedAccount(ctx.client);
    const { app } = await appWith(
      ctx,
      withdrawnBefore(ctx, me.accountId, /^SELECT 1 FROM account WHERE id = \$1 AND state <> /),
    );
    const res = await app.request("/preferences", {
      method: "PUT",
      headers: json(me.headers),
      body: JSON.stringify({ seeks: ["woman"] }),
    });
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("consent_required");
    expect(await rowsOf(ctx, me.accountId)).toEqual([AGES]);
  });

  test("A save of a deal-breaker on religion that waited behind a withdrawal stores nothing", async ({
    ctx,
  }) => {
    const me = await consentedAccount(ctx.client);
    await ctx.client.query(
      `INSERT INTO profile (account_id, display_name, fields)
       VALUES ($1, 'Aino', '{"religion": "agnostic"}')`,
      [me.accountId],
    );
    const { app } = await appWith(
      ctx,
      withdrawnBefore(ctx, me.accountId, /^SELECT 1 FROM account WHERE id = \$1 AND state <> /),
    );
    const res = await app.request("/preferences/deal-breakers", {
      method: "PUT",
      headers: json(me.headers),
      body: JSON.stringify({
        dealBreakers: [{ field: "religion", accept: ["agnostic"], includeUnknown: true }],
      }),
    });
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("consent_required");
    expect(await rowsOf(ctx, me.accountId)).toEqual([AGES]);
  });
});

describe("the cadence of a change of gender", () => {
  test("nextChangeFrom: nothing on record, a change inside the cadence, and one past it", () => {
    const at = new Date("2026-10-11T12:00:00Z");
    expect(nextChangeFrom(null, 30, at)).toBeNull();
    expect(nextChangeFrom(new Date("2026-10-01T12:00:00Z"), 30, at)).toEqual(
      new Date("2026-10-31T12:00:00Z"),
    );
    expect(nextChangeFrom(new Date("2026-09-11T12:00:00Z"), 30, at)).toBeNull();
    expect(nextChangeFrom(new Date("2026-09-11T11:59:59Z"), 30, at)).toBeNull();
  });
});

describe("withdrawing the seek answer", () => {
  test("withdrawing the seek answer takes it and the sensitive deal-breakers, and keeps the rest", async ({
    ctx,
  }) => {
    const me = await signedInAccount(ctx.client);
    const other = await signedInAccount(ctx.client);
    for (const id of [me.accountId, other.accountId]) {
      await ctx.client.query(
        `INSERT INTO preferences (account_id, field, value, mode, include_unknown)
         VALUES ($1, 'seeks', '["woman"]', 'hard', false),
                ($1, 'religion', '["agnostic"]', 'hard', true),
                ($1, 'politics', '["vihr"]', 'hard', true),
                ($1, 'smoking', '["never"]', 'hard', false)`,
        [id],
      );
    }
    expect(await deleteSensitivePreferences(ctx.client, me.accountId)).toBe(true);
    expect(await rowsOf(ctx, me.accountId)).toEqual([AGES, { field: "smoking", value: ["never"] }]);
    expect((await readPreferences(ctx.client, other.accountId)).seeks).toEqual(["woman"]);
    expect(await rowsOf(ctx, other.accountId)).toHaveLength(5);
  });

  test("withdrawing the seek answer of an erased account changes nothing", async ({ ctx }) => {
    const me = await signedInAccount(ctx.client);
    await ctx.client.query(
      `INSERT INTO preferences (account_id, field, value, mode, include_unknown)
       VALUES ($1, 'seeks', '["woman"]', 'hard', false)`,
      [me.accountId],
    );
    await ctx.client.query(
      "UPDATE account SET state = 'deleted', deleted_at = now() WHERE id = $1",
      [me.accountId],
    );
    expect(await deleteSensitivePreferences(ctx.client, me.accountId)).toBe(false);
    expect(await rowsOf(ctx, me.accountId)).toEqual([AGES, { field: "seeks", value: ["woman"] }]);
  });
});

describe("the ages an account begins with (#958)", () => {
  test("are written for each account named, at the time given, and for nobody else", async ({
    ctx,
  }) => {
    const [a, b, other] = await people(ctx.client, 3);
    await ctx.client.query("DELETE FROM preferences WHERE account_id = ANY($1::uuid[])", [
      [a, b, other],
    ]);
    const at = new Date("2027-01-01T09:00:00Z");
    await startWithEveryAge(ctx.client, [a as string, b as string], at);
    const { rows } = await ctx.client.query(
      `SELECT account_id, field, value, mode, include_unknown, created_at, updated_at
       FROM preferences WHERE account_id = ANY($1::uuid[])`,
      [[a, b, other]],
    );
    const row = { ...AGES, mode: "hard", include_unknown: false, created_at: at, updated_at: at };
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        { account_id: a, ...row },
        { account_id: b, ...row },
      ]),
    );
    await startWithEveryAge(ctx.client, [], at);
  });
});

describe("erasure of the preferences", () => {
  test("every row of the account goes, deal-breakers included; another account's stay", async ({
    ctx,
  }) => {
    const me = await signedInAccount(ctx.client);
    const other = await signedInAccount(ctx.client);
    for (const id of [me.accountId, other.accountId]) {
      await ctx.client.query(
        `INSERT INTO preferences (account_id, field, value, mode, include_unknown)
         VALUES ($1, 'seeks', '["woman"]', 'hard', false), ($1, 'smoking', '["never"]', 'hard', false)`,
        [id],
      );
    }
    expect(await deletePreferencesOfAccount(ctx.client, me.accountId)).toBe(3);
    expect(await rowsOf(ctx, me.accountId)).toEqual([]);
    expect(await rowsOf(ctx, other.accountId)).toHaveLength(3);
    expect(await deletePreferencesOfAccount(ctx.client, me.accountId)).toBe(0);
  });
});

describe("a deal-breaker on a field of many answers", () => {
  test("languages accepts the registry's options and refuses one it has not", async ({ ctx }) => {
    await withMatchingConfig(ctx.client, { deal_breakers_max: 2 });
    const { app } = await appWith(ctx);
    const me = await signedInAccount(ctx.client);
    await ctx.client.query(
      `INSERT INTO profile (account_id, display_name, bio, fields, prompts)
       VALUES ($1, 'Aino', null, '{"languages": ["fi", "sv"]}'::jsonb, '[]'::jsonb)`,
      [me.accountId],
    );
    const put = (accept: string[]) =>
      app.request("/preferences/deal-breakers", {
        method: "PUT",
        headers: json(me.headers),
        body: JSON.stringify({
          dealBreakers: [{ field: "languages", accept, includeUnknown: false }],
        }),
      });
    const refused = await put(["fi", "klingon"]);
    expect(refused.status).toBe(400);
    expect(await errorCode(refused)).toBe("validation_failed");
    expect(await rowsOf(ctx, me.accountId)).toEqual([AGES]);

    const saved = await put(["fi", "en"]);
    expect(saved.status).toBe(200);
    expect(DealBreakersResponse.parse(await saved.json()).dealBreakers).toEqual([
      { field: "languages", accept: ["fi", "en"], includeUnknown: false, paused: false },
    ]);
  });
});
