import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { PROMPT_KEYS } from "./prompts.ts";
import {
  CardVoice,
  ModeratorVoiceReason,
  VOICE_BYTES_PER_SECOND,
  VOICE_HEADER_BYTES,
  VOICE_MAX_BYTES,
  VOICE_MAX_SECONDS,
  VOICE_ONLY_KEYS,
  VOICE_QUESTION_KEYS,
  VoiceAnswer,
  VoiceDecisionRequest,
  VoiceRejectionReason,
  VoiceUploadRequest,
} from "./voice.ts";

// The voice answer's contracts (ADR-086): what may be asked, how large a
// recording may be, and what a moderator may say.

const codes = (schema: z.ZodType, input: unknown) =>
  schema.safeParse(input).error?.issues.map((issue) => issue.code) ?? [];
const uuid = "00000000-0000-4000-8000-000000000001";
// The package's lib has no DOM; Node 22 has File as a global all the same.
const NodeFile = (
  globalThis as unknown as {
    File: new (bits: Uint8Array[], name: string, options: { type: string }) => object;
  }
).File;
const wav = (bytes: number, type = "audio/wav") =>
  new NodeFile([new Uint8Array(bytes)], "answer", { type });

describe("the questions", () => {
  it("are every written one and three of the voice's own, no key twice", () => {
    expect(VOICE_ONLY_KEYS).toEqual(["my_dialect", "song_in_head", "worst_joke"]);
    expect(VOICE_QUESTION_KEYS).toEqual([...PROMPT_KEYS, ...VOICE_ONLY_KEYS]);
    expect(new Set(VOICE_QUESTION_KEYS).size).toBe(VOICE_QUESTION_KEYS.length);
  });
});

describe("a recording sent", () => {
  it("has room for thirty seconds and a header, under the app-wide body limit", () => {
    expect(VOICE_MAX_BYTES).toBeGreaterThan(
      VOICE_MAX_SECONDS * VOICE_BYTES_PER_SECOND + VOICE_HEADER_BYTES,
    );
    expect(VOICE_MAX_BYTES).toBeLessThan(1_048_576);
  });

  it.each([
    ["a written question", { question: "sunday", recording: wav(10) }, []],
    [
      "the voice's own, whatever the phone calls the file",
      { question: "worst_joke", recording: wav(10, "") },
      [],
    ],
    ["the largest", { question: "sunday", recording: wav(VOICE_MAX_BYTES) }, []],
    ["one byte more", { question: "sunday", recording: wav(VOICE_MAX_BYTES + 1) }, ["too_big"]],
    ["no such question", { question: "salary", recording: wav(10) }, ["invalid_value"]],
    ["no recording", { question: "sunday" }, ["invalid_type"]],
    ["a word instead of one", { question: "sunday", recording: "la la" }, ["invalid_type"]],
    [
      "something beside it",
      { question: "sunday", recording: wav(10), text: "x" },
      ["unrecognized_keys"],
    ],
  ])("%s", (_, input, expected) => {
    expect(codes(VoiceUploadRequest, input)).toEqual(expected);
  });
});

describe("what is read back", () => {
  const answer = {
    id: uuid,
    question: "my_dialect",
    durationMs: 12_345,
    state: "queued",
    rejectionReason: null,
    createdAt: "2026-12-29T10:00:00.000Z",
  };
  it("is the owner's recording by question, length and state, and no place where the file lies", () => {
    expect(VoiceAnswer.parse(answer)).toEqual(answer);
    expect(VoiceAnswer.parse({ ...answer, key: "a".repeat(64) })).toEqual(answer);
  });
  it.each([
    [999, false],
    [1000, true],
    [30_000, true],
    [30_001, false],
    [1500.5, false],
  ])("%d ms long: %s", (durationMs, fits) => {
    expect(VoiceAnswer.safeParse({ ...answer, durationMs }).success).toBe(fits);
  });
  it("is on a card without a state or a date", () => {
    expect(Object.keys(CardVoice.shape).sort()).toEqual(["durationMs", "id", "question"]);
  });
});

describe("a moderator's word", () => {
  it("may give every reason but the night's own", () => {
    expect(VoiceRejectionReason.options).toContain("not_reviewed");
    expect(ModeratorVoiceReason.options).toEqual(
      VoiceRejectionReason.options.filter((reason) => reason !== "not_reviewed"),
    );
  });
  it.each([
    [{ decision: "approve" }, true],
    [{ decision: "approve", reason: "other" }, false],
    [{ decision: "reject", reason: "sexual" }, true],
    [{ decision: "reject" }, false],
    [{ decision: "reject", reason: "not_reviewed" }, false],
    [{ decision: "take_down", reason: "hateful" }, true],
    [{ decision: "take_down" }, false],
    [{ decision: "delete" }, false],
    [{}, false],
  ])("%o: %s", (body, fits) => {
    expect(VoiceDecisionRequest.safeParse(body).success).toBe(fits);
  });
});
