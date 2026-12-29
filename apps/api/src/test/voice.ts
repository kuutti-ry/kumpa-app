import type { Queryable } from "@kuutti/db";
import type { VoiceQuestionKey, VoiceState } from "@kuutti/schema";
import { VOICE_BYTES_PER_SECOND } from "@kuutti/schema";
import type { SpeechChecker } from "../media/index.ts";

/** Samples of a quiet ramp, so that two lengths or two starts are two different recordings. */
export function samples(seconds: number, start = 0): Uint8Array {
  const count = (seconds * VOICE_BYTES_PER_SECOND) / 2;
  const values = Int16Array.from({ length: count }, (_, i) => ((i + start) % 2000) - 1000);
  return new Uint8Array(values.buffer);
}

/** A recording as the phone sends one: 16 kHz, mono, 16 bits, under the 44 bytes every WAV begins with. */
export function recording(seconds = 2, start = 0): Uint8Array {
  const sound = samples(seconds, start);
  const wav = Buffer.alloc(44 + sound.byteLength);
  wav.write("RIFF", 0, "latin1");
  wav.writeUInt32LE(36 + sound.byteLength, 4);
  wav.write("WAVEfmt ", 8, "latin1");
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16_000, 24);
  wav.writeUInt32LE(32_000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36, "latin1");
  wav.writeUInt32LE(sound.byteLength, 40);
  wav.set(sound, 44);
  return new Uint8Array(wav);
}

/** The multipart body of `PUT /voice`. */
export function voiceForm(
  bytes: Uint8Array | null,
  question: string | null = "worst_joke",
): FormData {
  const form = new FormData();
  if (question !== null) form.append("question", question);
  if (bytes) {
    form.append(
      "recording",
      new Blob([new Uint8Array(bytes).buffer as ArrayBuffer], { type: "audio/wav" }),
      "answer.wav",
    );
  }
  return form;
}

type Heard = Awaited<ReturnType<Extract<SpeechChecker, { kind: "transcribe" }>["listen"]>>;

/** What a recording says when it is clear. */
export const clear: Heard = {
  text: "I burn the pancakes every Sunday",
  words: 6,
  wordConfidence: 0.95,
  languageConfidence: 0.99,
  quietSeconds: 1,
};

/** A machine that hears each recording as the next answer (the last again), or fails with it. */
export function scriptedSpeech(...answers: Array<Heard | Error>): SpeechChecker & {
  listened: number[];
} {
  const listened: number[] = [];
  return {
    kind: "transcribe",
    listened,
    async listen(sent) {
      listened.push(sent.byteLength);
      const answer = answers[Math.min(listened.length - 1, answers.length - 1)];
      if (!answer) throw new Error("no answer scripted");
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
}

/** A voice answer written straight into the database, in the state a test needs; its id. */
export async function voiceIn(
  db: Queryable,
  accountId: string,
  state: VoiceState,
  options: {
    question?: VoiceQuestionKey;
    key?: string;
    doubts?: string[];
    at?: Date;
    durationMs?: number;
  } = {},
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO voice_answer (account_id, question, key, duration_ms, state, doubts, rejection_reason, created_at)
     VALUES ($1, $2, $3, $4, $5::voice_state, $6,
             CASE WHEN $5 = 'rejected' THEN 'other'::voice_rejection_reason END, $7)
     RETURNING id`,
    [
      accountId,
      options.question ?? "worst_joke",
      options.key ?? "0".repeat(64),
      options.durationMs ?? 12_000,
      state,
      options.doubts ?? [],
      options.at ?? new Date(),
    ],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error("voice_answer not written");
  return id;
}
