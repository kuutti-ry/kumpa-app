/**
 * Grants, changes or removes a staff role (#49, rules/admin.md): the allowlist
 * is a moderator_roles row on an identity, found by its hetu_hmac. The API
 * never logs that value; `recent` lists the identities that logged in last,
 * in the app or on the panel, which records a known identity's login even
 * while it refuses it for want of a role (#202), so the person signs in once
 * and the maintainer grants the role to the row at the top. Run by the
 * maintainer against a database they can reach:
 *
 *   pnpm --filter @kuutti/db moderator -- recent
 *   pnpm --filter @kuutti/db moderator -- grant <hetu_hmac> moderator --by "<your name>" --as <your identity id> --mail <address>
 *   pnpm --filter @kuutti/db moderator -- revoke <hetu_hmac> --as <your identity id>
 *   pnpm --filter @kuutti/db moderator -- list
 *
 * A role given, changed or taken away writes one row to the audit log in the
 * same transaction (#192, ADR-006 §5), whose actor is the identity `--as`
 * names: whoever runs this, by their own word, since the tool knows only the
 * database's credential. `list` and `recent` show the id, as the panel's Staff
 * screen does; the first admin of a database names themselves. A run that
 * changes no role writes no row.
 *
 * `--mail` is where the person gets the panel's mail (#929, ADR-089): given with
 * the role, or later by the same grant again, which then changes the address
 * alone, and gone when the role is taken away. No output repeats it.
 *
 * Refuses production unless --env production is given on purpose.
 */
import {
  AccountEmail,
  ModeratorRole,
  type STAFF_ROLE_ACTIONS,
  type StaffRoleChange,
} from "@kuutti/schema";
import { createPool, transaction } from "../pool.ts";
import { argumentsOf } from "./arguments.ts";

/** As long as the staff list may show the name of who granted a role (StaffMember.grantedBy). */
const GRANTOR_MAX = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USAGE =
  "usage: moderator grant <hetu_hmac> <moderator|admin> --by <name> --as <your identity id> [--mail <address>] | revoke <hetu_hmac> --as <your identity id> | list | recent";

async function main(): Promise<number> {
  let parsed: ReturnType<typeof argumentsOf>;
  try {
    parsed = argumentsOf(process.argv.slice(2), ["--env", "--by", "--as", "--mail"]);
  } catch (error) {
    console.error((error as Error).message);
    return 2;
  }
  const [command, hetuHmac, role] = parsed.positionals;
  const arg = (name: string) => parsed.options[name];
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is not set");
    return 2;
  }
  const env = arg("--env") ?? process.env.APP_ENV ?? "development";
  if (
    (env === "production" || process.env.APP_ENV === "production") &&
    arg("--env") !== "production"
  ) {
    console.error("refusing production without --env production");
    return 2;
  }
  if (!["recent", "list", "grant", "revoke"].includes(command ?? "")) {
    console.error(USAGE);
    return 2;
  }
  const length = command === "grant" ? 3 : command === "revoke" ? 2 : 1;
  if (parsed.positionals.length > length) {
    console.error(`unexpected argument ${parsed.positionals[length]}`);
    return 2;
  }
  const pool = createPool({
    connectionString: url,
    max: 1,
    applicationName: "kuutti-moderator-cli",
  });
  try {
    if (command === "recent") {
      const { rows } = await pool.query<{
        id: string;
        hetu_hmac: string;
        authenticated_at: Date | null;
        standing: string;
      }>(
        "SELECT id, hetu_hmac, authenticated_at, standing FROM identity ORDER BY authenticated_at DESC NULLS LAST LIMIT 5",
      );
      for (const r of rows) {
        console.log(
          `${r.hetu_hmac} ${r.authenticated_at?.toISOString() ?? "never"} ${r.standing} identity ${r.id}`,
        );
      }
      if (rows.length === 0) console.log("no identities");
      return 0;
    }
    if (command === "list") {
      const { rows } = await pool.query<{
        identity_id: string;
        hetu_hmac: string;
        role: string;
        granted_at: Date;
        granted_by: string;
        mail: boolean;
      }>(
        `SELECT m.identity_id, i.hetu_hmac, m.role, m.granted_at, m.granted_by,
                EXISTS (SELECT 1 FROM staff_mail s WHERE s.identity_id = m.identity_id) AS mail
           FROM moderator_roles m JOIN identity i ON i.id = m.identity_id ORDER BY m.granted_at`,
      );
      for (const r of rows)
        console.log(
          `${r.role.padEnd(10)} ${r.hetu_hmac} identity ${r.identity_id} granted ${r.granted_at.toISOString()} by ${r.granted_by}${r.mail ? "" : " (no --mail)"}`,
        );
      if (rows.length === 0) console.log("no staff roles");
      return 0;
    }
    if (!hetuHmac || !/^[0-9a-f]{64}$/i.test(hetuHmac)) {
      console.error(USAGE);
      return 2;
    }
    const by = arg("--by");
    // What the person holds afterwards; a revoke takes no role, so it is null there.
    const to = ModeratorRole.safeParse(role).data ?? null;
    if (command === "grant" && (!to || !by)) {
      console.error(USAGE);
      return 2;
    }
    // The staff list's contract holds the name to 200 characters (#310).
    if (by && by.length > GRANTOR_MAX) {
      console.error(`--by is a name of at most ${GRANTOR_MAX} characters`);
      return 2;
    }
    const mail = arg("--mail");
    if (
      mail !== undefined &&
      (command !== "grant" || !AccountEmail.safeParse({ email: mail }).success)
    ) {
      console.error("--mail is an e-mail address, given with grant");
      return 2;
    }
    const actor = arg("--as");
    if (!actor || !UUID.test(actor)) {
      console.error(
        "--as is your own identity id, for the audit log: `list` and `recent` show it, and the panel's Staff screen",
      );
      return 2;
    }
    const { code, said } = await transaction(pool, async (tx) => {
      // The person's row is locked, so two runs about one person go one after
      // the other and each audit row's `from` is what the one before left. NO
      // KEY: the audit row's own foreign key takes a key share of the actor's
      // row, which two admins acting on each other would otherwise deadlock on.
      const identity = await tx.query<{ id: string; standing: string }>(
        "SELECT id, standing FROM identity WHERE hetu_hmac = $1 FOR NO KEY UPDATE",
        [hetuHmac],
      );
      const found = identity.rows[0];
      if (!found) {
        return {
          code: 1,
          said: "no identity with that hetu_hmac: the person has to have logged in once",
        };
      }
      if ((await tx.query("SELECT 1 FROM identity WHERE id = $1", [actor])).rowCount === 0) {
        return {
          code: 1,
          said: "no identity with the id --as names: you have to have logged in once",
        };
      }
      if (to && found.standing !== "ok") {
        return { code: 1, said: `identity standing is ${found.standing}; not granting` };
      }
      const held = await tx.query<{ role: ModeratorRole }>(
        "SELECT role FROM moderator_roles WHERE identity_id = $1",
        [found.id],
      );
      const from = held.rows[0]?.role ?? null;
      if (!to || !from) {
        // Nobody without a role keeps a staff session, so a grant revives none:
        // a sign-in that read the role just before a revoke can leave one behind.
        await tx.query(
          "UPDATE admin_session SET revoked_at = now() WHERE identity_id = $1 AND revoked_at IS NULL",
          [found.id],
        );
      }
      // Where the panel's mail goes, once the role it hangs on stands. A new
      // address starts anew: its first summary is tomorrow's, which has the
      // reports from before it. The same one again changes nothing.
      const address = async () => {
        if (!mail) return "";
        await tx.query(
          `INSERT INTO staff_mail (identity_id, address) VALUES ($1, $2)
           ON CONFLICT (identity_id) DO UPDATE
             SET address = EXCLUDED.address, given_at = now(), summary_on = NULL, reports_told_at = NULL
             WHERE staff_mail.address <> EXCLUDED.address`,
          [found.id, mail],
        );
        return ", and the panel's mail goes to the address given";
      };
      // The role does not change, so it keeps who granted it and when.
      if (from === to) {
        return { code: 0, said: to ? `already ${to}${await address()}` : "no role to revoke" };
      }
      const action: (typeof STAFF_ROLE_ACTIONS)[number] = !to
        ? "role.revoke"
        : from
          ? "role.change"
          : "role.grant";
      const detail: StaffRoleChange = { from, to };
      await tx.query(
        `INSERT INTO public.audit_log (actor_identity_id, action, subject_type, subject_id, detail)
         VALUES ($1, $2, 'identity', $3, $4)`,
        [actor, action, found.id, JSON.stringify(detail)],
      );
      if (to) {
        await tx.query(
          `INSERT INTO moderator_roles (identity_id, role, granted_by) VALUES ($1, $2, $3)
           ON CONFLICT (identity_id) DO UPDATE SET role = EXCLUDED.role, granted_by = EXCLUDED.granted_by, granted_at = now()`,
          [found.id, to, by],
        );
        return { code: 0, said: `granted ${to}${await address()}` };
      }
      await tx.query("DELETE FROM moderator_roles WHERE identity_id = $1", [found.id]);
      return { code: 0, said: "revoked" };
    });
    if (code === 0) console.log(said);
    else console.error(said);
    return code;
  } finally {
    await pool.end();
  }
}

process.exitCode = await main();
