import { resolve } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "../migrate.ts";
import { createPool, type Pool, type PoolClient } from "../pool.ts";
import { withTemporaryDatabase } from "../test/temporary-database.ts";
import { NOWHERE, run } from "./run-in-process.ts";

// The command lines of the package, run in this process against a temporary
// database of the local server (#5, #34, #49): migrate, the seed and the
// staff roles. Every refusal is tried before anything else, and the seed's
// refusal of production happens before it reads DATABASE_URL at all.
// migrate.test.ts runs migrate as two real processes for the advisory lock.

const MIGRATIONS = resolve(import.meta.dirname, "..", "..", "drizzle");

describe("pnpm --filter @kuutti/db migrate", () => {
  it("refuses to start without DATABASE_URL", async () => {
    expect(await run("migrate", [], {})).toEqual({
      code: 1,
      out: [],
      err: ["DATABASE_URL is not set"],
    });
  });

  it("applies the migrations once, then has nothing to do", async () => {
    await withTemporaryDatabase(async (url) => {
      const first = await run("migrate", [], { DATABASE_URL: url });
      expect(first.code).toBe(0);
      expect(JSON.parse(first.out[0] ?? "{}")).toMatchObject({ msg: "migrate", state: "applied" });
      const second = await run("migrate", [], { DATABASE_URL: url });
      expect(JSON.parse(second.out[0] ?? "{}")).toEqual({
        msg: "migrate",
        state: "nothing-to-do",
        applied: 0,
      });
    });
  });

  it("ends with 1 when the database cannot be reached, and says why", async () => {
    const result = await run("migrate", [], { DATABASE_URL: NOWHERE });
    expect(result.code).toBe(1);
    expect(result.err.join("\n")).toMatch(/kuutti_no_such_database/);
  });
});

describe("pnpm --filter @kuutti/db seed", () => {
  it.each([
    ["--env production", ["--env", "production"], undefined],
    ["--env=production", ["--env=production"], undefined],
    ["production after another flag", ["--env", "development", "--env=production"], undefined],
    ["APP_ENV=production", [], "production"],
    ["--env production over APP_ENV=development", ["--env", "production"], "development"],
    // A flag never talks the seed past the environment it runs in (#250).
    ["APP_ENV=production under --env development", ["--env", "development"], "production"],
    ["APP_ENV=production under a bare --env", ["--env"], "production"],
  ])("refuses production (%s) before it reads DATABASE_URL", async (_, args, appEnv) => {
    // No DATABASE_URL: a refusal after reading it would say so with exit 1.
    expect(await run("seed", args, { APP_ENV: appEnv })).toEqual({
      code: 2,
      out: [],
      err: ["refusing to seed production: local databases only"],
    });
  });

  it("needs DATABASE_URL outside production", async () => {
    expect(await run("seed", ["--env", "test"], {})).toMatchObject({
      code: 1,
      err: ["DATABASE_URL is not set"],
    });
  });

  it("refuses a managed server reached through a local address before seeding", async () => {
    await withTemporaryDatabase(async (url) => {
      const pool = createPool({ connectionString: url, max: 1 });
      try {
        // A database-local catalogue fixture, without creating a cluster-wide RDS role.
        await pool.query("CREATE VIEW public.pg_roles AS SELECT 'rdsadmin'::name AS rolname");
        const managed = new URL(url);
        managed.searchParams.set("options", "-c search_path=public,pg_catalog");
        for (const args of [[], ["--env", "test"], ["--env", "staging"]]) {
          const result = await run("seed", args, { DATABASE_URL: managed.toString() });
          expect(result.code).toBe(1);
          expect(result.out).toEqual([]);
          expect(result.err[0]).toMatchObject({ name: "DemoCommandError" });
          expect(String(result.err[0])).toContain("managed server (RDS)");
        }
      } finally {
        await pool.end();
      }
    });
  });

  it("seeds a migrated database, naming the environment, from --env, APP_ENV or the default", async () => {
    await withTemporaryDatabase(async (url) => {
      const pool = createPool({ connectionString: url, max: 1 });
      try {
        await migrate(pool, MIGRATIONS);
      } finally {
        await pool.end();
      }
      for (const [args, appEnv, env] of [
        [["--env", "development"], "test", "development"],
        [[], "test", "test"],
        [[], undefined, "development"],
      ] as const) {
        const result = await run("seed", [...args], { DATABASE_URL: url, APP_ENV: appEnv });
        expect(result.code, env).toBe(0);
        expect(JSON.parse(result.out[0] ?? "{}")).toEqual({
          msg: "seed",
          env,
          matchingConfig: expect.any(Number),
          identities: 3,
        });
      }
    });
  });

  it("ends with 1 when the database has no tables to seed", async () => {
    await withTemporaryDatabase(async (url) => {
      const result = await run("seed", [], { DATABASE_URL: url });
      expect(result.code).toBe(1);
      expect(result.err.join("\n")).toMatch(/Failed query: insert into "matching_config"/);
    });
  });
});

describe("pnpm --filter @kuutti/db moderator", () => {
  let url = "";
  let pool: Pool;
  let release: () => void = () => undefined;
  let dropped: Promise<void> = Promise.resolve();
  /** Whoever runs the command, by their own identity id (#192). */
  let me = "";
  let as: string[] = [];

  beforeAll(async () => {
    // One temporary database for the block, dropped when it ends.
    await new Promise<void>((ready) => {
      dropped = withTemporaryDatabase(async (temporary) => {
        url = temporary;
        ready();
        await new Promise<void>((done) => {
          release = done;
        });
      });
    });
    pool = createPool({ connectionString: url, max: 2 });
    await migrate(pool, MIGRATIONS);
  });

  afterAll(async () => {
    await pool.end();
    release();
    await dropped;
  });

  beforeEach(async () => {
    // audit_log refuses every delete before five years: its triggers rest while a test's rows go.
    await pool.query("ALTER TABLE audit_log DISABLE TRIGGER USER");
    await pool.query("DELETE FROM audit_log");
    await pool.query("ALTER TABLE audit_log ENABLE TRIGGER USER");
    await pool.query("DELETE FROM admin_session");
    await pool.query("DELETE FROM moderator_roles");
    await pool.query("DELETE FROM identity");
    me = await identity(100);
    as = ["--as", me];
  });

  const hmac = (n: number) => n.toString(16).padStart(64, "a");
  const identity = async (n: number, fields: { standing?: string; at?: string | null } = {}) => {
    const { rows } = await pool.query<{ id: string }>(
      "INSERT INTO identity (hetu_hmac, standing, authenticated_at) VALUES ($1, $2, $3) RETURNING id",
      [hmac(n), fields.standing ?? "ok", fields.at ?? null],
    );
    return rows[0]?.id as string;
  };
  const moderator = (args: string[], appEnv?: string) =>
    run("moderator", args, { DATABASE_URL: url, APP_ENV: appEnv });
  const granting = (n: number, role: string) => [
    ...["grant", hmac(n), role, "--by", "Maintainer"],
    ...as,
  ];
  const grant = (n: number, role: string) => moderator(granting(n, role));
  const revoke = (n: number) => moderator(["revoke", hmac(n), ...as]);
  /** The audit rows, oldest first, as they stand in the table. */
  const audited = async () =>
    (
      await pool.query(
        "SELECT at, actor_identity_id, action, subject_type, subject_id, detail FROM audit_log ORDER BY at, id",
      )
    ).rows;
  const roles = async () =>
    (await pool.query("SELECT identity_id, role, granted_by, granted_at FROM moderator_roles"))
      .rows;

  const USAGE =
    "usage: moderator grant <hetu_hmac> <moderator|admin> --by <name> --as <your identity id> [--mail <address>] | revoke <hetu_hmac> --as <your identity id> | list | recent";

  it("refuses to start without DATABASE_URL", async () => {
    expect(await run("moderator", ["list"], {})).toMatchObject({
      code: 2,
      err: ["DATABASE_URL is not set"],
    });
  });

  it("refuses production unless --env production is given on purpose", async () => {
    expect(await moderator(["list"], "production")).toMatchObject({
      code: 2,
      err: ["refusing production without --env production"],
    });
    expect(await moderator(["list", "--env", "production"], "production")).toEqual({
      code: 0,
      out: ["no staff roles"],
      err: [],
    });
    expect(await moderator(["list", "--env", "development"], "production")).toMatchObject({
      code: 2,
      err: ["refusing production without --env production"],
    });
    expect(await moderator(["list", "--env=production"], "production")).toEqual({
      code: 0,
      out: ["no staff roles"],
      err: [],
    });
  });

  it("rolls back a role revocation if ending its sessions fails", async () => {
    const id = await identity(1);
    await grant(1, "moderator");
    await pool.query(
      `INSERT INTO admin_session (identity_id, role, access_hash, expires_at)
       VALUES ($1, 'moderator', 'failed-revoke', '2099-01-01T00:00:00Z')`,
      [id],
    );
    await pool.query(`CREATE FUNCTION reject_session_revoke() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'session revoke failed'; END $$`);
    await pool.query(`CREATE TRIGGER reject_session_revoke BEFORE UPDATE ON admin_session
      FOR EACH ROW EXECUTE FUNCTION reject_session_revoke()`);
    try {
      await expect(revoke(1)).rejects.toThrow("session revoke failed");
      expect(
        (await pool.query("SELECT role FROM moderator_roles WHERE identity_id = $1", [id])).rows,
      ).toEqual([{ role: "moderator" }]);
      expect(
        (await pool.query("SELECT revoked_at FROM admin_session WHERE identity_id = $1", [id]))
          .rows,
      ).toEqual([{ revoked_at: null }]);
    } finally {
      await pool.query("DROP TRIGGER reject_session_revoke ON admin_session");
      await pool.query("DROP FUNCTION reject_session_revoke()");
    }
  });

  it("lists the identities that logged in last, newest first, at most five", async () => {
    await pool.query("DELETE FROM identity");
    expect((await moderator(["recent"])).out).toEqual(["no identities"]);
    const banned = await identity(1, { at: null, standing: "banned" });
    const ids: string[] = [];
    for (let n = 2; n <= 7; n += 1) ids[n] = await identity(n, { at: `2026-10-0${n}T12:00:00Z` });
    expect((await moderator(["recent"])).out).toEqual(
      [7, 6, 5, 4, 3].map((n) => `${hmac(n)} 2026-10-0${n}T12:00:00.000Z ok identity ${ids[n]}`),
    );
    await pool.query("DELETE FROM identity WHERE hetu_hmac <> $1", [hmac(1)]);
    expect((await moderator(["recent"])).out).toEqual([
      `${hmac(1)} never banned identity ${banned}`,
    ]);
  });

  it("reads the commands as pnpm hands them over, after a bare --, the way every runbook writes them", async () => {
    const id = await identity(1);
    expect(await moderator(["--", "list"])).toEqual({ code: 0, out: ["no staff roles"], err: [] });
    expect(await moderator(["--", "grant", hmac(1), "admin", "--by", "admin", ...as])).toEqual({
      code: 0,
      out: ["granted admin"],
      err: [],
    });
    expect((await moderator(["--", "recent"])).code).toBe(0);
    expect(await moderator(["--", "revoke", hmac(1), ...as])).toEqual({
      code: 0,
      out: ["revoked"],
      err: [],
    });
    const { rows } = await pool.query("SELECT 1 FROM moderator_roles WHERE identity_id = $1", [id]);
    expect(rows).toEqual([]);
  });

  it("refuses a --by name longer than the staff list shows, and takes one of 200 characters", async () => {
    const id = await identity(1);
    expect(
      await moderator(["grant", hmac(1), "moderator", "--by", "x".repeat(201), ...as]),
    ).toEqual({
      code: 2,
      out: [],
      err: ["--by is a name of at most 200 characters"],
    });
    const none = await pool.query("SELECT 1 FROM moderator_roles WHERE identity_id = $1", [id]);
    expect(none.rows).toEqual([]);
    expect(
      (await moderator(["grant", hmac(1), "moderator", "--by", "x".repeat(200), ...as])).out,
    ).toEqual(["granted moderator"]);
  });

  it("keeps the role when it is the same word as the --by name, and the flags in any order (#250, #310)", async () => {
    const id = await identity(1);
    expect(await moderator(["grant", hmac(1), "admin", "--by", "admin", ...as])).toEqual({
      code: 0,
      out: ["granted admin"],
      err: [],
    });
    expect(
      (await moderator(["--by", "moderator", ...as, "grant", hmac(1), "moderator"])).out,
    ).toEqual(["granted moderator"]);
    const { rows } = await pool.query<{ role: string; granted_by: string }>(
      "SELECT role, granted_by FROM moderator_roles WHERE identity_id = $1",
      [id],
    );
    expect(rows).toEqual([{ role: "moderator", granted_by: "moderator" }]);
  });

  it("keeps a nickname through a change of role, and takes it with the role (#929)", async () => {
    const [id, other] = [await identity(1), await identity(2)];
    await grant(1, "moderator");
    await grant(2, "moderator");
    await pool.query(
      "INSERT INTO staff_nickname (identity_id, nickname) VALUES ($1, 'Aino'), ($2, 'Bertta')",
      [id, other],
    );
    const nicknames = async () =>
      (
        await pool.query<{ nickname: string }>("SELECT nickname FROM staff_nickname ORDER BY 1")
      ).rows.map((row) => row.nickname);
    expect((await grant(1, "admin")).code).toBe(0);
    expect(await nicknames()).toEqual(["Aino", "Bertta"]);
    expect((await moderator(["revoke", hmac(1), ...as])).code).toBe(0);
    expect(await nicknames()).toEqual(["Bertta"]);
  });

  const mails = async () =>
    (await pool.query("SELECT identity_id, address, reports_told_at FROM staff_mail ORDER BY 2"))
      .rows;

  it("keeps the address given with a role, through a change of role, until the role goes, and never prints it (#929)", async () => {
    const id = await identity(1);
    expect(await moderator([...granting(1, "moderator"), "--mail", "aino@example.test"])).toEqual({
      code: 0,
      out: ["granted moderator, and the panel's mail goes to the address given"],
      err: [],
    });
    const given = [{ identity_id: id, address: "aino@example.test", reports_told_at: null }];
    expect(await mails()).toEqual(given);
    // Another role without the flag keeps it, and the list says nothing is missing.
    expect((await grant(1, "admin")).out).toEqual(["granted admin"]);
    expect(await mails()).toEqual(given);
    const listed = await moderator(["list"]);
    expect(listed.out).toEqual([expect.stringMatching(/^admin .* by Maintainer$/)]);
    expect((await moderator(["revoke", hmac(1), ...as])).code).toBe(0);
    expect(await mails()).toEqual([]);
  });

  it("gives an address to somebody who has the role already, and writes no audit row for it", async () => {
    await identity(1);
    await grant(1, "admin");
    const before = [await roles(), await audited()];
    expect((await moderator([...granting(1, "admin"), "--mail=a@example.test"])).out).toEqual([
      "already admin, and the panel's mail goes to the address given",
    ]);
    expect(await mails()).toMatchObject([{ address: "a@example.test" }]);
    expect([await roles(), await audited()]).toEqual(before);
  });

  it("starts a changed address anew, so that it is told of no report from before, and the same one again not", async () => {
    await identity(1);
    await moderator([...granting(1, "admin"), "--mail", "a@example.test"]);
    await pool.query(
      `UPDATE staff_mail SET given_at = '2026-10-01T00:00:00Z', summary_on = '2026-10-16',
                             reports_told_at = '2026-10-15T00:00:00Z'`,
    );
    const marks = async () =>
      (
        await pool.query(
          `SELECT address, given_at > '2026-10-01T00:00:00Z' AS anew, summary_on::text, reports_told_at
             FROM staff_mail`,
        )
      ).rows;
    await moderator([...granting(1, "admin"), "--mail", "a@example.test"]);
    const reports_told_at = new Date("2026-10-15T00:00:00Z");
    expect(await marks()).toEqual([
      { address: "a@example.test", anew: false, summary_on: "2026-10-16", reports_told_at },
    ]);
    await moderator([...granting(1, "admin"), "--mail", "b@example.test"]);
    expect(await marks()).toEqual([
      { address: "b@example.test", anew: true, summary_on: null, reports_told_at: null },
    ]);
  });

  it.each([
    ["no address", ["grant", "HMAC", "admin", "--by", "Maintainer", "--mail", "aino"]],
    ["one given with revoke", ["revoke", "HMAC", "--mail", "aino@example.test"]],
  ])("refuses --mail with %s, and changes nothing", async (_, args) => {
    await identity(1);
    await grant(1, "moderator");
    const before = await roles();
    expect(
      await moderator([...args.map((arg) => (arg === "HMAC" ? hmac(1) : arg)), ...as]),
    ).toEqual({ code: 2, out: [], err: ["--mail is an e-mail address, given with grant"] });
    expect(await roles()).toEqual(before);
    expect(await mails()).toEqual([]);
  });

  it("grants a role to an identity in good standing, and changes it when granted again", async () => {
    const id = await identity(1);
    expect(await grant(1, "moderator")).toEqual({
      code: 0,
      out: ["granted moderator"],
      err: [],
    });
    expect((await grant(1, "admin")).out).toEqual(["granted admin"]);
    const { rows } = await pool.query<{ role: string; granted_by: string }>(
      "SELECT role, granted_by FROM moderator_roles WHERE identity_id = $1",
      [id],
    );
    expect(rows).toEqual([{ role: "admin", granted_by: "Maintainer" }]);
    const listed = await moderator(["list"]);
    expect(listed.out).toEqual([
      expect.stringMatching(
        new RegExp(
          `^admin {6}${hmac(1)} identity ${id} granted \\S+Z by Maintainer \\(no --mail\\)$`,
        ),
      ),
    ]);
  });

  it.each([
    ["no role", ["grant", "HMAC", "--by", "Maintainer"]],
    ["a role that does not exist", ["grant", "HMAC", "owner", "--by", "Maintainer"]],
    ["no name of who grants it", ["grant", "HMAC", "moderator"]],
    [
      "the researcher's role, gone with research (ADR-071)",
      ["grant", "HMAC", "researcher", "--by", "Maintainer"],
    ],
  ])("refuses a grant with %s", async (_, args) => {
    await identity(1);
    const result = await moderator([...args.map((arg) => (arg === "HMAC" ? hmac(1) : arg)), ...as]);
    expect(result).toMatchObject({
      code: 2,
      err: [USAGE],
    });
    expect((await pool.query("SELECT 1 FROM moderator_roles")).rowCount).toBe(0);
  });

  it("refuses a flag without its grantor before any role is written", async () => {
    expect(await moderator(["grant", hmac(1), "moderator", "--by"])).toMatchObject({
      code: 2,
      err: ["--by takes a value"],
    });
    expect((await pool.query("SELECT 1 FROM moderator_roles")).rowCount).toBe(0);
  });

  it.each([
    ["change", ["grant", hmac(1), "admin", "--by", "Maintainer"]],
    ["revoke", ["revoke", hmac(1)]],
  ])("names the id given to a %s without its --as", async (_, args) => {
    await pool.query(
      "INSERT INTO moderator_roles (identity_id, role, granted_by) VALUES ($1, 'moderator', 'Maintainer')",
      [await identity(1)],
    );
    expect(await moderator([...args, me])).toMatchObject({
      code: 2,
      err: [`unexpected argument ${me}`],
    });
    expect(await roles()).toMatchObject([{ role: "moderator" }]);
    expect(await audited()).toEqual([]);
  });

  it.each(["suspended", "banned"])("refuses a role to a %s identity", async (standing) => {
    await identity(1, { standing });
    expect(await grant(1, "moderator")).toMatchObject({
      code: 1,
      err: [`identity standing is ${standing}; not granting`],
    });
    expect(await roles()).toEqual([]);
    expect(await audited()).toEqual([]);
  });

  it.each([
    ["no hetu_hmac", ["grant"]],
    ["a hetu_hmac that is not 64 hex digits", ["revoke", "a".repeat(63)]],
    ["a hetu_hmac with a letter outside hex", ["revoke", `${"a".repeat(63)}g`]],
  ])("answers with the usage for %s", async (_, args) => {
    expect(await moderator(args)).toMatchObject({
      code: 2,
      err: [USAGE],
    });
  });

  it("names an identity that never logged in, and a command it does not know", async () => {
    expect(await revoke(9)).toMatchObject({
      code: 1,
      err: ["no identity with that hetu_hmac: the person has to have logged in once"],
    });
    await identity(9);
    expect(await moderator(["promote", hmac(9)])).toMatchObject({
      code: 2,
      err: [USAGE],
    });
  });

  it("takes an upper-case hetu_hmac as given, and an upper-case identity id", async () => {
    await pool.query("INSERT INTO identity (hetu_hmac) VALUES ($1)", ["F".repeat(64)]);
    expect(
      (await moderator(["grant", "F".repeat(64), "admin", "--by", "M", "--as", me.toUpperCase()]))
        .out,
    ).toEqual(["granted admin"]);
    expect(await audited()).toMatchObject([{ actor_identity_id: me }]);
  });

  it("revokes a role and ends the identity's live admin sessions, and says when there was none", async () => {
    const id = await identity(1);
    await grant(1, "moderator");
    await pool.query(
      `INSERT INTO admin_session (identity_id, role, access_hash, expires_at, revoked_at) VALUES
       ($1, 'moderator', 'live', now() + interval '8 hours', NULL),
       ($1, 'moderator', 'ended', now() + interval '8 hours', '2026-01-01T00:00:00Z')`,
      [id],
    );
    expect(await revoke(1)).toEqual({ code: 0, out: ["revoked"], err: [] });
    const sessions = await pool.query<{ access_hash: string; revoked_at: Date }>(
      "SELECT access_hash, revoked_at FROM admin_session ORDER BY access_hash",
    );
    expect(sessions.rows.map((row) => row.access_hash)).toEqual(["ended", "live"]);
    expect(sessions.rows.every((row) => row.revoked_at instanceof Date)).toBe(true);
    // The session revoked earlier keeps its own time.
    expect(sessions.rows[0]?.revoked_at.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect((await revoke(1)).out).toEqual(["no role to revoke"]);
    expect((await moderator(["list"])).out).toEqual(["no staff roles"]);
  });

  it("ends a session left behind by a role that is gone already", async () => {
    const id = await identity(1);
    await pool.query(
      `INSERT INTO admin_session (identity_id, role, access_hash, expires_at)
       VALUES ($1, 'moderator', 'left behind', '2099-01-01T00:00:00Z')`,
      [id],
    );
    expect((await revoke(1)).out).toEqual(["no role to revoke"]);
    const { rows } = await pool.query("SELECT revoked_at FROM admin_session");
    expect(rows).toEqual([{ revoked_at: expect.any(Date) }]);
  });

  it("ends such a session before a grant could revive it, and leaves a member of staff theirs", async () => {
    const session = async (id: string, hash: string) =>
      pool.query(
        `INSERT INTO admin_session (identity_id, role, access_hash, expires_at)
         VALUES ($1, 'moderator', $2, '2099-01-01T00:00:00Z')`,
        [id, hash],
      );
    const live = async () =>
      (await pool.query("SELECT access_hash FROM admin_session WHERE revoked_at IS NULL")).rows;
    const id = await identity(1);
    await session(id, "left behind");
    expect((await grant(1, "moderator")).out).toEqual(["granted moderator"]);
    expect(await live()).toEqual([]);
    await session(id, "their own");
    await grant(1, "moderator");
    await grant(1, "admin");
    expect(await live()).toEqual([{ access_hash: "their own" }]);
  });

  // The audit log's rows about a role (#192, ADR-006 §5; features/safety/audit.feature).

  it("A staff role given, changed or taken away is one audit row by the identity the run names", async () => {
    const id = await identity(1);
    expect((await grant(1, "moderator")).out).toEqual(["granted moderator"]);
    const [given] = await roles();
    expect((await grant(1, "admin")).out).toEqual(["granted admin"]);
    const [changed] = await roles();
    expect((await revoke(1)).out).toEqual(["revoked"]);

    const row = { actor_identity_id: me, subject_type: "identity", subject_id: id };
    const rows = await audited();
    expect(rows).toEqual([
      // The role's own time, which the staff list shows.
      {
        ...row,
        action: "role.grant",
        detail: { from: null, to: "moderator" },
        at: given.granted_at,
      },
      {
        ...row,
        action: "role.change",
        detail: { from: "moderator", to: "admin" },
        at: changed.granted_at,
      },
      {
        ...row,
        action: "role.revoke",
        detail: { from: "admin", to: null },
        at: expect.any(Date),
      },
    ]);
    // Neither person's hash, and not the name typed after --by.
    const text = JSON.stringify(rows);
    for (const kept of [hmac(1), hmac(100), "Maintainer"]) expect(text).not.toContain(kept);
  });

  it("A run that changes no staff role writes no audit row", async () => {
    await identity(1);
    expect(await revoke(1)).toEqual({ code: 0, out: ["no role to revoke"], err: [] });
    expect(await audited()).toEqual([]);

    await grant(1, "moderator");
    const [before] = await roles();
    const again = ["grant", hmac(1), "moderator", "--by", "Somebody else", ...as];
    expect(await moderator(again)).toEqual({ code: 0, out: ["already moderator"], err: [] });
    // The role still says who gave it and when, as its one row does.
    expect(await roles()).toEqual([before]);
    expect(await audited()).toHaveLength(1);
  });

  it("lets a database's first admin name themselves", async () => {
    expect((await grant(100, "admin")).out).toEqual(["granted admin"]);
    expect(await audited()).toMatchObject([
      { actor_identity_id: me, action: "role.grant", subject_id: me },
    ]);
  });

  describe.each([
    ["a grant", (n: number) => ["grant", hmac(n), "admin", "--by", "Maintainer"]],
    ["a revoke", (n: number) => ["revoke", hmac(n)]],
  ])("%s by nobody known", (_, args) => {
    it.each([
      ["no --as", [], 2, /^--as is your own identity id/],
      ["a hetu_hmac for the id", ["--as", hmac(100)], 2, /^--as is your own identity id/],
      ["a name for the id", ["--as", "Maintainer"], 2, /^--as is your own identity id/],
      [
        "the id of no identity",
        ["--as", "00000000-0000-4000-8000-000000000192"],
        1,
        /^no identity with the id --as names/,
      ],
    ])("is refused with %s, and the role and its sessions stand", async (_how, who, code, said) => {
      const id = await identity(1);
      await grant(1, "moderator");
      await pool.query(
        `INSERT INTO admin_session (identity_id, role, access_hash, expires_at)
         VALUES ($1, 'moderator', 'stands', '2099-01-01T00:00:00Z')`,
        [id],
      );
      const before = { roles: await roles(), audited: await audited() };
      expect(await moderator([...args(1), ...who])).toEqual({
        code,
        out: [],
        err: [expect.stringMatching(said)],
      });
      expect({ roles: await roles(), audited: await audited() }).toEqual(before);
      expect((await pool.query("SELECT revoked_at FROM admin_session")).rows).toEqual([
        { revoked_at: null },
      ]);
    });
  });

  describe.each(["audit_log", "moderator_roles"])("when %s refuses the write", (table) => {
    beforeEach(async () => {
      await pool.query(`CREATE FUNCTION refuse_write() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'write refused'; END $$`);
    });
    afterEach(async () => {
      await pool.query("DROP FUNCTION refuse_write() CASCADE");
    });

    it.each([
      ["a grant", null, () => grant(1, "moderator")],
      ["a change", "moderator", () => grant(1, "admin")],
      ["a revoke", "moderator", () => revoke(1)],
    ] as const)("%s leaves neither the role nor its audit row", async (_, held, act) => {
      await identity(1);
      if (held) await grant(1, held);
      const before = { roles: await roles(), audited: await audited() };
      await pool.query(`CREATE TRIGGER refuse_write BEFORE INSERT OR UPDATE OR DELETE ON ${table}
        FOR EACH ROW EXECUTE FUNCTION refuse_write()`);
      await expect(act()).rejects.toThrow("write refused");
      expect({ roles: await roles(), audited: await audited() }).toEqual(before);
    });
  });

  describe("beside another connection", () => {
    /** Asks Postgres until the command waits for a lock (true), or has ended without (false). */
    const waits = async (command: Promise<unknown>): Promise<boolean> => {
      let ended = false;
      const end = () => {
        ended = true;
      };
      command.then(end, end);
      for (;;) {
        const { rowCount } = await pool.query(
          `SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
             AND application_name = 'kuutti-moderator-cli' AND cardinality(pg_blocking_pids(pid)) > 0`,
        );
        if (rowCount) return true;
        if (ended) return false;
      }
    };
    const beside = async (work: (other: PoolClient) => Promise<void>) => {
      const other = await pool.connect();
      try {
        await other.query("BEGIN");
        await work(other);
      } finally {
        await other.query("ROLLBACK");
        other.release();
      }
    };

    it("waits for a run about the same person, and its row starts from the role that one left", async () => {
      const id = await identity(1);
      await beside(async (other) => {
        await other.query("SELECT 1 FROM identity WHERE id = $1 FOR NO KEY UPDATE", [id]);
        await other.query(
          "INSERT INTO moderator_roles (identity_id, role, granted_by) VALUES ($1, 'moderator', 'the other run')",
          [id],
        );
        const command = grant(1, "admin");
        expect(await waits(command)).toBe(true);
        await other.query("COMMIT");
        expect((await command).out).toEqual(["granted admin"]);
      });
      expect(await audited()).toMatchObject([
        { action: "role.change", detail: { from: "moderator", to: "admin" } },
      ]);
    });

    it("leaves the person free to be named as an actor meanwhile, so two admins acting on each other cannot deadlock", async () => {
      const id = await identity(1);
      await beside(async (other) => {
        // The role's write waits here, with the person's row already locked.
        await other.query("LOCK TABLE moderator_roles IN SHARE MODE");
        const command = grant(1, "admin");
        expect(await waits(command)).toBe(true);
        // What an audit row naming this person as its actor asks of their row.
        const share = "SELECT 1 FROM identity WHERE id = $1 FOR KEY SHARE NOWAIT";
        const free = await other.query(share, [id]).then(
          () => true,
          (error: Error) => error.message,
        );
        await other.query("ROLLBACK");
        expect((await command).out).toEqual(["granted admin"]);
        expect(free).toBe(true);
      });
    });
  });
});
