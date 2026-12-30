import type { Queryable } from "@kuutti/db";
import { vi } from "vitest";
import { MailFailed, type MailMessage } from "../lib/mail.ts";
import { addressHash, suppressHash } from "../lib/mail-suppression.ts";
import { type Staff, signedInAccount, staffSession, withMatchingConfig } from "../test/account.ts";
import type { LogLine } from "../test/harness.ts";
import { captureLogger, describe, expect, test } from "../test/harness.ts";
import { accountOf, reportIn, signedInPeople } from "../test/reports.ts";
import { voiceIn } from "../test/voice.ts";
import { mailStaff, type StaffMailDeps, watchStaffMail } from "./staff-mail.ts";

// The panel's mail to staff (#929, ADR-089, features/safety/staff-mail.feature):
// what each mail says, to whom, when, and once. The clock is the test's, the
// mailer keeps what it is handed, and the rows are written as the queues hold
// them.

const PANEL = "https://admin.example.test";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Eight in the morning in Finland, one Friday in October: 05:00 UTC in summer time. */
const EIGHT = new Date("2026-10-16T05:00:00.000Z");
const ago = (ms: number, from: Date = EIGHT) => new Date(from.getTime() - ms);
const later = (ms: number, from: Date = EIGHT) => new Date(from.getTime() + ms);

/** A member of staff whose mail goes to `<name>@example.test`, given a month ago unless told otherwise. */
async function withAddress(
  db: Queryable,
  name: string,
  givenAt: Date = ago(30 * DAY),
): Promise<Staff> {
  const staff = await staffSession(db);
  await db.query("INSERT INTO staff_mail (identity_id, address, given_at) VALUES ($1, $2, $3)", [
    staff.identityId,
    `${name}@example.test`,
    givenAt,
  ]);
  return staff;
}

/** The sender at a clock the test moves, with what it sent and what it logged. */
async function sender(db: Queryable, send?: (message: MailMessage) => Promise<void>) {
  const { logger, lines } = await captureLogger();
  const sent: MailMessage[] = [];
  let at = EIGHT;
  const deps: StaffMailDeps = {
    db,
    logger,
    now: () => at,
    panel: PANEL,
    mailer: {
      send: async (message) => {
        await send?.(message);
        sent.push(message);
      },
    },
  };
  return {
    deps,
    sent,
    lines: lines as () => LogLine[],
    /** The look at `when`, and the mails it sent. */
    look: async (when: Date): Promise<MailMessage[]> => {
      at = when;
      const before = sent.length;
      await mailStaff(deps);
      return sent.slice(before);
    },
  };
}

/** A photo in the moderators' queue since `at`. */
async function photoIn(db: Queryable, accountId: string, at: Date): Promise<void> {
  await db.query(
    `INSERT INTO photo (account_id, key, blurhash, width, height, state, position, created_at)
     VALUES ($1, gen_random_uuid()::text, 'LEHV6nWB2yk8pyo0adR*.7kCMdnj', 800, 1067, 'queued',
             (SELECT coalesce(max(position) + 1, 0) FROM photo WHERE account_id = $1), $2)`,
    [accountId, at],
  );
}

async function feedbackIn(db: Queryable, accountId: string, at: Date): Promise<void> {
  await db.query(
    `INSERT INTO feedback (account_id, kind, text, app_version, platform, locale, created_at)
     VALUES ($1, 'bug', 'The photos screen stays blank.', '0.22.0', 'ios', 'fi', $2)`,
    [accountId, at],
  );
}

/** A report of two people of its own, filed at `at`. */
async function reported(db: Queryable, at: Date): Promise<void> {
  const [a, b] = await signedInPeople(db, 2);
  await reportIn(db, a?.accountId as string, b?.accountId as string, at.toISOString());
}

/** An automatic rule's shadow ban nobody has looked at, placed at `at` (#105). */
async function ruledBan(db: Queryable, at: Date): Promise<void> {
  const { accountId } = await signedInAccount(db);
  await db.query(
    `INSERT INTO sanction (identity_id, account_id, kind, reason, note, rule, rule_count, rule_first_at, created_at)
     SELECT identity_id, id, 'shadow_ban', 'other', 'Applied by the automatic rule.',
            'first_messages', 20, $2, $2 FROM account WHERE id = $1`,
    [accountId, at],
  );
}

describe("the morning's mail", () => {
  test("The morning's mail says what waits, what is new and what is late", async ({ ctx }) => {
    await withAddress(ctx.client, "aino");
    const { accountId } = await signedInAccount(ctx.client);
    for (const hours of [3, 20, 24, 30, 47])
      await photoIn(ctx.client, accountId, ago(hours * HOUR));
    await reported(ctx.client, ago(26 * HOUR));
    // Told of already, so that only the summary goes.
    await ctx.client.query("UPDATE staff_mail SET reports_told_at = $1", [ago(25 * HOUR)]);
    const { look } = await sender(ctx.client);

    expect(await look(ago(MINUTE))).toEqual([]);
    expect(await look(EIGHT)).toEqual([
      {
        to: "aino@example.test",
        subject: "Kumpa moderation: 6 waiting, 3 late",
        text: [
          "1 report to decide, late: it has waited 26 hours, and we promise 24 hours",
          "5 photos to review (+2), 2 late: the oldest has waited 47 hours, and we promise 24 hours",
          "",
          PANEL,
        ].join("\n"),
      },
    ]);
    // Once a day, whatever the minute.
    expect(await look(later(MINUTE))).toEqual([]);
    expect(await look(later(15 * HOUR))).toEqual([]);
    expect(await look(later(DAY))).toHaveLength(1);
  });

  test("A morning with nothing waiting sends no mail, and nothing later that day", async ({
    ctx,
  }) => {
    await withAddress(ctx.client, "aino");
    const { accountId } = await signedInAccount(ctx.client);
    const { look } = await sender(ctx.client);
    expect(await look(EIGHT)).toEqual([]);
    await feedbackIn(ctx.client, accountId, later(HOUR));
    expect(await look(later(HOUR + MINUTE))).toEqual([]);
    expect(await look(later(DAY))).toEqual([
      {
        to: "aino@example.test",
        subject: "Kumpa moderation: 1 waiting",
        text: `1 feedback message to read (+1)\n\n${PANEL}`,
      },
    ]);
  });

  test("The morning's mail warns of what the night rejects soon", async ({ ctx }) => {
    await withAddress(ctx.client, "aino");
    const { accountId } = await signedInAccount(ctx.client);
    const speaker = await signedInAccount(ctx.client);
    // Eleven days to the millisecond is not yet within the three; one more is.
    await photoIn(ctx.client, accountId, ago(11 * DAY));
    await photoIn(ctx.client, accountId, ago(11 * DAY + 1));
    await voiceIn(ctx.client, speaker.accountId, "queued", { at: ago(12 * DAY) });
    const { look } = await sender(ctx.client);
    expect((await look(EIGHT))[0]?.text.split("\n")).toEqual([
      "2 photos to review, 2 late: the oldest has waited 11 days, and we promise 24 hours. 1 is rejected as not reviewed within 3 days unless somebody decides.",
      "1 recording to listen to, late: it has waited 12 days, and we promise 24 hours. 1 is rejected as not reviewed within 3 days unless somebody decides.",
      "",
      PANEL,
    ]);
  });

  test.for([
    ["the night rejects nothing", { photo_queue_reject_days: 0 }],
    ["the warning is off", { staff_reject_warning_days: 0 }],
  ] as const)("no warning goes when %s", async ([, values], { ctx }) => {
    await withMatchingConfig(ctx.client, values);
    await withAddress(ctx.client, "aino");
    const { accountId } = await signedInAccount(ctx.client);
    await photoIn(ctx.client, accountId, ago(40 * DAY));
    const { look } = await sender(ctx.client);
    expect((await look(EIGHT))[0]?.text).toBe(
      `1 photo to review, late: it has waited 40 days, and we promise 24 hours\n\n${PANEL}`,
    );
  });

  test("an automatic shadow ban is late by its own review's hours, not by the answer's", async ({
    ctx,
  }) => {
    await withAddress(ctx.client, "aino");
    await ruledBan(ctx.client, ago(7 * DAY));
    const { look } = await sender(ctx.client);
    expect((await look(EIGHT))[0]).toMatchObject({
      subject: "Kumpa moderation: 1 waiting",
      text: `1 automatic shadow ban to review\n\n${PANEL}`,
    });
    expect((await look(later(DAY)))[0]).toMatchObject({
      subject: "Kumpa moderation: 1 waiting, 1 late",
      text: `1 automatic shadow ban to review, late: it has waited 8 days, and it should be reviewed within 7 days\n\n${PANEL}`,
    });
  });

  test("the hour is Finland's, summer and winter, and matching_config's", async ({ ctx }) => {
    await withAddress(ctx.client, "aino");
    const { accountId } = await signedInAccount(ctx.client);
    await feedbackIn(ctx.client, accountId, ago(HOUR));
    const { look } = await sender(ctx.client);
    // The clocks went back on 25 October: eight is 06:00 UTC now.
    expect(await look(new Date("2026-10-26T05:59:59.999Z"))).toEqual([]);
    expect(await look(new Date("2026-10-26T06:00:00.000Z"))).toHaveLength(1);
    await withMatchingConfig(ctx.client, { staff_mail_hour: 11 });
    expect(await look(new Date("2026-10-27T08:59:59.999Z"))).toEqual([]);
    expect(await look(new Date("2026-10-27T09:00:00.000Z"))).toHaveLength(1);
  });

  test("a morning missed while the API was down is made up for later that day, also on a weekend", async ({
    ctx,
  }) => {
    await withAddress(ctx.client, "aino");
    const { accountId } = await signedInAccount(ctx.client);
    await feedbackIn(ctx.client, accountId, ago(HOUR));
    const { look } = await sender(ctx.client);
    // Saturday at 23:59 in Finland, and Sunday's own a minute past midnight only at eight.
    expect(await look(new Date("2026-10-17T20:59:00.000Z"))).toHaveLength(1);
    expect(await look(new Date("2026-10-17T21:01:00.000Z"))).toEqual([]);
    expect(await look(new Date("2026-10-18T05:00:00.000Z"))).toHaveLength(1);
  });

  test("an address given today has its first morning tomorrow", async ({ ctx }) => {
    // 00:30 in Finland, still yesterday in UTC.
    await withAddress(ctx.client, "aino", new Date("2026-10-15T21:30:00.000Z"));
    const { accountId } = await signedInAccount(ctx.client);
    await feedbackIn(ctx.client, accountId, ago(HOUR));
    const { look } = await sender(ctx.client);
    expect(await look(later(HOUR))).toEqual([]);
    expect(await look(later(DAY))).toHaveLength(1);
  });

  test("two copies of the API looking at once send one", async ({ ctx }) => {
    await withAddress(ctx.client, "aino");
    const { accountId } = await signedInAccount(ctx.client);
    await feedbackIn(ctx.client, accountId, ago(HOUR));
    const first = await sender(ctx.client);
    // The second has counted what waits when the first claims the day.
    let looked = false;
    const second = await sender({
      query: async (text: string, values?: unknown[]) => {
        if (!looked && text.startsWith("UPDATE staff_mail SET summary_on")) {
          looked = true;
          expect(await first.look(EIGHT)).toHaveLength(1);
        }
        return ctx.client.query(text, values);
      },
    } as Queryable);
    expect(await second.look(EIGHT)).toEqual([]);
    expect(looked).toBe(true);
  });
});

describe("the mail about a report", () => {
  test("A report is told of at once, and the next only once an hour has passed", async ({
    ctx,
  }) => {
    const noon = later(4 * HOUR);
    const staff = await withAddress(ctx.client, "aino");
    await ctx.client.query("UPDATE staff_mail SET summary_on = '2026-10-16'");
    const { look } = await sender(ctx.client);
    await reported(ctx.client, noon);
    expect(await look(later(10_000, noon))).toEqual([
      {
        to: "aino@example.test",
        subject: "Kumpa moderation: a new report",
        text: `1 report waits to be decided. We promise an answer within 24 hours.\n\n${PANEL}/reports`,
      },
    ]);
    await reported(ctx.client, later(5 * MINUTE, noon));
    await reported(ctx.client, later(59 * MINUTE, noon));
    expect(await look(later(60 * MINUTE + 9_999, noon))).toEqual([]);
    expect(await look(later(60 * MINUTE + 10_000, noon))).toMatchObject([
      {
        subject: "Kumpa moderation: 2 new reports",
        text: `3 reports wait to be decided. We promise an answer within 24 hours.\n\n${PANEL}/reports`,
      },
    ]);
    // Nobody is told twice of one.
    expect(await look(later(3 * HOUR, noon))).toEqual([]);
    expect(
      (await ctx.client.query("SELECT identity_id, reports_told_at FROM staff_mail")).rows,
    ).toEqual([{ identity_id: staff.identityId, reports_told_at: later(60 * MINUTE, noon) }]);
  });

  test("a report is told of only once it has settled, so that none slips behind the mark", async ({
    ctx,
  }) => {
    await withAddress(ctx.client, "aino");
    const { look } = await sender(ctx.client);
    const three = ago(5 * HOUR);
    await reported(ctx.client, three);
    expect(await look(later(9_999, three))).toEqual([]);
    // In the middle of the night too.
    expect(await look(later(10_000, three))).toHaveLength(1);
  });

  test("a report decided before anybody was told is not told of, and one from before the address neither", async ({
    ctx,
  }) => {
    const staff = await withAddress(ctx.client, "aino", ago(8 * HOUR));
    const [a, b] = await signedInPeople(ctx.client, 2);
    await reportIn(
      ctx.client,
      a?.accountId as string,
      b?.accountId as string,
      ago(6 * HOUR).toISOString(),
      { outcome: "dismissed", at: ago(5 * HOUR).toISOString(), by: staff.identityId },
    );
    await reported(ctx.client, ago(8 * HOUR));
    const { look } = await sender(ctx.client);
    expect(await look(ago(4 * HOUR))).toEqual([]);
  });

  test("two copies of the API looking at once tell of a report once", async ({ ctx }) => {
    await withAddress(ctx.client, "aino");
    const at = ago(2 * HOUR);
    await reported(ctx.client, ago(MINUTE, at));
    const first = await sender(ctx.client);
    let looked = false;
    const second = await sender({
      query: async (text: string, values?: unknown[]) => {
        if (!looked && text.startsWith("UPDATE staff_mail SET reports_told_at")) {
          looked = true;
          expect(await first.look(at)).toHaveLength(1);
        }
        return ctx.client.query(text, values);
      },
    } as Queryable);
    expect(await second.look(at)).toEqual([]);
    expect(looked).toBe(true);
  });
});

describe("whom the panel's mail reaches", () => {
  test("No mail counts a report its reader is a party to", async ({ ctx }) => {
    const reader = await withAddress(ctx.client, "aino");
    await withAddress(ctx.client, "bertta");
    const own = await accountOf(ctx.client, reader.identityId);
    const { accountId } = await signedInAccount(ctx.client);
    await reportIn(ctx.client, accountId, own, ago(HOUR).toISOString());
    const { look } = await sender(ctx.client);
    const mails = await look(EIGHT);
    expect(mails.map(({ to, subject }) => [to, subject])).toEqual([
      ["bertta@example.test", "Kumpa moderation: a new report"],
      ["bertta@example.test", "Kumpa moderation: 1 waiting"],
    ]);
    // Another report reaches both, and the reader's count still leaves their own out.
    await reported(ctx.client, later(2 * HOUR));
    const next = await look(later(3 * HOUR));
    expect(Object.fromEntries(next.map(({ to, text }) => [to, text.split("\n")[0]]))).toEqual({
      "aino@example.test": "1 report waits to be decided. We promise an answer within 24 hours.",
      "bertta@example.test": "2 reports wait to be decided. We promise an answer within 24 hours.",
    });
  });

  describe("The panel's mail stops for <who>", () => {
    test.for([
      [
        "somebody whose role was taken away",
        (db: Queryable, id: string) =>
          db.query("DELETE FROM moderator_roles WHERE identity_id = $1", [id]),
      ],
      [
        "somebody suspended",
        (db: Queryable, id: string) =>
          db.query("UPDATE identity SET standing = 'suspended' WHERE id = $1", [id]),
      ],
      [
        "somebody banned",
        (db: Queryable, id: string) =>
          db.query("UPDATE identity SET standing = 'banned' WHERE id = $1", [id]),
      ],
      [
        "an address that bounced or complained",
        (db: Queryable) => suppressHash(db, addressHash("aino@example.test")),
      ],
    ] as const)("%s", async ([, stop], { ctx }) => {
      const staff = await withAddress(ctx.client, "aino");
      await reported(ctx.client, ago(HOUR));
      await stop(ctx.client, staff.identityId);
      const { look } = await sender(ctx.client);
      expect(await look(EIGHT)).toEqual([]);
    });
  });

  test("a member of staff without an address gets none", async ({ ctx }) => {
    await staffSession(ctx.client);
    await reported(ctx.client, ago(HOUR));
    const { look } = await sender(ctx.client);
    expect(await look(EIGHT)).toEqual([]);
  });

  test("a mail that fails is not sent again, keeps nobody else's back, and is logged without the address", async ({
    ctx,
  }) => {
    const staff = await withAddress(ctx.client, "aino");
    await withAddress(ctx.client, "bertta");
    const { accountId } = await signedInAccount(ctx.client);
    await feedbackIn(ctx.client, accountId, ago(HOUR));
    const { look, lines } = await sender(ctx.client, async ({ to }) => {
      if (to.startsWith("aino")) throw new MailFailed("Throttling", 429);
    });
    expect((await look(EIGHT)).map((mail) => mail.to)).toEqual(["bertta@example.test"]);
    expect(await look(later(MINUTE))).toEqual([]);
    // One line, of the mail that did not leave: the one that did has none, since what is missing
    // beside it would tell the reader of the log that a report names them.
    expect(lines()).toHaveLength(1);
    expect(lines()).toMatchObject([
      {
        level: 40,
        msg: "staff mail not sent",
        staffIdentityId: staff.identityId,
        kind: "summary",
        reason: "Throttling",
        status: 429,
      },
    ]);
    expect(JSON.stringify(lines())).not.toContain("example.test");
  });

  test("a database that goes away before the send is logged with whose mail it was", async ({
    ctx,
  }) => {
    const staff = await withAddress(ctx.client, "aino");
    await reported(ctx.client, ago(HOUR));
    const { look, lines } = await sender({
      query: async (text: string, values?: unknown[]) => {
        if (text.includes("mail_suppression")) throw new Error("connection terminated");
        return ctx.client.query(text, values);
      },
    } as Queryable);
    expect(await look(ago(MINUTE))).toEqual([]);
    expect(lines()).toMatchObject([
      { msg: "staff mail not sent", staffIdentityId: staff.identityId, kind: "reports" },
    ]);
  });

  test("an error of another kind is logged by its name alone", async ({ ctx }) => {
    await withAddress(ctx.client, "aino");
    const { accountId } = await signedInAccount(ctx.client);
    await feedbackIn(ctx.client, accountId, ago(HOUR));
    const { look, lines } = await sender(ctx.client, async ({ to }) => {
      throw new TypeError(`no route to ${to}`);
    });
    expect(await look(EIGHT)).toEqual([]);
    expect(lines()).toMatchObject([{ msg: "staff mail not sent", reason: "TypeError" }]);
    expect(JSON.stringify(lines())).not.toContain("example.test");
  });
});

describe("the look every minute", () => {
  test("an hour that is none stops the morning's mail alone", async ({ ctx }) => {
    await withMatchingConfig(ctx.client, { staff_mail_hour: 24 });
    await withAddress(ctx.client, "aino");
    await reported(ctx.client, ago(HOUR));
    const { deps, sent } = await sender(ctx.client);
    await expect(mailStaff(deps)).rejects.toThrow("matching_config staff_mail_hour is not an hour");
    expect(sent.map((mail) => mail.subject)).toEqual(["Kumpa moderation: a new report"]);
  });

  test.for([
    ["a report", ago(MINUTE), "Kumpa moderation: a new report"],
    ["the morning", EIGHT, "Kumpa moderation: 1 waiting"],
  ] as const)(
    "told to stop during the mails about %s, it claims nobody else's",
    async ([, at, subject], { ctx }) => {
      await withAddress(ctx.client, "aino");
      await withAddress(ctx.client, "bertta");
      await reported(ctx.client, ago(HOUR));
      if (at === EIGHT) {
        await ctx.client.query("UPDATE staff_mail SET reports_told_at = $1", [ago(MINUTE)]);
      }
      let stopped = false;
      const { deps, sent } = await sender(ctx.client, async () => {
        stopped = true;
      });
      await mailStaff({ ...deps, now: () => at }, () => stopped);
      expect(sent.map((mail) => mail.subject)).toEqual([subject]);
      // The other's is still to come, by the process that takes over.
      await mailStaff({ ...deps, now: () => at });
      expect(sent.map((mail) => mail.subject)).toEqual([subject, subject]);
      expect(new Set(sent.map((mail) => mail.to)).size).toBe(2);
    },
  );

  test("goes on after one that failed, and stops when told", async ({ ctx }) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let looks = 0;
      const failing = {
        query: async () => {
          looks += 1;
          throw new Error("no database");
        },
      } as unknown as Queryable;
      const { deps, lines } = await sender(failing);
      const stop = watchStaffMail(deps);
      await vi.advanceTimersByTimeAsync(59_999);
      expect(looks).toBe(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(looks).toBe(1);
      expect(lines()).toMatchObject([{ level: 50, msg: "staff mail failed" }]);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(looks).toBe(2);
      await stop();
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(looks).toBe(2);
      expect(ctx.client).toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });

  test("a stop waits for the look under way, and no other follows it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let looks = 0;
      let answer: (error: Error) => void = () => undefined;
      const slow = {
        query: () => {
          looks += 1;
          return new Promise((_, reject) => {
            answer = reject;
          });
        },
      } as unknown as Queryable;
      const { deps } = await sender(slow);
      const stop = watchStaffMail(deps);
      await vi.advanceTimersByTimeAsync(60_000);
      let stopped = false;
      const stopping = stop().then(() => {
        stopped = true;
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(stopped).toBe(false);
      answer(new Error("closed"));
      await stopping;
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(looks).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
