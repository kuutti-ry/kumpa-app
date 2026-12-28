import { type Queryable, transaction } from "../pool.ts";

/**
 * The queue of the personas' stories (#379, ADR-034, ADR-037, ADR-062): Iida
 * opens the app to the day's queue, the four women of the queue's cast in it,
 * Henna first, who liked her yesterday, so that Iida's like back is a match.
 *
 * One thing in it no route does, written as rows, as the conversations are:
 * a like on the day before (a decision is taken on the day it is of, and the
 * day has ended). The day itself is opened by the queue's builder (#502) in the
 * API's demo commands, once they have opened matching (`openMatching`), as the
 * day's first read would.
 */
export type PersonaQueueDay = {
  /** Whose queue the day has, by persona key. */
  of: string;
  /** Who liked them the day before, by persona key: each waits first in the queue as liked you. */
  likedBy: readonly string[];
};

export const PERSONA_QUEUE_DAYS: readonly PersonaQueueDay[] = [{ of: "iida", likedBy: ["henna"] }];

/** What waits on somebody the day after it was given, by key (#560): nothing of it opens their day. */
export type WaitingLikes = {
  of: string;
  fishFrom: readonly string[];
  likedBy: readonly string[];
};

/**
 * `liked`: likes written; `already`: a queue of that day the liker had before
 * (the staging job runs again without a reset); `missing`: a persona of the
 * story has no account this time.
 */
export type QueueDaysResult = { liked: number; already: number; missing: number };

/** Whom somebody put on their Later list the day before, by key (#681), the latest named first. */
export type LaterList = { of: string; later: readonly string[] };

/** `listed`: stars written; `already`: a star that stood; `missing`: somebody of the list has no account this time. */
export type LaterListsResult = { listed: number; already: number; missing: number };

/** The Finnish calendar day of an instant, as YYYY-MM-DD (the API's `finnishDay`). */
const finnishDay = (at: Date): string =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Helsinki",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);

/** The day before a Finnish day, by the calendar: a day of 23 or 25 hours is still one day. */
function dayBefore(day: string): string {
  const at = new Date(`${day}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() - 1);
  return at.toISOString().slice(0, 10);
}

/**
 * Writes the likes of the day before, between the accounts the stories gave the
 * personas, by key. A like is the liker's queue of that day with the person as
 * its one card, seen and liked at midday; a queue of that day the liker has
 * already is left as it is.
 */
export async function writeQueueDays(
  db: Queryable,
  accounts: ReadonlyMap<string, string>,
  now: Date,
): Promise<QueueDaysResult> {
  const result: QueueDaysResult = { liked: 0, already: 0, missing: 0 };
  const yesterday = dayBefore(finnishDay(now));
  // Midday in Finland on the day before (noon in winter, one in summer).
  const noon = new Date(`${yesterday}T10:00:00Z`);
  for (const story of PERSONA_QUEUE_DAYS) {
    const of = accounts.get(story.of);
    if (!of) {
      result.missing += 1;
      continue;
    }
    for (const key of story.likedBy) {
      const liker = accounts.get(key);
      if (!liker) {
        result.missing += 1;
        continue;
      }
      const written = await transaction(db, async (tx) => {
        const day = await tx.query<{ id: string }>(
          `INSERT INTO queue_day (account_id, day, started_at) VALUES ($1, $2, $3)
           ON CONFLICT (account_id, day) DO NOTHING RETURNING id`,
          [liker, yesterday, noon],
        );
        const id = day.rows[0]?.id;
        if (!id) return false;
        await tx.query(
          `INSERT INTO queue_entry (queue_day_id, position, candidate_id, reason, seen_at, decision, decided_at)
           VALUES ($1, 1, $2, 'matches_filters', $3, 'like', $3)`,
          [id, of, noon],
        );
        return true;
      });
      if (written) result.liked += 1;
      else result.already += 1;
    }
  }
  return result;
}

/**
 * Writes likes and fish of the day before, as `writeQueueDays` does, for people who
 * like more than one person: the liker's one queue of that day holds them all.
 * A like already there stays, so a second run on the same day writes nothing.
 */
export async function writeWaitingLikes(
  db: Queryable,
  stories: readonly WaitingLikes[],
  accounts: ReadonlyMap<string, string>,
  now: Date,
): Promise<QueueDaysResult> {
  const result: QueueDaysResult = { liked: 0, already: 0, missing: 0 };
  const yesterday = dayBefore(finnishDay(now));
  // Midday in Finland on the day before (noon in winter, one in summer).
  const noon = new Date(`${yesterday}T10:00:00Z`);
  for (const story of stories) {
    const of = accounts.get(story.of);
    const likes = [
      ...story.fishFrom.map((key) => ({ key, fish: true })),
      ...story.likedBy.map((key) => ({ key, fish: false })),
    ];
    for (const { key, fish } of likes) {
      const liker = accounts.get(key);
      if (!of || !liker) {
        result.missing += 1;
        continue;
      }
      const written = await transaction(db, async (tx) => {
        const day = await tx.query<{ id: string }>(
          `INSERT INTO queue_day (account_id, day, started_at) VALUES ($1, $2, $3)
           ON CONFLICT (account_id, day) DO UPDATE SET account_id = EXCLUDED.account_id
           RETURNING id`,
          [liker, yesterday, noon],
        );
        const entry = await tx.query(
          `INSERT INTO queue_entry
             (queue_day_id, position, candidate_id, reason, seen_at, decision, decided_at, fish)
           SELECT $1::uuid, coalesce(max(position), 0) + 1, $2::uuid, 'matches_filters', $3::timestamptz,
                  'like', $3::timestamptz, $4::boolean
             FROM queue_entry WHERE queue_day_id = $1::uuid
           ON CONFLICT (candidate_id, queue_day_id) DO NOTHING`,
          [day.rows[0]?.id, of, noon, fish],
        );
        return entry.rowCount === 1;
      });
      if (written) result.liked += 1;
      else result.already += 1;
    }
  }
  return result;
}

const MINUTE_MS = 60 * 1000;

/**
 * Writes the Laters of the day before, in the person's one queue of that day as
 * `writeWaitingLikes` writes likes: each card seen and put off at midday, a
 * minute apart, its approved photos shown, and the star a Later leaves (ADR-064),
 * which the list shows with a photo only where one was shown (ADR-008 §3). A
 * star already there stays, so a second run on the same day writes nothing.
 */
export async function writeLaterLists(
  db: Queryable,
  lists: readonly LaterList[],
  accounts: ReadonlyMap<string, string>,
  now: Date,
): Promise<LaterListsResult> {
  const result: LaterListsResult = { listed: 0, already: 0, missing: 0 };
  const yesterday = dayBefore(finnishDay(now));
  const noon = new Date(`${yesterday}T10:00:00Z`).getTime();
  for (const list of lists) {
    const of = accounts.get(list.of);
    for (const [index, key] of list.later.entries()) {
      const candidate = accounts.get(key);
      if (!of || !candidate) {
        result.missing += 1;
        continue;
      }
      // The list shows the latest star first: the first named was put off last.
      const at = new Date(noon + (list.later.length - index) * MINUTE_MS);
      const written = await transaction(db, async (tx) => {
        const day = await tx.query<{ id: string }>(
          `INSERT INTO queue_day (account_id, day, started_at) VALUES ($1, $2, $3)
           ON CONFLICT (account_id, day) DO UPDATE SET account_id = EXCLUDED.account_id
           RETURNING id`,
          [of, yesterday, new Date(noon)],
        );
        await tx.query(
          `INSERT INTO queue_entry (queue_day_id, position, candidate_id, reason, seen_at, decision, decided_at)
           SELECT $1::uuid, coalesce(max(position), 0) + 1, $2::uuid, 'matches_filters', $3::timestamptz,
                  'skip', $3::timestamptz
             FROM queue_entry WHERE queue_day_id = $1::uuid
           ON CONFLICT (candidate_id, queue_day_id) DO NOTHING`,
          [day.rows[0]?.id, candidate, at],
        );
        await tx.query(
          `INSERT INTO card_shown (account_id, photo_id, at)
           SELECT $1, p.id, $3 FROM photo p
            WHERE p.account_id = $2 AND p.purpose = 'profile' AND p.state = 'approved' AND NOT p.hidden
           ON CONFLICT (account_id, photo_id) DO NOTHING`,
          [of, candidate, at],
        );
        const star = await tx.query(
          `INSERT INTO star (account_id, candidate_id, created_at) VALUES ($1, $2, $3)
           ON CONFLICT (account_id, candidate_id) DO NOTHING`,
          [of, candidate, at],
        );
        return star.rowCount === 1;
      });
      if (written) result.listed += 1;
      else result.already += 1;
    }
  }
  return result;
}
