import { VOICE_HEADER_BYTES, VOICE_MAX_BYTES, VOICE_MAX_SECONDS } from "@kuutti/schema";
import * as fc from "fast-check";
import { soundOf } from "./wav";

// The one file the API takes (ADR-086 §2): its header, its rate, its length and
// its level, whatever the microphone gave.

const RATE = 16_000;
const samplesOf = (wav: Uint8Array) => new Int16Array(wav.slice(VOICE_HEADER_BYTES).buffer);
const text = (wav: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...wav.subarray(from, to));
/** A tone of this many seconds, so loud at its peak. */
const tone = (seconds: number, rate = RATE, peak = 29_490, hertz = 440) =>
  Int16Array.from({ length: Math.round(seconds * rate) }, (_, i) =>
    Math.round(peak * Math.sin((2 * Math.PI * hertz * i) / rate)),
  );
const peakOf = (samples: Int16Array) =>
  samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);

describe("soundOf", () => {
  it("writes the header of 16-bit mono samples at 16 kHz before them", () => {
    const { wav, durationMs } = soundOf([tone(1), tone(0.5)], RATE);
    const view = new DataView(wav.buffer);
    expect(durationMs).toBe(1500);
    expect(wav.length).toBe(VOICE_HEADER_BYTES + 48_000);
    expect([text(wav, 0, 4), text(wav, 8, 16), text(wav, 36, 40)]).toEqual([
      "RIFF",
      "WAVEfmt ",
      "data",
    ]);
    expect(view.getUint32(4, true)).toBe(wav.length - 8);
    expect(view.getUint32(16, true)).toBe(16);
    // Plain samples, one channel, 16,000 a second, 32,000 bytes a second, two bytes and 16 bits each.
    expect([20, 22, 32, 34].map((at) => view.getUint16(at, true))).toEqual([1, 1, 2, 16]);
    expect([24, 28, 40].map((at) => view.getUint32(at, true))).toEqual([RATE, 32_000, 48_000]);
  });

  it("puts the pieces one after another", () => {
    // Loud already, so nothing is raised.
    const { wav } = soundOf([Int16Array.of(1, -2, 30_000), Int16Array.of(4)], RATE);
    expect([...samplesOf(wav)]).toEqual([1, -2, 30_000, 4]);
  });

  it("ends at thirty seconds, which is all the API takes", () => {
    const { wav, durationMs } = soundOf([tone(20), tone(20)], RATE);
    expect(durationMs).toBe(VOICE_MAX_SECONDS * 1000);
    expect(wav.length).toBeLessThanOrEqual(VOICE_MAX_BYTES);
    expect(samplesOf(wav)).toHaveLength(VOICE_MAX_SECONDS * RATE);
  });

  it.each([48_000, 44_100, 22_050, 8000])(
    "gives a phone's %i samples a second as our 16,000: as long, and the same tone",
    (rate) => {
      const { wav, durationMs } = soundOf([tone(2, rate)], rate);
      expect(Math.abs(durationMs - 2000)).toBeLessThanOrEqual(1);
      // A tone crosses zero twice a turn.
      const samples = samplesOf(wav);
      const turns = samples.reduce(
        (count, sample, i) => count + (i > 0 && sample >= 0 !== (samples[i - 1] ?? 0) >= 0 ? 1 : 0),
        0,
      );
      expect(Math.abs(turns / 2 / 2 - 440)).toBeLessThan(5);
    },
  );

  it.each([
    ["a faint one to where it is heard", 6000, 29_490],
    ["a very faint one eight times, no more", 1000, 8000],
    ["silence not at all", 0, 0],
    ["one that is loud already not at all", 32_000, 32_000],
  ])("raises %s", (_what, peak, heard) => {
    const { wav } = soundOf([Int16Array.of(peak, -peak, Math.round(peak / 2))], RATE);
    expect(Math.abs(peakOf(samplesOf(wav)) - heard)).toBeLessThanOrEqual(1);
  });

  it("is empty with nothing heard", () => {
    expect(soundOf([], RATE)).toMatchObject({ durationMs: 0 });
    expect(soundOf([], RATE).wav).toHaveLength(VOICE_HEADER_BYTES);
  });

  it("is a file the API can read whatever was heard: its length what the header says, no sample turned over", async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.array(fc.integer({ min: -32_768, max: 32_767 }), { maxLength: 200 }), {
          maxLength: 5,
        }),
        fc.constantFrom(8000, 16_000, 22_050, 44_100, 48_000),
        (parts, rate) => {
          const { wav, durationMs } = soundOf(
            parts.map((part) => Int16Array.from(part)),
            rate,
          );
          const samples = samplesOf(wav);
          expect(new DataView(wav.buffer).getUint32(40, true)).toBe(samples.length * 2);
          expect(durationMs).toBe(Math.floor(samples.length / 16));
          // Raising never passes what a sample holds, so none comes out on the other side of zero.
          const heard = parts.flat();
          if (rate === RATE) {
            samples.forEach((sample, i) => {
              expect(Math.sign(sample) * Math.sign(heard[i] ?? 0)).toBeGreaterThanOrEqual(0);
            });
          }
        },
      ),
      { seed: 86, numRuns: 100 },
    );
  });
});
