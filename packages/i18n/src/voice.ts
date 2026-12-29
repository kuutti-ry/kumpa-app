import type { PlainMessageKey, TFunction } from "./instance.ts";

/** What follows a prefix in the catalogue's keys. */
type After<P extends string> = PlainMessageKey extends infer K
  ? K extends `${P}.${infer Rest}`
    ? Rest
    : never
  : never;

/** The questions only the voice answer has; every other is a written question's (ADR-086 §1). */
type VoiceOnly = After<"profile.voice.question">;

const VOICE_ONLY: Record<VoiceOnly, PlainMessageKey> = {
  my_dialect: "profile.voice.question.my_dialect",
  song_in_head: "profile.voice.question.song_in_head",
  worst_joke: "profile.voice.question.worst_joke",
};

const isVoiceOnly = (question: string): question is VoiceOnly =>
  Object.hasOwn(VOICE_ONLY, question);

/** A voice answer's question in words: the app's, the panel's and the export's, so the three say the same. */
export function voiceQuestion(t: TFunction, question: VoiceOnly | After<"profile.prompt">): string {
  return t(isVoiceOnly(question) ? VOICE_ONLY[question] : `profile.prompt.${question}`);
}
