import { randomUUID } from "node:crypto";
import { STAFF_NICKNAME_MAX, StaffList, StaffNickname } from "@kuutti/schema";
import { type App, createApp } from "../app.ts";
import { sweepAdminSessions } from "../identity/index.ts";
import { signedInAccount, staffSession } from "../test/account.ts";
import { errorCode } from "../test/answers.ts";
import {
  captureLogger,
  describe,
  expect,
  jsonHeaders,
  type TestContext,
  test,
  testConfig,
} from "../test/harness.ts";
import { auditRows } from "../test/reports.ts";

// The staff list through the app (#310): the list against moderator_roles
// and the latest admin_session, a revoked role gone, what a moderator reads of
// it (#929), and no audit row for the read; the nicknames (#929): who may set
// whose, and the audit row that says so without the words; and the panel's
// guard in each of its variants, on the audit reader too (#309). The rollback
// after each test takes its rows back with everything else.

type Headers = Record<string, string>;

const staffList = (app: App, headers: Headers) => app.request("/admin/staff", { headers });
const nameAs = (app: App, headers: Headers, accountId: string, body: unknown) =>
  app.request(`/admin/staff/${accountId}/nickname`, {
    method: "POST",
    headers: jsonHeaders(headers),
    body: JSON.stringify(body),
  });
/** The audit reader, asked bare: the guard test holds it to the staff routes' variants. */
const audit = (app: App, headers: Headers) => app.request("/admin/audit", { headers });

async function memberIn(
  ctx: TestContext,
  label: string,
  role: "moderator" | "admin",
  grantedAt: string,
  grantedBy: string,
): Promise<string> {
  const { rows } = await ctx.client.query<{ id: string }>(
    "INSERT INTO identity (hetu_hmac) VALUES (encode(sha256(convert_to($1, 'UTF8')), 'hex')) RETURNING id",
    [`kuutti test staff list: ${label}`],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error("test identity not written");
  await ctx.client.query(
    "INSERT INTO moderator_roles (identity_id, role, granted_at, granted_by) VALUES ($1, $2, $3, $4)",
    [id, role, grantedAt, grantedBy],
  );
  return id;
}

/** The member's own account in the app, which is how a nickname names them. */
async function accountOf(ctx: TestContext, identityId: string): Promise<string> {
  const { rows } = await ctx.client.query<{ id: string }>(
    `INSERT INTO account (identity_id, state, birth_year, birth_month)
     VALUES ($1, 'active', 1990, 6) RETURNING id`,
    [identityId],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error("test account not written");
  return id;
}

/** A member of staff signed in to the panel, with an account of their own. */
async function memberWithAccount(ctx: TestContext, role: "moderator" | "admin") {
  const session = await staffSession(ctx.client, role);
  return { ...session, accountId: await accountOf(ctx, session.identityId) };
}

/** A panel sign-in that started at `createdAt`; revoked and long expired, since a past sign-in is still one. */
async function signInAt(
  ctx: TestContext,
  identityId: string,
  role: string,
  createdAt: string,
): Promise<void> {
  await ctx.client.query(
    `INSERT INTO admin_session (identity_id, role, access_hash, created_at, expires_at, last_used_at, revoked_at)
     VALUES ($1, $2, $3, $4, $4::timestamptz + interval '8 hours', $4, $4::timestamptz + interval '1 hour')`,
    [identityId, role, `test-hash-${identityId}-${createdAt}`, createdAt],
  );
}

/** moderator_roles as an admin should read it, with the latest session, the account and the nickname read on their own. */
async function table(ctx: TestContext, reader: { identityId: string }) {
  const { rows } = await ctx.client.query<{
    identity_id: string;
    role: string;
    granted_at: Date;
    granted_by: string;
  }>(
    "SELECT identity_id, role, granted_at, granted_by FROM moderator_roles ORDER BY granted_at, identity_id",
  );
  const out = [];
  for (const r of rows) {
    const latest = await ctx.client.query<{ created_at: Date }>(
      "SELECT created_at FROM admin_session WHERE identity_id = $1 ORDER BY created_at DESC LIMIT 1",
      [r.identity_id],
    );
    const account = await ctx.client.query<{ id: string }>(
      "SELECT id FROM account WHERE identity_id = $1 AND state <> 'deleted'",
      [r.identity_id],
    );
    const named = await ctx.client.query<{ nickname: string }>(
      "SELECT nickname FROM staff_nickname WHERE identity_id = $1",
      [r.identity_id],
    );
    out.push({
      accountId: account.rows[0]?.id ?? null,
      role: r.role,
      nickname: named.rows[0]?.nickname ?? null,
      self: r.identity_id === reader.identityId,
      nameable: account.rows[0] !== undefined,
      record: {
        identityId: r.identity_id,
        grantedAt: r.granted_at.toISOString(),
        grantedBy: r.granted_by,
        lastSignInAt: latest.rows[0]?.created_at.toISOString() ?? null,
      },
    });
  }
  return out;
}

async function staff(app: App, headers: Headers): Promise<StaffList> {
  const response = await staffList(app, headers);
  expect(response.status).toBe(200);
  return StaffList.parse(await response.json());
}

/** The nickname each account goes by in the list, as this reader is given it. */
const nicknames = async (app: App, headers: Headers) =>
  Object.fromEntries((await staff(app, headers)).items.map((m) => [m.accountId, m.nickname]));

describe("GET /admin/staff", () => {
  test("the list matches moderator_roles: role, grant time, grantor and last sign-in, oldest grant first", async ({
    ctx,
  }) => {
    const admin = await staffSession(ctx.client, "admin");
    await ctx.client.query(
      "UPDATE moderator_roles SET granted_at = '2026-09-01T10:00:00.000Z' WHERE identity_id = $1",
      [admin.identityId],
    );
    // Written out of grant order.
    const moderator = await memberIn(ctx, "m", "moderator", "2026-03-01T08:00:00.000Z", "nikolai");
    const first = await memberIn(
      ctx,
      "f",
      "moderator",
      "2026-01-15T12:30:00.250Z",
      "nikolai (cli)",
    );
    const second = await memberIn(ctx, "a", "admin", "2026-06-30T21:00:00.000Z", "maintainer");
    await signInAt(ctx, moderator, "moderator", "2026-10-10T07:00:00.000Z");
    const { rows } = await ctx.client.query<{ created_at: Date }>(
      "SELECT created_at FROM admin_session WHERE id = $1",
      [admin.sessionId],
    );
    const readerSignedIn = rows[0]?.created_at.toISOString();

    const list = await staff(ctx.app, admin.headers);
    expect(list.items).toEqual(await table(ctx, admin));
    expect(list.items.map((m) => ({ role: m.role, self: m.self, ...m.record }))).toEqual([
      {
        role: "moderator",
        self: false,
        identityId: first,
        grantedAt: "2026-01-15T12:30:00.250Z",
        grantedBy: "nikolai (cli)",
        lastSignInAt: null,
      },
      {
        role: "moderator",
        self: false,
        identityId: moderator,
        grantedAt: "2026-03-01T08:00:00.000Z",
        grantedBy: "nikolai",
        lastSignInAt: "2026-10-10T07:00:00.000Z",
      },
      {
        role: "admin",
        self: false,
        identityId: second,
        grantedAt: "2026-06-30T21:00:00.000Z",
        grantedBy: "maintainer",
        lastSignInAt: null,
      },
      {
        role: "admin",
        self: true,
        identityId: admin.identityId,
        grantedAt: "2026-09-01T10:00:00.000Z",
        grantedBy: "test",
        lastSignInAt: readerSignedIn,
      },
    ]);
  });

  test("the last sign-in is the latest session's start, of two, and only the member's own", async ({
    ctx,
  }) => {
    const admin = await staffSession(ctx.client, "admin");
    const twice = await memberIn(ctx, "twice", "moderator", "2026-02-01T00:00:00.000Z", "nikolai");
    const never = await memberIn(ctx, "never", "moderator", "2026-02-02T00:00:00.000Z", "nikolai");
    const once = await memberIn(ctx, "once", "moderator", "2026-02-03T00:00:00.000Z", "nikolai");
    // The later one first, so the answer is not the row written last.
    await signInAt(ctx, twice, "moderator", "2026-10-14T07:30:00.000Z");
    await signInAt(ctx, twice, "moderator", "2026-10-01T08:00:00.000Z");
    // Somebody else's later sign-in is not theirs.
    await signInAt(ctx, once, "moderator", "2026-10-15T06:00:00.000Z");
    const list = await staff(ctx.app, admin.headers);
    const last = (id: string) =>
      list.items.find((m) => m.record?.identityId === id)?.record?.lastSignInAt;
    expect(last(twice)).toBe("2026-10-14T07:30:00.000Z");
    expect(last(never)).toBeNull();
    expect(last(once)).toBe("2026-10-15T06:00:00.000Z");
  });

  test("the last sign-in outlives the night's sweep of ended sessions (#310, ADR-006)", async ({
    ctx,
  }) => {
    const admin = await staffSession(ctx.client, "admin");
    const twice = await memberIn(ctx, "twice", "moderator", "2026-02-01T00:00:00.000Z", "nikolai");
    // Both sessions ended long ago: the sweep keeps the newer, and the list still says it.
    await signInAt(ctx, twice, "moderator", "2026-10-01T08:00:00.000Z");
    await signInAt(ctx, twice, "moderator", "2026-10-14T07:30:00.000Z");
    await sweepAdminSessions({ db: ctx.client, now: () => new Date("2026-10-16T02:00:00.000Z") });
    const list = await staff(ctx.app, admin.headers);
    expect(list.items.find((m) => m.record?.identityId === twice)?.record?.lastSignInAt).toBe(
      "2026-10-14T07:30:00.000Z",
    );
    const { rows } = await ctx.client.query(
      "SELECT created_at FROM admin_session WHERE identity_id = $1",
      [twice],
    );
    expect(rows).toHaveLength(1);
  });

  test("a revoked role is gone from the list, its sessions and identity notwithstanding", async ({
    ctx,
  }) => {
    const admin = await staffSession(ctx.client, "admin");
    const kept = await memberIn(ctx, "kept", "moderator", "2026-04-01T00:00:00.000Z", "nikolai");
    const gone = await memberIn(ctx, "gone", "moderator", "2026-04-02T00:00:00.000Z", "nikolai");
    await signInAt(ctx, gone, "moderator", "2026-10-12T09:00:00.000Z");
    const ids = async () =>
      (await staff(ctx.app, admin.headers)).items.map((m) => m.record?.identityId);
    expect(await ids()).toContain(gone);
    // What the maintainer's tool does to revoke (packages/db/src/cli/moderator.ts).
    await ctx.client.query("DELETE FROM moderator_roles WHERE identity_id = $1", [gone]);
    const after = await ids();
    expect(after).not.toContain(gone);
    expect(after).toContain(kept);
    expect((await staff(ctx.app, admin.headers)).items).toEqual(await table(ctx, admin));
  });

  test("members granted at the same instant are listed by identity id", async ({ ctx }) => {
    const admin = await staffSession(ctx.client, "admin");
    const same = "2026-05-05T05:05:05.000Z";
    const members = [
      await memberIn(ctx, "x", "moderator", same, "nikolai"),
      await memberIn(ctx, "y", "admin", same, "nikolai"),
      await memberIn(ctx, "z", "admin", same, "nikolai"),
    ];
    const listed = (await staff(ctx.app, admin.headers)).items
      .filter((m) => m.record?.grantedAt === same)
      .map((m) => m.record?.identityId);
    expect(listed).toEqual([...members].sort());
  });

  test("reading the list writes no audit row", async ({ ctx }) => {
    const admin = await staffSession(ctx.client, "admin");
    await memberIn(ctx, "m", "moderator", "2026-03-01T08:00:00.000Z", "nikolai");
    const before = await auditRows(ctx);
    await staff(ctx.app, admin.headers);
    expect(await auditRows(ctx)).toEqual(before);
  });
});

describe("what the staff list says of accounts, nicknames and levels (#929)", () => {
  test("a moderator reads account, role and nickname of everybody, and nothing of the record", async ({
    ctx,
  }) => {
    const reader = await memberWithAccount(ctx, "moderator");
    const peer = await memberWithAccount(ctx, "moderator");
    const admin = await memberWithAccount(ctx, "admin");
    const gone = await staffSession(ctx.client, "moderator");
    await nameAs(ctx.app, admin.headers, admin.accountId, { nickname: "Aino" });
    const response = await staffList(ctx.app, reader.headers);
    expect(response.status).toBe(200);
    const body = await response.text();
    const { items } = StaffList.parse(JSON.parse(body));
    const of = (accountId: string | null) => items.find((m) => m.accountId === accountId);
    expect(of(reader.accountId)).toEqual({
      accountId: reader.accountId,
      role: "moderator",
      nickname: null,
      self: true,
      nameable: true,
      record: null,
    });
    expect(of(peer.accountId)).toMatchObject({ self: false, nameable: true, record: null });
    expect(of(admin.accountId)).toEqual({
      accountId: admin.accountId,
      role: "admin",
      nickname: "Aino",
      self: false,
      nameable: false,
      record: null,
    });
    // On staff with no account: listed, with nothing to open and nothing to name them by.
    expect(of(null)).toMatchObject({ role: "moderator", nameable: false });
    // Not merely left out of the parse: no identity, grantor or sign-in in the answer itself.
    for (const { identityId } of [reader, peer, admin, gone])
      expect(body).not.toContain(identityId);
    expect(body).not.toMatch(/grantedBy|grantedAt|lastSignInAt|identityId/);
  });

  test("an account that was erased is not shown, and the account that came after it is", async ({
    ctx,
  }) => {
    const admin = await memberWithAccount(ctx, "admin");
    const member = await memberWithAccount(ctx, "moderator");
    const accounts = async () =>
      (await staff(ctx.app, admin.headers)).items
        .filter((m) => m.record?.identityId === member.identityId)
        .map((m) => m.accountId);
    await ctx.client.query("UPDATE account SET state = 'deleted' WHERE id = $1", [
      member.accountId,
    ]);
    expect(await accounts()).toEqual([null]);
    const next = await accountOf(ctx, member.identityId);
    expect(await accounts()).toEqual([next]);
  });
});

describe("POST /admin/staff/{id}/nickname (#929)", () => {
  test("everyone sets and clears their own, and the list says it to everybody", async ({ ctx }) => {
    for (const role of ["moderator", "admin"] as const) {
      const self = await memberWithAccount(ctx, role);
      const other = await memberWithAccount(ctx, "moderator");
      const set = await nameAs(ctx.app, self.headers, self.accountId, { nickname: "  Väinö 🐟 " });
      expect(set.status, role).toBe(200);
      expect(StaffNickname.parse(await set.json())).toEqual({ nickname: "Väinö 🐟" });
      expect((await nicknames(ctx.app, other.headers))[self.accountId]).toBe("Väinö 🐟");
      const again = await nameAs(ctx.app, self.headers, self.accountId, { nickname: "Vänni" });
      expect(again.status).toBe(200);
      expect((await nicknames(ctx.app, other.headers))[self.accountId]).toBe("Vänni");
      const cleared = await nameAs(ctx.app, self.headers, self.accountId, { nickname: null });
      expect(cleared.status).toBe(200);
      expect(await cleared.json()).toEqual({ nickname: null });
      expect((await nicknames(ctx.app, other.headers))[self.accountId]).toBeNull();
    }
  });

  test.for([
    ["moderator", "moderator", true],
    ["moderator", "admin", false],
    ["admin", "moderator", true],
    ["admin", "admin", true],
  ] as const)(
    "a %s and another %s's nickname: allowed %s",
    async ([by, whose, allowed], { ctx }) => {
      const reader = await memberWithAccount(ctx, by);
      const member = await memberWithAccount(ctx, whose);
      const third = await memberWithAccount(ctx, "admin");
      await nameAs(ctx.app, third.headers, member.accountId, { nickname: "Before" });
      const before = await auditRows(ctx);
      const listed = (await staff(ctx.app, reader.headers)).items.find(
        (m) => m.accountId === member.accountId,
      );
      // What the panel is told is what the route does.
      expect(listed?.nameable).toBe(allowed);
      for (const nickname of ["After", null]) {
        const response = await nameAs(ctx.app, reader.headers, member.accountId, { nickname });
        expect(response.status).toBe(allowed ? 200 : 403);
        if (!allowed) expect(await errorCode(response)).toBe("admin_forbidden");
        expect((await nicknames(ctx.app, reader.headers))[member.accountId]).toBe(
          allowed ? nickname : "Before",
        );
      }
      expect((await auditRows(ctx)).length).toBe(before.length + (allowed ? 2 : 0));
    },
  );

  test("the level is the role held at the request, not the one the session began with", async ({
    ctx,
  }) => {
    const demoted = await memberWithAccount(ctx, "admin");
    const admin = await memberWithAccount(ctx, "admin");
    await ctx.client.query("UPDATE moderator_roles SET role = 'moderator' WHERE identity_id = $1", [
      demoted.identityId,
    ]);
    const refused = await nameAs(ctx.app, demoted.headers, admin.accountId, { nickname: "X" });
    expect(refused.status).toBe(403);
    // And the other's: an admin made a moderator is a moderator's to name.
    const peer = await memberWithAccount(ctx, "moderator");
    const response = await nameAs(ctx.app, peer.headers, demoted.accountId, { nickname: "X" });
    expect(response.status).toBe(200);
  });

  test("a change is one audit row, by whom, of whom and which way, and neither it nor the log has the words", async ({
    ctx,
  }) => {
    const { logger, lines } = await captureLogger();
    const app = createApp({ db: ctx.client, logger, config: testConfig() });
    const admin = await memberWithAccount(ctx, "admin");
    const member = await memberWithAccount(ctx, "moderator");
    const before = (await auditRows(ctx)).length;
    for (const nickname of ["Secretname", "Secretname", null, null]) {
      expect((await nameAs(app, admin.headers, member.accountId, { nickname })).status).toBe(200);
    }
    // Saying again what stands changes nothing, so it writes nothing.
    const rows = (await auditRows(ctx)).slice(before);
    // One transaction gives both the same time, so which was first is not in them.
    expect(rows.map((row) => row.detail.nickname).sort()).toEqual(["cleared", "set"]);
    for (const row of rows) {
      expect(row).toMatchObject({
        actor_identity_id: admin.identityId,
        action: "staff.nickname",
        subject_type: "identity",
        subject_id: member.identityId,
      });
      expect(Object.keys(row.detail)).toEqual(["nickname"]);
    }
    expect(JSON.stringify(rows)).not.toContain("Secretname");
    expect(lines().filter((l) => l.msg === "staff nickname set")).toMatchObject([
      { staffIdentityId: admin.identityId, accountId: member.accountId, cleared: false },
      { staffIdentityId: admin.identityId, accountId: member.accountId, cleared: true },
    ]);
    expect(JSON.stringify(lines())).not.toContain("Secretname");
  });

  test("an audit row that cannot be written leaves the nickname as it was", async ({ ctx }) => {
    const admin = await memberWithAccount(ctx, "admin");
    await nameAs(ctx.app, admin.headers, admin.accountId, { nickname: "Before" });
    await ctx.client.query(
      "ALTER TABLE audit_log ADD CONSTRAINT refused_by_test CHECK (action <> 'staff.nickname') NOT VALID",
    );
    const response = await nameAs(ctx.app, admin.headers, admin.accountId, { nickname: "After" });
    expect(response.status).toBe(500);
    expect((await nicknames(ctx.app, admin.headers))[admin.accountId]).toBe("Before");
  });

  test("nobody who is not on staff has a nickname: an unknown account, a person's, an erased one", async ({
    ctx,
  }) => {
    const admin = await memberWithAccount(ctx, "admin");
    const person = await signedInAccount(ctx.client);
    const erased = await memberWithAccount(ctx, "moderator");
    await ctx.client.query("UPDATE account SET state = 'deleted' WHERE id = $1", [
      erased.accountId,
    ]);
    for (const id of [randomUUID(), person.accountId, erased.accountId]) {
      const response = await nameAs(ctx.app, admin.headers, id, { nickname: "X" });
      expect(response.status).toBe(404);
      expect(await errorCode(response)).toBe("not_found");
    }
    const { rows } = await ctx.client.query("SELECT 1 FROM staff_nickname");
    expect(rows).toEqual([]);
  });

  test("what is no nickname is refused with 400: empty, blank, too long, two lines, NUL, no text, none, another key, a bad id", async ({
    ctx,
  }) => {
    const admin = await memberWithAccount(ctx, "admin");
    for (const body of [
      { nickname: "" },
      { nickname: "   " },
      { nickname: "x".repeat(STAFF_NICKNAME_MAX + 1) },
      { nickname: "a\nb" },
      { nickname: "a\u0000b" },
      { nickname: "\u200b" },
      { nickname: 7 },
      {},
      { nickname: "X", role: "admin" },
    ]) {
      const response = await nameAs(ctx.app, admin.headers, admin.accountId, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
    expect((await nameAs(ctx.app, admin.headers, "not-an-id", { nickname: "X" })).status).toBe(400);
    const longest = "ä".repeat(STAFF_NICKNAME_MAX);
    const response = await nameAs(ctx.app, admin.headers, admin.accountId, { nickname: longest });
    expect(response.status).toBe(200);
    expect((await nicknames(ctx.app, admin.headers))[admin.accountId]).toBe(longest);
    // The table's own limit is the contract's.
    await expect(
      ctx.client.query("UPDATE staff_nickname SET nickname = nickname || 'x'"),
    ).rejects.toThrow("staff_nickname_length_check");
  });
});

// The panel's guard on each route, in each variant the code tells apart.
describe.for([
  ["GET /admin/audit", (app: App, headers: Headers) => audit(app, headers)],
  ["GET /admin/staff", staffList],
  [
    "POST /admin/staff/{id}/nickname",
    (app: App, headers: Headers) => nameAs(app, headers, randomUUID(), { nickname: "X" }),
  ],
] as const)("the panel's guard on %s", ([, call]) => {
  test("each variant of a missing or dead session is refused with 401 and its own code", async ({
    ctx,
  }) => {
    const member = await signedInAccount(ctx.client);
    const ended = await staffSession(ctx.client, "admin");
    await ctx.client.query("UPDATE admin_session SET revoked_at = now() WHERE id = $1", [
      ended.sessionId,
    ]);
    const demoted = await staffSession(ctx.client, "admin");
    await ctx.client.query("DELETE FROM moderator_roles WHERE identity_id = $1", [
      demoted.identityId,
    ]);
    const barred = await staffSession(ctx.client, "admin");
    await ctx.client.query("UPDATE identity SET standing = 'banned' WHERE id = $1", [
      barred.identityId,
    ]);
    const expired = await staffSession(ctx.client, "admin");
    await ctx.client.query(
      "UPDATE admin_session SET expires_at = now() - interval '1 minute' WHERE id = $1",
      [expired.sessionId],
    );
    const before = await auditRows(ctx);
    for (const [what, headers, code] of [
      ["no token", {}, "unauthenticated"],
      ["another scheme", { authorization: `Basic ${"A".repeat(43)}` }, "unauthenticated"],
      ["a malformed token", { authorization: "Bearer not-a-token" }, "unauthenticated"],
      ["an unknown token", { authorization: `Bearer ${"A".repeat(43)}` }, "unauthenticated"],
      ["a product session's token", member.headers, "unauthenticated"],
      ["an ended session", ended.headers, "session_revoked"],
      ["a role taken away", demoted.headers, "session_revoked"],
      ["a banned identity", barred.headers, "session_revoked"],
      ["an expired session", expired.headers, "session_expired"],
    ] as const) {
      const response = await call(ctx.app, headers);
      expect(response.status, what).toBe(401);
      expect(await errorCode(response), what).toBe(code);
    }
    expect(await auditRows(ctx)).toEqual(before);
  });
});

test("the audit log refuses a moderator with 403 admin_forbidden, and answers an admin (#309)", async ({
  ctx,
}) => {
  const refused = await audit(ctx.app, (await staffSession(ctx.client, "moderator")).headers);
  expect(refused.status).toBe(403);
  expect(await errorCode(refused)).toBe("admin_forbidden");
  const admin = await staffSession(ctx.client, "admin");
  expect((await audit(ctx.app, admin.headers)).status).toBe(200);
});
