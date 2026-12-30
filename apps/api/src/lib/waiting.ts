/** What waits in one of the moderators' queues (#303, #929). */
export type Waiting = {
  waiting: number;
  /** How many of those came after `Marks.since`. */
  added: number;
  /** How many of those came before `Marks.lateBefore`. */
  late: number;
  oldestSince: Date | null;
};

/** The two instants a queue is counted against. */
export type Marks = { since: Date; lateBefore: Date };

export type WaitingRow = {
  waiting: number;
  added: number;
  late: number;
  oldest_since: Date | null;
};

/** The columns every queue is counted by, over when each of its items came; the marks as parameters. */
export const waitingColumns = (came: string, since: string, lateBefore: string) =>
  `count(*)::int AS waiting,
   (count(*) FILTER (WHERE ${came} > ${since}))::int AS added,
   (count(*) FILTER (WHERE ${came} < ${lateBefore}))::int AS late,
   min(${came}) AS oldest_since`;

/** The one row of an aggregate with those columns. */
export function waitingOf(rows: readonly WaitingRow[]): Waiting {
  const [row] = rows as [WaitingRow];
  const { waiting, added, late, oldest_since: oldestSince } = row;
  return { waiting, added, late, oldestSince };
}
