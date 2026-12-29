import { createHash } from "node:crypto";
import {
  VOICE_BYTES_PER_SECOND,
  VOICE_HEADER_BYTES,
  VOICE_MAX_SECONDS,
  VOICE_MIN_SECONDS,
  VOICE_SAMPLE_RATE,
} from "@kuutti/schema";

// The voice answer's pipeline (ADR-086 §2), rule 4 as it reads for sound: of
// what was sent only the samples are kept, under a header this file writes. A
// WAV of plain samples has no decoder to run and none to attack, and whatever
// else a recorder put beside them (its name, a date, a place) is left behind
// with the file it came in. The original is referenced by nothing after.

/** Why a recording cannot be used, for the caller's words. */
export class VoiceFileError extends Error {
  constructor(readonly reason: "unsupported" | "too_short" | "too_long") {
    super(`voice file: ${reason}`);
    this.name = "VoiceFileError";
  }
}

/** The recording as Kuutti keeps it: the file, its address, how long it is. */
type VoiceFile = { bytes: Uint8Array; key: string; durationMs: number };

const MAX_SAMPLE_BYTES = VOICE_MAX_SECONDS * VOICE_BYTES_PER_SECOND;
const MIN_SAMPLE_BYTES = VOICE_MIN_SECONDS * VOICE_BYTES_PER_SECOND;
const PCM = 1;

const tag = (view: DataView, at: number) =>
  String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(at + i)));

/**
 * The samples of a WAV that is one channel of 16 bits at 16 kHz, wherever its
 * chunks stand. Every length is the file's own claim, so each is held to what
 * is there: a chunk that says it is longer than the file ends with it, and no
 * step reads past the end.
 */
function samplesOf(input: Uint8Array): Uint8Array {
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  if (input.byteLength < 12 || tag(view, 0) !== "RIFF" || tag(view, 8) !== "WAVE") {
    throw new VoiceFileError("unsupported");
  }
  let known = false;
  for (let at = 12; at + 8 <= input.byteLength; ) {
    const id = tag(view, at);
    const start = at + 8;
    const length = view.getUint32(at + 4, true);
    const end = Math.min(start + length, input.byteLength);
    if (id === "fmt " && end - start >= 16) {
      known =
        view.getUint16(start, true) === PCM &&
        view.getUint16(start + 2, true) === 1 &&
        view.getUint32(start + 4, true) === VOICE_SAMPLE_RATE &&
        view.getUint16(start + 14, true) === 16;
      if (!known) throw new VoiceFileError("unsupported");
    }
    if (id === "data") {
      if (!known) throw new VoiceFileError("unsupported");
      // Whole samples only: an odd byte at the end is half of one.
      return input.subarray(start, end - ((end - start) % 2));
    }
    // Chunks begin on even bytes, so an odd length has a byte of padding after it.
    at = start + length + (length % 2);
  }
  throw new VoiceFileError("unsupported");
}

/** The samples under a header of our own: 44 bytes that say the format and nothing else. */
export function wavOf(samples: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(VOICE_HEADER_BYTES + samples.byteLength);
  const view = new DataView(bytes.buffer);
  const say = (at: number, text: string) => bytes.set(Buffer.from(text, "latin1"), at);
  say(0, "RIFF");
  view.setUint32(4, 36 + samples.byteLength, true);
  say(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, PCM, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, VOICE_SAMPLE_RATE, true);
  view.setUint32(28, VOICE_BYTES_PER_SECOND, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  say(36, "data");
  view.setUint32(40, samples.byteLength, true);
  bytes.set(samples, VOICE_HEADER_BYTES);
  return bytes;
}

/** One recording as sent, made Kuutti's own. The app cuts at thirty seconds itself, so anything longer is refused. */
// shortcut: kept as plain samples, 32 kB a second and so under a megabyte a
// person; an encoder on the server would make it a tenth, once storage or a
// slow connection says it matters.
export function processVoice(input: Uint8Array): VoiceFile {
  const sent = samplesOf(input);
  if (sent.byteLength < MIN_SAMPLE_BYTES) throw new VoiceFileError("too_short");
  if (sent.byteLength > MAX_SAMPLE_BYTES) throw new VoiceFileError("too_long");
  const bytes = wavOf(sent);
  return {
    bytes,
    key: createHash("sha256").update(bytes).digest("hex"),
    durationMs: Math.round((sent.byteLength / VOICE_BYTES_PER_SECOND) * 1000),
  };
}
