import { randomBytes } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import type { Queryable } from "@kuutti/db";
import { realLocale } from "@kuutti/i18n";
import { type ExportedNotifications, InactivityMailPreference } from "@kuutti/schema";
import { hashToken } from "../lib/auth-middleware.ts";
import { noLiveAccount } from "../lib/errors.ts";
import { tFor } from "../lib/i18n.ts";
import type { Logger } from "../lib/logger.ts";
import type { Mailer } from "../lib/mail.ts";
import { matchingConfigOf } from "../lib/matching-config.ts";
import { MAIL_SPACING_MS } from "./announcements.ts";
import { CONFIRMED } from "./repo.ts";

const daysOf = (db: Queryable) =>
  matchingConfigOf(
    db,
    "inactivity_mail_days",
    InactivityMailPreference.shape.days,
    "a positive number of days",
  );

export async function exportInactivityMail(
  db: Queryable,
  accountId: string,
): Promise<ExportedNotifications["inactivityMail"]> {
  const { rows } = await db.query<{
    enabled: boolean;
    updated_at: Date;
    last_use_at: Date | null;
    attempted_at: Date | null;
  }>(
    "SELECT enabled, updated_at, last_use_at, attempted_at FROM inactivity_mail WHERE account_id = $1",
    [accountId],
  );
  const row = rows[0];
  return {
    enabled: row?.enabled ?? false,
    updatedAt: row?.updated_at.toISOString() ?? null,
    lastUseAt: row?.last_use_at?.toISOString() ?? null,
    attemptedAt: row?.attempted_at?.toISOString() ?? null,
  };
}

/** The account lock orders the choice with erasure. No switch can reset an earlier attempt. */
export async function mailPreference(
  db: Queryable,
  accountId: string,
  change?: { enabled: boolean; at: Date },
): Promise<InactivityMailPreference> {
  const days = await daysOf(db);
  if (!change) return { enabled: (await exportInactivityMail(db, accountId)).enabled, days };
  const result = await db.query(
    `INSERT INTO inactivity_mail (account_id, enabled, updated_at)
       SELECT id, $2, $3 FROM account WHERE id = $1 AND state <> 'deleted' FOR SHARE
     ON CONFLICT (account_id) DO UPDATE
       SET enabled = EXCLUDED.enabled, updated_at = EXCLUDED.updated_at, last_use_at = NULL`,
    [accountId, change.enabled, change.at],
  );
  if (!result.rowCount) throw noLiveAccount();
  return { enabled: change.enabled, days };
}

// The link of the only reminder is never needed again at send time. Only
// its hash is stored. A repeated click is safe until erasure removes the row.
export async function unsubscribeReminder(db: Queryable, token: string, at: Date) {
  const { rows } = await db.query<{ account_id: string }>(
    `UPDATE inactivity_mail SET enabled = false, updated_at = $2, last_use_at = NULL
       WHERE unsubscribe_hash = $1 RETURNING account_id`,
    [hashToken(token), at],
  );
  return rows[0]?.account_id;
}

// Activity includes revoked sessions. The session sweep preserves their
// latest use on pending choices, so signing out cannot bring a reminder forward.
const DUE = `i.enabled AND i.attempted_at IS NULL
  AND a.state IN ('active', 'registered', 'shadow_banned') AND ${CONFIRMED}
  AND greatest(i.updated_at, i.last_use_at, a.email_confirmed_at) <= $1
  AND NOT EXISTS (SELECT 1 FROM session s WHERE s.account_id = a.id AND s.last_used_at > $1)`;

/** One attempt per account (ADR-084), even if delivery was ambiguous or the process restarted. */
export async function mailInactive(deps: {
  db: Queryable;
  now: () => Date;
  logger: Logger;
  mailer: Mailer;
  unsubscribe: string;
}) {
  const { db, now, logger, mailer } = deps;
  const cutoffMs = now().getTime() - (await daysOf(db)) * 86_400_000;
  // No account predates the epoch. An unusually long interval can exceed
  // both Date's and Postgres's range, but can never make a reminder due.
  if (cutoffMs < 0) return { sent: 0, failed: 0 };
  const cutoff = new Date(cutoffMs);
  const candidates = await db.query<{ account_id: string }>(
    `SELECT i.account_id FROM inactivity_mail i JOIN account a ON a.id = i.account_id WHERE ${DUE}`,
    [cutoff],
  );
  let sent = 0;
  let failed = 0;
  for (const { account_id: accountId } of candidates.rows) {
    if (sent + failed > 0) await pause(MAIL_SPACING_MS);
    const token = randomBytes(32).toString("base64url");
    // Recheck after the wait and claim in one committed statement. No other
    // worker can obtain a second address for this account, even on a timeout.
    const { rows } = await db.query<{ email: string; locale: string | null }>(
      `UPDATE inactivity_mail i SET attempted_at = $3, unsubscribe_hash = $4, last_use_at = NULL
         FROM account a WHERE i.account_id = $2 AND a.id = i.account_id AND ${DUE}
       RETURNING a.email, (SELECT c.locale_shown FROM consent c
                           WHERE c.account_id = a.id AND c.kind = 'terms'
                           ORDER BY c.given_at DESC LIMIT 1) AS locale`,
      [cutoff, accountId, now(), hashToken(token)],
    );
    const recipient = rows[0];
    if (!recipient) continue;
    const t = tFor(realLocale(recipient.locale ?? "en"));
    try {
      await mailer.send({
        to: recipient.email,
        subject: t("mail.inactivity.subject"),
        text: [t("mail.inactivity.body"), t("mail.signature")].join("\n\n"),
        unsubscribe: deps.unsubscribe + token,
      });
      sent++;
    } catch {
      logger.warn({ accountId }, "inactivity mail failed");
      failed++;
    }
  }
  return { sent, failed };
}
