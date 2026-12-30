import type { Queryable } from "@kuutti/db";
import type { ModeratorRole, StaffList } from "@kuutti/schema";
import type { Staff } from "../lib/admin-middleware.ts";

// The people who hold a staff role (#310), and what they call one another in
// the panel (#929). Nothing here writes a role: that stays the maintainer's
// tool (ADR-006 §5), and a nickname has a table of its own.

type Member = { identityId: string; role: ModeratorRole };

/** Who may set whose nickname: anybody's at the reader's level or below, their own with it (the maintainer, 30/12/2026). */
export const mayName = (reader: ModeratorRole, member: ModeratorRole) =>
  reader === "admin" || member === reader;

/** Every member of staff, oldest grant first; the identity, the grant and the latest panel sign-in for an admin alone. */
export async function listStaff(
  db: Queryable,
  reader: Pick<Staff, "identityId" | "role">,
): Promise<StaffList> {
  const { rows } = await db.query<{
    identity_id: string;
    account_id: string | null;
    role: ModeratorRole;
    nickname: string | null;
    granted_at: Date;
    granted_by: string;
    last_sign_in: Date | null;
  }>(
    `SELECT m.identity_id, a.id AS account_id, m.role, n.nickname, m.granted_at, m.granted_by,
       (SELECT max(s.created_at) FROM admin_session s WHERE s.identity_id = m.identity_id) AS last_sign_in
     FROM moderator_roles m
     LEFT JOIN account a ON a.identity_id = m.identity_id AND a.state <> 'deleted'
     LEFT JOIN staff_nickname n ON n.identity_id = m.identity_id
     ORDER BY m.granted_at, m.identity_id`,
  );
  return {
    items: rows.map((r) => ({
      accountId: r.account_id,
      role: r.role,
      nickname: r.nickname,
      self: r.identity_id === reader.identityId,
      // Named by their account, so nobody without one is.
      nameable: r.account_id !== null && mayName(reader.role, r.role),
      record:
        reader.role === "admin"
          ? {
              identityId: r.identity_id,
              grantedAt: r.granted_at.toISOString(),
              grantedBy: r.granted_by,
              lastSignInAt: r.last_sign_in?.toISOString() ?? null,
            }
          : null,
    })),
  };
}

/**
 * The member of staff whose live account this is, both rows held to the end of
 * the transaction: an erasure or a role taken away that runs beside it waits,
 * or is waited for, so no nickname outlives either.
 */
export async function lockStaffMember(db: Queryable, accountId: string): Promise<Member | null> {
  const { rows } = await db.query<{ identity_id: string; role: ModeratorRole }>(
    `SELECT m.identity_id, m.role FROM account a
       JOIN moderator_roles m ON m.identity_id = a.identity_id
      WHERE a.id = $1 AND a.state <> 'deleted' FOR SHARE OF a, m`,
    [accountId],
  );
  return rows[0] ? { identityId: rows[0].identity_id, role: rows[0].role } : null;
}

/** Sets the nickname, or clears it with null; says whether that changed anything. */
export async function setStaffNickname(
  db: Queryable,
  identityId: string,
  nickname: string | null,
): Promise<boolean> {
  const { rowCount } =
    nickname === null
      ? await db.query("DELETE FROM staff_nickname WHERE identity_id = $1", [identityId])
      : await db.query(
          `INSERT INTO staff_nickname (identity_id, nickname) VALUES ($1, $2)
             ON CONFLICT (identity_id) DO UPDATE SET nickname = excluded.nickname
             WHERE staff_nickname.nickname <> excluded.nickname`,
          [identityId, nickname],
        );
  return (rowCount ?? 0) > 0;
}

/** Erasure's half (TD-7): the role outlives a member of staff's own account, what they were called does not. */
export async function eraseStaffNicknameOf(db: Queryable, accountId: string): Promise<void> {
  await db.query(
    "DELETE FROM staff_nickname WHERE identity_id = (SELECT identity_id FROM account WHERE id = $1)",
    [accountId],
  );
}

/** The export's half: what staff call the person, null for nearly everybody. */
export async function staffNicknameOf(db: Queryable, accountId: string): Promise<string | null> {
  const { rows } = await db.query<{ nickname: string }>(
    `SELECT n.nickname FROM staff_nickname n
       JOIN account a ON a.identity_id = n.identity_id WHERE a.id = $1`,
    [accountId],
  );
  return rows[0]?.nickname ?? null;
}
