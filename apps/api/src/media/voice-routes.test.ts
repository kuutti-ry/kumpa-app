import { VoiceAnswer, VoiceAnswerResponse, VoiceUrlResponse } from "@kuutti/schema";
import { createApp } from "../app.ts";
import { signedInAccount } from "../test/account.ts";
import { errorCode } from "../test/answers.ts";
import { cardShown } from "../test/cards.ts";
import {
  captureLogger,
  describe,
  expect,
  type TestContext,
  test,
  testConfig,
} from "../test/harness.ts";
import { TEST_MEDIA_BASE, testMediaDeps } from "../test/media.ts";
import { clear, recording, scriptedSpeech, voiceForm, voiceIn } from "../test/voice.ts";
import { voiceObjectKey } from "./store.ts";
import { createVoiceChecks, type SpeechChecker } from "./voice-check.ts";
import { processVoice } from "./voice-file.ts";

// The voice answer end to end (ADR-086, features/media/voice.feature): the
// recording kept, replaced and removed, its check in the background, and who is
// given a link to it.

const NOW = new Date("2026-12-29T10:00:00.000Z");

async function world(ctx: TestContext, options: { speech?: SpeechChecker; media?: false } = {}) {
  const { logger, lines } = await captureLogger();
  const media = testMediaDeps();
  const now = () => NOW;
  const speech = options.speech ?? scriptedSpeech(clear);
  const checks = createVoiceChecks({ db: ctx.client, logger, now, store: media.store, speech });
  const app = createApp({
    config: testConfig(),
    logger,
    db: ctx.client,
    now,
    voiceChecks: checks,
    ...(options.media === false ? {} : { media: media.deps }),
  });
  const send = (headers: Record<string, string>, form: FormData) =>
    app.request("/voice", { method: "PUT", headers, body: form });
  const mine = async (headers: Record<string, string>) =>
    VoiceAnswerResponse.parse(await (await app.request("/voice", { headers })).json()).voice;
  const listen = (headers: Record<string, string>, id: string) =>
    app.request(`/voice/${id}/url`, { headers });
  return { app, store: media.store, checks, lines, send, mine, listen };
}

const files = (store: { objects: Map<string, unknown> }) => [...store.objects.keys()];
const fileOf = (bytes: Uint8Array) => voiceObjectKey(processVoice(bytes).key);
const erased = (ctx: TestContext, accountId: string) =>
  ctx.client.query("UPDATE account SET state = 'deleted', deleted_at = now() WHERE id = $1", [
    accountId,
  ]);

describe("a recording sent", () => {
  test("is kept as one file under a content address, pending until the check says yes, then on the card", async ({
    ctx,
  }) => {
    const { send, mine, store, checks, lines } = await world(ctx);
    const me = await signedInAccount(ctx.client);
    expect(await mine(me.headers)).toBeNull();

    const answer = await send(me.headers, voiceForm(recording(2.5), "song_in_head"));
    expect(answer.status).toBe(200);
    const saved = VoiceAnswer.parse(await answer.json());
    expect(saved).toEqual({
      id: saved.id,
      question: "song_in_head",
      durationMs: 2500,
      state: "pending",
      rejectionReason: null,
      createdAt: NOW.toISOString(),
    });
    expect(files(store)).toEqual([fileOf(recording(2.5))]);
    expect(files(store)[0]).toMatch(/^media\/[0-9a-f]{64}\/voice\.wav$/);

    await checks.settled();
    expect(await mine(me.headers)).toEqual({ ...saved, state: "approved" });
    // Nobody is told where the file lies.
    const [key] = files(store).map((file) => file.split("/")[1]);
    expect(JSON.stringify([saved, lines()])).not.toContain(key);
  });

  test("answers a written question too", async ({ ctx }) => {
    const { send } = await world(ctx);
    const me = await signedInAccount(ctx.client);
    const answer = await send(me.headers, voiceForm(recording(), "sunday"));
    expect(VoiceAnswer.parse(await answer.json()).question).toBe("sunday");
  });

  test("A new recording takes the place of the old one and is checked again", async ({ ctx }) => {
    const said = { ...clear, text: "find me on instagram" };
    const { send, mine, store, checks, listen } = await world(ctx, {
      speech: scriptedSpeech(clear, said),
    });
    const me = await signedInAccount(ctx.client);
    const viewer = await signedInAccount(ctx.client);
    await cardShown(ctx.client, viewer.accountId, me.accountId);
    const first = VoiceAnswer.parse(await (await send(me.headers, voiceForm(recording(2)))).json());
    await checks.settled();
    expect((await listen(viewer.headers, first.id)).status).toBe(200);

    const second = VoiceAnswer.parse(
      await (await send(me.headers, voiceForm(recording(3)))).json(),
    );
    await checks.settled();

    expect(second.id).not.toBe(first.id);
    expect(await mine(me.headers)).toMatchObject({ id: second.id, state: "queued" });
    expect((await listen(viewer.headers, first.id)).status).toBe(404);
    expect((await listen(viewer.headers, second.id)).status).toBe(404);
    // The first file went with its row.
    expect(files(store)).toEqual([fileOf(recording(3))]);
  });

  test("the same recording sent again keeps its file", async ({ ctx }) => {
    const { send, store } = await world(ctx);
    const me = await signedInAccount(ctx.client);
    await send(me.headers, voiceForm(recording(2), "sunday"));
    await send(me.headers, voiceForm(recording(2), "worst_joke"));
    expect(files(store)).toEqual([fileOf(recording(2))]);
  });

  test("a file two people sent stays while one of them has it", async ({ ctx }) => {
    const { app, send, store } = await world(ctx);
    const [me, other] = [await signedInAccount(ctx.client), await signedInAccount(ctx.client)];
    await send(me.headers, voiceForm(recording(2)));
    await send(other.headers, voiceForm(recording(2)));
    const remove = (headers: Record<string, string>) =>
      app.request("/voice", { method: "DELETE", headers });
    expect((await remove(me.headers)).status).toBe(204);
    expect(files(store)).toHaveLength(1);
    expect((await remove(other.headers)).status).toBe(204);
    expect(files(store)).toEqual([]);
  });

  test("each refusal has its own answer and leaves the recording that was there", async ({
    ctx,
  }) => {
    const { app, send, mine, store } = await world(ctx);
    const me = await signedInAccount(ctx.client);
    await send(me.headers, voiceForm(recording(2)));
    const before = [await mine(me.headers), files(store)];
    const extra = voiceForm(recording(2));
    extra.append("note", "hello");
    for (const [form, status, code] of [
      [voiceForm(null), 400, "validation_failed"],
      [voiceForm(recording(2), null), 400, "validation_failed"],
      [voiceForm(recording(2), "favourite_colour"), 400, "validation_failed"],
      [extra, 400, "validation_failed"],
      [voiceForm(new Uint8Array(961_025)), 400, "validation_failed"],
      [voiceForm(new Uint8Array(1_100_000)), 413, "payload_too_large"],
      [voiceForm(new Uint8Array(64_000)), 415, "voice_unsupported"],
      [voiceForm(recording(0.5)), 422, "voice_too_short"],
      [voiceForm(recording(30.01)), 422, "voice_too_long"],
    ] as const) {
      const refused = await send(me.headers, form);
      expect([refused.status, await errorCode(refused)]).toEqual([status, code]);
    }
    const json = await app.request("/voice", {
      method: "PUT",
      headers: { ...me.headers, "content-type": "application/json" },
      body: "{}",
    });
    expect(json.status).toBe(415);
    expect([await mine(me.headers), files(store)]).toEqual(before);
  });

  test("a refusal is said in the person's language", async ({ ctx }) => {
    const { send } = await world(ctx);
    const me = await signedInAccount(ctx.client);
    const short = await send({ ...me.headers, "accept-language": "fi" }, voiceForm(recording(0.1)));
    expect(short.status).toBe(422);
    expect((await short.json()) as unknown).toMatchObject({
      error: { code: "voice_too_short", message: "Äänitys on liian lyhyt." },
    });
  });

  test("an account erased while its recording was stored keeps nothing", async ({ ctx }) => {
    const { send, store } = await world(ctx);
    const me = await signedInAccount(ctx.client);
    const put = store.put.bind(store);
    store.put = async (...file) => {
      await put(...file);
      await erased(ctx, me.accountId);
    };
    const refused = await send(me.headers, voiceForm(recording(2)));
    expect([refused.status, await errorCode(refused)]).toEqual([404, "not_found"]);
    expect(files(store)).toEqual([]);
    expect((await ctx.client.query("SELECT 1 FROM voice_answer")).rows).toEqual([]);
  });

  test("a file that cannot be dropped is logged, and the answer stands", async ({ ctx }) => {
    const { app, send, store, lines } = await world(ctx);
    const me = await signedInAccount(ctx.client);
    await send(me.headers, voiceForm(recording(2)));
    store.delete = () => Promise.reject(new Error("the bucket is away"));
    expect((await app.request("/voice", { method: "DELETE", headers: me.headers })).status).toBe(
      204,
    );
    expect(lines().map((l) => l.msg)).toContain("voice file cleanup failed");
  });
});

describe("Who may hear a voice answer", () => {
  test.for([
    ["pending", "its owner", "given"],
    ["rejected", "its owner", "given"],
    ["approved", "somebody shown its owner's card", "given"],
    ["pending", "somebody shown its owner's card", "refused"],
    ["queued", "somebody shown its owner's card", "refused"],
    ["rejected", "somebody shown its owner's card", "refused"],
    ["approved", "somebody never shown its owner's card", "refused"],
    ["approved", "somebody shown the card and blocked since", "refused"],
    ["approved", "somebody shown the card of an owner now paused", "refused"],
  ] as const)("%s, %s: %s", async ([state, listener, answer], { ctx }) => {
    const { listen, lines } = await world(ctx);
    const [owner, other] = [await signedInAccount(ctx.client), await signedInAccount(ctx.client)];
    const id = await voiceIn(ctx.client, owner.accountId, state);
    if (listener !== "somebody never shown its owner's card") {
      await cardShown(ctx.client, other.accountId, owner.accountId);
    }
    if (listener === "somebody shown the card and blocked since") {
      await ctx.client.query(
        `INSERT INTO block (blocker_identity_id, blocked_identity_id)
         SELECT o.identity_id, l.identity_id FROM account o, account l WHERE o.id = $1 AND l.id = $2`,
        [owner.accountId, other.accountId],
      );
    }
    if (listener === "somebody shown the card of an owner now paused") {
      await ctx.client.query("UPDATE account SET state = 'paused' WHERE id = $1", [
        owner.accountId,
      ]);
    }
    const who = listener === "its owner" ? owner : other;
    const response = await listen(who.headers, id);
    const { rows } = await ctx.client.query("SELECT account_id, voice_id, at FROM voice_access");
    if (answer === "given") {
      expect(response.status).toBe(200);
      const link = VoiceUrlResponse.parse(await response.json());
      const url = new URL(link.url);
      expect(url.origin + url.pathname).toBe(
        `${TEST_MEDIA_BASE}/${voiceObjectKey("0".repeat(64))}`,
      );
      expect(link.expiresAt).toBe(new Date(NOW.getTime() + 15 * 60_000).toISOString());
      expect(rows).toEqual([{ account_id: who.accountId, voice_id: id, at: NOW }]);
      expect(lines().find((l) => l.msg === "voice url issued")).toMatchObject({
        accountId: who.accountId,
        voiceId: id,
      });
    } else {
      expect(response.status).toBe(404);
      expect(await errorCode(response)).toBe("not_found");
      expect(rows).toEqual([]);
      expect(lines().find((l) => l.msg === "voice refused")).toMatchObject({ voiceId: id });
    }
  });

  test.for(["a block set", "the listener erased"] as const)(
    "%s while the link was signed refuses it still",
    async (between, { ctx }) => {
      const { logger } = await captureLogger();
      const media = testMediaDeps();
      const [owner, other] = [await signedInAccount(ctx.client), await signedInAccount(ctx.client)];
      const id = await voiceIn(ctx.client, owner.accountId, "approved");
      await cardShown(ctx.client, other.accountId, owner.accountId);
      const signer = {
        ...media.deps.signer,
        async sign(key: string, until: Date) {
          if (between === "a block set") {
            await ctx.client.query(
              `INSERT INTO block (blocker_identity_id, blocked_identity_id)
             SELECT o.identity_id, l.identity_id FROM account o, account l WHERE o.id = $1 AND l.id = $2`,
              [owner.accountId, other.accountId],
            );
          } else {
            await erased(ctx, other.accountId);
          }
          return media.deps.signer.sign(key, until);
        },
      };
      const app = createApp({
        config: testConfig(),
        logger,
        db: ctx.client,
        media: { ...media.deps, signer },
      });
      const refused = await app.request(`/voice/${id}/url`, { headers: other.headers });
      expect(refused.status).toBe(404);
      expect((await ctx.client.query("SELECT 1 FROM voice_access")).rows).toEqual([]);
    },
  );

  test("an id that is none, and one that is nobody's", async ({ ctx }) => {
    const { listen } = await world(ctx);
    const me = await signedInAccount(ctx.client);
    expect((await listen(me.headers, "nope")).status).toBe(400);
    expect((await listen(me.headers, crypto.randomUUID())).status).toBe(404);
  });
});

describe("the guard and the storage", () => {
  test("without a session every route answers 401 and nothing is written", async ({ ctx }) => {
    const { app, send, store } = await world(ctx);
    const id = crypto.randomUUID();
    for (const answer of [
      await app.request("/voice"),
      await send({}, voiceForm(recording(2))),
      await app.request("/voice", { method: "DELETE" }),
      await app.request(`/voice/${id}/url`),
    ]) {
      expect(answer.status).toBe(401);
    }
    expect(files(store)).toEqual([]);
  });

  test("one person's recording is never another's to read, replace or remove", async ({ ctx }) => {
    const { app, send, mine } = await world(ctx);
    const [me, other] = [await signedInAccount(ctx.client), await signedInAccount(ctx.client)];
    await send(me.headers, voiceForm(recording(2)));
    const before = await mine(me.headers);
    expect(await mine(other.headers)).toBeNull();
    const refused = await app.request("/voice", { method: "DELETE", headers: other.headers });
    expect([refused.status, await errorCode(refused)]).toEqual([404, "not_found"]);
    await send(other.headers, voiceForm(recording(3)));
    expect(await mine(me.headers)).toEqual(before);
  });

  test("with no storage the recording is still read, and nothing else goes", async ({ ctx }) => {
    const { app, send, mine, listen } = await world(ctx, { media: false });
    const me = await signedInAccount(ctx.client);
    const id = await voiceIn(ctx.client, me.accountId, "approved");
    expect(await mine(me.headers)).toMatchObject({ id, state: "approved" });
    for (const answer of [
      await send(me.headers, voiceForm(recording(2))),
      await app.request("/voice", { method: "DELETE", headers: me.headers }),
      await listen(me.headers, id),
    ]) {
      expect([answer.status, await errorCode(answer)]).toEqual([503, "media_unavailable"]);
    }
  });

  test("an app given no machine sends every recording to a person", async ({ ctx }) => {
    const { logger, lines } = await captureLogger();
    const media = testMediaDeps();
    const app = createApp({ config: testConfig(), logger, db: ctx.client, media: media.deps });
    const me = await signedInAccount(ctx.client);
    await app.request("/voice", {
      method: "PUT",
      headers: me.headers,
      body: voiceForm(recording(2)),
    });
    await expect
      .poll(() => lines().find((l) => l.msg === "voice checked"))
      .toMatchObject({ state: "queued", doubts: 1 });
  });
});
