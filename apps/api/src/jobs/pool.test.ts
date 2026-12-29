import type { Queryable } from "@kuutti/db";
import {
  CardPreviewResponse,
  GateResponse,
  GateState,
  OnboardingStatus,
  QueueResponse,
} from "@kuutti/schema";
import { pointOf } from "@kuutti/schema/places";
import { createApp } from "../app.ts";
import { matchingOpen } from "../lib/matching-config.ts";
import { openMatchingHere, signInAs, staffSession, withMatchingConfig } from "../test/account.ts";
import { conversationBetween } from "../test/chat.ts";
import {
  captureLogger,
  describe,
  expect,
  type TestContext,
  test,
  testConfig,
} from "../test/harness.ts";
import { type PeopleOptions, people } from "../test/people.ts";
import { isComplete, matchingStatusOf, subjectOf, subjectsOfPond } from "./pool.ts";
import { fillQueue } from "./queue-builder.ts";

// features/pond/opening.feature (#500, ADR-060): who is complete, what a
// person is told of their matching, and what an admin's switch does to the
// queue. The switch's routes are pond/admin-routes.test.ts.

/** Noon in Helsinki. */
const NOON = new Date("2026-10-20T09:00:00.000Z");
const NEXT_NOON = new Date("2026-10-21T09:00:00.000Z");

/** Women who seek women: every two of them are in each other's pool. */
const ALIKE: PeopleOptions = { gender: "woman", seeks: ["woman"], complete: true, consented: true };

async function statusOf(ctx: TestContext, accountId: string | undefined, query = "") {
  if (!accountId) throw new Error("nobody to ask as");
  const who = await signInAs(ctx.client, accountId);
  const response = await ctx.app.request(`/gate${query}`, { headers: who.headers });
  expect(response.status).toBe(200);
  return GateResponse.parse(await response.json()).state;
}

const queueDayCount = async (db: Queryable, accountId: string) =>
  (
    await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM queue_day WHERE account_id = $1",
      [accountId],
    )
  ).rows[0]?.n;

/** Each of them reads the queue, as far as who has a queue goes; whether each read added anybody. */
async function reads(ctx: TestContext, ids: readonly string[], at = NOON) {
  const { logger } = await captureLogger();
  const added: boolean[] = [];
  for (const id of ids) added.push(await fillQueue({ db: ctx.client, logger, now: () => at }, id));
  return added;
}

const turn = async (ctx: TestContext, open: boolean) => {
  const admin = await staffSession(ctx.client, "admin");
  const response = await ctx.app.request("/admin/matching", {
    method: "POST",
    headers: { ...admin.headers, "content-type": "application/json" },
    body: JSON.stringify({ open }),
  });
  expect(response.status).toBe(200);
};

describe("the switch", () => {
  test("Matching opens in a pond when an admin opens it, and not before", async ({ ctx }) => {
    const ids = await people(ctx.client, 31, ALIKE);

    expect(await reads(ctx, ids)).toEqual(ids.map(() => false));
    for (const id of ids) expect(await queueDayCount(ctx.client, id)).toBe(0);
    expect(await statusOf(ctx, ids[0])).toBe("closed");
    expect(await statusOf(ctx, ids[30])).toBe("closed");
    expect(await matchingOpen(ctx.client)).toBe(false);

    await turn(ctx, true);

    expect(await statusOf(ctx, ids[0])).toBe("open");
    expect(await statusOf(ctx, ids[30])).toBe("open");
    expect(await reads(ctx, ids)).toEqual(ids.map(() => true));
    for (const id of ids) expect(await queueDayCount(ctx.client, id)).toBe(1);
  });

  test("Closing a pond opens no new queue and ends no conversation", async ({ ctx }) => {
    await openMatchingHere(ctx.client);
    const [a, b] = await people(ctx.client, 2, ALIKE);
    if (!a || !b) throw new Error("people not written");
    await reads(ctx, [a]);
    const conversation = await conversationBetween(ctx.client, a, b);
    const who = await signInAs(ctx.client, a);
    const { logger } = await captureLogger();
    const app = createApp({ config: testConfig(), logger, db: ctx.client, now: () => NOON });
    const read = async () => {
      const response = await app.request("/queue/today", { headers: who.headers });
      expect(response.status).toBe(200);
      return QueueResponse.parse(await response.json());
    };
    const before = await read();
    expect(before.entries).not.toBeNull();

    await turn(ctx, false);

    expect((await read()).entries?.map((entry) => entry.card)).toEqual(
      before.entries?.map((entry) => entry.card),
    );
    const talk = await app.request(`/conversations/${conversation}`, { headers: who.headers });
    expect(talk.status).toBe(200);
    expect(await statusOf(ctx, a)).toBe("closed");
    expect(await reads(ctx, [a], NEXT_NOON)).toEqual([false]);
    expect(await queueDayCount(ctx.client, a)).toBe(1);
  });
});

describe("what a person is told", () => {
  describe("A person is told one of three things", () => {
    test.for([
      ["complete", "open", "open"],
      ["complete", "closed", "closed"],
      ["unfinished", "open", "incomplete"],
      ["unfinished", "closed", "incomplete"],
    ] as const)("%s in a pond that is %s: %s", async ([person, pondState, told], { ctx }) => {
      if (pondState === "open") await openMatchingHere(ctx.client);
      const [who] = await people(ctx.client, 1, ALIKE);
      if (!who) throw new Error("person not written");
      if (person === "unfinished") {
        await ctx.client.query("DELETE FROM photo WHERE account_id = $1", [who]);
      }
      expect(GateState.parse(await statusOf(ctx, who))).toBe(told);
    });
  });

  test("Another person's state is never served", async ({ ctx }) => {
    await openMatchingHere(ctx.client);
    const [mine] = await people(ctx.client, 1, { gender: "woman" });
    const [theirs] = await people(ctx.client, 1, ALIKE);
    expect(await statusOf(ctx, theirs)).toBe("open");
    expect(await statusOf(ctx, mine)).toBe("incomplete");
    // The route takes no id: there is nobody else's to ask for.
    expect(await statusOf(ctx, mine, `?accountId=${theirs}`)).toBe("incomplete");
  });

  test("the gate is not served without a session", async ({ ctx }) => {
    expect((await ctx.app.request("/gate")).status).toBe(401);
    const forged = await ctx.app.request("/gate", {
      headers: { authorization: `Bearer ${"x".repeat(43)}` },
    });
    expect(forged.status).toBe(401);
  });

  test("a person without a home, or with no profile, is told that something is missing", async ({
    ctx,
  }) => {
    await openMatchingHere(ctx.client);
    const [noHome] = await people(ctx.client, 1, { ...ALIKE, home: null });
    const [registered] = await people(ctx.client, 1, { gender: "woman" });
    const [whole] = await people(ctx.client, 1, ALIKE);
    expect(await statusOf(ctx, noHome)).toBe("incomplete");
    expect(await statusOf(ctx, registered)).toBe("incomplete");
    // The switch is on: somebody with everything is told so.
    expect(await statusOf(ctx, whole)).toBe("open");
  });

  test("somebody paused, suspended or banned is told nothing is open, by the reader as by the route", async ({
    ctx,
  }) => {
    await openMatchingHere(ctx.client);
    const [paused, suspended, live] = await people(ctx.client, 3, ALIKE);
    const [banned] = await people(ctx.client, 1, { ...ALIKE, standing: "banned" });
    if (!paused || !suspended || !banned || !live) throw new Error("people not written");
    await ctx.client.query("UPDATE account SET state = 'paused' WHERE id = $1", [paused]);
    await ctx.client.query("UPDATE account SET state = 'suspended' WHERE id = $1", [suspended]);
    const deps = { db: ctx.client, now: () => NOON };
    for (const id of [paused, suspended, banned]) {
      expect(await matchingStatusOf(deps, id)).toEqual({ state: "incomplete" });
      expect(await isComplete(ctx.client, id, NOON)).toBe(false);
    }
    // The switch is on, and somebody in sight is told so by the same reader.
    expect(await matchingStatusOf(deps, live)).toEqual({ state: "open" });
    expect(await isComplete(ctx.client, live, NOON)).toBe(true);
  });
});

describe("who is complete", () => {
  test("Only a finished profile and current consents count", async ({ ctx }) => {
    await openMatchingHere(ctx.client);
    const [she] = await people(ctx.client, 1, ALIKE);
    // No profile at all, and so no photos.
    const [unfinished] = await people(ctx.client, 1, {
      gender: "woman",
      state: "active",
      consented: true,
    });
    // Everything, but the consents are for an older wording.
    const [outdated] = await people(ctx.client, 1, { ...ALIKE, consented: false });
    await ctx.client.query(
      `INSERT INTO consent (account_id, kind, version, locale_shown)
       VALUES ($1, 'terms', 'an-older-wording', 'fi'), ($1, 'privacy', 'an-older-wording', 'fi')`,
      [outdated],
    );
    const [shadow] = await people(ctx.client, 1, ALIKE);
    await ctx.client.query("UPDATE account SET state = 'shadow_banned' WHERE id = $1", [shadow]);
    const [paused] = await people(ctx.client, 1, ALIKE);
    await ctx.client.query("UPDATE account SET state = 'paused' WHERE id = $1", [paused]);
    const [banned] = await people(ctx.client, 1, { ...ALIKE, standing: "banned" });
    if (!she || !shadow || !unfinished || !outdated || !paused || !banned) {
      throw new Error("people not written");
    }

    await reads(ctx, [she, shadow, unfinished, outdated, paused, banned]);

    const cards = async (id: string) =>
      (
        await ctx.client.query<{ candidate_id: string }>(
          `SELECT e.candidate_id FROM queue_day r JOIN queue_entry e ON e.queue_day_id = r.id
            WHERE r.account_id = $1`,
          [id],
        )
      ).rows.map((row) => row.candidate_id);
    // Nobody else of them is a card; the shadow-banned person is in nobody's pool, and has a queue.
    expect(await cards(she)).toEqual([]);
    expect(await cards(shadow)).toEqual([she]);
    expect(await statusOf(ctx, shadow)).toBe("open");
    expect(await statusOf(ctx, unfinished)).toBe("incomplete");
    expect(await statusOf(ctx, outdated)).toBe("incomplete");
    for (const id of [unfinished, outdated, paused, banned]) {
      expect(await queueDayCount(ctx.client, id), id).toBe(0);
    }
  });

  test.for(["terms", "privacy", "special_category"] as const)(
    "the %s consent alone decides: withdrawn, the person is not complete",
    async (kind, { ctx }) => {
      const [who] = await people(ctx.client, 1, ALIKE);
      if (!who) throw new Error("person not written");
      expect(await isComplete(ctx.client, who, NOON)).toBe(true);
      await ctx.client.query(
        "UPDATE consent SET withdrawn_at = now() WHERE account_id = $1 AND kind = $2",
        [who, kind],
      );
      expect(await isComplete(ctx.client, who, NOON)).toBe(false);
    },
  );

  test.for(["terms", "privacy"] as const)(
    "a new version of the %s on the website leaves nobody complete until they agree again (#911, ADR-010 §26)",
    async (kind, { ctx }) => {
      const [again, not] = await people(ctx.client, 2, ALIKE);
      if (!again || !not) throw new Error("people not written");
      await ctx.client.query(
        "INSERT INTO legal_text (kind, version, seen_at) VALUES ($1, '2099-01-1', clock_timestamp())",
        [kind],
      );
      expect(await subjectsOfPond(ctx.client, NOON)).toEqual([]);
      await ctx.client.query(
        "INSERT INTO consent (account_id, kind, version, locale_shown) VALUES ($1, $2, '2099-01-1', 'fi')",
        [again, kind],
      );
      expect((await subjectsOfPond(ctx.client, NOON)).map((s) => s.id)).toEqual([again]);
      expect(await isComplete(ctx.client, not, NOON)).toBe(false);
    },
  );

  test("a person short of one answer (the birth month, the intent, a finished profile) is not complete", async ({
    ctx,
  }) => {
    const [whole, noBirth, noIntent, noPhotos] = await people(ctx.client, 4, ALIKE);
    await ctx.client.query("UPDATE account SET birth_month = NULL WHERE id = $1", [noBirth]);
    await ctx.client.query("UPDATE profile SET fields = fields - 'intent' WHERE account_id = $1", [
      noIntent,
    ]);
    await ctx.client.query("DELETE FROM photo WHERE account_id = $1", [noPhotos]);
    expect((await subjectsOfPond(ctx.client, NOON)).map((s) => s.id)).toEqual([whole]);
    for (const id of [noBirth, noIntent, noPhotos]) {
      expect(await statusOf(ctx, id), id).toBe("incomplete");
    }
  });

  test("photos sent in conversations finish no profile (#350)", async ({ ctx }) => {
    const [whole, messagesOnly] = await people(ctx.client, 2, ALIKE);
    // The same three approved photos, sent in conversations instead.
    await ctx.client.query(
      "UPDATE photo SET purpose = 'message', position = NULL WHERE account_id = $1",
      [messagesOnly],
    );
    expect((await subjectsOfPond(ctx.client, NOON)).map((s) => s.id)).toEqual([whole]);
    expect(await statusOf(ctx, messagesOnly)).toBe("incomplete");
  });

  test("a profile without a bio is finished, and one short of a photo or of an answer a card needs is not (#891)", async ({
    ctx,
  }) => {
    const [bioless] = await people(ctx.client, 1, { ...ALIKE, bio: "none" });
    for (const short of [
      { photos: 1 },
      { prompts: 2 },
      { prompts: 0 },
      { fields: { height: undefined } },
      { fields: { education: undefined } },
      { fields: { languages: undefined } },
    ]) {
      const [one] = await people(ctx.client, 1, { ...ALIKE, bio: "none", ...short });
      expect(await statusOf(ctx, one), JSON.stringify(short)).toBe("incomplete");
    }
    expect((await subjectsOfPond(ctx.client, NOON)).map((s) => s.id)).toEqual([bioless]);
  });

  test("a photo its owner keeps back finishes no profile (the maintainer, 28/12/2026)", async ({
    ctx,
  }) => {
    const [whole, kept] = await people(ctx.client, 2, { ...ALIKE, photos: 2 });
    await ctx.client.query(
      "UPDATE photo SET hidden = true WHERE account_id = $1 AND position = 1",
      [kept],
    );
    expect((await subjectsOfPond(ctx.client, NOON)).map((s) => s.id)).toEqual([whole]);
    expect(await statusOf(ctx, kept)).toBe("incomplete");
  });

  test("a reader of the person alone says the same", async ({ ctx }) => {
    const [whole, short] = await people(ctx.client, 2, ALIKE);
    if (!whole || !short) throw new Error("people not written");
    await ctx.client.query("DELETE FROM photo WHERE account_id = $1", [short]);
    expect(await isComplete(ctx.client, whole, NOON)).toBe(true);
    expect(await isComplete(ctx.client, short, NOON)).toBe(false);
    // Closed, or open: completeness does not ask the switch, the invitations' question.
    expect(await matchingOpen(ctx.client)).toBe(false);
    await openMatchingHere(ctx.client);
    expect(await isComplete(ctx.client, whole, NOON)).toBe(true);
    expect(await isComplete(ctx.client, short, NOON)).toBe(false);
  });
});

describe("a home in the pool (#514, ADR-061)", () => {
  const putHome = async (ctx: TestContext, accountId: string | undefined, postalCode: string) => {
    const who = await signInAs(ctx.client, accountId ?? "");
    return ctx.app.request("/account/home", {
      method: "PUT",
      headers: { ...who.headers, "content-type": "application/json" },
      body: JSON.stringify({ postalCode }),
    });
  };
  const statusRead = (ctx: TestContext, accountId: string | undefined) => async () => {
    const who = await signInAs(ctx.client, accountId ?? "");
    return OnboardingStatus.parse(
      await (await ctx.app.request("/onboarding", { headers: who.headers })).json(),
    );
  };

  test("An active account without a home is in nobody's pool, and the step opens", async ({
    ctx,
  }) => {
    await openMatchingHere(ctx.client);
    const [she] = await people(ctx.client, 1, { ...ALIKE, home: null });
    await people(ctx.client, 2, ALIKE);
    expect(await statusOf(ctx, she)).toBe("incomplete");
    expect((await subjectsOfPond(ctx.client, NOON)).map((s) => s.id)).not.toContain(she);

    const read = statusRead(ctx, she);
    const before = await read();
    expect(before.state).toBe("active");
    expect(before.home).toBeNull();
    expect(before.missing).toEqual(["home"]);
    expect(before.complete).toBe(false);
    const state = await ctx.client.query("SELECT state FROM account WHERE id = $1", [she]);
    expect(state.rows).toEqual([{ state: "active" }]);

    expect((await putHome(ctx, she, "00530")).status).toBe(200);
    expect((await read()).missing).toEqual([]);
    expect(await statusOf(ctx, she)).toBe("open");
    expect((await subjectsOfPond(ctx.client, NOON)).map((s) => s.id)).toContain(she);
  });

  test("A place the list no longer knows reads as no home, and the step opens again", async ({
    ctx,
  }) => {
    const [she] = await people(ctx.client, 1, ALIKE);
    await ctx.client.query("UPDATE account SET home_place = '12345' WHERE id = $1", [she]);

    const status = await statusRead(ctx, she)();
    expect(status.home).toBeNull();
    expect(status.missing).toContain("home");
    expect(status.state).toBe("active");
    const warned = ctx.logs().filter((line) => line.msg === "home reads as none");
    expect(warned.length).toBeGreaterThan(0);
    expect(warned[0]).toMatchObject({ accountId: she });
    expect(JSON.stringify(ctx.logs())).not.toContain("12345");

    expect(await statusOf(ctx, she)).toBe("incomplete");
    expect(await subjectOf(ctx.client, she ?? "", NOON)).toBeNull();

    // A new one is taken like a first.
    expect((await putHome(ctx, she, "00530")).status).toBe(200);
    expect((await subjectOf(ctx.client, she ?? "", NOON))?.person.home).toMatchObject(
      pointOf("00530") ?? {},
    );
  });

  test("A raised floor coarsens every read at once, and a lowered one gives back only what the row still holds", async ({
    ctx,
  }) => {
    const [area] = await people(ctx.client, 1, { ...ALIKE, home: "00530" });
    const [town] = await people(ctx.client, 1, { ...ALIKE, home: "422" });
    await ctx.client.query("UPDATE account SET home_shows_area = true WHERE id = $1", [area]);
    const who = await signInAs(ctx.client, area ?? "");
    const preview = async () =>
      CardPreviewResponse.parse(
        await (await ctx.app.request("/profile/card", { headers: who.headers })).json(),
      ).card?.place;
    const homeOf = async (id: string | undefined) =>
      (await subjectOf(ctx.client, id ?? "", NOON))?.person.home;
    expect(await preview()).toEqual({ fi: "Kallio", sv: "Berghäll" });
    expect(await homeOf(area)).toMatchObject(pointOf("00530") ?? {});

    await withMatchingConfig(ctx.client, { home_min_inhabitants: 20000 });

    // From the next read: the card says the town, and the band is measured from its centre.
    expect(await preview()).toEqual({ fi: "Helsinki", sv: "Helsingfors" });
    expect(await homeOf(area)).toMatchObject(pointOf("091") ?? {});
    const stored = await ctx.client.query("SELECT home_place FROM account WHERE id = $1", [area]);
    expect(stored.rows).toEqual([{ home_place: "00530" }]);

    await withMatchingConfig(ctx.client, { home_min_inhabitants: 1 });

    expect(await preview()).toEqual({ fi: "Kallio", sv: "Berghäll" });
    expect(await homeOf(area)).toMatchObject(pointOf("00530") ?? {});
    expect(await homeOf(town)).toMatchObject(pointOf("422") ?? {});
    expect((await statusRead(ctx, town)()).home).toEqual({
      town: { fi: "Joensuu", sv: "Joensuu" },
      area: null,
      showArea: false,
    });
  });

  test("a home is carried to the pool with the edges of the same read", async ({ ctx }) => {
    const [she] = await people(ctx.client, 1, ALIKE);
    await withMatchingConfig(ctx.client, {
      distance_nearby_km: 1,
      distance_close_km: 2,
      distance_around_km: 3,
    });
    expect((await subjectOf(ctx.client, she ?? "", NOON))?.person.home).toEqual({
      ...pointOf("00530"),
      edges: { nearby: 1, close: 2, around: 3 },
    });
  });
});
