import type {
  StartStreamTranscriptionCommand,
  TranscribeStreamingClient,
  TranscriptResultStream,
} from "@aws-sdk/client-transcribe-streaming";
import { VOICE_BYTES_PER_SECOND } from "@kuutti/schema";
import { it, vi } from "vitest";
import { signedInAccount, withMatchingConfig } from "../test/account.ts";
import { captureLogger, describe, expect, type TestContext, test } from "../test/harness.ts";
import { clear, recording, samples, scriptedSpeech, voiceIn } from "../test/voice.ts";
import { memoryMediaStore, voiceObjectKey } from "./store.ts";
import {
  checkVoice,
  createVoiceChecks,
  doubtsOf,
  queueAllSpeech,
  RECHECK_VOICE_AFTER_MS,
  rejectUnreviewedVoices,
  type SpeechChecker,
  sweepPendingVoices,
  transcribeChecker,
} from "./voice-check.ts";

// The voice answer's check (ADR-086 §3, features/media/voice.feature).

const NOW = new Date("2026-12-29T10:00:00.000Z");
const KEY = "a".repeat(64);

async function world(ctx: TestContext, speech: SpeechChecker, now: () => Date = () => NOW) {
  const { logger, lines } = await captureLogger();
  const store = memoryMediaStore();
  store.objects.set(voiceObjectKey(KEY), recording(2));
  const owner = await signedInAccount(ctx.client);
  const deps = { db: ctx.client, logger, now, store, speech };
  const answer = async (at = NOW) => {
    const id = await voiceIn(ctx.client, owner.accountId, "pending", { key: KEY, at });
    return { id: id as never, accountId: owner.accountId, key: KEY };
  };
  const row = async () =>
    (
      await ctx.client.query(
        `SELECT state, doubts, checked_at, decided_by, decided_at, rejection_reason
           FROM voice_answer WHERE account_id = $1`,
        [owner.accountId],
      )
    ).rows[0];
  return { deps, store, lines, owner, answer, row };
}

describe("What the check makes of a recording", () => {
  const percent = (said: string) => (said === "unsaid" ? null : Number(said) / 100);
  it.each([
    ["I burn the pancakes every Sunday", "95", "99", "1", "approved", "nothing"],
    ["Minä poltan letut joka sunnuntai", "60", "50", "5", "approved", "nothing"],
    ["Call me on zero four zero one two three", "95", "99", "1", "queued", "contact_details"],
    ["Soita nolla neljä nolla yksi kaksi kolme", "95", "99", "1", "queued", "contact_details"],
    ["Find me at aino.demo miukumauku example", "95", "99", "1", "queued", "contact_details"],
    ["She is a whore", "95", "99", "1", "queued", "word"],
    ["I burn the pancakes every Sunday", "59", "99", "1", "queued", "unclear"],
    ["I burn the pancakes every Sunday", "95", "99", "6", "queued", "unclear"],
    ["I burn the pancakes every Sunday", "95", "49", "1", "queued", "language"],
    ["I burn the pancakes every Sunday", "unsaid", "unsaid", "1", "queued", "language, unclear"],
    ["nothing", "unsaid", "unsaid", "1", "queued", "nothing_heard"],
  ])(
    "%s, %s and %s percent sure, %s s of quiet: %s, %s",
    (heard, word, language, quiet, outcome, told) => {
      const text = heard === "nothing" ? "" : heard;
      const doubts = doubtsOf(
        {
          text,
          words: text.split(" ").filter(Boolean).length,
          wordConfidence: percent(word),
          languageConfidence: percent(language),
          quietSeconds: Number(quiet),
        },
        { word: 60, language: 50, quiet: 5 },
      );
      expect(doubts.length === 0 ? "approved" : "queued").toBe(outcome);
      expect(doubts.join(", ") || "nothing").toBe(told);
    },
  );
});

describe("the check of one recording", () => {
  test("a clear one is approved, and the words heard are kept nowhere", async ({ ctx }) => {
    const speech = scriptedSpeech(clear);
    const { deps, answer, row, lines } = await world(ctx, speech);
    expect(await checkVoice(deps, await answer())).toBe("approved");
    expect(await row()).toEqual({
      state: "approved",
      doubts: [],
      checked_at: NOW,
      decided_by: null,
      decided_at: null,
      rejection_reason: null,
    });
    // The samples alone, without the header.
    expect(speech.listened).toEqual([2 * VOICE_BYTES_PER_SECOND]);
    expect(JSON.stringify(lines())).not.toContain("pancakes");
  });

  test("a doubtful one waits for a person, with what to listen for and never what was said", async ({
    ctx,
  }) => {
    const said = { ...clear, text: "write to me on instagram" };
    const { deps, answer, row, lines } = await world(ctx, scriptedSpeech(said));
    expect(await checkVoice(deps, await answer())).toBe("queued");
    expect(await row()).toMatchObject({ state: "queued", doubts: ["contact_details"] });
    expect(JSON.stringify(lines())).not.toContain("instagram");
    // How many doubts, and not that it was contact details: that would say what they said.
    expect(lines().find((l) => l.msg === "voice checked")).toMatchObject({ doubts: 1 });
    expect(JSON.stringify(lines())).not.toContain("contact_details");
  });

  test("the lines are matching_config's", async ({ ctx }) => {
    const { deps, answer } = await world(ctx, scriptedSpeech(clear));
    await withMatchingConfig(ctx.client, { voice_check_word_confidence: 96 });
    const voice = await answer();
    expect(await checkVoice(deps, voice)).toBe("queued");
    await withMatchingConfig(ctx.client, {
      voice_check_word_confidence: 95,
      voice_check_quiet_seconds: 0,
    });
    await ctx.client.query("UPDATE voice_answer SET state = 'pending'");
    expect(await checkVoice(deps, voice)).toBe("queued");
    await withMatchingConfig(ctx.client, { voice_check_quiet_seconds: 1 });
    await ctx.client.query("UPDATE voice_answer SET state = 'pending'");
    expect(await checkVoice(deps, voice)).toBe("approved");
  });

  test("a machine that fails, no machine and a file that is gone each send it to a person", async ({
    ctx,
  }) => {
    const failing = await world(ctx, scriptedSpeech(new TypeError("quoting: my secret words")));
    expect(await checkVoice(failing.deps, await failing.answer())).toBe("queued");
    expect(await failing.row()).toMatchObject({ doubts: ["not_checked"] });
    const line = failing.lines().find((l) => l.msg === "voice check failed, a person listens");
    expect(line).toMatchObject({ failure: "TypeError" });
    expect(JSON.stringify(failing.lines())).not.toContain("secret");

    const none = await world(ctx, queueAllSpeech());
    expect(await checkVoice(none.deps, await none.answer())).toBe("queued");
    expect(await none.row()).toMatchObject({ doubts: ["not_checked"] });

    const speech = scriptedSpeech(clear);
    const gone = await world(ctx, speech);
    gone.store.objects.clear();
    expect(await checkVoice(gone.deps, await gone.answer())).toBe("queued");
    expect(speech.listened).toEqual([]);
  });

  test("something thrown that is no error is named unknown", async ({ ctx }) => {
    const thrown: SpeechChecker = {
      kind: "transcribe",
      listen: () => Promise.reject("a bare string"),
    };
    const { deps, answer, lines } = await world(ctx, thrown);
    expect(await checkVoice(deps, await answer())).toBe("queued");
    expect(lines().find((l) => l.failure)).toMatchObject({ failure: "unknown" });
  });

  test("one removed or replaced while the machine listened decides nothing", async ({ ctx }) => {
    const { deps, answer, owner } = await world(ctx, scriptedSpeech(clear));
    const voice = await answer();
    await ctx.client.query("DELETE FROM voice_answer WHERE account_id = $1", [owner.accountId]);
    const next = await voiceIn(ctx.client, owner.accountId, "pending");
    expect(await checkVoice(deps, voice)).toBeNull();
    const { rows } = await ctx.client.query("SELECT id, state FROM voice_answer");
    expect(rows).toEqual([{ id: next, state: "pending" }]);
  });

  test("one a person has decided is left as it is", async ({ ctx }) => {
    const { deps, answer, row } = await world(ctx, scriptedSpeech(clear));
    const voice = await answer();
    await ctx.client.query(
      "UPDATE voice_answer SET state = 'rejected', rejection_reason = 'other' WHERE id = $1",
      [voice.id],
    );
    expect(await checkVoice(deps, voice)).toBeNull();
    expect(await row()).toMatchObject({ state: "rejected" });
  });
});

describe("the checks an upload starts", () => {
  test("past the day's number a person listens, and the next Finnish day begins again", async ({
    ctx,
  }) => {
    await withMatchingConfig(ctx.client, { voice_checks_per_day: 2 });
    let now = new Date("2026-12-29T20:00:00.000Z");
    const speech = scriptedSpeech(clear);
    const { deps, answer, owner, row } = await world(ctx, speech, () => now);
    const checks = createVoiceChecks(deps);
    const again = async () => {
      await ctx.client.query("DELETE FROM voice_answer WHERE account_id = $1", [owner.accountId]);
      checks.start(await answer());
      await checks.settled();
      return (await row())?.state;
    };
    expect([await again(), await again(), await again()]).toEqual([
      "approved",
      "approved",
      "queued",
    ]);
    expect(speech.listened).toHaveLength(2);
    // 00:30 in Helsinki: the next day, though not in UTC.
    now = new Date("2026-12-29T22:30:00.000Z");
    expect(await again()).toBe("approved");
  });

  test("one that cannot be recorded stays pending and is logged, and nothing is thrown", async ({
    ctx,
  }) => {
    const { deps, answer, lines } = await world(ctx, scriptedSpeech(clear));
    const voice = await answer();
    const db = { query: () => Promise.reject(new Error("connection lost")) } as never;
    const checks = createVoiceChecks({ ...deps, db });
    checks.start(voice);
    await checks.settled();
    expect(lines().map((l) => l.msg)).toEqual(["voice check could not be recorded"]);
  });
});

describe("the night", () => {
  test("looks again at what a restart cut short, and leaves what was just sent", async ({
    ctx,
  }) => {
    const { deps, answer, row } = await world(ctx, scriptedSpeech(clear));
    await answer(new Date(NOW.getTime() - RECHECK_VOICE_AFTER_MS - 1));
    const other = await signedInAccount(ctx.client);
    await voiceIn(ctx.client, other.accountId, "pending", {
      key: KEY,
      at: new Date(NOW.getTime() - RECHECK_VOICE_AFTER_MS),
    });
    expect(await sweepPendingVoices(deps)).toEqual({ approved: 1, queued: 0 });
    expect(await row()).toMatchObject({ state: "approved" });
    const { rows } = await ctx.client.query(
      "SELECT state FROM voice_answer WHERE account_id = $1",
      [other.accountId],
    );
    expect(rows).toEqual([{ state: "pending" }]);
  });

  test("counts nothing for one that went while the night listened", async ({ ctx }) => {
    const speech: SpeechChecker = {
      kind: "transcribe",
      async listen() {
        await ctx.client.query("DELETE FROM voice_answer");
        return clear;
      },
    };
    const { deps, answer } = await world(ctx, speech);
    await answer(new Date(NOW.getTime() - 2 * RECHECK_VOICE_AFTER_MS));
    expect(await sweepPendingVoices(deps)).toEqual({ approved: 0, queued: 0 });
  });

  test("rejects as not reviewed what nobody listened to in the photos' time, and nothing at 0", async ({
    ctx,
  }) => {
    const { deps, owner, row } = await world(ctx, queueAllSpeech());
    await voiceIn(ctx.client, owner.accountId, "queued", { at: new Date("2026-12-14T09:59:59Z") });
    await withMatchingConfig(ctx.client, { photo_queue_reject_days: 0 });
    expect(await rejectUnreviewedVoices(deps)).toEqual({ rejected: 0 });
    await withMatchingConfig(ctx.client, { photo_queue_reject_days: 15 });
    expect(await rejectUnreviewedVoices(deps)).toEqual({ rejected: 1 });
    expect(await row()).toMatchObject({
      state: "rejected",
      rejection_reason: "not_reviewed",
      decided_by: null,
      decided_at: NOW,
    });
    expect(await rejectUnreviewedVoices(deps)).toEqual({ rejected: 0 });
  });
});

// The vendor's side (docs/vendors/aws.md): what is asked of Transcribe, and how its stream is read.
describe("Amazon Transcribe", () => {
  type Event = TranscriptResultStream | Record<string, never>;
  /** `sends` is how many parts of the sound the service takes before it answers: all of them, or fewer. */
  const service = (events: Event[], sends = Number.POSITIVE_INFINITY) => {
    const sent: { input?: StartStreamTranscriptionCommand["input"]; chunks: number[] } = {
      chunks: [],
    };
    const client = {
      async send(command: StartStreamTranscriptionCommand) {
        sent.input = command.input;
        for await (const event of command.input.AudioStream ?? []) {
          sent.chunks.push(event.AudioEvent?.AudioChunk?.byteLength ?? -1);
          if (sent.chunks.length >= sends) break;
        }
        return {
          TranscriptResultStream: (async function* () {
            yield* events;
          })(),
        };
      },
    } as unknown as TranscribeStreamingClient;
    return { client, sent };
  };
  const heard = (
    transcript: string,
    confidences: Array<number | undefined>,
    options: { partial?: boolean; language?: number; from?: number; times?: false } = {},
  ): Event =>
    ({
      TranscriptEvent: {
        Transcript: {
          Results: [
            {
              IsPartial: options.partial ?? false,
              LanguageIdentification: [
                { LanguageCode: "fi-FI", Score: options.language },
                { LanguageCode: "sv-SE", Score: 0.1 },
              ],
              Alternatives: [
                {
                  Transcript: transcript,
                  Items: [
                    // A word every half a second.
                    ...confidences.map((Confidence, place) => ({
                      Type: "pronunciation",
                      Confidence,
                      ...(options.times === false
                        ? {}
                        : {
                            StartTime: (options.from ?? 0) + place / 2,
                            EndTime: (options.from ?? 0) + (place + 1) / 2,
                          }),
                    })),
                    { Type: "punctuation", Content: "." },
                  ],
                },
              ],
            },
          ],
        },
      },
    }) as unknown as Event;
  const listen = async (client: TranscribeStreamingClient, seconds = 1) => {
    const paused: number[] = [];
    const speech = transcribeChecker(client, async (ms) => void paused.push(ms));
    if (speech.kind !== "transcribe") throw new Error("not Transcribe");
    return { heard: await speech.listen(samples(seconds)), paused };
  };

  it("is sent plain samples a tenth of a second at a time, and asked which of the three languages it is", async () => {
    const { client, sent } = service([heard("Poltan letut.", [0.9, 0.7], { language: 0.8 })]);
    const { paused } = await listen(client, 1.05);
    expect(sent.input).toMatchObject({
      IdentifyLanguage: true,
      LanguageOptions: "fi-FI,sv-SE,en-US",
      MediaEncoding: "pcm",
      MediaSampleRateHertz: 16_000,
    });
    expect(sent.input).not.toHaveProperty("LanguageCode");
    expect(sent.chunks).toEqual([...Array(10).fill(3200), 1600]);
    expect(paused).toEqual(Array(11).fill(100));
  });

  it("answers the words of the finished results, how many, and how sure it was where it was least sure", async () => {
    const { client } = service([
      heard("Pol", [0.1], { partial: true, language: 0.2 }),
      heard("Poltan letut.", [0.9, 0.7], { language: 0.8 }),
      heard("Joka sunnuntai.", [0.8, 0.8], { language: 0.6, from: 1 }),
    ]);
    const answer = (await listen(client, 2)).heard;
    expect(answer).toMatchObject({ text: "Poltan letut. Joka sunnuntai.", words: 4 });
    expect(answer.wordConfidence).toBeCloseTo(0.8);
    expect(answer.languageConfidence).toBe(0.6);
    expect(answer.quietSeconds).toBe(0);
  });

  it.each([
    [
      "twenty clear words before ten it guessed",
      [...Array(20).fill(0.96), ...Array(10).fill(0.3)],
      0.3,
    ],
    ["a clear end after it", [...Array(5).fill(0.2), ...Array(20).fill(1)], 0.2],
    ["three guessed among clear ones", [1, 1, 1, 0.3, 0.3, 0.3, 1, 1, 1], 0.58],
    ["one unclear name among clear words", [1, 1, 1, 1, 0, 1, 1, 1, 1], 0.8],
    ["fewer words than a passage", [0.9, 0.5], 0.7],
    ["a word it says nothing of", [1, undefined], 0.5],
  ])("is as sure as of the passage it was least sure of: %s", async (_what, confidences, sure) => {
    const { client } = service([heard("sanoja", confidences)]);
    expect((await listen(client)).heard.wordConfidence).toBeCloseTo(sure);
  });

  it.each([
    ["after the last word", 30, [heard("Letut.", [0.9], { from: 12 })], 17.5],
    ["before the first word", 14, [heard("Letut.", [0.9], { from: 12 })], 12],
    [
      "between two",
      20,
      [heard("Letut.", [0.9]), heard("Palavat.", [0.9, 0.9], { from: 18.5 })],
      18,
    ],
    ["words without their times", 9, [heard("Letut.", [0.9, 0.9], { times: false })], 9],
  ])("measures the longest stretch without a word: %s", async (_what, seconds, events, quiet) => {
    expect((await listen(service(events).client, seconds)).heard.quietSeconds).toBe(quiet);
  });

  it("takes nothing of a stream that ended before the whole recording had gone", async () => {
    const clearly = heard("A friendly start.", [0.99, 0.99, 0.99], { language: 0.99 });
    await expect(listen(service([clearly], 4).client)).rejects.toMatchObject({
      name: "CutOffError",
    });
    // As far as the last part, which nothing says was heard.
    await expect(listen(service([clearly], 10).client)).rejects.toMatchObject({
      name: "CutOffError",
    });
    expect((await listen(service([clearly]).client)).heard.words).toBe(3);
  });

  it("takes nothing of a stream that ended in the middle of a sentence", async () => {
    const { client } = service([
      heard("A friendly start.", [0.99, 0.99, 0.99], { language: 0.99 }),
      heard("and my num", [0.9], { partial: true }),
    ]);
    await expect(listen(client)).rejects.toMatchObject({ name: "CutOffError" });
  });

  it("takes nothing of a stream its time ran out on, which ends as a finished one does", async () => {
    const timeout = new AbortController();
    const asked = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
    try {
      const { client } = service([heard("A friendly start.", [0.99, 0.99, 0.99])]);
      const speech = transcribeChecker(client, async () => timeout.abort());
      if (speech.kind !== "transcribe") throw new Error("not Transcribe");
      await expect(speech.listen(samples(1))).rejects.toMatchObject({ name: "CutOffError" });
      expect(asked).toHaveBeenCalledWith(60_000);
    } finally {
      asked.mockRestore();
    }
  });

  it("answers nothing heard for a silent recording, and fails for a stream that never came", async () => {
    const nothing = {
      text: "",
      words: 0,
      wordConfidence: null,
      languageConfidence: null,
      quietSeconds: 1,
    };
    const empty = [
      { TranscriptEvent: {} },
      { TranscriptEvent: { Transcript: { Results: [{ IsPartial: false }] } } },
    ] as unknown as Event[];
    expect((await listen(service(empty).client)).heard).toEqual(nothing);
    const silent = { send: async () => ({}) } as unknown as TranscribeStreamingClient;
    await expect(listen(silent)).rejects.toMatchObject({ name: "CutOffError" });
  });

  it("throws an error the service sends down its stream", async () => {
    const limit = Object.assign(new Error("slow down"), { name: "LimitExceededException" });
    const { client } = service([{ LimitExceededException: limit } as unknown as Event]);
    await expect(listen(client)).rejects.toBe(limit);
    await expect(listen(service([{}]).client)).rejects.toThrow("an empty event");
  });

  it("waits a tenth of a second between two parts by itself", async () => {
    const { client } = service([heard("Letut.", [0.9])]);
    const speech = transcribeChecker(client);
    if (speech.kind !== "transcribe") throw new Error("not Transcribe");
    vi.useFakeTimers();
    try {
      let done = false;
      const listening = speech.listen(samples(0.1)).then(() => {
        done = true;
      });
      await vi.advanceTimersByTimeAsync(99);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await listening;
    } finally {
      vi.useRealTimers();
    }
  });
});
