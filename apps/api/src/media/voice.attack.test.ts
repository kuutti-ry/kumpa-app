import { expect } from "vitest";
import { withMatchingConfig } from "../test/account.ts";
import { attack } from "../test/attack.ts";
import { captureLogger } from "../test/harness.ts";
import { people } from "../test/people.ts";
import { rolledBack } from "../test/rolled-back.ts";
import { clear, recording, scriptedSpeech, voiceIn } from "../test/voice.ts";
import { memoryMediaStore, voiceObjectKey } from "./store.ts";
import {
  RECHECK_VOICE_AFTER_MS,
  rejectUnreviewedVoices,
  sweepPendingVoices,
} from "./voice-check.ts";
import { pruneVoiceAccess } from "./voice-repo.ts";

// The night's three jobs on voice answers (ADR-086, #380): the queue's limit,
// the log's year, and the look at what a restart cut short. Each attack tries
// to make a night touch what it must leave.

/** 04:00 in Helsinki, one December night. */
const NIGHT = new Date("2026-12-29T02:00:00.000Z");
const SECOND = 1000;
const DAY = 24 * 60 * 60 * SECOND;
const ago = (ms: number) => new Date(NIGHT.getTime() - ms);
const KEY = "b".repeat(64);

/** One voice answer; what the night's limit on the queue left of it. */
async function rejected(state: "queued" | "approved", sent: Date, limitDays = 14) {
  return rolledBack(async (db) => {
    await withMatchingConfig(db, { photo_queue_reject_days: limitDays });
    const [owner] = await people(db, 1, { state: "active" });
    await voiceIn(db, owner as string, state, { at: sent });
    await rejectUnreviewedVoices({ db, now: () => NIGHT });
    const { rows } = await db.query<{ state: string }>("SELECT state FROM voice_answer");
    return rows[0]?.state === "rejected";
  });
}
const wasRejected = (seen: boolean) => expect(seen).toBe(true);

attack("reject-unreviewed-voices: a voice answer queued a second short of the limit is rejected", {
  attempt: () => rejected("queued", ago(14 * DAY - SECOND)),
  control: () => rejected("queued", ago(14 * DAY + SECOND)),
  succeeds: wasRejected,
});

attack("reject-unreviewed-voices: one that was approved long ago is rejected", {
  attempt: () => rejected("approved", ago(300 * DAY)),
  control: () => rejected("queued", ago(300 * DAY)),
  succeeds: wasRejected,
});

attack("reject-unreviewed-voices: with the limit at zero, one queued a month is rejected", {
  attempt: () => rejected("queued", ago(30 * DAY), 0),
  control: () => rejected("queued", ago(30 * DAY)),
  succeeds: wasRejected,
});

/** One row of the log; whether the night's prune took it. */
async function pruned(at: Date) {
  return rolledBack(async (db) => {
    const [listener] = await people(db, 1, { state: "active" });
    await db.query(
      "INSERT INTO voice_access (account_id, voice_id, at) VALUES ($1, gen_random_uuid(), $2)",
      [listener, at],
    );
    return (await pruneVoiceAccess(db, NIGHT)) === 1;
  });
}

attack("prune-voice-access: a link given exactly a year ago is forgotten", {
  attempt: () => pruned(ago(365 * DAY)),
  control: () => pruned(ago(365 * DAY + 1)),
  succeeds: wasRejected,
});

/** One voice answer in a state, sent at a time; whether the night put it before others. */
async function heardByOthers(state: "pending" | "queued" | "rejected", sent: Date) {
  return rolledBack(async (db) => {
    const { logger } = await captureLogger();
    const store = memoryMediaStore();
    store.objects.set(voiceObjectKey(KEY), recording(2));
    const [owner] = await people(db, 1, { state: "active" });
    await voiceIn(db, owner as string, state, { key: KEY, at: sent });
    await sweepPendingVoices({
      db,
      logger,
      store,
      now: () => NIGHT,
      speech: scriptedSpeech(clear),
    });
    const { rows } = await db.query<{ state: string }>("SELECT state FROM voice_answer");
    return rows[0]?.state === "approved";
  });
}

attack("check-pending-voices: one a moderator refused is approved by a second look", {
  attempt: () => heardByOthers("rejected", ago(DAY)),
  control: () => heardByOthers("pending", ago(DAY)),
  succeeds: wasRejected,
});

attack("check-pending-voices: one that waits for a moderator is approved by a second look", {
  attempt: () => heardByOthers("queued", ago(DAY)),
  control: () => heardByOthers("pending", ago(DAY)),
  succeeds: wasRejected,
});

attack("check-pending-voices: one whose check is still under way is decided twice", {
  attempt: () => heardByOthers("pending", ago(RECHECK_VOICE_AFTER_MS)),
  control: () => heardByOthers("pending", ago(RECHECK_VOICE_AFTER_MS + 1)),
  succeeds: wasRejected,
});
