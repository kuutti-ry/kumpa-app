import type { Queryable } from "@kuutti/db";
import {
  DealBreakersResponse,
  type ProfileFields,
  QUEUE_PAGE,
  QueueResponse,
  RelaxationAnswer,
  RelaxationsResponse,
  RelaxationUndone,
} from "@kuutti/schema";
import { vi } from "vitest";
import { type App, createApp } from "../app.ts";
import { exportAccount } from "../identity/index.ts";
import { finnishDay } from "../lib/finnish-day.ts";
import { openMatchingHere, signInAs, withMatchingConfig } from "../test/account.ts";
import { errorCode as codeOf } from "../test/answers.ts";
import {
  captureLogger,
  describe,
  englishT,
  expect,
  jsonHeaders,
  type TestContext,
  test,
  testConfig,
} from "../test/harness.ts";
import { HOME, HOMES, type PeopleOptions, people } from "../test/people.ts";
import { endedConversation, shownAt } from "../test/queue.ts";
import { fillQueue } from "./queue-builder.ts";

// The short pool (#99, ADR-042, ADR-062 §10,
// features/matching/short-pool.feature): the order of coming back, when a queue
// is short, the offers and their steps, a relaxation and its undo at the routes,
// a page at a time, the next day's queue, rule 7, a relaxed like, a move, and
// "did not answer"; then the routes' edges. The pure rules are
// matching/pool.test.ts (relaxedBy) and matching/queue-order.test.ts
// (comingBackOrder).

/** Noon in Helsinki, 2026-10-20. */
const NOON = new Date("2026-10-20T09:00:00.000Z");
const DAY = finnishDay(NOON);
const DAY_MS = 24 * 3600 * 1000;
const NEXT_NOON = new Date("2026-10-21T09:00:00.000Z");
const NEXT_DAY = finnishDay(NEXT_NOON);

/** A woman who seeks men and does not smoke; with a deal-breaker on smoking unless told otherwise. */
const HER: PeopleOptions = {
  gender: "woman",
  seeks: ["man"],
  complete: true,
  consented: true,
  fields: { smoking: "never", hasKids: "yes_with_me" },
};
const MEN: PeopleOptions = { gender: "man", seeks: ["woman"], complete: true, consented: true };
const men = (fields: ProfileFields): PeopleOptions => ({ ...MEN, fields });

const deps = async (db: Queryable, now = NOON) => ({
  db,
  logger: (await captureLogger()).logger,
  now: () => now,
});

/** The person's next people, as a read that finds nothing left adds them: the day opened and its first page. */
const opens = async (db: Queryable, accountId: string, now = NOON) =>
  fillQueue(await deps(db, now), accountId);

/** A deal-breaker of the person's, stored as the deal-breakers route stores it. */
async function dealBreaker(
  db: Queryable,
  accountId: string,
  field: string,
  accept: string[],
  includeUnknown: boolean,
) {
  await db.query(
    `INSERT INTO preferences (account_id, field, value, mode, include_unknown)
     VALUES ($1, $2, $3::jsonb, 'hard', $4)`,
    [accountId, field, JSON.stringify(accept), includeUnknown],
  );
}

/** The answer stays off these people's cards (#515), as a save of the profile leaves it. */
async function hidden(db: Queryable, ids: readonly (string | undefined)[], field: string) {
  await db.query("UPDATE profile SET hidden_fields = $2 WHERE account_id = ANY($1::uuid[])", [
    ids,
    [field],
  ]);
}

/** "A", one woman with a deal-breaker on smoking, and the men of the pond; everybody's matching open. */
async function pondWith(
  ctx: TestContext,
  groups: { fields: ProfileFields; count: number }[],
  includeUnknown = false,
) {
  const [a] = await people(ctx.client, 1, HER);
  if (!a) throw new Error("A not written");
  await dealBreaker(ctx.client, a, "smoking", ["never"], includeUnknown);
  const of: string[][] = [];
  for (const group of groups) of.push(await people(ctx.client, group.count, men(group.fields)));
  await openMatchingHere(ctx.client);
  return { a, of };
}

type Card = { candidate_id: string; reason: string; relaxed_field: string | null };

async function queueDayOf(db: Queryable, accountId: string, day = DAY): Promise<Card[]> {
  const { rows } = await db.query<Card>(
    `SELECT e.candidate_id, e.reason, e.relaxed_field FROM queue_day r
       JOIN queue_entry e ON e.queue_day_id = r.id
      WHERE r.account_id = $1 AND r.day = $2 ORDER BY e.position`,
    [accountId, day],
  );
  return rows;
}

const daysAgo = (days: number) => new Date(NOON.getTime() - days * DAY_MS);

/** `owner` was shown `candidate` `days` ago and decided as said; with no decision a card displayed and left. */
const shownBefore = (
  db: Queryable,
  owner: string,
  candidate: string,
  days: number,
  decision: "like" | "pass" | "skip" | null,
) => shownAt(db, daysAgo(days), owner, candidate, decision);

async function appAt(db: Queryable, now = NOON): Promise<App> {
  const { logger } = await captureLogger();
  return createApp({ config: testConfig(), logger, db, now: () => now });
}

type Headers = Record<string, string>;

async function readToday(app: App, headers: Headers): Promise<QueueResponse> {
  const answer = await app.request("/queue/today", { headers });
  expect(answer.status).toBe(200);
  return QueueResponse.parse(await answer.json());
}

const decide = (app: App, headers: Headers, position: number, decision: string) =>
  app.request(`/queue/${DAY}/entries/${position}/decision`, {
    method: "PUT",
    headers: jsonHeaders(headers),
    body: JSON.stringify({ decision }),
  });

/** Every card of a read or an answer, passed. */
async function passAll(app: App, headers: Headers, entries: QueueResponse["entries"]) {
  for (const entry of entries ?? []) {
    expect((await decide(app, headers, entry.position, "pass")).status).toBe(200);
  }
}

async function offers(app: App, headers: Headers, day = DAY): Promise<RelaxationsResponse> {
  const answer = await app.request(`/queue/${day}/relaxations`, { headers });
  expect(answer.status).toBe(200);
  return RelaxationsResponse.parse(await answer.json());
}

const relax = (app: App, headers: Headers, body: unknown, day = DAY) =>
  app.request(`/queue/${day}/relaxations`, {
    method: "POST",
    headers: jsonHeaders(headers),
    body: JSON.stringify(body),
  });

const putHome = (app: App, headers: Headers, body: unknown) =>
  app.request("/account/home", {
    method: "PUT",
    headers: jsonHeaders(headers),
    body: JSON.stringify(body),
  });

const undo = (app: App, headers: Headers, field: string, day = DAY) =>
  app.request(`/queue/${day}/relaxations/${field}`, { method: "DELETE", headers });

async function added(response: Response) {
  expect(response.status).toBe(200);
  return RelaxationAnswer.parse(await response.json()).entries;
}

const UNANSWERED = { field: "smoking", kind: "unanswered" } as const;
const ASIDE = { field: "smoking", kind: "aside" } as const;

describe("coming back", () => {
  test("Everybody new comes before anybody shown before", async ({ ctx }) => {
    const { a, of } = await pondWith(ctx, [{ fields: { smoking: "never" }, count: 3 }]);
    const [b, c, d] = of[0] ?? [];
    if (!b || !c || !d) throw new Error("people not written");
    await shownBefore(ctx.client, a, c, 45, null);
    await shownBefore(ctx.client, a, d, 40, null);

    await opens(ctx.client, a);

    expect((await queueDayOf(ctx.client, a)).map((e) => [e.candidate_id, e.reason])).toEqual([
      [b, "matches_filters"],
      [c, "seen_before"],
      [d, "seen_before"],
    ]);
  });

  test("Earlier people come back skipped first, then passed, then liked with no answer, then former conversations, each shown longest ago first", async ({
    ctx,
  }) => {
    const { a, of } = await pondWith(ctx, [{ fields: { smoking: "never" }, count: 8 }]);
    const [skippedFirst, skippedLater, passedFirst, passedLater, likedFirst, likedLater] =
      of[0] ?? [];
    const [endedFirst, endedLater] = of[0]?.slice(6) ?? [];
    if (
      !skippedFirst ||
      !skippedLater ||
      !passedFirst ||
      !passedLater ||
      !likedFirst ||
      !likedLater ||
      !endedFirst ||
      !endedLater
    ) {
      throw new Error("people not written");
    }
    // Written against the order, and each group's days overlapping the others'.
    await endedConversation(ctx.client, a, endedLater, daysAgo(95), "archived");
    await shownBefore(ctx.client, a, endedLater, 96, "like");
    await endedConversation(ctx.client, a, endedFirst, daysAgo(91), "closed");
    await shownBefore(ctx.client, a, endedFirst, 150, "like");
    await shownBefore(ctx.client, a, likedLater, 91, "like");
    await shownBefore(ctx.client, a, likedFirst, 100, "like");
    await shownBefore(ctx.client, a, passedLater, 31, "pass");
    await shownBefore(ctx.client, a, passedFirst, 120, "pass");
    await shownBefore(ctx.client, a, skippedLater, 1, null);
    await shownBefore(ctx.client, a, skippedFirst, 200, "skip");

    await opens(ctx.client, a);

    expect((await queueDayOf(ctx.client, a)).map((x) => [x.candidate_id, x.reason])).toEqual(
      [
        skippedFirst,
        skippedLater,
        passedFirst,
        passedLater,
        likedFirst,
        likedLater,
        endedFirst,
        endedLater,
      ].map((id) => [id, "seen_before"]),
    );
  });

  test("a former conversation whose queue days have gone comes back by the day it ended, and stays one", async ({
    ctx,
  }) => {
    const { a, of } = await pondWith(ctx, [{ fields: { smoking: "never" }, count: 3 }]);
    const [first, later, liked] = of[0] ?? [];
    if (!first || !later || !liked) throw new Error("people not written");
    await endedConversation(ctx.client, a, later, daysAgo(100), "closed");
    await endedConversation(ctx.client, a, first, daysAgo(200), "archived");
    await shownBefore(ctx.client, a, liked, 300, "like");

    await opens(ctx.client, a);

    // Nothing of them is left in the queue days, and they are no new people.
    expect((await queueDayOf(ctx.client, a)).map((x) => [x.candidate_id, x.reason])).toEqual([
      [liked, "seen_before"],
      [first, "seen_before"],
      [later, "seen_before"],
    ]);
  });

  test("somebody shown twice comes back by the later showing and its decision", async ({ ctx }) => {
    const { a, of } = await pondWith(ctx, [{ fields: { smoking: "never" }, count: 2 }]);
    const [c, d] = of[0] ?? [];
    if (!c || !d) throw new Error("people not written");
    // C was passed long ago and left undecided since: the latest showing puts C among the skipped.
    await shownBefore(ctx.client, a, c, 120, "pass");
    await shownBefore(ctx.client, a, c, 45, null);
    await shownBefore(ctx.client, a, d, 100, "pass");

    await opens(ctx.client, a);

    expect((await queueDayOf(ctx.client, a)).map((e) => e.candidate_id)).toEqual([c, d]);
  });
});

describe("relaxing a deal-breaker for the day", () => {
  test("A queue is short once no new person is left in the queue", async ({ ctx }) => {
    const { a } = await pondWith(ctx, [
      { fields: { smoking: "never" }, count: QUEUE_PAGE + 1 },
      { fields: {}, count: 1 },
    ]);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    const first = await readToday(app, headers);
    expect(first.entries).toHaveLength(QUEUE_PAGE);

    // One new person is left out of the log: no offers yet.
    expect(await offers(app, headers)).toEqual({ short: false, offers: [], relaxed: [] });

    await passAll(app, headers, first.entries);
    expect((await readToday(app, headers)).entries).toHaveLength(1);

    expect(await offers(app, headers)).toEqual({
      short: true,
      offers: [
        { ...UNANSWERED, more: 0 },
        { ...ASIDE, more: 0 },
      ],
      relaxed: [],
    });
  });

  test("somebody seen before keeps no queue from being short", async ({ ctx }) => {
    const { a, of } = await pondWith(ctx, [
      { fields: { smoking: "never" }, count: 11 },
      { fields: {}, count: 1 },
    ]);
    for (const seen of of[0] ?? []) await shownBefore(ctx.client, a, seen, 1, "skip");
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);

    expect((await offers(app, headers)).short).toBe(true);
    // One of the eleven is left out of the log, and comes as seen before once these are read.
    expect(await queueDayOf(ctx.client, a)).toHaveLength(QUEUE_PAGE);
  });

  test("A short queue offers each deal-breaker relaxed, with the pool's growth in steps", async ({
    ctx,
  }) => {
    const { a } = await pondWith(ctx, [
      { fields: {}, count: 12 },
      { fields: { smoking: "regularly" }, count: 10 },
    ]);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);

    expect(await offers(app, headers)).toEqual({
      short: true,
      offers: [
        { ...UNANSWERED, more: 10 },
        { ...ASIDE, more: 20 },
      ],
      relaxed: [],
    });
  });

  test("Reading the offers relaxes nothing", async ({ ctx }) => {
    const { a } = await pondWith(ctx, [{ fields: {}, count: 3 }]);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    const before = {
      picked: await queueDayOf(ctx.client, a),
      preferences: (
        await ctx.client.query("SELECT * FROM preferences WHERE account_id = $1 ORDER BY field", [
          a,
        ])
      ).rows,
    };

    await offers(app, headers);
    await offers(app, headers);

    expect(await queueDayOf(ctx.client, a)).toEqual(before.picked);
    expect(
      (
        await ctx.client.query("SELECT * FROM preferences WHERE account_id = $1 ORDER BY field", [
          a,
        ])
      ).rows,
    ).toEqual(before.preferences);
    expect((await ctx.client.query("SELECT 1 FROM queue_relaxation")).rows).toEqual([]);
  });

  test("A relaxation adds a page of the people it lets in, labelled with the field, and the queue goes on to the rest", async ({
    ctx,
  }) => {
    const { a, of } = await pondWith(ctx, [
      { fields: { smoking: "never" }, count: 1 },
      { fields: {}, count: QUEUE_PAGE + 2 },
    ]);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    await passAll(app, headers, (await readToday(app, headers)).entries);

    const entries = await added(await relax(app, headers, UNANSWERED));

    const unanswered = new Set(of[1]);
    expect(entries.map((e) => [e.position, e.reason, e.relaxedField, e.decision])).toEqual(
      Array.from({ length: QUEUE_PAGE }, (_, i) => [i + 2, "relaxed", "smoking", null]),
    );
    const picked = await queueDayOf(ctx.client, a);
    expect(picked.slice(1).every((e) => unanswered.has(e.candidate_id))).toBe(true);
    // The answer's cards are the queue's own, as its read serves them.
    expect((await readToday(app, headers)).entries).toEqual(entries);
    expect(await offers(app, headers)).toEqual({ short: false, offers: [], relaxed: [UNANSWERED] });

    await passAll(app, headers, entries);
    const rest = await readToday(app, headers);

    expect(rest.entries?.map((e) => [e.position, e.reason, e.relaxedField])).toEqual([
      [12, "relaxed", "smoking"],
      [13, "relaxed", "smoking"],
    ]);
    expect((await queueDayOf(ctx.client, a)).slice(-2).map((e) => e.relaxed_field)).toEqual([
      "smoking",
      "smoking",
    ]);
    await passAll(app, headers, rest.entries);
    expect((await readToday(app, headers)).entries).toEqual([]);
    expect(await offers(app, headers)).toEqual({ short: true, offers: [], relaxed: [UNANSWERED] });
  });

  test("the rest of a relaxation carries every relaxation of the day it needs", async ({ ctx }) => {
    const { a, of } = await pondWith(ctx, [{ fields: { hasKids: "no" }, count: QUEUE_PAGE + 1 }]);
    await dealBreaker(ctx.client, a, "hasKids", ["yes_with_me"], false);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    expect(await added(await relax(app, headers, UNANSWERED))).toEqual([]);
    const page = await added(await relax(app, headers, { field: "hasKids", kind: "aside" }));
    expect(page).toHaveLength(QUEUE_PAGE);
    await passAll(app, headers, page);

    expect((await readToday(app, headers)).entries).toHaveLength(1);
    const { rows } = await ctx.client.query<{ relaxed_with: string[] }>(
      `SELECT e.relaxed_with FROM queue_entry e JOIN queue_day r ON r.id = e.queue_day_id
        WHERE r.account_id = $1 AND e.candidate_id = ANY($2::uuid[]) AND e.decision IS NULL`,
      [a, of[0]],
    );
    expect(rows.map((row) => [...row.relaxed_with].sort())).toEqual([["hasKids", "smoking"]]);

    // So undoing either takes it back.
    expect(
      RelaxationUndone.parse(await (await undo(app, headers, "smoking")).json()).removed,
    ).toEqual([QUEUE_PAGE + 1]);
  });

  test("One tap undoes a relaxation, and takes back its undecided cards only", async ({ ctx }) => {
    const { a } = await pondWith(ctx, [
      { fields: { smoking: "never" }, count: 1 },
      { fields: {}, count: 4 },
    ]);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    await readToday(app, headers);
    const [liked, ...others] = await added(await relax(app, headers, UNANSWERED));
    if (!liked || others.length !== 3) throw new Error("nothing added");
    expect((await decide(app, headers, liked.position, "like")).status).toBe(200);

    const undone = await undo(app, headers, "smoking");

    expect(undone.status).toBe(200);
    expect(RelaxationUndone.parse(await undone.json())).toEqual({
      removed: others.map((card) => card.position),
    });
    expect((await readToday(app, headers)).entries?.map((e) => [e.position, e.decision])).toEqual([
      [1, null],
    ]);
    expect((await queueDayOf(ctx.client, a)).map((e) => e.relaxed_field)).toEqual([
      null,
      "smoking",
    ]);
    // Their places stay given: tapped again, the three come after the highest.
    const again = await added(await relax(app, headers, ASIDE));
    expect(again.map((card) => card.position)).toEqual([6, 7, 8]);
  });

  test("A change to a deal-breaker keeps the day's relaxation of its field", async ({ ctx }) => {
    const { a, of } = await pondWith(ctx, [
      { fields: { smoking: "never" }, count: 1 },
      { fields: { smoking: "regularly" }, count: 1 },
    ]);
    const [b] = of[1] ?? [];
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    await readToday(app, headers);
    const [card] = await added(await relax(app, headers, ASIDE));
    if (!card) throw new Error("nothing added");

    const changed = await app.request("/preferences/deal-breakers", {
      method: "PUT",
      headers: jsonHeaders(headers),
      body: JSON.stringify({
        dealBreakers: [{ field: "smoking", accept: ["never", "quitting"], includeUnknown: false }],
      }),
    });

    expect(changed.status).toBe(200);
    expect((await readToday(app, headers)).entries?.map((e) => e.position)).toContain(
      card.position,
    );
    const again = await relax(app, headers, ASIDE);
    expect(again.status).toBe(409);
    expect(await codeOf(again)).toBe("already_relaxed");

    await opens(ctx.client, a, NEXT_NOON);
    const tomorrow = await queueDayOf(ctx.client, a, NEXT_DAY);
    expect(tomorrow.map((e) => e.candidate_id)).not.toContain(b);
  });

  test("Tomorrow's queue reads the deal-breakers as stored", async ({ ctx }) => {
    const { a, of } = await pondWith(ctx, [
      { fields: { smoking: "never" }, count: 1 },
      { fields: {}, count: 6 },
    ]);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    await readToday(app, headers);
    expect(await added(await relax(app, headers, UNANSWERED))).toHaveLength(6);

    await opens(ctx.client, a, NEXT_NOON);

    const unanswered = new Set(of[1]);
    const tomorrow = await queueDayOf(ctx.client, a, NEXT_DAY);
    expect(tomorrow.filter((e) => unanswered.has(e.candidate_id))).toEqual([]);
    expect(tomorrow.map((e) => e.reason)).toEqual(["matches_filters"]);
  });

  test("relaxations add up, and undoing the first takes back a card that needed both", async ({
    ctx,
  }) => {
    const { a, of } = await pondWith(ctx, [
      { fields: { hasKids: "yes_with_me" }, count: 1 },
      { fields: { hasKids: "no" }, count: 1 },
    ]);
    const [c] = of[0] ?? [];
    const [b] = of[1] ?? [];
    if (!b || !c) throw new Error("people not written");
    // A's second deal-breaker: kids as A has them. B fails it and did not answer smoking; C only the latter.
    await dealBreaker(ctx.client, a, "hasKids", ["yes_with_me"], false);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    expect(await added(await relax(app, headers, UNANSWERED))).toHaveLength(1);
    const both = await added(await relax(app, headers, { field: "hasKids", kind: "aside" }));
    expect(both.map((e) => e.relaxedField)).toEqual(["hasKids"]);
    expect((await queueDayOf(ctx.client, a)).map((e) => e.candidate_id)).toEqual([c, b]);

    const undone = await undo(app, headers, "smoking");

    expect(RelaxationUndone.parse(await undone.json()).removed).toHaveLength(2);
    expect(await queueDayOf(ctx.client, a)).toEqual([]);
    expect((await offers(app, headers)).relaxed).toEqual([{ field: "hasKids", kind: "aside" }]);
  });

  test("undoing the first relaxation keeps a later one's card that did not need it", async ({
    ctx,
  }) => {
    const { a, of } = await pondWith(ctx, [
      { fields: { hasKids: "yes_with_me" }, count: 1 },
      { fields: { smoking: "never", hasKids: "no" }, count: 1 },
    ]);
    const [b] = of[0] ?? [];
    const [d] = of[1] ?? [];
    if (!b || !d) throw new Error("people not written");
    await dealBreaker(ctx.client, a, "hasKids", ["yes_with_me"], false);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    // B needs smoking alone, D kids alone.
    expect(await added(await relax(app, headers, UNANSWERED))).toHaveLength(1);
    expect(
      await added(await relax(app, headers, { field: "hasKids", kind: "aside" })),
    ).toHaveLength(1);

    await undo(app, headers, "smoking");

    expect((await queueDayOf(ctx.client, a)).map((e) => e.candidate_id)).toEqual([d]);
  });

  test("The views on drug use are never relaxed", async ({ ctx }) => {
    const [a] = await people(ctx.client, 1, {
      ...HER,
      fields: { ...HER.fields, drugsAttitude: "not_ok" },
    });
    // Nobody fits: one is kept out by their silence on it, one by their answer.
    await people(ctx.client, 1, men({}));
    await people(ctx.client, 1, men({ drugsAttitude: "fine_with_it" }));
    if (!a) throw new Error("A not written");
    await dealBreaker(ctx.client, a, "drugsAttitude", ["not_ok"], false);
    await openMatchingHere(ctx.client);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    expect((await readToday(app, headers)).entries).toEqual([]);

    // A card it let in would say "relaxed: drug use", and so what its person answered.
    expect(await offers(app, headers)).toEqual({ short: true, offers: [], relaxed: [] });
    for (const kind of ["unanswered", "aside"]) {
      const refused = await relax(app, headers, { field: "drugsAttitude", kind });
      expect(refused.status).toBe(404);
      expect(await codeOf(refused)).toBe("not_found");
    }
    expect((await readToday(app, headers)).entries).toEqual([]);
  });

  test("a person whose profile no longer counts as complete is offered nothing, and relaxes nothing", async ({
    ctx,
  }) => {
    const { a } = await pondWith(ctx, [{ fields: {}, count: 2 }]);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    await added(await relax(app, headers, ASIDE));
    // The profile loses what made it complete: the pond no longer counts A.
    await ctx.client.query("DELETE FROM photo WHERE account_id = $1", [a]);

    expect(await offers(app, headers)).toEqual({ short: false, offers: [], relaxed: [ASIDE] });
    expect((await relax(app, headers, { field: "smoking", kind: "unanswered" })).status).toBe(409);
    expect((await relax(app, headers, { field: "hasKids", kind: "aside" })).status).toBe(404);
  });

  test("a queue in a pond closed since is offered nothing, and relaxes nothing (ADR-060 §1)", async ({
    ctx,
  }) => {
    const { a } = await pondWith(ctx, [{ fields: {}, count: 2 }]);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    expect((await offers(app, headers)).offers).not.toEqual([]);

    await withMatchingConfig(ctx.client, { matching_open: false });

    expect(await offers(app, headers)).toEqual({ short: false, offers: [], relaxed: [] });
    expect((await relax(app, headers, ASIDE)).status).toBe(404);
  });

  test("a like on a card two relaxations let in reaches its person", async ({ ctx }) => {
    const { a, of } = await pondWith(ctx, [{ fields: { hasKids: "no" }, count: 1 }]);
    const [b] = of[0] ?? [];
    if (!b) throw new Error("people not written");
    await dealBreaker(ctx.client, a, "hasKids", ["yes_with_me"], false);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    expect(await added(await relax(app, headers, UNANSWERED))).toEqual([]);
    const [card] = await added(await relax(app, headers, { field: "hasKids", kind: "aside" }));
    if (!card) throw new Error("nothing added");
    expect((await decide(app, headers, card.position, "like")).status).toBe(200);

    await opens(ctx.client, b, NEXT_NOON);

    expect(await queueDayOf(ctx.client, b, NEXT_DAY)).toEqual([
      { candidate_id: a, reason: "liked_you", relaxed_field: null },
    ]);
  });

  test("somebody whose like waits on the person never comes in by a relaxation", async ({
    ctx,
  }) => {
    const { a, of } = await pondWith(ctx, [{ fields: {}, count: 2 }]);
    const [liker, other] = of[0] ?? [];
    if (!liker || !other) throw new Error("people not written");
    // The liker's like of yesterday waits on A, whose smoking deal-breaker keeps the liker away.
    await shownBefore(ctx.client, liker, a, 1, "like");
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    expect(await queueDayOf(ctx.client, a)).toEqual([]);

    await added(await relax(app, headers, UNANSWERED));

    expect((await queueDayOf(ctx.client, a)).map((e) => e.candidate_id)).toEqual([other]);
  });

  test("a relaxation adds nobody within their clock, and new people before those seen", async ({
    ctx,
  }) => {
    const { a, of } = await pondWith(ctx, [{ fields: {}, count: 4 }]);
    const [passed, liked, skipped, fresh] = of[0] ?? [];
    if (!passed || !liked || !skipped || !fresh) throw new Error("people not written");
    await shownBefore(ctx.client, a, passed, 2, "pass");
    await shownBefore(ctx.client, a, liked, 3, "like");
    await shownBefore(ctx.client, a, skipped, 3, "skip");
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);

    await added(await relax(app, headers, UNANSWERED));

    expect((await queueDayOf(ctx.client, a)).map((e) => e.candidate_id)).toEqual([fresh, skipped]);
  });

  test("A relaxation never lets in somebody whose own filters exclude the person", async ({
    ctx,
  }) => {
    const { a, of } = await pondWith(ctx, [
      { fields: { hasKids: "no" }, count: 1 },
      { fields: {}, count: 1 },
    ]);
    const [b] = of[0] ?? [];
    const [c] = of[1] ?? [];
    if (!b || !c) throw new Error("people not written");
    // B did not answer smoking, and has a kids deal-breaker of his own that A's answer fails.
    await dealBreaker(ctx.client, b, "hasKids", ["no"], false);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);

    await added(await relax(app, headers, ASIDE));

    expect((await queueDayOf(ctx.client, a)).map((e) => e.candidate_id)).toEqual([c]);
  });

  test("A like on a relaxed card reaches its person", async ({ ctx }) => {
    const { a, of } = await pondWith(ctx, [{ fields: {}, count: 1 }]);
    const [b] = of[0] ?? [];
    if (!b) throw new Error("people not written");
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    const [card] = await added(await relax(app, headers, UNANSWERED));
    if (!card) throw new Error("nothing added");
    expect((await decide(app, headers, card.position, "like")).status).toBe(200);
    // Without the like's waiver, A's stored deal-breaker keeps B away from A.
    await opens(ctx.client, b);
    expect((await queueDayOf(ctx.client, b)).map((e) => e.candidate_id)).toEqual([]);

    await opens(ctx.client, b, NEXT_NOON);

    expect(await queueDayOf(ctx.client, b, NEXT_DAY)).toEqual([
      { candidate_id: a, reason: "liked_you", relaxed_field: null },
    ]);
  });

  test("A like on a relaxed card goes through while the day's relaxation stands", async ({
    ctx,
  }) => {
    const { a, of } = await pondWith(ctx, [{ fields: {}, count: 2 }]);
    const [b] = of[0] ?? [];
    if (!b) throw new Error("people not written");
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    const [card] = await added(await relax(app, headers, UNANSWERED));
    if (!card) throw new Error("nothing added");

    expect((await decide(app, headers, card.position, "like")).status).toBe(200);

    expect((await offers(app, headers)).relaxed).toEqual([UNANSWERED]);
  });

  test("a card that needs a relaxation is gone with it, and its place answers not_found", async ({
    ctx,
  }) => {
    const { a } = await pondWith(ctx, [{ fields: {}, count: 1 }]);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    const [card] = await added(await relax(app, headers, UNANSWERED));
    if (!card) throw new Error("nothing added");
    expect((await undo(app, headers, "smoking")).status).toBe(200);

    const refused = await decide(app, headers, card.position, "like");

    expect(refused.status).toBe(404);
    expect(await codeOf(refused)).toBe("not_found");
  });

  test("The same deal-breaker is relaxed once a day", async ({ ctx }) => {
    const { a } = await pondWith(ctx, [{ fields: {}, count: 4 }]);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    expect(await added(await relax(app, headers, UNANSWERED))).toHaveLength(4);
    const before = await queueDayOf(ctx.client, a);

    const again = await relax(app, headers, ASIDE);

    expect(again.status).toBe(409);
    expect(await codeOf(again)).toBe("already_relaxed");
    expect(await queueDayOf(ctx.client, a)).toEqual(before);
  });

  test("A card says which of the person's deal-breakers its person did not answer", async ({
    ctx,
  }) => {
    const { a, of } = await pondWith(
      ctx,
      [
        { fields: {}, count: 1 },
        { fields: { smoking: "never" }, count: 1 },
      ],
      true,
    );
    const [b] = of[0] ?? [];
    const [c] = of[1] ?? [];
    if (!b || !c) throw new Error("people not written");
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);

    const { entries } = await readToday(app, headers);

    const byPerson = new Map(entries?.map((entry) => [entry.card.accountId, entry]));
    expect(byPerson.get(b)?.notAnswered).toEqual(["smoking"]);
    expect(byPerson.get(c)?.notAnswered).toEqual([]);
    expect(byPerson.get(b)?.relaxedField).toBeUndefined();
  });

  test("A hidden answer reads on a card as one not given", async ({ ctx }) => {
    const { a, of } = await pondWith(
      ctx,
      [
        { fields: {}, count: 1 },
        { fields: { smoking: "never" }, count: 1 },
      ],
      true,
    );
    const [b] = of[0] ?? [];
    const [c] = of[1] ?? [];
    if (!b || !c) throw new Error("people not written");
    await hidden(ctx.client, [c], "smoking");
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);

    const { entries } = await readToday(app, headers);

    const byPerson = new Map(entries?.map((entry) => [entry.card.accountId, entry]));
    expect(byPerson.get(b)?.card.fields.smoking).toBeUndefined();
    expect(byPerson.get(c)?.card.fields.smoking).toBeUndefined();
    expect(byPerson.get(b)?.notAnswered).toEqual(["smoking"]);
    expect(byPerson.get(c)?.notAnswered).toEqual(["smoking"]);
  });

  test("Prefer not to say reads on a card as an answer not given", async ({ ctx }) => {
    const { a, of } = await pondWith(
      ctx,
      [
        { fields: {}, count: 1 },
        { fields: { smoking: "prefer_not_to_say" }, count: 1 },
      ],
      true,
    );
    const [b] = of[0] ?? [];
    const [c] = of[1] ?? [];
    if (!b || !c) throw new Error("people not written");
    await opens(ctx.client, a);
    const { headers } = await signInAs(ctx.client, a);

    const { entries } = await readToday(await appAt(ctx.client), headers);

    const byPerson = new Map(entries?.map((entry) => [entry.card.accountId, entry]));
    for (const person of [b, c]) {
      expect(byPerson.get(person)?.notAnswered).toEqual(["smoking"]);
    }
    expect(byPerson.get(b)?.card.fields).not.toHaveProperty("smoking");
    expect(byPerson.get(c)?.card.fields.smoking).toBe("prefer_not_to_say");
  });

  test("No card says that the views on drug use were not answered", async ({ ctx }) => {
    const [a] = await people(ctx.client, 1, {
      ...HER,
      fields: { ...HER.fields, drugsAttitude: "not_ok" },
    });
    const [b] = await people(ctx.client, 1, men({}));
    const [c] = await people(ctx.client, 1, men({ drugsAttitude: "not_ok" }));
    if (!a || !b || !c) throw new Error("people not written");
    await dealBreaker(ctx.client, a, "drugsAttitude", ["not_ok"], true);
    // One on a field that cards do carry, so that a queue naming nothing at all does not pass.
    await dealBreaker(ctx.client, a, "smoking", ["never"], true);
    await openMatchingHere(ctx.client);
    await opens(ctx.client, a);
    const { headers } = await signInAs(ctx.client, a);

    const { entries } = await readToday(await appAt(ctx.client), headers);

    expect(new Set(entries?.map((entry) => entry.card.accountId))).toEqual(new Set([b, c]));
    expect(entries?.map((entry) => entry.notAnswered)).toEqual([["smoking"], ["smoking"]]);
    // Nor what the other answered.
    expect(JSON.stringify(entries)).not.toMatch(/drugsAttitude|not_ok/);
  });

  test("the relaxation for those who did not answer lets in who preferred not to say (#958)", async ({
    ctx,
  }) => {
    const { a, of } = await pondWith(ctx, [
      { fields: { smoking: "prefer_not_to_say" }, count: 1 },
      { fields: { smoking: "regularly" }, count: 1 },
    ]);
    const [silent] = of[0] ?? [];
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    expect((await readToday(app, headers)).entries).toEqual([]);

    const page = await added(await relax(app, headers, UNANSWERED));

    expect(page.map((entry) => [entry.card.accountId, entry.notAnswered])).toEqual([
      [silent, ["smoking"]],
    ]);
  });

  test("A card names no deal-breaker that waits for the person's own answer", async ({ ctx }) => {
    const { a, of } = await pondWith(ctx, [{ fields: {}, count: 1 }], true);
    const [b] = of[0] ?? [];
    if (!b) throw new Error("people not written");
    // A has not answered wantsKids herself, so this one waits: it filters nobody and says nothing.
    await dealBreaker(ctx.client, a, "wantsKids", ["want"], true);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);

    const { entries } = await readToday(app, headers);

    expect(entries?.map((entry) => [entry.card.accountId, entry.notAnswered])).toEqual([
      [b, ["smoking"]],
    ]);
  });
});

describe("the inbox stop and the short pool (ADR-062 §4)", () => {
  /** matching_config inbox_stop, the maintainer's of 01/11/2026. */
  const STOP = 30;

  /** A woman's likes of `liked` until their inbox is at the stop. */
  async function pileOn(ctx: TestContext, liked: string) {
    const likers = await people(ctx.client, STOP, HER);
    for (const liker of likers) await shownBefore(ctx.client, liker, liked, 1, "like");
  }

  test("The stop holds a person out of what a relaxation lets in", async ({ ctx }) => {
    const { a, of } = await pondWith(ctx, [{ fields: {}, count: QUEUE_PAGE + 3 }]);
    const [held, ...others] = of[0] ?? [];
    if (!held) throw new Error("people not written");
    await pileOn(ctx, held);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);

    const page = await added(await relax(app, headers, UNANSWERED));

    expect(page).toHaveLength(QUEUE_PAGE);
    await passAll(app, headers, page);
    await passAll(app, headers, (await readToday(app, headers)).entries);
    expect((await readToday(app, headers)).entries).toEqual([]);
    const log = (await queueDayOf(ctx.client, a)).map((e) => e.candidate_id);
    expect(new Set(log)).toEqual(new Set(others));
  });

  test("somebody held is no new person left: the queue is short, and offers", async ({ ctx }) => {
    const { a, of } = await pondWith(ctx, [
      { fields: { smoking: "never" }, count: 1 },
      { fields: {}, count: 1 },
    ]);
    const [held] = of[0] ?? [];
    if (!held) throw new Error("people not written");
    await pileOn(ctx, held);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);

    expect(await offers(app, headers)).toEqual({
      short: true,
      offers: [
        { ...UNANSWERED, more: 0 },
        { ...ASIDE, more: 0 },
      ],
      relaxed: [],
    });
  });

  test("a relaxation that would let in nobody but somebody held is not offered", async ({
    ctx,
  }) => {
    const { a, of } = await pondWith(ctx, [{ fields: {}, count: 1 }]);
    const [held] = of[0] ?? [];
    if (!held) throw new Error("people not written");
    await pileOn(ctx, held);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);

    expect(await offers(app, headers)).toEqual({ short: true, offers: [], relaxed: [] });
  });
});

describe("A hidden answer counts under a deal-breaker as a shown one does", () => {
  test.for([
    ["with", true],
    ["without", false],
  ] as const)("%s people who did not answer", async ([, includeUnknown], { ctx }) => {
    const { a, of } = await pondWith(
      ctx,
      [
        { fields: { smoking: "regularly" }, count: 1 },
        { fields: { smoking: "never" }, count: 1 },
      ],
      includeUnknown,
    );
    const [b] = of[0] ?? [];
    const [c] = of[1] ?? [];
    await hidden(ctx.client, [b, c], "smoking");

    await opens(ctx.client, a);

    expect((await queueDayOf(ctx.client, a)).map((e) => e.candidate_id)).toEqual([c]);
  });
});

describe("a person's hidden party (#958)", () => {
  test("A hidden party counts under a deal-breaker as a shown one does", async ({ ctx }) => {
    const [a] = await people(ctx.client, 1, { ...HER, fields: { politics: ["vihr"] } });
    const [b] = await people(ctx.client, 1, men({ politics: ["vihr"] }));
    const [c] = await people(ctx.client, 1, men({ politics: ["vas"] }));
    if (!a || !b || !c) throw new Error("people not written");
    await dealBreaker(ctx.client, a, "politics", ["vihr"], false);
    await hidden(ctx.client, [b, c], "politics");
    await openMatchingHere(ctx.client);
    await opens(ctx.client, a);
    const { headers } = await signInAs(ctx.client, a);

    const { entries } = await readToday(await appAt(ctx.client), headers);

    expect(entries?.map((entry) => entry.card.accountId)).toEqual([b]);
    expect(entries?.[0]?.card.fields).not.toHaveProperty("politics");
  });
});

describe("a person's own hidden answer", () => {
  test("Hiding one's own answer leaves a deal-breaker on it in force", async ({ ctx }) => {
    const { a, of } = await pondWith(ctx, [
      { fields: { smoking: "regularly" }, count: 1 },
      { fields: { smoking: "never" }, count: 1 },
    ]);
    const [c] = of[1] ?? [];
    await hidden(ctx.client, [a], "smoking");

    await opens(ctx.client, a);

    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    const stored = await app.request("/preferences/deal-breakers", { headers });
    expect(DealBreakersResponse.parse(await stored.json()).dealBreakers).toMatchObject([
      { field: "smoking", paused: false },
    ]);
    expect((await queueDayOf(ctx.client, a)).map((e) => e.candidate_id)).toEqual([c]);
  });
});

describe("a deal-breaker on height through the night (#508)", () => {
  /**
   * "A", a woman of 170 cm who asks for somebody taller and lets through who did
   * not answer, and the men of the pond: one taller, one as tall, and one who
   * never told his height, whom nobody meets, since a card needs one (the
   * maintainer, 28/12/2026).
   */
  async function taller(ctx: TestContext) {
    const [a] = await people(ctx.client, 1, { ...HER, fields: { height: 170 } });
    if (!a) throw new Error("A not written");
    await dealBreaker(ctx.client, a, "height", ["taller"], true);
    const [tall] = await people(ctx.client, 1, men({ height: 171 }));
    const [same] = await people(ctx.client, 1, men({ height: 170 }));
    const [untold] = await people(ctx.client, 1, men({ height: undefined }));
    if (!tall || !same || !untold) throw new Error("people not written");
    await openMatchingHere(ctx.client);
    return { a, tall, same };
  }

  test("holds in the queue both ways, and somebody without a height is on no card", async ({
    ctx,
  }) => {
    const { a, tall, same } = await taller(ctx);
    for (const id of [a, same, tall]) await opens(ctx.client, id);

    const hers = (await queueDayOf(ctx.client, a)).map((e) => e.candidate_id);
    expect(hers).toEqual([tall]);
    // Both ways: she is the one woman of the pond, and her filter keeps her off his queue.
    expect((await queueDayOf(ctx.client, same)).map((e) => e.candidate_id)).toEqual([]);
    expect((await queueDayOf(ctx.client, tall)).map((e) => e.candidate_id)).toEqual([a]);

    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    const { entries } = await readToday(app, headers);
    expect(entries?.map((entry) => entry.notAnswered)).toEqual([[]]);
  });

  test("a height once hidden from the card is compared, and said on it all the same (#515, #960)", async ({
    ctx,
  }) => {
    const { a, tall, same } = await taller(ctx);
    await hidden(ctx.client, [tall, same], "height");
    await opens(ctx.client, a);

    const hers = (await queueDayOf(ctx.client, a)).map((e) => e.candidate_id);
    expect(hers).toEqual([tall]);

    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    const { entries } = await readToday(app, headers);
    // The height is always on the card (the maintainer, 31/12/2026), whatever an older app stored.
    expect(entries?.map((entry) => entry.notAnswered)).toEqual([[]]);
    expect(entries?.map((entry) => entry.card?.fields.height)).toEqual([expect.any(Number)]);
  });

  test("a short queue offers to set it aside for the day", async ({ ctx }) => {
    const { a, same } = await taller(ctx);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);

    const aside = { field: "height", kind: "aside" } as const;
    const { offers: offered } = await offers(app, headers);
    expect(offered.map(({ field, kind }) => ({ field, kind }))).toEqual([aside]);
    await added(await relax(app, headers, aside));
    const relaxed = (await queueDayOf(ctx.client, a)).find((e) => e.candidate_id === same);
    expect(relaxed).toMatchObject({ reason: "relaxed", relaxed_field: "height" });
  });
});

describe("a deal-breaker on distance through the night (#514, ADR-061 §7)", () => {
  const SET_ASIDE = { field: "distance", kind: "aside" } as const;

  /** "A" in Kallio who accepts nearby, and men at these homes; everybody's matching open. */
  async function nearbyOnly(ctx: TestContext, homes: readonly string[]) {
    const [a] = await people(ctx.client, 1, HER);
    if (!a) throw new Error("A not written");
    await dealBreaker(ctx.client, a, "distance", ["nearby"], true);
    const men: string[] = [];
    for (const home of homes) {
      const [man] = await people(ctx.client, 1, { ...MEN, home });
      if (!man) throw new Error("a man not written");
      men.push(man);
    }
    await openMatchingHere(ctx.client);
    return { a, men };
  }

  test("A short queue offers a distance deal-breaker set aside, never for those who did not answer", async ({
    ctx,
  }) => {
    const { a } = await nearbyOnly(
      ctx,
      Array.from({ length: 12 }, () => HOMES.close),
    );
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);

    expect(await offers(app, headers)).toEqual({
      short: true,
      offers: [{ ...SET_ASIDE, more: 10 }],
      relaxed: [],
    });
    const refused = await relax(app, headers, { field: "distance", kind: "unanswered" });
    expect(refused.status).toBe(404);
    expect(await codeOf(refused)).toBe("not_found");
    expect(await queueDayOf(ctx.client, a)).toEqual([]);
    const { rows } = await ctx.client.query("SELECT 1 FROM queue_relaxation");
    expect(rows).toEqual([]);
  });

  test("A distance deal-breaker set aside lets in people beyond it, never against their own filters", async ({
    ctx,
  }) => {
    const { a, men } = await nearbyOnly(ctx, [HOMES.close, HOMES.around]);
    const [b, c] = men;
    if (!b || !c) throw new Error("people not written");
    await dealBreaker(ctx.client, b, "distance", ["nearby"], true);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);

    const cards = await added(await relax(app, headers, SET_ASIDE));

    expect(cards.map((card) => [card.card.accountId, card.distance, card.relaxedField])).toEqual([
      [c, "around", "distance"],
    ]);
    expect(await queueDayOf(ctx.client, a)).toEqual([
      { candidate_id: c, reason: "relaxed", relaxed_field: "distance" },
    ]);
  });

  test("A move closes nothing: the offers read the pool as it stands", async ({ ctx }) => {
    // The offer is on smoking, and the one man it would let in lives in Kallio.
    const { a } = await pondWith(ctx, [{ fields: {}, count: 1 }]);
    await dealBreaker(ctx.client, a, "distance", ["nearby", "close", "around"], true);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    const open = await offers(app, headers);
    expect(open.offers.map((offer) => offer.field)).toEqual(["smoking", "smoking"]);

    expect((await putHome(app, headers, { postalCode: HOMES.far })).status).toBe(200);

    // From Rovaniemi he is past her distance as well: smoking alone lets nobody in.
    expect(await offers(app, headers)).toEqual({ short: true, offers: [], relaxed: [] });
    expect(await added(await relax(app, headers, UNANSWERED))).toEqual([]);
    expect((await undo(app, headers, "smoking")).status).toBe(200);

    expect((await putHome(app, headers, { postalCode: HOME })).status).toBe(200);

    expect(await offers(app, headers)).toEqual(open);
    expect(await added(await relax(app, headers, UNANSWERED))).toHaveLength(1);
  });

  test("set aside, it is undone as any other, and tomorrow's queue filters again", async ({
    ctx,
  }) => {
    const { a, men } = await nearbyOnly(ctx, [HOMES.close]);
    const [b] = men;
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    await added(await relax(app, headers, SET_ASIDE));
    expect((await queueDayOf(ctx.client, a)).map((e) => e.candidate_id)).toEqual([b]);

    const undone = await undo(app, headers, "distance");
    expect(RelaxationUndone.parse(await undone.json()).removed).toEqual([1]);
    expect(await queueDayOf(ctx.client, a)).toEqual([]);

    await opens(ctx.client, a, NEXT_NOON);
    expect(await queueDayOf(ctx.client, a, NEXT_DAY)).toEqual([]);
  });

  test("a like on a card a distance set aside let in reaches its person", async ({ ctx }) => {
    const { a, men } = await nearbyOnly(ctx, [HOMES.close]);
    const [b] = men;
    if (!b) throw new Error("people not written");
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    const [card] = await added(await relax(app, headers, SET_ASIDE));
    if (!card) throw new Error("nothing added");
    expect((await decide(app, headers, card.position, "like")).status).toBe(200);

    await opens(ctx.client, b, NEXT_NOON);

    expect(await queueDayOf(ctx.client, b, NEXT_DAY)).toEqual([
      { candidate_id: a, reason: "liked_you", relaxed_field: null },
    ]);
  });

  test("A card never says that its person did not answer a distance", async ({ ctx }) => {
    const { a, men } = await nearbyOnly(ctx, [HOMES.nearby]);
    const [b] = men;
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);

    const { entries } = await readToday(app, headers);

    expect(entries?.map((entry) => entry.card.accountId)).toEqual([b]);
    expect(entries?.[0]?.notAnswered).toEqual([]);
  });

  test("Every entry is written with its band, whichever way it came into the queue", async ({
    ctx,
  }) => {
    const [a] = await people(ctx.client, 1, HER);
    if (!a) throw new Error("A not written");
    await dealBreaker(ctx.client, a, "smoking", ["never"], true);
    const man = async (home: string, fields: ProfileFields = {}) => {
      const [id] = await people(ctx.client, 1, { ...men(fields), home });
      if (!id) throw new Error("a man not written");
      return id;
    };
    const fresh = await man(HOMES.close);
    const waited = await man(HOMES.far);
    const seen = await man(HOMES.nearby);
    const relaxedIn = await man(HOMES.around, { smoking: "regularly" });
    await openMatchingHere(ctx.client);
    await shownBefore(ctx.client, waited, a, 1, "like");
    await shownBefore(ctx.client, a, seen, 45, null);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    await added(await relax(app, headers, ASIDE));

    const { entries } = await readToday(app, headers);

    expect(entries?.map((e) => [e.card.accountId, e.reason, e.distance])).toEqual([
      [waited, "liked_you", "far"],
      [fresh, "matches_filters", "close"],
      [seen, "seen_before", "nearby"],
      [relaxedIn, "relaxed", "around"],
    ]);

    // Measured when each was written: a relaxation's from the home of that moment.
    const later = await signInAs(ctx.client, relaxedIn);
    const moved = await app.request("/account/home", {
      method: "PUT",
      headers: jsonHeaders(later.headers),
      body: JSON.stringify({ postalCode: "96100" }),
    });
    expect(moved.status).toBe(200);
    const again = await readToday(app, headers);
    expect(again.entries?.map((e) => e.distance)).toEqual(["far", "close", "nearby", "around"]);
  });
});

describe("the routes' edges", () => {
  test("the relaxation routes need a session", async ({ ctx }) => {
    const app = await appAt(ctx.client);
    for (const [method, path] of [
      ["GET", `/queue/${DAY}/relaxations`],
      ["POST", `/queue/${DAY}/relaxations`],
      ["DELETE", `/queue/${DAY}/relaxations/smoking`],
    ] as const) {
      const response = await app.request(path, {
        method,
        headers: { "content-type": "application/json" },
        ...(method === "POST" ? { body: JSON.stringify(UNANSWERED) } : {}),
      });
      expect(response.status, `${method} ${path}`).toBe(401);
    }
  });

  test.for([
    ["a field that is no deal-breaker field", { field: "intent", kind: "aside" }],
    ["a kind off the list", { field: "smoking", kind: "widen" }],
    ["words beside the relaxation", { ...UNANSWERED, note: "please" }],
    ["no kind", { field: "smoking" }],
  ] as const)(
    "a relaxation with %s is refused before anything is read",
    async ([, body], { ctx }) => {
      const { a } = await pondWith(ctx, [{ fields: {}, count: 1 }]);
      await opens(ctx.client, a);
      const app = await appAt(ctx.client);
      const { headers } = await signInAs(ctx.client, a);

      const response = await relax(app, headers, body);

      expect(response.status).toBe(400);
      expect((await ctx.client.query("SELECT 1 FROM queue_relaxation")).rows).toEqual([]);
    },
  );

  test("a day that has ended answers day_ended, and one not begun is not found", async ({
    ctx,
  }) => {
    const { a } = await pondWith(ctx, [{ fields: {}, count: 1 }]);
    await opens(ctx.client, a);
    const later = await appAt(ctx.client, new Date("2026-10-21T09:00:00.000Z"));
    const { headers } = await signInAs(ctx.client, a);

    for (const response of [
      await later.request(`/queue/${DAY}/relaxations`, { headers }),
      await relax(later, headers, UNANSWERED),
      await undo(later, headers, "smoking"),
    ]) {
      expect(response.status).toBe(409);
      expect(await codeOf(response)).toBe("day_ended");
    }
    const app = await appAt(ctx.client);
    expect((await app.request(`/queue/${NEXT_DAY}/relaxations`, { headers })).status).toBe(404);
  });

  test("with no queue today, nothing is offered, relaxed or undone", async ({ ctx }) => {
    const [a] = await people(ctx.client, 1, HER);
    if (!a) throw new Error("A not written");
    await dealBreaker(ctx.client, a, "smoking", ["never"], false);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);

    expect((await app.request(`/queue/${DAY}/relaxations`, { headers })).status).toBe(404);
    expect((await relax(app, headers, UNANSWERED)).status).toBe(404);
    expect((await undo(app, headers, "smoking")).status).toBe(404);
  });

  test.for([
    ["a field that is no deal-breaker of the person's", "languages", "aside", false, true],
    ["a paused deal-breaker", "smoking", "aside", false, false],
    ["unanswered where those people are let through already", "smoking", "unanswered", true, true],
  ] as const)(
    "%s is no relaxation to offer, and nothing is written",
    async ([, field, kind, includeUnknown, answered], { ctx }) => {
      const [a] = await people(ctx.client, 1, {
        ...HER,
        fields: answered ? HER.fields : { hasKids: "yes_with_me" },
      });
      await people(ctx.client, 2, men({}));
      if (!a) throw new Error("A not written");
      await dealBreaker(ctx.client, a, "smoking", ["never"], includeUnknown);
      await openMatchingHere(ctx.client);
      await opens(ctx.client, a);
      const app = await appAt(ctx.client);
      const { headers } = await signInAs(ctx.client, a);
      const before = await queueDayOf(ctx.client, a);

      const response = await relax(app, headers, { field, kind });

      expect(response.status).toBe(404);
      expect(await codeOf(response)).toBe("not_found");
      expect(await queueDayOf(ctx.client, a)).toEqual(before);
      expect((await ctx.client.query("SELECT 1 FROM queue_relaxation")).rows).toEqual([]);
    },
  );

  test("a queue that is not short offers nothing, and a relaxation that finds nobody adds no card", async ({
    ctx,
  }) => {
    const { a } = await pondWith(ctx, [{ fields: { smoking: "never" }, count: QUEUE_PAGE + 1 }]);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);

    expect(await offers(app, headers)).toEqual({ short: false, offers: [], relaxed: [] });
    // Tapped all the same, it is recorded, adds nobody, and can be undone.
    expect(await added(await relax(app, headers, UNANSWERED))).toEqual([]);
    expect((await offers(app, headers)).relaxed).toEqual([UNANSWERED]);
    const undone = await undo(app, headers, "smoking");
    expect(RelaxationUndone.parse(await undone.json())).toEqual({ removed: [] });
  });

  test("offers neither a deal-breaker relaxed today nor a paused one, and keeps offering the others", async ({
    ctx,
  }) => {
    const { a } = await pondWith(ctx, [
      { fields: { hasKids: "no" }, count: 12 },
      { fields: {}, count: 12 },
    ]);
    // A second deal-breaker A answered, and a third on languages, which A did not: paused.
    await dealBreaker(ctx.client, a, "hasKids", ["yes_with_me"], false);
    await dealBreaker(ctx.client, a, "languages", ["fi"], false);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    await added(await relax(app, headers, UNANSWERED));

    const { short, offers: left, relaxed } = await offers(app, headers);

    expect(short).toBe(true);
    expect(relaxed).toEqual([UNANSWERED]);
    expect(left.map((offer) => [offer.field, offer.kind])).toEqual([
      ["hasKids", "unanswered"],
      ["hasKids", "aside"],
    ]);
  });

  test("a relaxation past a ceiling set in the panel is kept, its cards in the queue, and says so with the wait", async ({
    ctx,
  }) => {
    const { a } = await pondWith(ctx, [{ fields: {}, count: 2 }]);
    await opens(ctx.client, a);
    await withMatchingConfig(ctx.client, { exposure_cards_per_day: 1 });
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);

    const response = await relax(app, headers, UNANSWERED);

    expect(response.status).toBe(429);
    expect(await codeOf(response)).toBe("card_budget_exceeded");
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await queueDayOf(ctx.client, a)).map((e) => e.reason)).toEqual(["relaxed", "relaxed"]);
  });

  test("the routes take the clock of the day when the app is given none", async ({ ctx }) => {
    const { a } = await pondWith(ctx, [{ fields: {}, count: 1 }]);
    await opens(ctx.client, a);
    const { headers } = await signInAs(ctx.client, a);
    // The harness's app passes no now, so the routes read the clock: frozen at noon of the queue's day.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOON);
    try {
      const response = await ctx.app.request(`/queue/${DAY}/relaxations`, { headers });
      expect(response.status).toBe(200);
      expect(RelaxationsResponse.parse(await response.json()).short).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test.for([
    ["GET", "/queue/2026-02-30/relaxations"],
    ["GET", "/queue/today/relaxations"],
    ["POST", "/queue/today/relaxations"],
    ["DELETE", `/queue/${DAY}/relaxations/intent`],
    ["DELETE", "/queue/today/relaxations/smoking"],
  ] as const)("%s %s is refused before anything is read", async ([method, path], { ctx }) => {
    const { a } = await pondWith(ctx, [{ fields: {}, count: 1 }]);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);

    const response = await app.request(path, {
      method,
      headers: jsonHeaders(headers),
      ...(method === "POST" ? { body: JSON.stringify(UNANSWERED) } : {}),
    });

    expect(response.status).toBe(400);
    expect(await codeOf(response)).toBe("validation_failed");
    expect((await ctx.client.query("SELECT 1 FROM queue_relaxation")).rows).toEqual([]);
  });

  test("a paused person's queue offers nothing, and nothing in it can be relaxed", async ({
    ctx,
  }) => {
    const { a } = await pondWith(ctx, [{ fields: {}, count: 2 }]);
    await opens(ctx.client, a);
    await ctx.client.query("UPDATE account SET state = 'paused' WHERE id = $1", [a]);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);

    expect(await offers(app, headers)).toEqual({ short: false, offers: [], relaxed: [] });
    expect((await relax(app, headers, UNANSWERED)).status).toBe(404);
    expect((await ctx.client.query("SELECT 1 FROM queue_relaxation")).rows).toEqual([]);
  });

  test("undoing what was not relaxed today is not found", async ({ ctx }) => {
    const { a } = await pondWith(ctx, [{ fields: {}, count: 1 }]);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);

    const response = await undo(app, headers, "smoking");

    expect(response.status).toBe(404);
    expect(await codeOf(response)).toBe("not_found");
  });

  test("a person's relaxation changes only their own queue", async ({ ctx }) => {
    const { a, of } = await pondWith(ctx, [{ fields: {}, count: 3 }]);
    const [other] = await people(ctx.client, 1, HER);
    if (!other) throw new Error("other not written");
    await dealBreaker(ctx.client, other, "smoking", ["never"], false);
    await openMatchingHere(ctx.client);
    await opens(ctx.client, a);
    await opens(ctx.client, other);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    const theirs = await queueDayOf(ctx.client, other);

    expect(await added(await relax(app, headers, UNANSWERED))).toHaveLength(of[0]?.length ?? 0);

    expect(await queueDayOf(ctx.client, other)).toEqual(theirs);
    const otherHeaders = (await signInAs(ctx.client, other)).headers;
    expect((await offers(app, otherHeaders)).relaxed).toEqual([]);
    expect((await undo(app, otherHeaders, "smoking")).status).toBe(404);
  });

  test("the person's export names the field a relaxed card came in by", async ({ ctx }) => {
    const { a } = await pondWith(ctx, [{ fields: {}, count: 1 }]);
    await opens(ctx.client, a);
    const app = await appAt(ctx.client);
    const { headers } = await signInAs(ctx.client, a);
    await added(await relax(app, headers, UNANSWERED));

    const { document } = await exportAccount(
      { ...(await deps(ctx.client, NOON)), version: "0.0.0-test" },
      a,
      englishT,
    );

    expect(
      document.queue.items[0]?.entries.map((e) => [
        e.reason,
        e.relaxedField,
        e.relaxedFieldInWords,
        e.distance,
        e.distanceInWords,
      ]),
    ).toEqual([["relaxed", "smoking", "Smoking", "nearby", "Nearby"]]);
    expect(document.queue.items[0]?.relaxations).toEqual([
      {
        field: "smoking",
        fieldInWords: "Smoking",
        kind: "unanswered",
        kindInWords: "For one day, included people who skipped this question",
        at: NOON.toISOString(),
      },
    ]);
  });

  // The two that ask less than the question on the profile does (#958).
  test.for([
    ["nicotine", "Vaping"],
    ["politics", "Parties"],
  ] as const)(
    "the person's export calls a deal-breaker on %s what its own screen calls it",
    async ([field, words], { ctx }) => {
      const { a } = await pondWith(ctx, [{ fields: {}, count: 1 }]);
      await opens(ctx.client, a);
      const app = await appAt(ctx.client);
      const { headers } = await signInAs(ctx.client, a);
      await added(await relax(app, headers, UNANSWERED));
      await ctx.client.query("UPDATE queue_relaxation SET field = $1", [field]);
      await ctx.client.query(
        "UPDATE queue_entry SET relaxed_field = $1, relaxed_with = ARRAY[$1]",
        [field],
      );

      const { document } = await exportAccount(
        { ...(await deps(ctx.client, NOON)), version: "0.0.0-test" },
        a,
        englishT,
      );

      const [day] = document.queue.items;
      expect(day?.entries.map((entry) => entry.relaxedFieldInWords)).toEqual([words]);
      expect(day?.relaxations.map((relaxation) => relaxation.fieldInWords)).toEqual([words]);
    },
  );
});
