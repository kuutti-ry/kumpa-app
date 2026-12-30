import type { Pool, PoolClient } from "pg";
import { describe, expect, it } from "vitest";
import { eraseAccount } from "../identity/index.ts";
import { signedInAccount } from "../test/account.ts";
import { captureLogger } from "../test/harness.ts";
import { pidOf, type Watched, waitsFor, watched, withTwoConnections } from "../test/races.ts";
import { lockStaffMember, setStaffNickname } from "./staff.ts";

// A nickname of staff (#929) against what takes it away: the erasure of their
// own account, whose role stays, and the role taken away by the maintainer's
// tool. Two connections and committed rows, the one let go on only once the
// other waits for it, so neither order leaves a nickname behind.

async function memberOfStaff(pool: Pool) {
  const { accountId } = await signedInAccount(pool);
  const { rows } = await pool.query<{ identity_id: string }>(
    `INSERT INTO moderator_roles (identity_id, role, granted_by)
     SELECT identity_id, 'moderator', 'test' FROM account WHERE id = $1 RETURNING identity_id`,
    [accountId],
  );
  return { accountId, identityId: rows[0]?.identity_id as string };
}

type Member = Awaited<ReturnType<typeof memberOfStaff>>;
const TAKEN_AWAY: [string, (db: PoolClient, member: Member) => Promise<unknown>][] = [
  [
    "the erasure of their account",
    async (db, { accountId }) => {
      const { logger } = await captureLogger();
      return eraseAccount({ db, logger, now: () => new Date() }, accountId);
    },
  ],
  [
    "the role taken away",
    (db, { identityId }) =>
      db.query("DELETE FROM moderator_roles WHERE identity_id = $1", [identityId]),
  ],
];

describe.each(TAKEN_AWAY)("a nickname set against %s", (_, takeAway) => {
  it("whichever comes first, no nickname is left", async () => {
    await withTwoConnections("kuutti-929-nickname", async (pool, setting, taking) => {
      const settingPid = await pidOf(setting);
      const takingPid = await pidOf(taking);
      const left = async () => (await pool.query("SELECT nickname FROM staff_nickname")).rows;

      // The nickname first: what takes it away waits, then finds it.
      const first = await memberOfStaff(pool);
      await setting.query("BEGIN");
      await taking.query("BEGIN");
      expect(await lockStaffMember(setting, first.accountId)).toMatchObject({ role: "moderator" });
      const taken = watched(takeAway(taking, first));
      expect(await waitsFor(pool, takingPid, settingPid, taken.settled)).toBe(true);
      expect(await setStaffNickname(setting, first.identityId, "Aino")).toBe(true);
      await setting.query("COMMIT");
      await taken.outcome;
      await taking.query("COMMIT");
      expect(await left()).toEqual([]);

      // The other way round: the nickname waits, then finds nobody to name.
      const second = await memberOfStaff(pool);
      await setting.query("BEGIN");
      await taking.query("BEGIN");
      await takeAway(taking, second);
      const locked = watched(lockStaffMember(setting, second.accountId));
      expect(await waitsFor(pool, settingPid, takingPid, locked.settled)).toBe(true);
      await taking.query("COMMIT");
      expect(await locked.outcome).toBeNull();
      await setting.query("ROLLBACK");
      expect(await left()).toEqual([]);
    });
  });
});

describe("the erasure of an account whose role is taken away meanwhile", () => {
  it("waits for the command, and neither ends the other (40P01)", async () => {
    await withTwoConnections("kuutti-929-revoke", async (pool, erasing, revoking) => {
      const member = await memberOfStaff(pool);
      await setStaffNickname(pool, member.identityId, "Aino");
      const { logger } = await captureLogger();
      const erasingPid = await pidOf(erasing);
      const revokingPid = await pidOf(revoking);
      await erasing.query("BEGIN");
      await revoking.query("BEGIN");
      // The command holds the identity from its first statement (packages/db/src/cli/moderator.ts),
      // and its DELETE of the role takes the nickname along by the foreign key.
      await revoking.query("SELECT 1 FROM identity WHERE id = $1 FOR NO KEY UPDATE", [
        member.identityId,
      ]);
      const erasure: Watched<null> = watched(
        eraseAccount({ db: erasing, logger, now: () => new Date() }, member.accountId).then(
          () => null,
        ),
      );
      expect(await waitsFor(pool, erasingPid, revokingPid, erasure.settled)).toBe(true);
      const revoked = watched(
        revoking
          .query("DELETE FROM moderator_roles WHERE identity_id = $1", [member.identityId])
          .then(() => null),
      );
      expect(await waitsFor(pool, revokingPid, erasingPid, revoked.settled)).toBe(false);
      expect(await revoked.outcome).toBeNull();
      await revoking.query("COMMIT");
      expect(await erasure.outcome).toBeNull();
      await erasing.query("COMMIT");
      expect((await pool.query("SELECT 1 FROM staff_nickname")).rowCount).toBe(0);
      expect((await pool.query("SELECT 1 FROM moderator_roles")).rowCount).toBe(0);
    });
  });
});
