import {
  VOICE_BYTES_PER_SECOND,
  VOICE_HEADER_BYTES,
  VOICE_MAX_SECONDS,
  VOICE_SAMPLE_RATE,
} from "@kuutti/schema";

// What the microphone gives, made into the one file the API takes (ADR-086
// §2): plain samples at 16,000 a second under a WAV header. The API writes its
// own file from the samples and keeps nothing else of this one.

/** The loudest a recording is brought to, of what a sample holds. */
const LOUDEST = 0.9 * 32_767;
/** The most it is raised: a silent room stays a quiet one. */
const MOST_RAISED = 8;

/** The samples one after another. */
function joined(parts: readonly Int16Array[]): Int16Array {
  const all = new Int16Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

/**
 * The samples at the rate the API takes, from the one the phone could give:
 * the mean of those a new sample stands for, which keeps out most of the hiss
 * that leaving samples out would add, or the nearest one where there are fewer.
 */
function atOurRate(samples: Int16Array, rate: number): Int16Array {
  if (rate === VOICE_SAMPLE_RATE) return samples;
  const step = rate / VOICE_SAMPLE_RATE;
  const out = new Int16Array(Math.floor(samples.length / step));
  for (let i = 0; i < out.length; i += 1) {
    const from = Math.floor(i * step);
    const to = Math.max(from + 1, Math.floor((i + 1) * step));
    let sum = 0;
    for (let j = from; j < to; j += 1) sum += samples[j] ?? 0;
    out[i] = Math.round(sum / (to - from));
  }
  return out;
}

/**
 * Raised to a level that is heard. An iPhone gives the microphone as it is,
 * without the gain a call has, so an answer said at arm's length came out
 * faint; others hear every voice at about one level this way.
 */
function raised(samples: Int16Array): Int16Array {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  const by = Math.min(MOST_RAISED, peak === 0 ? 1 : LOUDEST / peak);
  return by <= 1 ? samples : samples.map((sample) => Math.round(sample * by));
}

export type Sound = { wav: Uint8Array; durationMs: number };

/** The file and how long it plays, thirty seconds at the most. */
export function soundOf(parts: readonly Int16Array[], rate: number): Sound {
  const samples = raised(
    atOurRate(joined(parts), rate).subarray(0, VOICE_MAX_SECONDS * VOICE_SAMPLE_RATE),
  );
  const wav = new Uint8Array(VOICE_HEADER_BYTES + samples.length * 2);
  const view = new DataView(wav.buffer);
  const word = (at: number, letters: string) => {
    for (let i = 0; i < letters.length; i += 1) wav[at + i] = letters.charCodeAt(i);
  };
  word(0, "RIFF");
  view.setUint32(4, wav.length - 8, true);
  word(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, VOICE_SAMPLE_RATE, true);
  view.setUint32(28, VOICE_BYTES_PER_SECOND, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  word(36, "data");
  view.setUint32(40, samples.length * 2, true);
  // Every phone is little-endian, as the file is.
  new Int16Array(wav.buffer, VOICE_HEADER_BYTES).set(samples);
  return { wav, durationMs: Math.floor((samples.length * 1000) / VOICE_SAMPLE_RATE) };
}
