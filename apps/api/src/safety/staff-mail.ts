import type { Queryable } from "@kuutti/db";
import { waitedFor } from "@kuutti/i18n";
import type { ExportedStaffMail } from "@kuutti/schema";
import { errorName } from "../lib/errors.ts";
import { DAY_MS, finnishDay, finnishHour, HOUR_MS } from "../lib/finnish-day.ts";
import { tFor } from "../lib/i18n.ts";
import type { Logger } from "../lib/logger.ts";
import { type Mailer, MailFailed, type MailMessage } from "../lib/mail.ts";
import { isMailSuppressed } from "../lib/mail-suppression.ts";
import { asHour, matchingConfigNumber, matchingConfigNumbers } from "../lib/matching-config.ts";
import { queueSummary, voiceQueueSummary } from "../media/index.ts";
import { MODERATION_RESPONSE_HOURS_KEY, type Queue, type Queues, queuesOf } from "./queues.ts";
import { reportsFiled } from "./report-queue.ts";

// The panel's mail to staff (#929, ADR-089): each morning what waits, and a
// word when a report comes in, since the association promises an answer
// within a day. Counts and ages only: no name, no account id, nothing a
// person wrote. Each mail is counted for its reader, so that nobody learns
// from a number of a report they are a party to (ADR-030 §6). In English, as
// the panel is (TD-17).

const HOUR_KEY = "staff_mail_hour";
const REPORT_MINUTES_KEY = "staff_report_mail_minutes";
const WARNING_DAYS_KEY = "staff_reject_warning_days";
const REJECT_DAYS_KEY = "photo_queue_reject_days";

const TICK_MS = 60_000;
const MINUTE_MS = 60_000;
/**
 * A report carries the instant its request began and is seen once it commits:
 * one is told of only this long after, so that none slips behind the mark.
 */
const SETTLE_MS = 10_000;

export type StaffMailDeps = {
  db: Queryable;
  logger: Logger;
  mailer: Mailer;
  now: () => Date;
  /** The panel's address, which every mail ends with. */
  panel: string;
};

const LINES = {
  reports: "admin.mail.summary.reports",
  automatic_bans: "admin.mail.summary.automaticBans",
  photos: "admin.mail.summary.photos",
  voices: "admin.mail.summary.voices",
  feedback: "admin.mail.summary.feedback",
} as const satisfies Record<Queue["queue"], string>;

const t = tFor("en");

/** One queue's line: how many, what is new, what is late, and what the night rejects soon. */
function lineOf(queue: Queue, { responseHours, reviewHours }: Queues, at: Date, soon: string) {
  const { waiting, added, late, oldestSince } = queue;
  let line = t(LINES[queue.queue], { waiting });
  if (added > 0) line += ` (+${added})`;
  if (late > 0 && oldestSince) {
    const bans = queue.queue === "automatic_bans";
    const said = {
      age: waitedFor(t, at.getTime() - oldestSince.getTime()),
      rule: bans ? "review" : "answer",
      limit: waitedFor(t, (bans ? reviewHours : responseHours) * HOUR_MS),
    } as const;
    line += `, ${
      waiting === 1
        ? t("admin.mail.summary.oneLate", said)
        : t("admin.mail.summary.someLate", { late, ...said })
    }`;
  }
  return soon ? `${line}. ${soon}` : line;
}

/** The morning's mail for one member of staff, or null when nothing waits for them. */
async function summaryFor(
  deps: Pick<StaffMailDeps, "db" | "panel">,
  staffIdentityId: string,
  at: Date,
): Promise<Omit<MailMessage, "to"> | null> {
  const all = await queuesOf(deps.db, staffIdentityId, at);
  const queues = all.queues.filter((queue) => queue.waiting > 0);
  if (queues.length === 0) return null;
  const { [REJECT_DAYS_KEY]: rejectDays, [WARNING_DAYS_KEY]: days } = await matchingConfigNumbers(
    deps.db,
    [REJECT_DAYS_KEY, WARNING_DAYS_KEY],
  );
  // The night rejects what has waited rejectDays (#376), 0 switching that off:
  // what came before this is rejected within the days the warning looks ahead.
  const marks = { since: at, lateBefore: new Date(at.getTime() - (rejectDays - days) * DAY_MS) };
  const rejects = rejectDays > 0 && days > 0;
  const soon: Partial<Record<Queue["queue"], number>> = rejects
    ? {
        photos: (await queueSummary(deps.db, marks)).late,
        voices: (await voiceQueueSummary(deps.db, marks)).late,
      }
    : {};
  const total = (of: "waiting" | "late") => queues.reduce((sum, queue) => sum + queue[of], 0);
  return {
    subject: t("admin.mail.summary.subject", { waiting: total("waiting"), late: total("late") }),
    text: [
      queues
        .map((queue) => {
          const n = soon[queue.queue] ?? 0;
          return lineOf(
            queue,
            all,
            at,
            n > 0 ? t("admin.mail.summary.rejectSoon", { soon: n, days }) : "",
          );
        })
        .join("\n"),
      deps.panel,
    ].join("\n\n"),
  };
}

type Kind = "summary" | "reports";

/** Sends to the address the claim returned; a failure is logged by its reason, and nothing is tried again. */
async function send(
  deps: StaffMailDeps,
  staffIdentityId: string,
  kind: Kind,
  message: MailMessage,
): Promise<boolean> {
  // Never the address or a count. A mail that left has no line: beside one's
  // own absence it would tell a member of staff that a report names them
  // (ADR-030 §6).
  const line = { staffIdentityId, kind };
  try {
    if (await isMailSuppressed(deps.db, message.to)) {
      deps.logger.warn(line, "staff mail not sent: the address is suppressed");
      return false;
    }
    await deps.mailer.send(message);
  } catch (error) {
    const reason =
      error instanceof MailFailed
        ? { reason: error.reason, status: error.status }
        : { reason: errorName(error) };
    deps.logger.warn({ ...line, ...reason }, "staff mail not sent");
    return false;
  }
  return true;
}

type Member = { identityId: string; summaryDue: boolean; toldAt: Date | null; givenAt: Date };

/** Whoever has a role, an address and an identity in good standing, as the panel's guard admits them. */
async function membersOf(db: Queryable, today: string): Promise<Member[]> {
  const { rows } = await db.query<{
    identity_id: string;
    summary_due: boolean;
    reports_told_at: Date | null;
    given_at: Date;
  }>(
    // An address given today has its first summary tomorrow.
    `SELECT s.identity_id, s.reports_told_at, s.given_at,
            coalesce(s.summary_on, (s.given_at AT TIME ZONE 'Europe/Helsinki')::date) < $1::date AS summary_due
       FROM staff_mail s JOIN identity i ON i.id = s.identity_id
      WHERE i.standing = 'ok' ORDER BY s.identity_id`,
    [today],
  );
  return rows.map((row) => ({
    identityId: row.identity_id,
    summaryDue: row.summary_due,
    toldAt: row.reports_told_at,
    givenAt: row.given_at,
  }));
}

/**
 * The day's summary, once: the day is claimed in a committed statement before
 * the mail leaves, also when there is nothing to say, so that neither a second
 * copy of the API nor a restart in the afternoon sends another.
 */
async function mailSummary(deps: StaffMailDeps, member: Member, at: Date, today: string) {
  const summary = await summaryFor(deps, member.identityId, at);
  const { rows } = await deps.db.query<{ address: string }>(
    `UPDATE staff_mail SET summary_on = $2::date
      WHERE identity_id = $1 AND (summary_on IS NULL OR summary_on < $2::date) RETURNING address`,
    [member.identityId, today],
  );
  const claimed = rows[0];
  if (!claimed || !summary) return false;
  return send(deps, member.identityId, "summary", { to: claimed.address, ...summary });
}

/** Word of the reports filed since the last, claimed in the same way; at most one in so many minutes. */
async function mailReports(deps: StaffMailDeps, member: Member, at: Date, minutes: number) {
  const until = new Date(at.getTime() - SETTLE_MS);
  const quietSince = new Date(until.getTime() - minutes * MINUTE_MS);
  const { filed, waiting } = await reportsFiled(deps.db, member.identityId, {
    after: member.toldAt ?? member.givenAt,
    until,
  });
  if (filed === 0) return false;
  const hours = await matchingConfigNumber(deps.db, MODERATION_RESPONSE_HOURS_KEY);
  const { rows } = await deps.db.query<{ address: string }>(
    `UPDATE staff_mail SET reports_told_at = $2
      WHERE identity_id = $1 AND (reports_told_at IS NULL OR reports_told_at <= $3)
      RETURNING address`,
    [member.identityId, until, quietSince],
  );
  const claimed = rows[0];
  if (!claimed) return false;
  return send(deps, member.identityId, "reports", {
    to: claimed.address,
    subject: t("admin.mail.reports.subject", { added: filed }),
    text: [
      t("admin.mail.reports.body", { waiting, limit: waitedFor(t, hours * HOUR_MS) }),
      new URL("/reports", deps.panel).href,
    ].join("\n\n"),
  });
}

/** What is due to anybody on staff at this moment, until `stopped`; how many mails left. */
export async function mailStaff(deps: StaffMailDeps, stopped = () => false): Promise<number> {
  const at = deps.now();
  const today = finnishDay(at);
  const { [HOUR_KEY]: hour, [REPORT_MINUTES_KEY]: minutes } = await matchingConfigNumbers(deps.db, [
    HOUR_KEY,
    REPORT_MINUTES_KEY,
  ]);
  const members = await membersOf(deps.db, today);
  let sent = 0;
  // The reports first: an hour that is none, which `asHour` refuses, stops the summary alone.
  for (const member of members) {
    if (stopped()) return sent;
    if (await mailReports(deps, member, at, minutes)) sent++;
  }
  if (finnishHour(at) < asHour(HOUR_KEY, hour)) return sent;
  for (const member of members) {
    if (stopped()) return sent;
    if (member.summaryDue && (await mailSummary(deps, member, at, today))) sent++;
  }
  return sent;
}

/**
 * Looks every minute, so a summary missed during a deploy at eight goes a
 * minute later, and a report is told of within a minute without the reporter's
 * request waiting for a mail. A look that fails is logged and the next one
 * comes. The function returned stops it, once a mail on its way has left; whom
 * that look had not reached is the next process's.
 */
export function watchStaffMail(deps: StaffMailDeps): () => Promise<void> {
  let looking: Promise<unknown> = Promise.resolve();
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const arm = () => {
    if (stopped) return;
    timer = setTimeout(() => {
      looking = mailStaff(deps, () => stopped)
        .catch((err: unknown) => deps.logger.error({ err }, "staff mail failed"))
        .finally(arm);
    }, TICK_MS);
    timer.unref();
  };
  arm();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await looking;
  };
}

/** Erasure's half: the role outlives a member of staff's own account, their address does not. */
export async function eraseStaffMailOf(db: Queryable, accountId: string): Promise<void> {
  await db.query(
    "DELETE FROM staff_mail WHERE identity_id = (SELECT identity_id FROM account WHERE id = $1)",
    [accountId],
  );
}

/** The export's half: where the person gets the panel's mail, null for nearly everybody. */
export async function staffMailOf(
  db: Queryable,
  accountId: string,
): Promise<ExportedStaffMail | null> {
  const { rows } = await db.query<{
    address: string;
    given_at: Date;
    summary_on: string | null;
    reports_told_at: Date | null;
  }>(
    `SELECT s.address, s.given_at, s.summary_on::text, s.reports_told_at FROM staff_mail s
       JOIN account a ON a.identity_id = s.identity_id WHERE a.id = $1`,
    [accountId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    address: row.address,
    givenAt: row.given_at.toISOString(),
    lastSummaryOn: row.summary_on,
    toldOfReportsUntil: row.reports_told_at?.toISOString() ?? null,
  };
}
