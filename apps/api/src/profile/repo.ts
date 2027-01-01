import type { Queryable } from "@kuutti/db";
import {
  type Gender,
  HIDDEN_FIELD_KEYS,
  type HiddenField,
  onOneLine,
  PROFILE_FIELD_KEYS,
  PROFILE_FIELDS,
  type ProfileDocument,
  type ProfileFields,
  type ProfileUpdate,
  PromptAnswer,
  SPECIAL_CATEGORY_FIELDS,
  STARTS_OFF_CARD,
} from "@kuutti/schema";

// Raw parameterised SQL as in the other slices: Deps.db is the Queryable seam
// the test harness hands a rolled-back transaction through. Every statement
// about the caller's own profile carries the caller's account id in its WHERE
// clause (rule 6). The one read by another account's id, findCardSubject, is
// the card: what the queue and the Later list serve after the matching
// rules chose the subject (`cardOf` in app.ts), and what the owner previews
// for themselves (ADR-009).

type Row = Record<string, unknown>;

export type ProfileRow = Omit<ProfileDocument, "specialCategoryConsent"> & {
  accountId: string;
  /** Stored values the registry no longer knows (an option removed): read as unanswered; the caller logs the keys. */
  dropped: string[];
};

/**
 * The row was written by this API against the registry, so a value that no
 * longer parses is a removed option or prompt. Each field and each prompt is
 * read on its own, so one stale value costs that value alone, never the
 * whole document (ADR-009 §1: removing an option is a data change).
 */
function storedFields(raw: unknown): { fields: ProfileFields; dropped: string[] } {
  // Null where a left join found no profile (the pool, the counter).
  const source = (raw ?? {}) as Record<string, unknown>;
  const fields: Record<string, unknown> = {};
  const dropped: string[] = [];
  for (const key of PROFILE_FIELD_KEYS) {
    if (source[key] === undefined) continue;
    const parsed = PROFILE_FIELDS[key].schema.safeParse(source[key]);
    if (parsed.success) fields[key] = parsed.data;
    else dropped.push(`fields.${key}`);
  }
  for (const key of Object.keys(source)) {
    if (!(PROFILE_FIELD_KEYS as readonly string[]).includes(key)) dropped.push(`fields.${key}`);
  }
  return { fields: fields as ProfileFields, dropped };
}

function storedPrompts(raw: unknown): { prompts: ProfileDocument["prompts"]; dropped: string[] } {
  const source = Array.isArray(raw) ? raw : [];
  const prompts: ProfileDocument["prompts"] = [];
  const dropped: string[] = [];
  source.forEach((entry, index) => {
    const parsed = PromptAnswer.safeParse(entry);
    if (parsed.success) prompts.push(parsed.data);
    else dropped.push(`prompts.${index}`);
  });
  return { prompts, dropped };
}

/**
 * The keys a person may hide: a field that left the card hides nothing, one
 * stale key costs that key alone (ADR-009 §1), and the height, which an older
 * app may still send, is always on the card (the maintainer, 31/12/2026).
 */
const hideable = (keys: readonly string[]): HiddenField[] =>
  keys.filter((key): key is HiddenField => (HIDDEN_FIELD_KEYS as readonly string[]).includes(key));

/** A stored document's answers as the registry still knows them, a removed option unanswered: the pool reads many rows at once (#87). */
export const answeredFieldsOf = (raw: unknown): ProfileFields => storedFields(raw).fields;

/** How many of a stored document's prompts the registry still knows. */
export const answeredPromptsOf = (raw: unknown): number => storedPrompts(raw).prompts.length;

const profileFrom = (r: Row): ProfileRow => {
  const fields = storedFields(r.fields);
  const prompts = storedPrompts(r.prompts);
  return {
    accountId: r.account_id as string,
    displayName: r.display_name as string,
    // One written with line breaks before they were taken out is read without them.
    bio: r.bio == null ? null : onOneLine(r.bio as string),
    fields: fields.fields,
    prompts: prompts.prompts,
    hiddenFields: hideable(r.hidden_fields as string[]),
    dropped: [...fields.dropped, ...prompts.dropped],
    updatedAt: (r.updated_at as Date).toISOString(),
  };
};

const COLUMNS = "account_id, display_name, bio, fields, prompts, hidden_fields, updated_at";

export async function findProfile(db: Queryable, accountId: string): Promise<ProfileRow | null> {
  const { rows } = await db.query<Row>(`SELECT ${COLUMNS} FROM profile WHERE account_id = $1`, [
    accountId,
  ]);
  return rows[0] ? profileFrom(rows[0]) : null;
}

/**
 * The fields a save keeps off the card, null where it names none. An app from
 * before the level of education had its box tells the person that it is never
 * on a card (#958): what such a one names gets the education beside it. So
 * does a refusal to say, which an app from before #973 says is on none.
 */
const hiddenBy = (update: ProfileUpdate): HiddenField[] | null => {
  if (!update.hiddenFields) return null;
  const hidden = new Set(hideable(update.hiddenFields));
  if (!update.educationBox) hidden.add("education");
  if (!update.refusalBox) {
    for (const field of ["hasKids", "smoking"] as const) {
      if (update.fields[field] === "prefer_not_to_say") hidden.add(field);
    }
  }
  return [...hidden];
};

/**
 * The whole document, inserted or replaced; a tombstone writes nothing (#51).
 * The account row is taken under lock first, the same lock erasure takes, so
 * a save racing an erasure either lands before the deletes or sees the
 * tombstone and writes nothing. The special-category consent is not written
 * here: it is a consent row (ADR-019 §4, #204). A save that names no hidden
 * fields leaves them as they are (#515); the first one then hides what starts
 * off the card, so that nothing is shown that nobody chose to show (#958).
 */
export async function upsertProfile(
  db: Queryable,
  accountId: string,
  update: ProfileUpdate,
  at: Date,
): Promise<ProfileRow | null> {
  const { rows } = await db.query<Row>(
    `WITH live AS (SELECT id FROM account WHERE id = $1 AND state <> 'deleted' FOR UPDATE)
     INSERT INTO profile (account_id, display_name, bio, fields, prompts, hidden_fields, created_at, updated_at)
     SELECT $1, $2, $3, $4::jsonb, $5::jsonb, COALESCE($7::text[], $8::text[]), $6, $6
     FROM live
     ON CONFLICT (account_id) DO UPDATE SET
       display_name = EXCLUDED.display_name,
       bio = EXCLUDED.bio,
       fields = EXCLUDED.fields,
       prompts = EXCLUDED.prompts,
       hidden_fields = COALESCE($7::text[], profile.hidden_fields),
       updated_at = EXCLUDED.updated_at
     RETURNING ${COLUMNS}`,
    [
      accountId,
      update.displayName,
      update.bio,
      JSON.stringify(update.fields),
      JSON.stringify(update.prompts),
      at,
      hiddenBy(update),
      STARTS_OFF_CARD,
    ],
  );
  return rows[0] ? profileFrom(rows[0]) : null;
}

/** Erasure (#51, ADR-007): the profile goes with the account. */
export async function deleteProfileOfAccount(db: Queryable, accountId: string): Promise<number> {
  const result = await db.query("DELETE FROM profile WHERE account_id = $1", [accountId]);
  return result.rowCount ?? 0;
}

export type CardSubject = {
  accountId: string;
  state: string;
  birthYear: number | null;
  birthMonth: number | null;
  /** Self-declared, display only (ADR-019 §1). */
  gender: Gender | null;
  /** The kept place's key and whether the card shows its area (ADR-061 §3): the card reads a name from these, and neither leaves the API. */
  homePlace: string | null;
  homeShowsArea: boolean;
  profile: ProfileRow | null;
  /** A block stands between the viewer and the subject, set by either (#84, ADR-030 §2). */
  blocked: boolean;
};

/**
 * The account and profile behind a card. Read by the subject's id: the
 * viewer's right to see it is decided by the caller (the owner previewing
 * themselves, or M4's queue after the matching rules), and recorded by
 * recordCardServed in the media slice for anyone but the owner. The viewer
 * is named in the statement for the one thing that is theirs to know here,
 * whether a block stands between the two (`blocked_between`).
 */
export async function findCardSubject(
  db: Queryable,
  input: { viewerAccountId: string; subjectAccountId: string },
): Promise<CardSubject | null> {
  const { rows } = await db.query<Row>(
    `SELECT a.id, a.state, a.birth_year, a.birth_month, a.gender, a.home_place, a.home_shows_area,
            blocked_between($2, a.id) AS blocked,
            p.account_id, p.display_name, p.bio, p.fields, p.prompts,
            p.hidden_fields, p.updated_at
     FROM account a LEFT JOIN profile p ON p.account_id = a.id
     WHERE a.id = $1`,
    [input.subjectAccountId, input.viewerAccountId],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    accountId: r.id as string,
    state: r.state as string,
    birthYear: (r.birth_year as number | null) ?? null,
    birthMonth: (r.birth_month as number | null) ?? null,
    gender: (r.gender as Gender | null) ?? null,
    homePlace: (r.home_place as string | null) ?? null,
    homeShowsArea: r.home_shows_area === true,
    profile: r.account_id ? profileFrom(r) : null,
    blocked: r.blocked === true,
  };
}

/**
 * The identity label is the words for a non-binary gender (ADR-019 §1): a
 * change away from it takes them along (#552). The caller holds the account
 * row's lock. No profile yet, or no label, writes nothing; a hide stays, as
 * it does for every answer that goes.
 */
export async function clearIdentityLabel(
  db: Queryable,
  accountId: string,
  at: Date,
): Promise<void> {
  await db.query(
    `UPDATE profile SET fields = fields - 'identityLabel', updated_at = $2
     WHERE account_id = $1 AND fields ? 'identityLabel'`,
    [accountId, at],
  );
}

/**
 * Withdrawing the special-category consent takes the article 9 answers with
 * it (ADR-019 §4, #146): politics and religion leave the document;
 * everything else stays. The consent itself is the withdrawn consent row. Under the account row's
 * lock like every writer; a tombstone changes nothing.
 */
export async function clearSpecialCategoryAnswers(
  db: Queryable,
  accountId: string,
  at: Date,
): Promise<boolean> {
  const result = await db.query(
    `WITH live AS (SELECT id FROM account WHERE id = $1 AND state <> 'deleted' FOR UPDATE)
     UPDATE profile SET fields = fields - $2::text[],
                        updated_at = $3
     WHERE account_id IN (SELECT id FROM live)`,
    [accountId, SPECIAL_CATEGORY_FIELDS, at],
  );
  return (result.rowCount ?? 0) > 0;
}
