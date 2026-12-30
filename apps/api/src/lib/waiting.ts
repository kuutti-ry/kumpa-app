/** What waits in one of the moderators' queues (#303, #929). */
export type Waiting = {
  waiting: number;
  /** How many of those came after `Marks.since`. */
  added: number;
  /** How many of those came before `Marks.lateBefore`. */
  late: number;
  /** How many joined the queue between `Marks.after` and `Marks.until`, and wait still. */
  fresh: number;
  oldestSince: Date | null;
};

/** The instants a queue is counted against. */
export type Marks = { since: Date; lateBefore: Date; after: Date; until: Date };

/**
 * A row carries the instant its request began and is seen once it commits: one
 * is told of only this long after, so that none slips behind a mark that moves on.
 */
export const SETTLE_MS = 10_000;

export type WaitingRow = {
  waiting: number;
  added: number;
  late: number;
  fresh: number;
  oldest_since: Date | null;
};

/**
 * The columns every queue is counted by: over when each of its items came,
 * which its age is measured from, and when it joined the queue, which is later
 * where an automatic check went first. The marks as parameters, in `marksOf`'s order.
 */
export const waitingColumns = (
  came: string,
  joined: string,
  since: string,
  lateBefore: string,
  after: string,
  until: string,
) =>
  `count(*)::int AS waiting,
   (count(*) FILTER (WHERE ${came} > ${since}))::int AS added,
   (count(*) FILTER (WHERE ${came} < ${lateBefore}))::int AS late,
   (count(*) FILTER (WHERE ${joined} > ${after} AND ${joined} <= ${until}))::int AS fresh,
   min(${came}) AS oldest_since`;

export const marksOf = ({ since, lateBefore, after, until }: Marks): Date[] => [
  since,
  lateBefore,
  after,
  until,
];

/** The one row of an aggregate with those columns. */
export function waitingOf(rows: readonly WaitingRow[]): Waiting {
  const [row] = rows as [WaitingRow];
  const { waiting, added, late, fresh, oldest_since: oldestSince } = row;
  return { waiting, added, late, fresh, oldestSince };
}
