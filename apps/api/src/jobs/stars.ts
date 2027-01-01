import type { Queryable } from "@kuutti/db";
import type { StarredPerson } from "@kuutti/schema";
import { finnishDay } from "../lib/finnish-day.ts";
import { matchingOpen } from "../lib/matching-config.ts";
import { bandBetween, type Place, relaxationsOf } from "../matching/index.ts";
import { ageInYears } from "../profile/index.ts";
import { subjectsAmong } from "./pool.ts";
import {
  type BuilderDeps,
  fittingNow,
  heldFromStars,
  likeWaiting,
  needsOf,
} from "./queue-builder.ts";

/**
 * What the stars read across slices (#575, ADR-064), with the jobs for the reason
 * the queue's builder is: accounts, profiles, photos, cards shown, preferences and
 * blocks. Nothing here writes, and nothing it reads or decides is logged.
 */

/**
 * Which of these people a person's Later list shows now (ADR-064 §6): matching
 * open for the person, the two in each other's pool both ways as the queue asks it
 * (ADR-062 §8), the other seen by others, and not held back by the queue's rules
 * (`heldFromStars`). Asked on every read, and never remembered, so somebody left
 * out comes back by themselves when they pass again. In the caller's transaction
 * when there is one.
 */
export async function starsShown(
  deps: Pick<BuilderDeps, "now">,
  db: Queryable,
  accountId: string,
  candidateIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (candidateIds.length === 0) return new Set();
  if (!(await matchingOpen(db))) return new Set();
  const fitting = (await fittingNow(deps, db, accountId, candidateIds)).map(
    (subject) => subject.id,
  );
  const held = await heldFromStars(deps, db, accountId, fitting);
  return new Set(fitting.filter((id) => !held.has(id)));
}

/**
 * Where a starred card goes in today's log when opened (ADR-064 §4): as the queue
 * would have this person now, a like waiting first; then, for somebody who fits
 * only through today's relaxations, as those bring them, so that a like on them
 * waives those deal-breakers and can arrive (ADR-042 §5, §7); and otherwise seen
 * before, the person having been shown them. Never a label of its own: a star is
 * read only by its owner's list and queue (ADR-064 §8). A shadow-banned person's
 * card never says a like waits (ADR-037 §7). With the band as it stands now
 * (ADR-061 §5). Null while either is not complete, or matching is not open for
 * the person.
 */
export async function starPlace(
  deps: BuilderDeps,
  accountId: string,
  candidateId: string,
): Promise<Place | null> {
  const at = deps.now();
  if (!(await matchingOpen(deps.db))) return null;
  const subjects = await subjectsAmong(deps.db, [accountId, candidateId], at);
  const owner = subjects.find((subject) => subject.id === accountId);
  const candidate = subjects.find((subject) => subject.id === candidateId);
  if (!owner || !candidate) return null;
  const day = finnishDay(at);
  const distance = bandBetween(owner.person.home, candidate.person.home);
  const waits = owner.visible ? await likeWaiting(deps.db, owner, candidate, day) : null;
  if (waits) return { candidateId, reason: waits, distance };
  const relaxed = (await relaxationsOf(deps.db, accountId, day))?.relaxed ?? [];
  const needs = needsOf(owner.person, relaxed, candidate.person);
  return needs.length > 0
    ? { candidateId, reason: "relaxed", distance, relaxedWith: needs }
    : { candidateId, reason: "seen_before", distance };
}

/** What a list's row is read from, beside what names the row (`SHOWN_PHOTO`, `listedPerson`). */
export type ListedRow = {
  display_name: string;
  birth_year: number | null;
  birth_month: number | null;
  photo_id: string | null;
  blurhash: string | null;
};

/**
 * The first of the approved photos the viewer was shown and still may see, or
 * none: a photo never shown has no `card_shown` row and goes nowhere, its
 * blurhash included (ADR-008 §3). `viewer` and `subject` are columns of the
 * statement it joins, never a value.
 */
export const shownPhoto = (viewer: string, subject: string): string => `LEFT JOIN LATERAL (
         SELECT p.id, p.blurhash FROM photo p
          WHERE p.account_id = ${subject} AND p.purpose = 'profile' AND p.state = 'approved'
            AND NOT p.hidden
            AND EXISTS (SELECT 1 FROM card_shown c WHERE c.account_id = ${viewer} AND c.photo_id = p.id)
          ORDER BY p.position, p.id LIMIT 1) ph ON true`;

/** The row as a list says it; null for somebody with no age, who is nobody's to see. */
export function listedPerson(
  row: ListedRow,
  at: Date,
): Pick<StarredPerson, "name" | "age" | "photo"> | null {
  if (row.birth_year === null || row.birth_month === null) return null;
  return {
    name: row.display_name,
    age: ageInYears(row.birth_year, row.birth_month, at),
    photo:
      row.photo_id !== null && row.blurhash !== null
        ? { id: row.photo_id, blurhash: row.blurhash }
        : null,
  };
}

/**
 * The Later list (ADR-064 §6), one statement that names the person (rule 6): the
 * latest star first and in no other order, each with a name, an age and a photo the
 * person was shown (`shownPhoto`).
 */
export async function starredPeople(
  deps: Pick<BuilderDeps, "db" | "now">,
  accountId: string,
): Promise<StarredPerson[]> {
  const { rows } = await deps.db.query<ListedRow & { id: string; candidate_id: string }>(
    `SELECT s.id, s.candidate_id, pr.display_name, a.birth_year, a.birth_month,
            ph.id AS photo_id, ph.blurhash
       FROM star s
       JOIN account a ON a.id = s.candidate_id
       JOIN profile pr ON pr.account_id = s.candidate_id
       ${shownPhoto("s.account_id", "s.candidate_id")}
      WHERE s.account_id = $1
      ORDER BY s.created_at DESC, s.id`,
    [accountId],
  );
  const shown = await starsShown(
    deps,
    deps.db,
    accountId,
    rows.map((row) => row.candidate_id),
  );
  const at = deps.now();
  return rows.flatMap((row) => {
    const person = shown.has(row.candidate_id) ? listedPerson(row, at) : null;
    return person ? [{ id: row.id, ...person }] : [];
  });
}
