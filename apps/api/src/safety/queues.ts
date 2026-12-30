import type { Queryable } from "@kuutti/db";
import type { OverviewQueue } from "@kuutti/schema";
import { DAY_MS, HOUR_MS } from "../lib/finnish-day.ts";
import { matchingConfigNumbers } from "../lib/matching-config.ts";
import { type Marks, SETTLE_MS, type Waiting } from "../lib/waiting.ts";
import { queueSummary, voiceQueueSummary } from "../media/index.ts";
import { AUTO_SHADOW_BAN_REVIEW_HOURS_KEY, automaticBanSummary } from "./automatic.ts";
import { feedbackSummary } from "./feedback.ts";
import { reportSummary } from "./report-queue.ts";

/** matching_config: the hours the association promises to answer within (#299). */
export const MODERATION_RESPONSE_HOURS_KEY = "moderation_response_hours";

export type Queue = Waiting & { queue: OverviewQueue["queue"] };

export type Queues = {
  /** Past these hours an item is late (#299), an automatic shadow ban past its own (#105). */
  responseHours: number;
  reviewHours: number;
  queues: Queue[];
};

/**
 * What waits for one member of staff (#303, #929): the panel's front page and
 * the morning's mail both read it here, so the two never disagree. The counts
 * are the reader's own: a report they are a party to and an automatic ban of
 * their own are in none (ADR-030 §6, ADR-033). Each queue says how many came
 * in the last twenty-four hours, and how many joined it since `lookedAt`, when
 * an open panel last asked: up to ten seconds ago, so that the looks after one
 * another leave nothing out and tell of nothing twice.
 */
export async function queuesOf(
  db: Queryable,
  staffIdentityId: string,
  at: Date,
  lookedAt = at,
): Promise<Queues> {
  const {
    [MODERATION_RESPONSE_HOURS_KEY]: responseHours,
    [AUTO_SHADOW_BAN_REVIEW_HOURS_KEY]: reviewHours,
  } = await matchingConfigNumbers(db, [
    MODERATION_RESPONSE_HOURS_KEY,
    AUTO_SHADOW_BAN_REVIEW_HOURS_KEY,
  ]);
  const since = new Date(at.getTime() - DAY_MS);
  const past = (hours: number): Marks => ({
    since,
    lateBefore: new Date(at.getTime() - hours * HOUR_MS),
    after: new Date(lookedAt.getTime() - SETTLE_MS),
    until: new Date(at.getTime() - SETTLE_MS),
  });
  const answer = past(responseHours);
  const [reports, automatic, photos, voices, feedback] = await Promise.all([
    reportSummary(db, staffIdentityId, answer),
    automaticBanSummary(db, staffIdentityId, past(reviewHours)),
    queueSummary(db, answer),
    voiceQueueSummary(db, answer),
    feedbackSummary(db, answer),
  ]);
  return {
    responseHours,
    reviewHours,
    queues: [
      { queue: "reports", ...reports },
      { queue: "automatic_bans", ...automatic },
      { queue: "photos", ...photos },
      { queue: "voices", ...voices },
      { queue: "feedback", ...feedback },
    ],
  };
}
