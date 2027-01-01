import type { Queryable } from "@kuutti/db";
import { SENT_LIKES_CEILING, SentLikeCard, SentLikeList } from "@kuutti/schema";
import { type App, createApp } from "../app.ts";
import { eraseAccount } from "../identity/index.ts";
import { addDays, finnishDay } from "../lib/finnish-day.ts";
import { openMatchingHere, signInAs, withMatchingConfig } from "../test/account.ts";
import { errorCode } from "../test/answers.ts";
import { cardShown } from "../test/cards.ts";
import { conversationBetween } from "../test/chat.ts";
import {
  captureLogger,
  describe,
  expect,
  type LogLine,
  type TestContext,
  test,
  testConfig,
} from "../test/harness.ts";
import { HOME, HOMES, people } from "../test/people.ts";
import { appAt, block, endedConversation, FITTING, logged, shownAt } from "../test/queue.ts";

// The person's own likes (the maintainer, 01/01/2027,
// features/matching/your-choices.feature): the list and its order, the days a
// like waits, what takes a row out, each alone, and above all what does not: the
// other's pass. Then a card opened from it, whose it is, and its refusals.
// Matching is open for everybody here, and each of a test's people fits the others.

/** Noon in Helsinki on a Tuesday. */
const NOON = new Date("2026-10-20T09:00:00.000Z");
const TODAY = finnishDay(NOON);
const DAY_MS = 24 * 3600 * 1000;
const MINUTE_MS = 60_000;
/** The same time of day so many days before, and its Finnish day. */
const ago = (days: number) => new Date(NOON.getTime() - days * DAY_MS);
const dayAgo = (days: number) => addDays(TODAY, -days);
const YESTERDAY = dayAgo(1);

type Person = { accountId: string; headers: { authorization: string } };

/** What every test needs at least: `count` people who fit each other, matching open, and an app at noon. */
async function scene(ctx: TestContext, count: number): Promise<{ app: App; who: Person[] }> {
  await openMatchingHere(ctx.client);
  const ids = await people(ctx.client, count, FITTING);
  const who = await Promise.all(ids.map((id) => signInAs(ctx.client, id)));
  return { app: await appAt(ctx.client, NOON), who };
}

const person = (who: readonly Person[], index: number): Person => {
  const found = who[index];
  if (!found) throw new Error("cast not written");
  return found;
};

/** `who` liked `on` at `at`, a fish with `fish`, on a card that was served. The entry's id. */
async function liked(db: Queryable, who: Person, on: Person, at: Date, fish = false) {
  await cardShown(db, who.accountId, on.accountId, at);
  return shownAt(db, at, who.accountId, on.accountId, "like", { fish });
}

const readList = (app: App, who: Person) => app.request("/likes", { headers: who.headers });

async function listOf(app: App, who: Person) {
  const answer = await readList(app, who);
  expect(answer.status).toBe(200);
  return SentLikeList.parse(await answer.json()).items;
}

/** Where the rows of `who`'s list stand: the day and the place of each like, in order. */
const placesOf = async (app: App, who: Person) =>
  (await listOf(app, who)).map(({ day, position }) => `${day} ${position}`);

const open = (app: App, who: Person, day: string, position: number | string) =>
  app.request(`/likes/${day}/${position}`, { headers: who.headers });

async function opened(app: App, who: Person, day: string, position = 1): Promise<SentLikeCard> {
  const answer = await open(app, who, day, position);
  expect(answer.status).toBe(200);
  return SentLikeCard.parse(await answer.json());
}

const decide = (app: App, who: Person, position: number, decision: string) =>
  app.request(`/queue/${TODAY}/entries/${position}/decision`, {
    method: "PUT",
    headers: { ...who.headers, "content-type": "application/json" },
    body: JSON.stringify({ decision }),
  });

const setState = (db: Queryable, who: Person, state: string) =>
  db.query("UPDATE account SET state = $2::account_state WHERE id = $1", [who.accountId, state]);

const stateOf = async (db: Queryable, who: Person) =>
  (await db.query<{ state: string }>("SELECT state FROM account WHERE id = $1", [who.accountId]))
    .rows[0]?.state;

const setHome = (db: Queryable, who: Person, home: string | null) =>
  db.query("UPDATE account SET home_place = $2 WHERE id = $1", [who.accountId, home]);

const setPreference = (db: Queryable, who: Person, field: string, value: unknown) =>
  db.query("UPDATE preferences SET value = $3::jsonb WHERE account_id = $1 AND field = $2", [
    who.accountId,
    field,
    JSON.stringify(value),
  ]);

const answers = (db: Queryable, who: Person, fields: Record<string, unknown>) =>
  db.query("UPDATE profile SET fields = fields || $2::jsonb WHERE account_id = $1", [
    who.accountId,
    JSON.stringify(fields),
  ]);

const unanswers = (db: Queryable, who: Person, field: string) =>
  db.query("UPDATE profile SET fields = fields - $2 WHERE account_id = $1", [who.accountId, field]);

/** `who` never smokes, and meets nobody who smokes or does not say: a deal-breaker that filters. */
async function refusesSmokers(db: Queryable, who: Person) {
  await answers(db, who, { smoking: "never" });
  await db.query(
    `INSERT INTO preferences (account_id, field, value, mode, include_unknown)
     VALUES ($1, 'smoking', '["never"]'::jsonb, 'hard', false)`,
    [who.accountId],
  );
}

const noDealBreaker = (db: Queryable, who: Person) =>
  db.query("DELETE FROM preferences WHERE account_id = $1 AND field = 'smoking'", [who.accountId]);

/** `viewer` was shown these of `subject`'s photos, by their places on the card. */
const shownPhotos = (db: Queryable, viewer: Person, subject: Person, places: number[]) =>
  db.query(
    `INSERT INTO card_shown (account_id, photo_id, at)
     SELECT $1, id, $4 FROM photo WHERE account_id = $2 AND position = ANY($3::int[])`,
    [viewer.accountId, subject.accountId, places, ago(1)],
  );

async function photoAt(db: Queryable, owner: Person, place: number): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    "SELECT id FROM photo WHERE account_id = $1 AND position = $2",
    [owner.accountId, place],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error("no such photo");
  return id;
}

/** How many of `owner`'s photos `viewer` was shown, and when last. */
async function shownRecord(db: Queryable, viewer: Person, owner: Person) {
  const { rows } = await db.query<{ n: number; last: Date | null }>(
    `SELECT count(*)::int AS n, max(s.at) AS last FROM card_shown s JOIN photo p ON p.id = s.photo_id
      WHERE s.account_id = $1 AND p.account_id = $2`,
    [viewer.accountId, owner.accountId],
  );
  return rows[0];
}

/** Everything in `who`'s days, as it stands. */
const logOf = async (db: Queryable, who: Person) =>
  (
    await db.query(
      `SELECT r.day::text, e.* FROM queue_day r LEFT JOIN queue_entry e ON e.queue_day_id = r.id
        WHERE r.account_id = $1 ORDER BY r.day, e.position`,
      [who.accountId],
    )
  ).rows;

/** What `who` reads of their likes, and of the one at yesterday's first place, as sent, with every statement it took. */
async function readingOf(db: Queryable, who: Person) {
  const statements: string[] = [];
  const counting: Queryable = {
    query: (text, values) => {
      // A savepoint's name is drawn anew each time.
      statements.push(text.replace(/\s+/g, " ").replace(/\bsp_\w+/, "sp"));
      return db.query(text, values) as never;
    },
  };
  const app = await appAt(counting, NOON);
  const list = await readList(app, who);
  expect(list.status).toBe(200);
  const card = await open(app, who, YESTERDAY, 1);
  expect(card.status).toBe(200);
  return { list: await list.text(), card: await card.text(), statements };
}

describe("the list", () => {
  test("holds somebody liked by the like's day and place, with a name, an age and a photo shown, and no account's id", async ({
    ctx,
  }) => {
    const { app, who } = await scene(ctx, 2);
    const [a, b] = [person(who, 0), person(who, 1)];
    await liked(ctx.client, a, b, ago(1));
    const photo = await cardShown(ctx.client, a.accountId, b.accountId, ago(1));

    const answer = await readList(app, a);

    expect(answer.status).toBe(200);
    const text = await answer.text();
    expect(JSON.parse(text)).toEqual({
      items: [
        {
          day: YESTERDAY,
          position: 1,
          star: false,
          name: "Aino",
          age: 36,
          photo: { id: photo, blurhash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj" },
        },
      ],
    });
    expect(text).not.toContain(b.accountId);
  });

  test("One's own likes come with a star first, and then the latest first", async ({ ctx }) => {
    const { app, who } = await scene(ctx, 8);
    const [a, ...others] = [person(who, 0), ...who.slice(1)];
    const after = (at: Date, minutes: number) => new Date(at.getTime() + minutes * MINUTE_MS);
    const given: [at: Date, fish: boolean][] = [
      [ago(5), true],
      [ago(3), false],
      [ago(1), true],
      // Three of one day, the first place decided last, and the other two in one instant.
      [after(NOON, -1), false],
      [after(NOON, -9), false],
      [after(NOON, -9), false],
      [after(ago(1), 30), false],
    ];
    for (const [n, [at, fish]] of given.entries()) {
      await liked(ctx.client, a, person(others, n), at, fish);
    }

    expect((await listOf(app, a)).map((row) => [row.day, row.position, row.star])).toEqual([
      [YESTERDAY, 1, true],
      [dayAgo(5), 1, true],
      [TODAY, 1, false],
      [TODAY, 3, false],
      [TODAY, 2, false],
      [YESTERDAY, 2, false],
      [dayAgo(3), 1, false],
    ]);
  });

  test("is empty for somebody who liked nobody, whatever they did with a card", async ({ ctx }) => {
    const { app, who } = await scene(ctx, 4);
    const [a, b, c, d] = [person(who, 0), person(who, 1), person(who, 2), person(who, 3)];
    await shownAt(ctx.client, ago(1), a.accountId, b.accountId, "pass");
    await shownAt(ctx.client, ago(1), a.accountId, c.accountId, "skip");
    await shownAt(ctx.client, ago(1), a.accountId, d.accountId, null);

    expect(await listOf(app, a)).toEqual([]);
    for (const position of [1, 2, 3, 4]) {
      const answer = await open(app, a, YESTERDAY, position);
      expect(answer.status).toBe(404);
      expect(await errorCode(answer)).toBe("not_found");
    }
  });

  test("holds a like of today at once, says when it is made a star, and lets it go when it is taken back", async ({
    ctx,
  }) => {
    const { app, who } = await scene(ctx, 2);
    const [a, b] = [person(who, 0), person(who, 1)];
    await logged(ctx.client, a.accountId, TODAY, [b.accountId]);
    await cardShown(ctx.client, a.accountId, b.accountId, NOON);
    const stars = async () => (await listOf(app, a)).map((row) => row.star);

    for (const [decision, list] of [
      ["like", [false]],
      ["fish", [true]],
      ["skip", []],
      ["like", [false]],
      ["pass", []],
    ] as const) {
      expect((await decide(app, a, 1, decision)).status).toBe(200);
      expect(await stars(), decision).toEqual(list);
    }
  });

  test("holds the contract's most, the oldest like past it left out", async ({ ctx }) => {
    const { app, who } = await scene(ctx, 2);
    const [a, oldest] = [person(who, 0), person(who, 1)];
    await liked(ctx.client, a, oldest, ago(2));
    const many = await people(ctx.client, SENT_LIKES_CEILING, FITTING);
    const day = await logged(ctx.client, a.accountId, YESTERDAY, many);
    await ctx.client.query(
      "UPDATE queue_entry SET decision = 'like', decided_at = $2 WHERE queue_day_id = $1",
      [day, ago(1)],
    );
    await ctx.client.query(
      `INSERT INTO card_shown (account_id, photo_id, at)
       SELECT $1, id, $3 FROM photo WHERE account_id = ANY($2::uuid[]) AND position = 0`,
      [a.accountId, many, ago(1)],
    );

    // The server's statistics say what an autovacuum last saw of these tables, often nobody, and
    // the plan for nobody goes through five hundred people's rows one by one, for minutes.
    await ctx.client.query("SET LOCAL enable_nestloop = off");

    const list = await listOf(app, a);

    expect(list).toHaveLength(SENT_LIKES_CEILING);
    expect(list.filter((row) => row.day !== YESTERDAY)).toEqual([]);
  });

  describe("offers the first photo the person was shown and still may see", () => {
    const take = (what: string) => (db: Queryable, b: Person) =>
      db.query(`UPDATE photo SET ${what} WHERE account_id = $1 AND position = 0`, [b.accountId]);
    const rows: {
      what: string;
      shown: number[];
      since?: (db: Queryable, b: Person) => Promise<unknown>;
      place: number | null;
    }[] = [
      { what: "all shown", shown: [0, 1, 2], place: 0 },
      { what: "the first never shown", shown: [1, 2], place: 1 },
      { what: "the first hidden since", shown: [0, 1], since: take("hidden = true"), place: 1 },
      {
        what: "the first refused since",
        shown: [0, 1],
        since: take("state = 'rejected'"),
        place: 1,
      },
      {
        what: "the only one shown hidden since",
        shown: [0],
        since: take("hidden = true"),
        place: null,
      },
    ];
    test.for(rows)("$what", async ({ shown, since, place }, { ctx }) => {
      const { app, who } = await scene(ctx, 3);
      const [a, b, c] = [person(who, 0), person(who, 1), person(who, 2)];
      await shownAt(ctx.client, ago(1), a.accountId, b.accountId, "like");
      await shownPhotos(ctx.client, a, b, shown);
      // What somebody else was shown opens nothing for the person.
      await shownPhotos(ctx.client, c, b, [0, 1, 2]);
      await since?.(ctx.client, b);

      const [row] = await listOf(app, a);

      expect(row?.photo?.id ?? null).toBe(
        place === null ? null : await photoAt(ctx.client, b, place),
      );
    });
  });

  // A like can be sent for a place of the day whose card never went out: a name and an age
  // no budget would count (ADR-008).
  test("leaves out somebody whose card the person was never served, and opens it for nobody", async ({
    ctx,
  }) => {
    const { app, who } = await scene(ctx, 3);
    const [a, b, c] = [person(who, 0), person(who, 1), person(who, 2)];
    await shownAt(ctx.client, ago(1), a.accountId, b.accountId, "like");
    await shownPhotos(ctx.client, c, b, [0, 1, 2]);
    await shownPhotos(ctx.client, a, c, [0, 1, 2]);

    expect(await listOf(app, a)).toEqual([]);
    expect((await open(app, a, YESTERDAY, 1)).status).toBe(404);

    await shownPhotos(ctx.client, a, b, [2]);
    expect(await placesOf(app, a)).toEqual([`${YESTERDAY} 1`]);
  });

  test("holds nobody else's likes", async ({ ctx }) => {
    const { app, who } = await scene(ctx, 3);
    const [a, b, c] = [person(who, 0), person(who, 1), person(who, 2)];
    await liked(ctx.client, a, b, ago(1));

    expect(await placesOf(app, a)).toEqual([`${YESTERDAY} 1`]);
    expect(await listOf(app, b)).toEqual([]);
    expect(await listOf(app, c)).toEqual([]);
  });
});

describe("the days of a like", () => {
  describe("A like stays on the sender's list for the days it waits", () => {
    test.for([
      // The migration's value, and one the panel set: read, never written in the code.
      { days: 14, later: 13, there: true },
      { days: 14, later: 14, there: false },
      { days: 3, later: 2, there: true },
      { days: 3, later: 3, there: false },
    ])("$later days later of $days: $there", async ({ days, later, there }, { ctx }) => {
      const { app, who } = await scene(ctx, 2);
      const [a, b] = [person(who, 0), person(who, 1)];
      if (days !== 14) await withMatchingConfig(ctx.client, { like_expiry_days: days });
      await liked(ctx.client, a, b, ago(later));

      expect(await placesOf(app, a)).toEqual(there ? [`${dayAgo(later)} 1`] : []);
      expect((await open(app, a, dayAgo(later), 1)).status).toBe(there ? 200 : 404);
    });
  });

  test("end at midnight in Finland", async ({ ctx }) => {
    const { who } = await scene(ctx, 2);
    const [a, b] = [person(who, 0), person(who, 1)];
    await liked(ctx.client, a, b, ago(13));
    const at = async (clock: string) =>
      placesOf(await appAt(ctx.client, new Date(`2026-10-20T${clock}Z`)), a);

    expect(await at("20:59:59.999")).toEqual([`${dayAgo(13)} 1`]);
    expect(await at("21:00:00.000")).toEqual([]);
  });
});

describe("nothing of what the other did", () => {
  describe("What the other does with the card changes nothing the sender reads", () => {
    test.for([{ choice: "pass" }, { choice: "skip" }, { choice: "nothing" }])(
      "$choice",
      async ({ choice }, { ctx }) => {
        const { app, who } = await scene(ctx, 3);
        const [a, b, c] = [person(who, 0), person(who, 1), person(who, 2)];
        await liked(ctx.client, a, b, ago(1));
        await liked(ctx.client, a, c, ago(1));
        await cardShown(ctx.client, a.accountId, b.accountId, ago(1));
        await logged(ctx.client, b.accountId, TODAY, [
          { candidateId: a.accountId, reason: "liked_you" },
        ]);
        const before = await readingOf(ctx.client, a);
        expect(JSON.parse(before.list).items).toHaveLength(2);

        if (choice !== "nothing") expect((await decide(app, b, 1, choice)).status).toBe(200);

        // The bytes, and the statements they took, so the answer's time tells of it neither.
        expect(await readingOf(ctx.client, a)).toEqual(before);
      },
    );
  });

  test("a pass of the other's the day after, or before the like, changes nothing either", async ({
    ctx,
  }) => {
    const { app, who } = await scene(ctx, 3);
    const [a, b, c] = [person(who, 0), person(who, 1), person(who, 2)];
    await shownAt(ctx.client, ago(6), c.accountId, a.accountId, "pass");
    await liked(ctx.client, a, b, ago(5));
    await liked(ctx.client, a, c, ago(5));
    await shownAt(ctx.client, ago(4), b.accountId, a.accountId, "pass");

    expect(await placesOf(app, a)).toEqual([`${dayAgo(5)} 2`, `${dayAgo(5)} 1`]);
  });

  test("somebody with as many likes waiting as the inbox stop stays, so no pile shows", async ({
    ctx,
  }) => {
    const { app, who } = await scene(ctx, 3);
    const [a, b, liker] = [person(who, 0), person(who, 1), person(who, 2)];
    await liked(ctx.client, a, b, ago(1));
    await liked(ctx.client, liker, b, ago(1));
    await withMatchingConfig(ctx.client, { inbox_stop: 1 });

    expect(await placesOf(app, a)).toEqual([`${YESTERDAY} 1`]);
    await opened(app, a, YESTERDAY);
  });

  test("a shadow-banned person reads their own likes as ever, and a like of them that waits shows nowhere", async ({
    ctx,
  }) => {
    const { who } = await scene(ctx, 3);
    const [a, b, c] = [person(who, 0), person(who, 1), person(who, 2)];
    await liked(ctx.client, a, b, ago(1));
    await liked(ctx.client, a, c, ago(2));
    // Given since, and no match made of it: it waits for the lift (ADR-037 §7).
    await liked(ctx.client, c, a, ago(1));
    await cardShown(ctx.client, a.accountId, b.accountId, ago(1));
    const before = await readingOf(ctx.client, a);

    await setState(ctx.client, a, "shadow_banned");

    const after = await readingOf(ctx.client, a);
    expect(after).toEqual(before);
    expect(JSON.parse(after.list).items).toHaveLength(2);
  });
});

describe("what takes somebody off", () => {
  describe("A later like or pass of one's own takes the earlier like's place", () => {
    test.for([
      { choice: "like", days: [1] },
      { choice: "pass", days: [] },
      { choice: "skip", days: [5] },
      { choice: "nothing", days: [5] },
    ] as const)("$choice", async ({ choice, days }, { ctx }) => {
      const { app, who } = await scene(ctx, 2);
      const [a, b] = [person(who, 0), person(who, 1)];
      await liked(ctx.client, a, b, ago(5), true);
      const again = choice === "nothing" ? null : choice;
      await shownAt(ctx.client, ago(1), a.accountId, b.accountId, again);

      expect(await placesOf(app, a)).toEqual(days.map((n) => `${dayAgo(n)} 1`));
      expect((await open(app, a, dayAgo(5), 1)).status).toBe(days.some((n) => n === 5) ? 200 : 404);
    });
  });

  test("an earlier pass, a later one on somebody else and a later one of somebody else's take nobody off", async ({
    ctx,
  }) => {
    const { app, who } = await scene(ctx, 3);
    const [a, b, c] = [person(who, 0), person(who, 1), person(who, 2)];
    await shownAt(ctx.client, ago(6), a.accountId, b.accountId, "pass");
    await liked(ctx.client, a, b, ago(5));
    await shownAt(ctx.client, ago(1), a.accountId, c.accountId, "pass");
    await shownAt(ctx.client, ago(1), c.accountId, b.accountId, "pass");

    expect(await placesOf(app, a)).toEqual([`${dayAgo(5)} 1`]);
  });

  test("A match takes both off each other's likes", async ({ ctx }) => {
    const { app, who } = await scene(ctx, 2);
    const [a, b] = [person(who, 0), person(who, 1)];
    await liked(ctx.client, a, b, ago(1));
    await logged(ctx.client, b.accountId, TODAY, [
      { candidateId: a.accountId, reason: "liked_you" },
    ]);
    expect(await placesOf(app, a)).toEqual([`${YESTERDAY} 1`]);

    const back = await decide(app, b, 1, "like");

    expect(await back.json()).toMatchObject({ match: { conversationId: expect.any(String) } });
    expect(await listOf(app, a)).toEqual([]);
    expect(await listOf(app, b)).toEqual([]);
    expect((await open(app, a, YESTERDAY, 1)).status).toBe(404);
    expect((await open(app, b, TODAY, 1)).status).toBe(404);
  });

  describe("a conversation that has ended is the like's match from the like's day on, by Finland's clock", () => {
    test.for([
      // Three hours ahead of UTC until the clocks change on 25/10, two after.
      { when: "the evening before, in summer", like: "2026-10-19", at: "2026-10-18T20:59:59Z" },
      { when: "the day's first second, in summer", like: "2026-10-19", at: "2026-10-18T21:00:00Z" },
      { when: "the evening before, in winter", like: "2026-11-02", at: "2026-11-01T21:59:59Z" },
      { when: "the day's first second, in winter", like: "2026-11-02", at: "2026-11-01T22:00:00Z" },
      { when: "days after", like: "2026-10-19", at: "2026-10-22T09:00:00Z" },
    ])("opened $when", async ({ when, like, at }, { ctx }) => {
      const { who } = await scene(ctx, 2);
      const [a, b] = [person(who, 0), person(who, 1)];
      const given = new Date(`${like}T10:00:00Z`);
      await liked(ctx.client, a, b, given);
      const now = new Date(given.getTime() + 4 * DAY_MS);
      await conversationBetween(ctx.client, a.accountId, b.accountId, {
        openedAt: new Date(at),
        archivedAt: now,
      });
      const app = await appAt(ctx.client, now);

      expect(await placesOf(app, a)).toEqual(when.startsWith("the evening") ? [`${like} 1`] : []);
    });
  });

  // An old match somebody wrote in again after the like (TD-13), and a like back whose
  // clock was read just before the midnight the like came after.
  test("a conversation that is open takes the like off, however long before it began", async ({
    ctx,
  }) => {
    const { app, who } = await scene(ctx, 2);
    const [a, b] = [person(who, 0), person(who, 1)];
    await liked(ctx.client, a, b, ago(1));
    const old = await conversationBetween(ctx.client, a.accountId, b.accountId, {
      openedAt: ago(200),
      archivedAt: ago(100),
    });
    expect(await placesOf(app, a)).toEqual([`${YESTERDAY} 1`]);

    await ctx.client.query("UPDATE conversation SET archived_at = NULL WHERE id = $1", [old]);
    expect(await placesOf(app, a)).toEqual([]);
  });

  test.for([{ how: "closed" }, { how: "archived" }] as const)(
    "a match that was $how since does not bring the like back",
    async ({ how }, { ctx }) => {
      const { app, who } = await scene(ctx, 2);
      const [a, b] = [person(who, 0), person(who, 1)];
      await liked(ctx.client, a, b, ago(9));
      // Opened eight days before its end.
      await endedConversation(ctx.client, a.accountId, b.accountId, ago(1), how);

      expect(await listOf(app, a)).toEqual([]);
    },
  );

  test("a conversation of either with somebody else takes nobody off", async ({ ctx }) => {
    const { app, who } = await scene(ctx, 3);
    const [a, b, c] = [person(who, 0), person(who, 1), person(who, 2)];
    await liked(ctx.client, a, b, ago(1));
    await conversationBetween(ctx.client, a.accountId, c.accountId, { openedAt: NOON });
    await conversationBetween(ctx.client, b.accountId, c.accountId, { openedAt: NOON });

    expect(await placesOf(app, a)).toEqual([`${YESTERDAY} 1`]);
  });

  describe("The sender's list leaves out whoever may not be shown, and takes them back", () => {
    const AGES = { min: 25, max: 40 };
    const NOT_THESE = { min: 18, max: 19 };
    type Change = (db: Queryable, a: Person, b: Person) => Promise<unknown>;
    const unblock: Change = (db) => db.query("DELETE FROM block");
    const consent = (who: Person, db: Queryable, kind: string, withdrawn: Date | null) =>
      db.query("UPDATE consent SET withdrawn_at = $3 WHERE account_id = $1 AND kind = $2", [
        who.accountId,
        kind,
        withdrawn,
      ]);
    const photos = (who: Person, db: Queryable, state: string) =>
      db.query("UPDATE photo SET state = $2::photo_state WHERE account_id = $1", [
        who.accountId,
        state,
      ]);
    const standing = (who: Person, db: Queryable, value: string) =>
      db.query(
        `UPDATE identity SET standing = $2::identity_standing
          WHERE id = (SELECT identity_id FROM account WHERE id = $1)`,
        [who.accountId, value],
      );
    const rows: { what: string; on: Change; off: Change }[] = [
      { what: "A blocked B", on: (db, a, b) => block(db, a, b), off: unblock },
      { what: "B blocked A", on: (db, a, b) => block(db, b, a), off: unblock },
      {
        what: "B paused",
        on: (db, _a, b) => setState(db, b, "paused"),
        off: (db, _a, b) => setState(db, b, "active"),
      },
      {
        what: "B was suspended",
        on: (db, _a, b) => setState(db, b, "suspended"),
        off: (db, _a, b) => setState(db, b, "active"),
      },
      {
        what: "B was shadow-banned",
        on: (db, _a, b) => setState(db, b, "shadow_banned"),
        off: (db, _a, b) => setState(db, b, "active"),
      },
      {
        what: "the person behind B was banned",
        on: (db, _a, b) => standing(b, db, "banned"),
        off: (db, _a, b) => standing(b, db, "ok"),
      },
      {
        what: "B took down the photos that completed them",
        on: (db, _a, b) => photos(b, db, "rejected"),
        off: (db, _a, b) => photos(b, db, "approved"),
      },
      {
        what: "B has no home",
        on: (db, _a, b) => setHome(db, b, null),
        off: (db, _a, b) => setHome(db, b, HOME),
      },
      {
        what: "B withdrew the consent to sensitive answers",
        on: (db, _a, b) => consent(b, db, "special_category", NOON),
        off: (db, _a, b) => consent(b, db, "special_category", null),
      },
      {
        what: "A narrowed their ages past B",
        on: (db, a) => setPreference(db, a, "age_window", NOT_THESE),
        off: (db, a) => setPreference(db, a, "age_window", AGES),
      },
      {
        what: "B narrowed their ages past A",
        on: (db, _a, b) => setPreference(db, b, "age_window", NOT_THESE),
        off: (db, _a, b) => setPreference(db, b, "age_window", AGES),
      },
      {
        what: "A stopped seeking B's gender",
        on: (db, a) => setPreference(db, a, "seeks", ["woman"]),
        off: (db, a) => setPreference(db, a, "seeks", ["non_binary"]),
      },
      {
        what: "B stopped seeking A's gender",
        on: (db, _a, b) => setPreference(db, b, "seeks", ["woman"]),
        off: (db, _a, b) => setPreference(db, b, "seeks", ["non_binary"]),
      },
      {
        what: "A set a deal-breaker B does not pass",
        on: (db, a) => refusesSmokers(db, a),
        off: (db, a) => noDealBreaker(db, a),
      },
      {
        what: "B set a deal-breaker A does not pass",
        on: (db, _a, b) => refusesSmokers(db, b),
        off: (db, _a, b) => noDealBreaker(db, b),
      },
      {
        what: "B hides from the field of work A names",
        on: async (db, a, b) => {
          await answers(db, a, { field: ["tech"] });
          await answers(db, b, { field: ["tech"], hideFromField: true });
        },
        off: (db, _a, b) => unanswers(db, b, "hideFromField"),
      },
      {
        what: "A paused",
        on: (db, a) => setState(db, a, "paused"),
        off: (db, a) => setState(db, a, "active"),
      },
      {
        what: "A has no home",
        on: (db, a) => setHome(db, a, null),
        off: (db, a) => setHome(db, a, HOME),
      },
      {
        what: "A withdrew the consent to sensitive answers",
        on: (db, a) => consent(a, db, "special_category", NOON),
        off: (db, a) => consent(a, db, "special_category", null),
      },
      {
        what: "A's own profile is no longer complete",
        on: (db, a) => photos(a, db, "rejected"),
        off: (db, a) => photos(a, db, "approved"),
      },
      {
        what: "an admin closed matching",
        on: (db) => withMatchingConfig(db, { matching_open: false }),
        off: (db) => withMatchingConfig(db, { matching_open: true }),
      },
    ];
    test.for(rows)("$what", async ({ on, off }, { ctx }) => {
      const { app, who } = await scene(ctx, 2);
      const [a, b] = [person(who, 0), person(who, 1)];
      await liked(ctx.client, a, b, ago(1));
      const there = await (await readList(app, a)).text();
      expect(JSON.parse(there).items).toHaveLength(1);

      await on(ctx.client, a, b);

      // An empty list and not_found, whatever it was: nothing says why.
      expect(await (await readList(app, a)).text()).toBe('{"items":[]}');
      const refused = await open(app, a, YESTERDAY, 1);
      expect(refused.status).toBe(404);
      expect(await errorCode(refused)).toBe("not_found");

      await off(ctx.client, a, b);

      expect(await (await readList(app, a)).text()).toBe(there);
      expect((await open(app, a, YESTERDAY, 1)).status).toBe(200);
    });
  });

  test("leaves out the one who may not be shown alone", async ({ ctx }) => {
    const { app, who } = await scene(ctx, 4);
    const [a, b, c, d] = [person(who, 0), person(who, 1), person(who, 2), person(who, 3)];
    for (const other of [b, c, d]) await liked(ctx.client, a, other, ago(1));

    await setState(ctx.client, c, "paused");

    expect(await placesOf(app, a)).toEqual([`${YESTERDAY} 3`, `${YESTERDAY} 1`]);
  });

  test("is empty for somebody with no profile", async ({ ctx }) => {
    const { app, who } = await scene(ctx, 2);
    const [a, b] = [person(who, 0), person(who, 1)];
    await liked(ctx.client, a, b, ago(1));

    await ctx.client.query("DELETE FROM profile WHERE account_id = $1", [a.accountId]);

    expect(await listOf(app, a)).toEqual([]);
    expect((await open(app, a, YESTERDAY, 1)).status).toBe(404);
  });

  test("leaves out somebody whose account was erased", async ({ ctx }) => {
    const { app, who } = await scene(ctx, 3);
    const [a, b, c] = [person(who, 0), person(who, 1), person(who, 2)];
    await liked(ctx.client, a, b, ago(1));
    await liked(ctx.client, a, c, ago(1));
    const { logger } = await captureLogger();

    await eraseAccount({ db: ctx.client, logger, now: () => NOON }, b.accountId);

    expect(await placesOf(app, a)).toEqual([`${YESTERDAY} 2`]);
    expect((await open(app, a, YESTERDAY, 1)).status).toBe(404);
  });

  describe("a like given past a deal-breaker stays by it, and by it alone", () => {
    /** A like of `b` by `a` yesterday, on the card `b` came in by through `relaxedWith`. */
    async function likedPast(db: Queryable, a: Person, b: Person, relaxedWith: string[]) {
      await cardShown(db, a.accountId, b.accountId, ago(1));
      const day = await logged(db, a.accountId, YESTERDAY, [
        { candidateId: b.accountId, reason: "relaxed", relaxedWith },
      ]);
      await db.query(
        "UPDATE queue_entry SET decision = 'like', decided_at = $2 WHERE queue_day_id = $1",
        [day, ago(1)],
      );
    }

    test.for([
      { what: "the one it was given past", relaxedWith: ["smoking"], there: true },
      { what: "one of the two", relaxedWith: ["hasKids", "smoking"], there: true },
      { what: "another", relaxedWith: ["hasKids"], there: false },
    ])("$what", async ({ relaxedWith, there }, { ctx }) => {
      const { app, who } = await scene(ctx, 2);
      const [a, b] = [person(who, 0), person(who, 1)];
      await refusesSmokers(ctx.client, a);
      await answers(ctx.client, b, { smoking: "regularly" });
      await likedPast(ctx.client, a, b, relaxedWith);

      expect(await placesOf(app, a)).toEqual(there ? [`${YESTERDAY} 1`] : []);
      expect((await open(app, a, YESTERDAY, 1)).status).toBe(there ? 200 : 404);
    });

    test("the other's own deal-breaker is never set aside", async ({ ctx }) => {
      const { app, who } = await scene(ctx, 2);
      const [a, b] = [person(who, 0), person(who, 1)];
      await likedPast(ctx.client, a, b, ["smoking"]);
      expect(await placesOf(app, a)).toEqual([`${YESTERDAY} 1`]);

      await answers(ctx.client, a, { smoking: "regularly" });
      await refusesSmokers(ctx.client, b);

      expect(await listOf(app, a)).toEqual([]);
    });
  });
});

describe("a card opened from the list", () => {
  test("Opening one of one's likes shows the card and decides nothing", async ({ ctx }) => {
    const { app, who } = await scene(ctx, 3);
    const [a, b, c] = [person(who, 0), person(who, 1), person(who, 2)];
    await liked(ctx.client, a, c, ago(1));
    await liked(ctx.client, a, b, ago(1));
    const before = await logOf(ctx.client, a);

    const { card, distance } = await opened(app, a, YESTERDAY, 2);

    expect(card).toMatchObject({ accountId: b.accountId, displayName: "Aino", age: { years: 36 } });
    expect(distance).toBe("nearby");
    // Served as the queue serves a card: the shown record a photo's URL stands on (ADR-008 §3).
    expect(await shownRecord(ctx.client, a, b)).toEqual({ n: 3, last: NOON });
    expect(await shownRecord(ctx.client, a, c)).toEqual({ n: 1, last: ago(1) });
    // No entry, no day, no decision, and the like as it stood.
    expect(await logOf(ctx.client, a)).toEqual(before);
  });

  test("says how far they were when they were liked, or nothing on a like from before the distance", async ({
    ctx,
  }) => {
    const { app, who } = await scene(ctx, 2);
    const [a, b] = [person(who, 0), person(who, 1)];
    const entry = await liked(ctx.client, a, b, ago(1));
    await setHome(ctx.client, b, HOMES.far);

    expect((await opened(app, a, YESTERDAY)).distance).toBe("nearby");

    await ctx.client.query("UPDATE queue_entry SET distance = NULL WHERE id = $1", [entry]);
    expect((await opened(app, a, YESTERDAY)).distance).toBeNull();
  });

  test("past the day's cards says their wait in Retry-After and serves nothing, and the list still reads", async ({
    ctx,
  }) => {
    const { app, who } = await scene(ctx, 4);
    const [a, b, c, d] = [person(who, 0), person(who, 1), person(who, 2), person(who, 3)];
    await liked(ctx.client, a, b, ago(1));
    await liked(ctx.client, a, c, ago(1));
    await withMatchingConfig(ctx.client, { exposure_cards_per_day: 2 });
    await cardShown(ctx.client, a.accountId, c.accountId, NOON);
    await cardShown(ctx.client, a.accountId, d.accountId, NOON);

    const answer = await open(app, a, YESTERDAY, 1);

    expect(answer.status).toBe(429);
    expect(await errorCode(answer)).toBe("card_budget_exceeded");
    // Noon to midnight in Finland.
    expect(answer.headers.get("Retry-After")).toBe(String(12 * 3600));
    expect(await shownRecord(ctx.client, a, b)).toEqual({ n: 1, last: ago(1) });
    expect(await placesOf(app, a)).toHaveLength(2);
    // Somebody served today already costs nothing more.
    expect((await opened(app, a, YESTERDAY, 2)).card.accountId).toBe(c.accountId);
  });

  describe("counts for the alarm as a read of the queue does, and a read of the list does not", () => {
    test.for(["auto_shadow_ban_queue_reads", "auto_shadow_ban_cards_served"])(
      "%s",
      async (rule, { ctx }) => {
        const { app, who } = await scene(ctx, 2);
        const [a, b] = [person(who, 0), person(who, 1)];
        await withMatchingConfig(ctx.client, { [rule]: 1 });
        await liked(ctx.client, a, b, ago(1));

        await listOf(app, a);
        expect(await stateOf(ctx.client, a)).toBe("active");

        await opened(app, a, YESTERDAY);
        expect(await stateOf(ctx.client, a)).toBe("shadow_banned");
      },
    );
  });
});

describe("whose likes", () => {
  test("Somebody else's like opens for nobody but its sender", async ({ ctx }) => {
    const { app, who } = await scene(ctx, 4);
    const [a, b, c, d] = [person(who, 0), person(who, 1), person(who, 2), person(who, 3)];
    await liked(ctx.client, a, b, ago(1));

    for (const other of [b, c]) {
      const answer = await open(app, other, YESTERDAY, 1);
      expect(answer.status).toBe(404);
      expect(await errorCode(answer)).toBe("not_found");
    }
    expect(await shownRecord(ctx.client, c, b)).toEqual({ n: 0, last: null });

    // With a like of their own at the same day and place, it is that one.
    await liked(ctx.client, c, d, ago(1));
    expect((await opened(app, c, YESTERDAY)).card.accountId).toBe(d.accountId);
    expect((await opened(app, a, YESTERDAY)).card.accountId).toBe(b.accountId);
  });

  test("a day or a place with no like of the person's is not_found", async ({ ctx }) => {
    const { app, who } = await scene(ctx, 2);
    const [a, b] = [person(who, 0), person(who, 1)];
    await liked(ctx.client, a, b, ago(1));

    for (const [day, position] of [
      [YESTERDAY, 2],
      [TODAY, 1],
      [dayAgo(2), 1],
      ["2027-10-19", 1],
    ] as const) {
      expect((await open(app, a, day, position)).status, `${day} ${position}`).toBe(404);
    }
  });

  test.for([
    ["a day that is none", "2026-02-30", "1"],
    ["a word for a day", "today", "1"],
    ["a place before the first", YESTERDAY, "0"],
    ["a place past the column's range", YESTERDAY, "32768"],
    ["a place between two", YESTERDAY, "1.5"],
    ["a word for a place", YESTERDAY, "first"],
  ] as const)("%s is refused", async ([, day, position], { ctx }) => {
    const { app, who } = await scene(ctx, 1);

    const answer = await open(app, person(who, 0), day, position);

    expect(answer.status).toBe(400);
    expect(await errorCode(answer)).toBe("validation_failed");
  });

  test("both routes ask for a session", async ({ ctx }) => {
    const { app } = await scene(ctx, 0);
    const nobody: Person = { accountId: "", headers: { authorization: "Bearer nobody" } };
    for (const answer of [
      await app.request("/likes"),
      await app.request(`/likes/${YESTERDAY}/1`),
      await readList(app, nobody),
      await open(app, nobody, YESTERDAY, 1),
      // Before the day and the place are read.
      await open(app, nobody, "today", "first"),
    ]) {
      expect(answer.status).toBe(401);
      expect(await errorCode(answer)).toBe("unauthenticated");
    }
  });
});

test("no line of the log says whom a person liked: the list names nobody, and an opened card is a card served", async ({
  ctx,
}) => {
  const { who } = await scene(ctx, 3);
  const [a, b, c] = [person(who, 0), person(who, 1), person(who, 2)];
  await liked(ctx.client, a, b, ago(1));
  await liked(ctx.client, a, c, ago(1), true);
  await ctx.client.query("UPDATE profile SET display_name = 'Vilhelmiina' WHERE account_id = $1", [
    b.accountId,
  ]);
  const { logger, lines } = await captureLogger();
  const app = createApp({ config: testConfig(), logger, db: ctx.client, now: () => NOON });
  const naming = (what: string) => lines().filter((line) => JSON.stringify(line).includes(what));

  expect((await listOf(app, a)).map((row) => row.name)).toEqual(["Aino", "Vilhelmiina"]);
  expect((await open(app, a, YESTERDAY, 3)).status).toBe(404);
  expect(naming(a.accountId).length).toBeGreaterThan(0);
  expect([...naming(b.accountId), ...naming(c.accountId)]).toEqual([]);

  await opened(app, a, YESTERDAY, 1);
  // The line every card leaves, in the same words as the queue's.
  expect(naming(b.accountId).map((line: LogLine) => line.msg)).toEqual(["card served"]);
  expect(naming("Vilhelmiina")).toEqual([]);
});
