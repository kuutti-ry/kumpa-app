import { VOICE_BYTES_PER_SECOND, VOICE_HEADER_BYTES, VOICE_MAX_BYTES } from "@kuutti/schema";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { recording, samples } from "../test/voice.ts";
import { processVoice, VoiceFileError, wavOf } from "./voice-file.ts";

// What is kept of a recording (ADR-086 §2): the samples alone, under a header
// of Kuutti's own, whatever a phone or anybody else put in the file.

const text = (value: string) => new Uint8Array(Buffer.from(value, "latin1"));
const u32 = (value: number) => {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value, true);
  return bytes;
};
const join = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts));
const chunk = (id: string, body: Uint8Array, length = body.byteLength) =>
  join(text(id), u32(length), body, body.byteLength % 2 ? new Uint8Array(1) : new Uint8Array(0));
const riff = (...chunks: Uint8Array[]) => {
  const body = join(...chunks);
  return join(text("RIFF"), u32(4 + body.byteLength), text("WAVE"), body);
};
/** The format chunk, with one of its fields wrong where a case says so. */
const format = ({ codec = 1, channels = 1, rate = 16_000, bits = 16 } = {}) => {
  const bytes = new Uint8Array(16);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, codec, true);
  view.setUint16(2, channels, true);
  view.setUint32(4, rate, true);
  view.setUint32(8, (rate * channels * bits) / 8, true);
  view.setUint16(12, (channels * bits) / 8, true);
  view.setUint16(14, bits, true);
  return chunk("fmt ", bytes);
};

const refusal = (input: Uint8Array): string => {
  try {
    processVoice(input);
    return "taken";
  } catch (error) {
    if (error instanceof VoiceFileError) return error.reason;
    throw error;
  }
};

describe("the file Kuutti keeps", () => {
  it("is the samples as they were sent, 44 bytes of header before them, and says how long it is", () => {
    const sent = samples(2.5);
    const kept = processVoice(wavOf(sent));
    expect(kept.durationMs).toBe(2500);
    expect(kept.bytes.byteLength).toBe(VOICE_HEADER_BYTES + sent.byteLength);
    expect(Buffer.from(kept.bytes.subarray(VOICE_HEADER_BYTES)).equals(Buffer.from(sent))).toBe(
      true,
    );
    expect(kept.key).toMatch(/^[0-9a-f]{64}$/);
  });

  it("carries nothing a recorder wrote beside the sound, before it or after it", () => {
    const sent = samples(1);
    const noted = riff(
      chunk("LIST", text("INFOICRD2026-12-29 60.1708N 24.9375E")),
      format(),
      chunk("odd ", text("abc")),
      chunk("data", sent),
      chunk("id3 ", text("Aino's phone")),
    );
    const kept = processVoice(noted);
    expect(kept).toEqual(processVoice(wavOf(sent)));
    expect(Buffer.from(kept.bytes).toString("latin1")).not.toMatch(/Aino|60\.1708|ICRD/);
  });

  it("has the same address for the same sound and another for any other", () => {
    expect(processVoice(recording(2)).key).toBe(processVoice(recording(2)).key);
    expect(processVoice(recording(2)).key).not.toBe(processVoice(recording(2, 1)).key);
  });

  it("is itself taken and unchanged when it is sent again", () => {
    const once = processVoice(recording(3));
    expect(processVoice(once.bytes)).toEqual(once);
  });

  it("reads bytes that begin anywhere in their buffer", () => {
    const wav = recording(1);
    const shifted = new Uint8Array(wav.byteLength + 3);
    shifted.set(wav, 3);
    expect(processVoice(shifted.subarray(3))).toEqual(processVoice(wav));
  });
});

describe("how long it may be", () => {
  const seconds = (bytes: number) => wavOf(new Uint8Array(bytes));
  it.each([
    ["nothing at all", 0, "too_short"],
    ["two bytes under a second", VOICE_BYTES_PER_SECOND - 2, "too_short"],
    ["a second", VOICE_BYTES_PER_SECOND, "taken"],
    ["thirty seconds", 30 * VOICE_BYTES_PER_SECOND, "taken"],
    ["a sample more than that", 30 * VOICE_BYTES_PER_SECOND + 2, "too_long"],
  ] as const)("%s", (_, bytes, answer) => {
    expect(refusal(seconds(bytes))).toBe(answer);
  });

  it("fits what the contract lets through at thirty seconds", () => {
    const kept = processVoice(seconds(30 * VOICE_BYTES_PER_SECOND));
    expect(kept.durationMs).toBe(30_000);
    expect(kept.bytes.byteLength).toBeLessThanOrEqual(VOICE_MAX_BYTES);
  });

  it("counts whole samples only, so an odd byte at the end is left out", () => {
    const kept = processVoice(
      riff(format(), chunk("data", new Uint8Array(VOICE_BYTES_PER_SECOND + 1))),
    );
    expect(kept.bytes.byteLength).toBe(VOICE_HEADER_BYTES + VOICE_BYTES_PER_SECOND);
  });
});

describe("what is no recording of the app's", () => {
  const sound = chunk("data", samples(2));
  it.each([
    ["nothing", new Uint8Array(0)],
    ["eleven bytes", text("RIFF....WAV")],
    ["a header and no chunk", join(text("RIFF"), u32(4), text("WAVE"))],
    ["an M4A", join(u32(32), text("ftypM4A isom"), new Uint8Array(64_000))],
    [
      "a WebP, which is a RIFF too",
      join(text("RIFF"), u32(64_000), text("WEBPVP8 "), new Uint8Array(64_000)),
    ],
    ["samples before their format", riff(sound, format())],
    ["samples with no format", riff(sound)],
    ["a format too short to read", riff(chunk("fmt ", new Uint8Array(14)), sound)],
    ["a format and no samples", riff(format())],
    ["compressed sound", riff(format({ codec: 0x55 }), sound)],
    ["two channels", riff(format({ channels: 2 }), sound)],
    ["another rate", riff(format({ rate: 44_100 }), sound)],
    ["eight bits", riff(format({ bits: 8 }), sound)],
  ])("%s", (_, input) => {
    expect(refusal(input)).toBe("unsupported");
  });

  it("is never read past its end, whatever its lengths claim", () => {
    const lying = riff(format(), chunk("data", samples(1), 0xffff_ffff));
    expect(processVoice(lying).durationMs).toBe(1000);
    expect(refusal(riff(chunk("junk", new Uint8Array(4), 0xffff_ffff), format(), sound))).toBe(
      "unsupported",
    );
  });

  it("any bytes are taken or refused in words, never an error of another kind", async () => {
    const start = fc.constantFrom(
      text("RIFF"),
      riff(),
      riff(format()),
      join(riff(format()), text("data")),
    );
    await fc.assert(
      fc.property(start, fc.uint8Array({ maxLength: 400 }), (head, tail) => {
        expect(["taken", "unsupported", "too_short", "too_long"]).toContain(
          refusal(join(head, tail)),
        );
      }),
      { numRuns: 500 },
    );
  });
});
