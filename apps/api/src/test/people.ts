import type { Queryable } from "@kuutti/db";
import { type ProfileFields, STARTS_OFF_CARD } from "@kuutti/schema";
import { versionsInForce } from "../identity/index.ts";
import { startWithEveryAge } from "../matching/index.ts";

/**
 * Kept places of the list at known distances (ADR-061): `HOME`, Kallio, and from
 * it, by the bands of 5, 15 and 50 km, Sörnäinen at 0.8 km, Vattuniemi at 5.1,
 * Hiekkaharju at 15.0 and Rovaniemi at 714.
 */
export const HOME = "00530";
export const HOMES = { nearby: "00500", close: "00210", around: "01350", far: "96100" } as const;

/**
 * Many verified people at once, for figures that only mean something in
 * numbers (#54). Plain SQL like `signedInAccount`: a test of one slice may
 * not import another's internals. No sessions: nobody here signs in. There is
 * no pond to put them in (ADR-061 §8, #607): a home is what puts a person among
 * the others, so a test's pond is everybody it wrote a home for, and matching
 * opens for them all with `openMatchingHere(db)` (account.ts).
 */
export type PeopleOptions = {
  gender?: "woman" | "man" | "non_binary" | null;
  state?: "registered" | "active" | "paused" | "shadow_banned" | "suspended" | "banned" | "deleted";
  standing?: "ok" | "suspended" | "banned";
  /** A complete profile by the rule of #47 and #891: a name, the height, the education and a language, three answered prompts, three approved photos (one more than the rule asks), both hard rows, active; and a bio, which the rule does not ask. */
  complete?: boolean;
  /** With `complete`: whom they seek (default: men) and the ages (default: 25 to 40). */
  seeks?: ("woman" | "man" | "non_binary")[];
  ageWindow?: { min: number; max: number };
  /** With `complete`: a written bio (default), or none, which leaves the profile complete all the same (#681, #891). */
  bio?: "written" | "none";
  /** With `complete`: how many answered prompts (default 3, what the rule asks); 2 leaves the profile one short. */
  prompts?: number;
  /** With `complete`: how many approved photos (default 3, one more than the rule asks); 1 leaves the profile one short. */
  photos?: number;
  /** With `complete`: what they are here for (default: open to either, which fits everybody but dance partners; #147, #175). */
  intent?: NonNullable<ProfileFields["intent"]>;
  /** With `complete`: their other answers, beside the intent and the three a card needs (default: none; #87). */
  fields?: ProfileFields;
  /** Their kept place's key, as a home is stored (default: `HOME` with `complete`, else none; null for a complete person with none, #514). */
  home?: string | null;
  /** Born in June of this year (default: 1990). */
  birthYear?: number;
  /** Terms, privacy and the special-category consent in their current wording, as onboarding leaves them (#46, #146): what completeness asks for (ADR-060 §3). */
  consented?: boolean;
  /** When they registered; people of one call are a second apart, in the order of the ids returned. */
  registeredAt?: Date;
};

let batch = 0;

/** The three consents, in their current wording, for accounts that may hold some of them already. */
export async function consentsOf(db: Queryable, ids: readonly string[]): Promise<void> {
  const { terms, privacy, special_category } = await versionsInForce(db);
  await db.query(
    `INSERT INTO consent (account_id, kind, version, locale_shown)
     SELECT id, k.kind::consent_kind, k.version, 'fi'
     FROM unnest($1::uuid[]) AS id,
          (VALUES ('terms', $2), ('privacy', $3), ('special_category', $4)) AS k(kind, version)
     ON CONFLICT DO NOTHING`,
    [ids, terms, privacy, special_category],
  );
}

/** The answers a card needs (the maintainer, 28/12/2026), the same for everybody a test makes. */
export const NEEDED = {
  height: 170,
  education: "kandi",
  languages: ["fi"],
} as const satisfies ProfileFields;

const PROMPTS = ["sunday", "ask_me", "forest", "boat_name", "proud_of", "overrated"] as const;

/** So many answered prompts, as the column keeps them. */
export const promptsOf = (many: number) =>
  PROMPTS.slice(0, many).map((key) => ({ key, answer: `An answer to ${key}.` }));

/**
 * A profile, with off its card what a first save leaves off (#958), three approved photos and both
 * hard rows for accounts that have none (`complete`).
 */
export async function completeProfiles(
  db: Queryable,
  ids: readonly string[],
  options: PeopleOptions = {},
): Promise<void> {
  await db.query(
    `INSERT INTO profile (account_id, display_name, bio, fields, prompts, hidden_fields)
     SELECT id, 'Aino', $2, $3::jsonb, $4::jsonb, $5::text[] FROM unnest($1::uuid[]) AS id`,
    [
      ids,
      options.bio === "none"
        ? null
        : "A bio that is long enough to count as one, by the rule of the profile.",
      JSON.stringify({ ...NEEDED, ...options.fields, intent: options.intent ?? "open_to_either" }),
      JSON.stringify(promptsOf(options.prompts ?? 3)),
      STARTS_OFF_CARD,
    ],
  );
  await db.query(
    `INSERT INTO photo (account_id, key, blurhash, width, height, state, position)
     SELECT id, md5(id::text || n::text), 'LEHV6nWB2yk8pyo0adR*.7kCMdnj', 800, 1067, 'approved', n
     FROM unnest($1::uuid[]) AS id, generate_series(0, $2::int - 1) n`,
    [ids, options.photos ?? 3],
  );
  await db.query(
    `INSERT INTO preferences (account_id, field, value, mode, include_unknown)
     SELECT id, f.field, f.value::jsonb, 'hard', false
     FROM unnest($1::uuid[]) AS id,
          (VALUES ('seeks', $2), ('age_window', $3)) AS f(field, value)
     ON CONFLICT (account_id, field) DO UPDATE SET value = EXCLUDED.value`,
    [
      ids,
      JSON.stringify(options.seeks ?? ["man"]),
      JSON.stringify(options.ageWindow ?? { min: 25, max: 40 }),
    ],
  );
}

export async function people(
  db: Queryable,
  count: number,
  options: PeopleOptions = {},
): Promise<string[]> {
  if (count === 0) return [];
  batch += 1;
  const state = options.complete ? "active" : (options.state ?? "registered");
  const { rows } = await db.query<{ id: string }>(
    `WITH ids AS (
       INSERT INTO identity (hetu_hmac, standing)
       SELECT 'kuutti test people ' || $1 || ' ' || g, $2::identity_standing
       FROM generate_series(1, $3::int) g
       RETURNING id)
     , numbered AS (SELECT id, row_number() OVER () AS n FROM ids)
     INSERT INTO account (identity_id, state, birth_year, birth_month, gender, home_place,
                          registered_at)
     SELECT id, $4::account_state, $6, 6, $5::gender, $8,
            coalesce($7::timestamptz, now()) + n * interval '1 second'
     FROM numbered ORDER BY n
     RETURNING id, registered_at`,
    [
      `${process.pid}-${batch}`,
      options.standing ?? "ok",
      count,
      state,
      options.gender ?? null,
      options.birthYear ?? 1990,
      options.registeredAt ?? null,
      options.home === undefined ? (options.complete ? HOME : null) : options.home,
    ],
  );
  const ids = rows
    .sort(
      (a, b) =>
        (a as unknown as { registered_at: Date }).registered_at.getTime() -
        (b as unknown as { registered_at: Date }).registered_at.getTime(),
    )
    .map((r) => r.id);
  // As the sign-in leaves everybody (#958); an erased account keeps no ages.
  if (state !== "deleted") await startWithEveryAge(db, ids, new Date());
  if (options.consented) await consentsOf(db, ids);
  if (options.complete) await completeProfiles(db, ids, options);
  return ids;
}
