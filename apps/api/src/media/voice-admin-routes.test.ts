import { VoiceDecisionResponse, VoiceReviewQueue, VoiceUrlResponse } from "@kuutti/schema";
import { createApp } from "../app.ts";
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
import { TEST_MEDIA_BASE, testMediaDeps } from "../test/media.ts";
import { voiceIn } from "../test/voice.ts";
import { voiceObjectKey } from "./store.ts";

// The voice answers a person listens to (ADR-086 §4): the queue, a listening
// and a decision, each of the last two with its audit row.

const NOW = new Date("2026-12-29T10:00:00.000Z");

async function world(ctx: TestContext, options: { media?: false } = {}) {
  const { logger, lines } = await captureLogger();
  const app = createApp({
    config: testConfig(),
    logger,
    db: ctx.client,
    now: () => NOW,
    ...(options.media === false ? {} : { media: testMediaDeps().deps }),
  });
  const staff = await staffSession(ctx.client);
  const owner = await signedInAccount(ctx.client);
  const get = (path: string, headers: Record<string, string> = staff.headers) =>
    app.request(path, { headers });
  const decide = (id: string, body: unknown, headers: Record<string, string> = staff.headers) =>
    app.request(`/admin/voices/${id}/decision`, {
      method: "POST",
      headers: jsonHeaders(headers),
      body: JSON.stringify(body),
    });
  const audit = async () =>
    (
      await ctx.client.query(
        `SELECT actor_identity_id, action, subject_type, subject_id, detail FROM audit_log
          WHERE action LIKE 'voice.%' ORDER BY id`,
      )
    ).rows;
  const row = async (id: string) =>
    (
      await ctx.client.query(
        "SELECT state, rejection_reason, decided_by, decided_at FROM voice_answer WHERE id = $1",
        [id],
      )
    ).rows[0];
  return { app, staff, owner, get, decide, audit, row, lines };
}

describe("the queue", () => {
  test("lists what waits, the oldest first, with what the check was unsure of and how many wait beyond the page", async ({
    ctx,
  }) => {
    const { get, owner, audit } = await world(ctx);
    const [second, third] = [await signedInAccount(ctx.client), await signedInAccount(ctx.client)];
    const newer = await voiceIn(ctx.client, second.accountId, "queued", {
      doubts: ["not_checked"],
      at: new Date("2026-12-29T09:00:00.000Z"),
    });
    const older = await voiceIn(ctx.client, owner.accountId, "queued", {
      question: "sunday",
      doubts: ["contact_details", "unclear"],
      at: new Date("2026-12-28T09:00:00.000Z"),
    });
    await voiceIn(ctx.client, third.accountId, "approved");

    const all = VoiceReviewQueue.parse(await (await get("/admin/voices/queue")).json());
    expect(all).toEqual({
      total: 2,
      items: [
        {
          voiceId: older,
          accountId: owner.accountId,
          question: "sunday",
          durationMs: 12_000,
          createdAt: "2026-12-28T09:00:00.000Z",
          doubts: ["contact_details", "unclear"],
        },
        expect.objectContaining({ voiceId: newer, doubts: ["not_checked"] }),
      ],
    });
    const page = VoiceReviewQueue.parse(await (await get("/admin/voices/queue?limit=1")).json());
    expect([page.items.map((item) => item.voiceId), page.total]).toEqual([[older], 2]);
    expect((await get("/admin/voices/queue?limit=0")).status).toBe(400);
    expect(await audit()).toEqual([]);
  });

  test("is empty with nothing waiting", async ({ ctx }) => {
    const { get } = await world(ctx);
    expect(await (await get("/admin/voices/queue")).json()).toEqual({ items: [], total: 0 });
  });
});

describe("a listening", () => {
  test("gives a link of fifteen minutes to a recording in any state, and an audit row each time", async ({
    ctx,
  }) => {
    const { get, owner, audit, staff } = await world(ctx);
    const id = await voiceIn(ctx.client, owner.accountId, "rejected");
    const answer = VoiceUrlResponse.parse(await (await get(`/admin/voices/${id}/url`)).json());
    expect(answer.url.startsWith(`${TEST_MEDIA_BASE}/${voiceObjectKey("0".repeat(64))}?`)).toBe(
      true,
    );
    expect(answer.expiresAt).toBe("2026-12-29T10:15:00.000Z");
    expect(await audit()).toEqual([
      {
        actor_identity_id: staff.identityId,
        action: "voice.listen",
        subject_type: "voice",
        subject_id: id,
        detail: { state: "rejected" },
      },
    ]);
    // Staff's listening is in the audit log and not among the person's own fetches.
    expect((await ctx.client.query("SELECT 1 FROM voice_access")).rows).toEqual([]);
  });

  test("of nothing, or with no storage, writes no row", async ({ ctx }) => {
    const { get, owner, audit } = await world(ctx);
    expect((await get(`/admin/voices/${crypto.randomUUID()}/url`)).status).toBe(404);
    expect((await get("/admin/voices/nope/url")).status).toBe(400);
    const off = await world(ctx, { media: false });
    const id = await voiceIn(ctx.client, owner.accountId, "queued");
    const refused = await off.get(`/admin/voices/${id}/url`);
    expect([refused.status, await errorCode(refused)]).toEqual([503, "media_unavailable"]);
    expect(await audit()).toEqual([]);
  });
});

describe("a decision", () => {
  test.for([
    ["queued", { decision: "approve" }, "approved", null, "voice.approve"],
    ["queued", { decision: "reject", reason: "sexual" }, "rejected", "sexual", "voice.reject"],
    [
      "approved",
      { decision: "take_down", reason: "someone_else" },
      "rejected",
      "someone_else",
      "voice.reject",
    ],
  ] as const)("on one %s: %o", async ([from, body, to, reason, action], { ctx }) => {
    const { decide, owner, audit, row, staff } = await world(ctx);
    const id = await voiceIn(ctx.client, owner.accountId, from);
    const answer = await decide(id, body);
    expect(answer.status).toBe(200);
    expect(VoiceDecisionResponse.parse(await answer.json())).toEqual({
      voiceId: id,
      state: to,
      rejectionReason: reason,
    });
    expect(await row(id)).toEqual({
      state: to,
      rejection_reason: reason,
      decided_by: staff.identityId,
      decided_at: NOW,
    });
    expect(await audit()).toEqual([
      expect.objectContaining({ action, subject_id: id, detail: { from, to, reason } }),
    ]);
  });

  test.for([
    ["approved", { decision: "approve" }, 409, "voice_not_queued"],
    ["approved", { decision: "reject", reason: "other" }, 409, "voice_not_queued"],
    ["pending", { decision: "approve" }, 409, "voice_not_queued"],
    ["queued", { decision: "take_down", reason: "other" }, 409, "voice_not_approved"],
    ["queued", { decision: "reject" }, 400, "validation_failed"],
    ["queued", { decision: "reject", reason: "not_reviewed" }, 400, "validation_failed"],
    ["queued", { decision: "approve", reason: "other" }, 400, "validation_failed"],
    ["gone", { decision: "approve" }, 404, "not_found"],
  ] as const)("on one %s: %o is refused", async ([state, body, status, code], { ctx }) => {
    const { decide, owner, audit, row } = await world(ctx);
    const id =
      state === "gone" ? crypto.randomUUID() : await voiceIn(ctx.client, owner.accountId, state);
    const before = await row(id);
    const refused = await decide(id, body);
    expect([refused.status, await errorCode(refused)]).toEqual([status, code]);
    expect(await row(id)).toEqual(before);
    expect(await audit()).toEqual([]);
  });
});

test("without a session, and with a person's own, no route answers", async ({ ctx }) => {
  const { get, decide, owner, audit } = await world(ctx);
  const id = await voiceIn(ctx.client, owner.accountId, "queued");
  for (const [headers, status] of [
    [{}, 401],
    [owner.headers, 401],
  ] as const) {
    expect((await get("/admin/voices/queue", headers)).status).toBe(status);
    expect((await get(`/admin/voices/${id}/url`, headers)).status).toBe(status);
    expect((await decide(id, { decision: "approve" }, headers)).status).toBe(status);
  }
  expect(await audit()).toEqual([]);
});
