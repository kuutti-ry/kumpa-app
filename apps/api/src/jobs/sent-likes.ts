import {
  type DistanceBand,
  type Relaxation,
  SENT_LIKES_CEILING,
  type SentLike,
} from "@kuutti/schema";
import { finnishDay } from "../lib/finnish-day.ts";
import { matchingConfigNumber, matchingOpen } from "../lib/matching-config.ts";
import { mayMeet, relaxedBy } from "../matching/index.ts";
import { subjectsAmong } from "./pool.ts";
import type { BuilderDeps } from "./queue-builder.ts";
import { type ListedRow, listedPerson, shownPhoto } from "./stars.ts";

/** One of a person's own likes, with whom it is for and the band it was given at, which the route keeps to itself until the card is opened. */
export type OwnLike = { like: SentLike; candidateId: string; distance: DistanceBand | null };

/**
 * The likes a person gave within `like_expiry_days`, those sent with a star first,
 * then the latest first, today's among them (the maintainer, 01/01/2027): the days
 * a like waits, counted as `waitingOn` counts them. One statement that names the
 * person (rule 6), with the jobs for the reason the Later list is: it reads
 * accounts, profiles, photos and conversations. Nothing here writes, and nothing it
 * reads is logged.
 *
 * Nothing of what the other did is asked, so a pass changes nothing here: the row
 * stays its days out, and no absence says that somebody passed (ADR-034 §5,
 * CLAUDE.md's Product constraints). What takes a row out is the person's own, a
 * later choice on the same person or a match, which says itself, and as long as the
 * two can write to each other whenever it began; or what takes
 * somebody out of every list and queue alike, with no word why: a block, an account
 * that is gone, paused or sanctioned, a profile no longer complete, or filters
 * that no longer let the two meet, asked with the deal-breakers the like was given
 * past set aside, as its person's queue asks them (ADR-042 §7). The inbox stop is
 * not asked: it would say that somebody's likes pile up. Nor is somebody listed
 * whose card was never served, as on the Later list: a name and an age no budget
 * would count (ADR-008). A shadow-banned person reads their own list as ever
 * (ADR-024 §7).
 */
export async function ownLikes(
  deps: Pick<BuilderDeps, "db" | "now">,
  accountId: string,
): Promise<OwnLike[]> {
  const { db } = deps;
  if (!(await matchingOpen(db))) return [];
  const at = deps.now();
  const expiry = await matchingConfigNumber(db, "like_expiry_days");
  const { rows } = await db.query<
    ListedRow & {
      day: string;
      position: number;
      candidate_id: string;
      fish: boolean;
      relaxed_with: Relaxation["field"][];
      distance: DistanceBand | null;
    }
  >(
    `SELECT r.day::text AS day, e.position, e.candidate_id, e.fish, e.relaxed_with, e.distance,
            pr.display_name, a.birth_year, a.birth_month, ph.id AS photo_id, ph.blurhash
       FROM queue_day r
       JOIN queue_entry e ON e.queue_day_id = r.id
       JOIN account a ON a.id = e.candidate_id
       JOIN profile pr ON pr.account_id = e.candidate_id
       ${shownPhoto("r.account_id", "e.candidate_id")}
      WHERE r.account_id = $1 AND e.decision = 'like' AND r.day > $2::date - $3::int
        AND EXISTS (
          SELECT 1 FROM card_shown c JOIN photo p ON p.id = c.photo_id
           WHERE c.account_id = $1 AND p.account_id = e.candidate_id)
        AND NOT EXISTS (
          SELECT 1 FROM queue_day later JOIN queue_entry again ON again.queue_day_id = later.id
           WHERE later.account_id = $1 AND later.day > r.day AND again.candidate_id = e.candidate_id
             AND again.decision IN ('like', 'pass'))
        AND NOT EXISTS (
          SELECT 1 FROM conversation_participant mine
            JOIN conversation_participant other
              ON other.conversation_id = mine.conversation_id AND other.account_id = e.candidate_id
            JOIN conversation c ON c.id = mine.conversation_id
           WHERE mine.account_id = $1
             AND ((c.closed_at IS NULL AND c.archived_at IS NULL)
               OR (c.opened_at AT TIME ZONE 'Europe/Helsinki')::date >= r.day))
      ORDER BY e.fish DESC, e.decided_at DESC, e.position DESC
      LIMIT $4`,
    [accountId, finnishDay(at), expiry, SENT_LIKES_CEILING],
  );
  if (rows.length === 0) return [];
  const subjects = new Map(
    (await subjectsAmong(db, [accountId, ...rows.map((row) => row.candidate_id)], at)).map(
      (subject) => [subject.id, subject],
    ),
  );
  const owner = subjects.get(accountId);
  if (!owner) return [];
  return rows.flatMap((row) => {
    const other = subjects.get(row.candidate_id);
    const person = listedPerson(row, at);
    if (!other?.visible || !person) return [];
    const aside = row.relaxed_with.map((field) => ({ field, kind: "aside" as const }));
    if (!mayMeet({ ...owner, person: relaxedBy(owner.person, aside) }, other)) return [];
    return [
      {
        like: { day: row.day, position: row.position, star: row.fish, ...person },
        candidateId: row.candidate_id,
        distance: row.distance,
      },
    ];
  });
}
