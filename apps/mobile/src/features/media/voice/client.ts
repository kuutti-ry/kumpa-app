import {
  VoiceAnswer,
  VoiceAnswerResponse,
  VoiceRejectionReason,
  VoiceUrlResponse,
} from "@kuutti/schema";
import { readAnswer } from "@/lib/answer";
import { api, failed } from "@/lib/api";
import { upload } from "../client";
import type { RecordedAnswer } from "./files";

// The voice answer's routes as the app calls them (ADR-086), through the typed
// client but for the upload, which streams its file as a photo's does.

/** A reason this build has no words for is told as "another answer", as a photo's is (#376). */
function withKnownReason(voice: unknown): unknown {
  if (voice === null || typeof voice !== "object" || Array.isArray(voice)) return voice;
  const { rejectionReason } = voice as { rejectionReason?: unknown };
  if (rejectionReason == null || VoiceRejectionReason.safeParse(rejectionReason).success) {
    return voice;
  }
  return { ...voice, rejectionReason: "other" };
}

/** The person's own recording, or null: nobody is asked for one. */
export async function fetchVoice(): Promise<VoiceAnswer | null> {
  const { data, error, response } = await api.GET("/voice");
  if (!data) throw failed(response, error, "voice answer");
  return readAnswer(VoiceAnswerResponse, { ...data, voice: withKnownReason(data.voice) }).voice;
}

/** Sends a recording with its question; it takes the place of the one before. */
export async function saveVoice({ uri, question }: RecordedAnswer): Promise<VoiceAnswer> {
  const file = { field: "recording", name: "voice.wav", uri, type: "audio/wav" };
  const what = "voice answer upload";
  const answer = await upload({ method: "PUT", path: "/voice", file, what }, { question });
  if (answer.status === 200) return readAnswer(VoiceAnswer, withKnownReason(answer.body));
  throw failed(answer, answer.body, what);
}

export async function removeVoice(): Promise<void> {
  const { error, response } = await api.DELETE("/voice");
  // One that is gone already is as removed as the person wanted.
  if (!response.ok && response.status !== 404) throw failed(response, error, "voice removal");
}

/** A link to a recording, asked for on a press and never before: each one is counted against the reader. */
export async function fetchVoiceUrl(id: string): Promise<VoiceUrlResponse> {
  const { data, error, response } = await api.GET("/voice/{id}/url", { params: { path: { id } } });
  if (!data) throw failed(response, error, "voice link");
  return readAnswer(VoiceUrlResponse, data);
}
