import { InactivityMailPreference } from "@kuutti/schema";
import { expect } from "vitest";
import { createApp } from "../app.ts";
import { eraseAccount, sweepSessions } from "../identity/index.ts";
import { hashToken } from "../lib/auth-middleware.ts";
import type { MailMessage } from "../lib/mail.ts";
import { addressHash, isMailSuppressed, suppressHash } from "../lib/mail-suppression.ts";
import {
  confirmedAddress,
  type SignedIn,
  signedInAccount,
  signInAs,
  withMatchingConfig,
} from "../test/account.ts";
import { interleaved } from "../test/chat.ts";
import { openExport } from "../test/export.ts";
import { captureLogger, jsonHeaders, type TestContext, test, testConfig } from "../test/harness.ts";
import { exportInactivityMail, mailInactive, mailPreference } from "./inactivity.ts";
import { choicesOf } from "./notifications.ts";
import { unsubscribeLinkOf } from "./unsubscribe.ts";

const route = "/account/mail-preferences";
const base = "https://api.example.test/mail/unsubscribe/";
const start = new Date("2026-01-03T08:30:00Z");
const after = (days: number, ms = 0) => new Date(start.getTime() + days * 86_400_000 + ms);
const email = "quiet@example.test";

async function set(ctx: TestContext, who: { headers: Record<string, string> }, body: unknown) {
  return ctx.app.request(route, {
    method: "PUT",
    headers: jsonHeaders(who.headers),
    body: JSON.stringify(body),
  });
}
async function ready(ctx: TestContext, locale: string | null = "en", address = email) {
  const who = await signedInAccount(ctx.client);
  if (locale === null) {
    await ctx.client.query("UPDATE account SET email = $2 WHERE id = $1", [who.accountId, address]);
  } else {
    await confirmedAddress(ctx.client, who, address, locale);
  }
  await mailPreference(ctx.client, who.accountId, { enabled: true, at: start });
  await ctx.client.query("UPDATE account SET email_confirmed_at = $2 WHERE id = $1", [
    who.accountId,
    start,
  ]);
  await ctx.client.query("UPDATE session SET last_used_at = $2 WHERE account_id = $1", [
    who.accountId,
    start,
  ]);
  return who;
}
async function delivery(ctx: TestContext, at = after(90)) {
  const sent: MailMessage[] = [];
  const { logger, lines } = await captureLogger();
  const deps = {
    db: ctx.client,
    now: () => at,
    logger,
    unsubscribe: base,
    mailer: {
      send: async (message: MailMessage) => {
        sent.push(message);
      },
    },
  };
  return { sent, lines, deps };
}

test("Only the caller can opt in to an inactivity email", async ({ ctx }) => {
  const a = await signedInAccount(ctx.client);
  const b = await signedInAccount(ctx.client);
  const get = async (person: SignedIn) =>
    InactivityMailPreference.parse(
      await (await ctx.app.request(route, { headers: person.headers })).json(),
    );
  expect(await get(a)).toEqual({ enabled: false, days: 90 });
  const response = await set(ctx, a, { enabled: true });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ enabled: true, days: 90 });
  expect(await get(a)).toEqual({ enabled: true, days: 90 });
  expect(await get(b)).toEqual({ enabled: false, days: 90 });
  expect((await choicesOf(ctx.client, a.accountId)).map((c) => c.enabled)).toEqual([
    true,
    true,
    true,
    true,
  ]);
  await withMatchingConfig(ctx.client, { inactivity_mail_days: 180 });
  expect(await (await set(ctx, a, { enabled: false })).json()).toEqual({
    enabled: false,
    days: 180,
  });
  expect(await get(a)).toEqual({ enabled: false, days: 180 });
});

test("both methods require a session and the caller can only set a boolean", async ({ ctx }) => {
  const who = await signedInAccount(ctx.client);
  for (const headers of [{}, { authorization: "Bearer invalid" }] as Record<string, string>[]) {
    expect((await ctx.app.request(route, { headers })).status).toBe(401);
    expect((await set(ctx, { headers }, { enabled: true })).status).toBe(401);
  }
  for (const invalid of [
    {},
    { enabled: null },
    { enabled: "true" },
    { enabled: true, accountId: who.accountId },
    { enabled: true, days: 1 },
  ]) {
    expect((await set(ctx, who, invalid)).status).toBe(400);
  }
  const db = interleaved(ctx.client, /INSERT INTO inactivity_mail/, () =>
    ctx.client.query("UPDATE account SET state='deleted' WHERE id=$1", [who.accountId]),
  );
  const app = createApp({ db, logger: (await captureLogger()).logger, config: testConfig() });
  expect((await set({ ...ctx, app }, who, { enabled: true })).status).toBe(404);
  expect((await exportInactivityMail(ctx.client, who.accountId)).updatedAt).toBeNull();
});

test("Only a quiet account with permission and a deliverable address gets a reminder", async ({
  ctx,
}) => {
  const { deps, sent } = await delivery(ctx);
  for (const state of ["paused", "suspended", "banned", "deleted"]) {
    const who = await ready(ctx);
    await ctx.client.query("UPDATE account SET state=$2 WHERE id=$1", [who.accountId, state]);
  }
  const unconfirmed = await ready(ctx);
  await ctx.client.query("UPDATE account SET email_confirmed_at=NULL WHERE id=$1", [
    unconfirmed.accountId,
  ]);
  const fresh = await ready(ctx);
  await ctx.client.query("UPDATE account SET email_confirmed_at=$2 WHERE id=$1", [
    fresh.accountId,
    after(0, 1),
  ]);
  const off = await ready(ctx);
  await mailPreference(ctx.client, off.accountId, { enabled: false, at: start });
  const recent = await ready(ctx);
  await mailPreference(ctx.client, recent.accountId, { enabled: true, at: after(0, 1) });
  await ready(ctx, "en", "Blocked@example.test");
  await suppressHash(ctx.client, addressHash("blocked@example.test"));
  expect(await mailInactive(deps)).toEqual({ sent: 0, failed: 0 });
  await ready(ctx);
  expect(await mailInactive({ ...deps, now: () => after(90, -1) })).toEqual({ sent: 0, failed: 0 });
  expect(await mailInactive(deps)).toEqual({ sent: 1, failed: 0 });
  expect(sent).toEqual([
    {
      to: email,
      subject: "Your Kumpa account",
      text: "It’s been a while since you used Kumpa. You can return whenever you like. You can manage your email preferences in Settings.\n\nKuutti ry",
      unsubscribe: expect.stringMatching(
        /^https:\/\/api\.example\.test\/mail\/unsubscribe\/[\w-]{43}$/,
      ),
    },
  ]);
});

test("the configured day and the person's language determine the email", async ({ ctx }) => {
  const { deps, sent } = await delivery(ctx);
  await ready(ctx, "fi", "fi@example.test");
  await ready(ctx, "sv", "sv@example.test");
  await ready(ctx, null, "fallback@example.test");
  await withMatchingConfig(ctx.client, { inactivity_mail_days: 180 });
  expect((await mailInactive(deps)).sent).toBe(0);
  expect((await mailInactive({ ...deps, now: () => after(180) })).sent).toBe(3);
  expect(sent).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ to: "fallback@example.test", subject: "Your Kumpa account" }),
      expect.objectContaining({
        to: "fi@example.test",
        subject: "Kumpa-tilisi",
        text: expect.stringContaining("Voit palata milloin haluat."),
      }),
      expect.objectContaining({
        to: "sv@example.test",
        subject: "Ditt Kumpa-konto",
        text: expect.stringContaining("Du kan komma tillbaka när du vill."),
      }),
    ]),
  );
  await withMatchingConfig(ctx.client, { inactivity_mail_days: 2_147_483_647 });
  expect(await mailInactive(deps)).toEqual({ sent: 0, failed: 0 });
  await withMatchingConfig(ctx.client, { inactivity_mail_days: 0 });
  await expect(mailInactive(deps)).rejects.toThrow("positive number of days");
});

test("A return on any phone restarts the silence even after the session is swept", async ({
  ctx,
}) => {
  const who = await ready(ctx);
  await signInAs(ctx.client, who.accountId);
  await ctx.client.query(
    "UPDATE session SET last_used_at=$3, expires_at=$4 WHERE account_id=$1 AND id<>$2",
    [who.accountId, who.sessionId, after(60), after(61)],
  );
  const { deps } = await delivery(ctx);
  expect((await mailInactive(deps)).sent).toBe(0);
  await sweepSessions(deps);
  expect((await exportInactivityMail(ctx.client, who.accountId)).lastUseAt).toEqual(
    after(60).toISOString(),
  );
  expect((await mailInactive({ ...deps, now: () => after(150, -1) })).sent).toBe(0);
  expect((await mailInactive({ ...deps, now: () => after(150) })).sent).toBe(1);
});

test("One reminder per account even across another opt-in", async ({ ctx }) => {
  const who = await ready(ctx);
  const { deps, sent } = await delivery(ctx);
  const race = interleaved(ctx.client, /UPDATE inactivity_mail i SET attempted_at/, () =>
    mailInactive(deps),
  );
  expect(await mailInactive({ ...deps, db: race })).toEqual({ sent: 0, failed: 0 });
  expect(race.ran()).toBe(true);
  expect(sent).toHaveLength(1);
  const path = new URL(sent[0]?.unsubscribe ?? "").pathname;
  const token = path.slice(path.lastIndexOf("/") + 1);
  const click = () => ctx.app.request(path, { method: "POST" });
  for (const method of ["GET", "HEAD"])
    expect((await ctx.app.request(path, { method })).status).toBe(405);
  const preference = () => mailPreference(ctx.client, who.accountId);
  expect((await preference()).enabled).toBe(true);
  expect((await click()).status).toBe(200);
  expect((await click()).status).toBe(200);
  expect((await preference()).enabled).toBe(false);
  expect(
    (await choicesOf(ctx.client, who.accountId)).find((c) => c.kind === "announcement")?.enabled,
  ).toBe(true);
  await mailPreference(ctx.client, who.accountId, { enabled: true, at: after(100) });
  const announcement = await unsubscribeLinkOf(ctx.client, base, who.accountId);
  expect(
    (await ctx.app.request(new URL(announcement ?? "").pathname, { method: "POST" })).status,
  ).toBe(200);
  expect((await preference()).enabled).toBe(true);
  expect((await mailInactive({ ...deps, now: () => after(300) })).sent).toBe(0);
  expect(JSON.stringify(ctx.logs())).not.toContain(token);
  const exported = await openExport(
    await ctx.app.request("/account/export", { headers: who.headers }),
  );
  expect(exported.document.notifications.inactivityMail.attemptedAt).toBe(after(90).toISOString());
  expect(exported.raw).not.toContain(token);
  expect(exported.raw).not.toContain(hashToken(token));
  await eraseAccount(deps, who.accountId);
  expect((await click()).status).toBe(404);
});

test("a withdrawal or bounce between listing and claiming stops the send", async ({ ctx }) => {
  const who = await ready(ctx);
  const { deps, sent } = await delivery(ctx);
  const during = (other: () => Promise<unknown>) =>
    mailInactive({
      ...deps,
      db: interleaved(ctx.client, /UPDATE inactivity_mail i SET attempted_at/, other),
    });
  expect(
    (await during(() => mailPreference(ctx.client, who.accountId, { enabled: false, at: start })))
      .sent,
  ).toBe(0);
  await mailPreference(ctx.client, who.accountId, { enabled: true, at: start });
  expect((await during(() => suppressHash(ctx.client, addressHash(email)))).sent).toBe(0);
  expect(sent).toEqual([]);
  expect((await exportInactivityMail(ctx.client, who.accountId)).attemptedAt).toBeNull();
});

test("an ambiguous delivery is never retried and leaks nothing", async ({ ctx }) => {
  await ready(ctx);
  const { deps, sent, lines } = await delivery(ctx);
  expect(
    await mailInactive({
      ...deps,
      mailer: {
        send: async () => {
          throw new Error(email);
        },
      },
    }),
  ).toEqual({ sent: 0, failed: 1 });
  expect((await mailInactive(deps)).sent).toBe(0);
  expect(sent).toEqual([]);
  expect(lines().map((l) => l.msg)).toContain("inactivity mail failed");
  expect(JSON.stringify(lines())).not.toContain(email);
});

test("Erasure forgets the reminder and keeps only the suppressed address hash", async ({ ctx }) => {
  const who = await ready(ctx);
  const { deps } = await delivery(ctx);
  await suppressHash(ctx.client, addressHash(email));
  const exported = await openExport(
    await ctx.app.request("/account/export", { headers: who.headers }),
  );
  expect(exported.document.notifications.inactivityMail).toEqual({
    enabled: true,
    updatedAt: start.toISOString(),
    lastUseAt: null,
    attemptedAt: null,
  });
  expect(exported.raw).not.toContain(addressHash(email));
  await eraseAccount(deps, who.accountId);
  expect(
    (
      await ctx.client.query("SELECT email,email_confirmed_at FROM account WHERE id=$1", [
        who.accountId,
      ])
    ).rows,
  ).toEqual([{ email: null, email_confirmed_at: null }]);
  expect(
    (await ctx.client.query("SELECT * FROM inactivity_mail WHERE account_id=$1", [who.accountId]))
      .rows,
  ).toEqual([]);
  expect(await isMailSuppressed(ctx.client, email.toUpperCase())).toBe(true);
  expect(
    (
      await ctx.client.query("SELECT * FROM mail_suppression WHERE address_hash=$1", [
        addressHash(email),
      ])
    ).rows,
  ).toEqual([{ address_hash: addressHash(email) }]);
});
