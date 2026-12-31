import { AdminHeadcount } from "@kuutti/schema";
import { createApp } from "../app.ts";
import { takeSnapshot } from "../jobs/pond-counter.ts";
import { signedInAccount, staffSession, withMatchingConfig } from "../test/account.ts";
import { errorCode } from "../test/answers.ts";
import {
  captureLogger,
  describe,
  expect,
  type TestContext,
  test,
  testConfig,
} from "../test/harness.ts";
import { people } from "../test/people.ts";

// The panel's headcount (#929, ADR-013 §22, features/pond/counter.feature): the
// accounts and the finished profiles of now, and whom they seek as the night
// counted it, in counts, for admins alone and never of a band below k.

type Headers = Record<string, string>;

// 04:00 in Helsinki on the 6th, which is still the 5th in UTC.
const NIGHT = new Date("2026-10-05T22:30:00Z");
const NEXT_NIGHT = new Date("2026-10-06T22:30:00Z");

const taken = async (ctx: TestContext, at = NIGHT) =>
  takeSnapshot({ db: ctx.client, logger: (await captureLogger()).logger, now: () => at });

const ask = (ctx: TestContext, headers: Headers) =>
  ctx.app.request("/admin/headcount", { headers });

async function headcount(ctx: TestContext, headers: Headers) {
  const response = await ask(ctx, headers);
  expect(response.status).toBe(200);
  return AdminHeadcount.parse(await response.json());
}

const FINISHED = { complete: true, consented: true } as const;

async function bands(ctx: TestContext, [men, everyone, women]: [number, number, number]) {
  await people(ctx.client, men, { ...FINISHED, seeks: ["man"] });
  await people(ctx.client, everyone, { ...FINISHED, seeks: ["woman", "man"] });
  await people(ctx.client, women, { ...FINISHED, seeks: ["woman"] });
}

describe("Admins hear whom people seek as counts, all three or none", () => {
  test.for([
    { men: 12, everyone: 10, women: 14, counts: { women: 14, men: 12, everyone: 10 } },
    { men: 10, everyone: 10, women: 10, counts: { women: 10, men: 10, everyone: 10 } },
    { men: 9, everyone: 20, women: 20, counts: null },
    { men: 20, everyone: 9, women: 20, counts: null },
    { men: 20, everyone: 20, women: 9, counts: null },
  ])("$men, $everyone, $women: $counts", async ({ men, everyone, women, counts }, { ctx }) => {
    await bands(ctx, [men, everyone, women]);
    const admin = await staffSession(ctx.client, "admin");
    await taken(ctx);
    const said = await headcount(ctx, admin.headers);
    expect(said.finished).toBe(men + everyone + women);
    expect(said.seeks).toEqual(counts && { ...counts, day: "2026-10-06" });
  });
});

describe("the headcount", () => {
  test("The headcount's accounts and finished profiles are of now, and whom they seek is the night's", async ({
    ctx,
  }) => {
    await bands(ctx, [10, 11, 12]);
    const admin = await staffSession(ctx.client, "admin");
    await taken(ctx);
    const before = await headcount(ctx, admin.headers);
    expect(before.seeks).toEqual({ women: 12, men: 10, everyone: 11, day: "2026-10-06" });

    await people(ctx.client, 1, { ...FINISHED, seeks: ["man"] });
    expect(await headcount(ctx, admin.headers)).toEqual({
      ...before,
      accounts: before.accounts + 1,
      finished: before.finished + 1,
    });

    // The next night counts and finds one person come: the three stand, and the day is that night's.
    await taken(ctx, NEXT_NIGHT);
    expect((await headcount(ctx, admin.headers)).seeks).toEqual({
      ...before.seeks,
      day: "2026-10-07",
    });
  });

  test("an account counts from its first sign-in until it is deleted, whatever its state", async ({
    ctx,
  }) => {
    const admin = await staffSession(ctx.client, "admin");
    const none = await headcount(ctx, admin.headers);
    const states = ["registered", "active", "paused", "shadow_banned", "suspended", "banned"];
    for (const state of [...states, "deleted"]) {
      const [id] = await people(ctx.client, 1, { complete: true });
      await ctx.client.query("UPDATE account SET state = $2::account_state WHERE id = $1", [
        id,
        state,
      ]);
    }
    const said = await headcount(ctx, admin.headers);
    expect(said.accounts - none.accounts).toBe(states.length);
    // The counter's own people: the active one and the shadow-banned one (ADR-013 §2).
    expect(said.finished - none.finished).toBe(2);
  });

  test("before the first night the two totals are said, and whom they seek is not", async ({
    ctx,
  }) => {
    await bands(ctx, [10, 10, 10]);
    const admin = await staffSession(ctx.client, "admin");
    expect(await headcount(ctx, admin.headers)).toMatchObject({ finished: 30, k: 10, seeks: null });
  });

  test("a raised k holds here too", async ({ ctx }) => {
    await bands(ctx, [10, 11, 12]);
    const admin = await staffSession(ctx.client, "admin");
    await taken(ctx);
    await withMatchingConfig(ctx.client, { pond_counter_k: 11 });
    expect(await headcount(ctx, admin.headers)).toMatchObject({ k: 11, seeks: null });
  });

  test("Only an admin hears the headcount", async ({ ctx }) => {
    const moderator = await staffSession(ctx.client, "moderator");
    const person = await signedInAccount(ctx.client);
    const refused = await ask(ctx, moderator.headers);
    expect(refused.status).toBe(403);
    expect(await errorCode(refused)).toBe("admin_forbidden");
    for (const headers of [{}, person.headers]) {
      expect((await ask(ctx, headers)).status).toBe(401);
    }
  });

  test("The headcount says nothing of gender and names nobody", async ({ ctx }) => {
    await bands(ctx, [27, 28, 29]);
    const admin = await staffSession(ctx.client, "admin");
    await taken(ctx);
    const { logger, lines } = await captureLogger();
    const app = createApp({ config: testConfig(), logger, db: ctx.client });
    const response = await app.request("/admin/headcount", { headers: admin.headers });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      accounts: expect.any(Number),
      finished: 84,
      k: 10,
      seeks: { women: 29, men: 27, everyone: 28, day: "2026-10-06" },
    });
    // The request's own line and no other: who asked, which route and the answer's status.
    expect(lines()).toHaveLength(1);
    for (const name of ["accounts", "finished", "seeks", "women", "men", "everyone"]) {
      expect(lines()[0]).not.toHaveProperty(name);
    }
  });
});
