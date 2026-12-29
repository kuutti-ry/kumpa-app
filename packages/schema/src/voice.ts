import { z } from "zod";
import { PROMPT_KEYS } from "./prompts.ts";

// The voice answer (ADR-086): one question a person answers aloud instead of in
// writing, up to thirty seconds, one a person and never asked for. It goes
// the way a photo goes: through the API, which writes the file itself and
// keeps nothing of what was sent (rule 4), through a check before anybody
// else hears it, and out by a signed link asked for on a tap. Nobody's words
// are ever written out: no contract here has a transcript, and none is kept.

export const VoiceId = z.uuid().brand<"VoiceId">().meta({ id: "VoiceId" });
export type VoiceId = z.infer<typeof VoiceId>;

/**
 * The three questions that are for the voice alone (the designers' frame "Let
 * them hear you"; the maintainer, 29/12/2026). A key is never renamed or used
 * again, as the written questions' are not; their words are
 * `profile.voice.question.<key>`.
 */
export const VOICE_ONLY_KEYS = ["my_dialect", "song_in_head", "worst_joke"] as const;

/** What a voice answer may answer: every written question, and the three of its own. */
export const VOICE_QUESTION_KEYS = [...PROMPT_KEYS, ...VOICE_ONLY_KEYS] as const;
export const VoiceQuestionKey = z.enum(VOICE_QUESTION_KEYS).meta({ id: "VoiceQuestionKey" });
export type VoiceQuestionKey = z.infer<typeof VoiceQuestionKey>;

/** The longest recording: the designers' thirty seconds. The phone stops there by itself. */
export const VOICE_MAX_SECONDS = 30;
/** Shorter than this is a slip of the finger, not an answer. */
export const VOICE_MIN_SECONDS = 1;

/**
 * The one form a recording is sent and kept in: a WAV of plain samples, one
 * channel, 16 bits, sixteen thousand a second, which is what the check asks for
 * and what every phone records and plays. It has no decoder to attack and no
 * room for anything but the sound, which a phone's own AAC would have.
 */
export const VOICE_SAMPLE_RATE = 16_000;
export const VOICE_BYTES_PER_SECOND = VOICE_SAMPLE_RATE * 2;
/** The header `voiceFile` writes, the shortest a WAV has. */
export const VOICE_HEADER_BYTES = 44;
/** Thirty seconds and the header, with room for another program's longer one. */
export const VOICE_MAX_BYTES = VOICE_MAX_SECONDS * VOICE_BYTES_PER_SECOND + 1024;

/**
 * pending: the check has not said yet. approved: may be heard by others.
 * queued: a person is to listen. rejected: a person said no, or nobody
 * listened in time. Only the owner hears one that is not approved.
 */
export const VoiceState = z
  .enum(["pending", "approved", "queued", "rejected"])
  .meta({ id: "VoiceState" });
export type VoiceState = z.infer<typeof VoiceState>;

/**
 * Why a recording was not accepted: a closed list the owner is told in words.
 * `not_reviewed` is the night's, for one nobody listened to in time; the check
 * itself rejects nothing.
 */
export const VoiceRejectionReason = z
  .enum([
    "contact_details",
    "hateful",
    "sexual",
    "threatening",
    "someone_else",
    "nothing_heard",
    "other",
    "not_reviewed",
  ])
  .meta({ id: "VoiceRejectionReason" });
export type VoiceRejectionReason = z.infer<typeof VoiceRejectionReason>;

/** The reasons a moderator chooses from: every one but the night's. */
export const ModeratorVoiceReason = VoiceRejectionReason.exclude(["not_reviewed"]).meta({
  id: "ModeratorVoiceReason",
});
export type ModeratorVoiceReason = z.infer<typeof ModeratorVoiceReason>;

const durationMs = z
  .int()
  .min(VOICE_MIN_SECONDS * 1000)
  .max(VOICE_MAX_SECONDS * 1000)
  .meta({ description: "How long the recording is, in milliseconds." });

/** What the owner knows about their recording. Never the key, never a link. */
export const VoiceAnswer = z
  .object({
    id: VoiceId,
    question: VoiceQuestionKey,
    durationMs,
    state: VoiceState,
    rejectionReason: VoiceRejectionReason.nullable().meta({
      description: "Set when state is rejected: the reason the owner is told.",
    }),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "VoiceAnswer" });
export type VoiceAnswer = z.infer<typeof VoiceAnswer>;

/** The owner's recording, or null: it is never asked for. */
export const VoiceAnswerResponse = z
  .object({ voice: VoiceAnswer.nullable() })
  .meta({ id: "VoiceAnswerResponse" });
export type VoiceAnswerResponse = z.infer<typeof VoiceAnswerResponse>;

/** One question and its recording, which takes the place of the one before. */
export const VoiceUploadRequest = z
  .object({
    question: VoiceQuestionKey,
    // The bytes say what the file is, not the name a phone gives its type: a
    // WAV is audio/wav, audio/x-wav, audio/wave or audio/vnd.wave.
    recording: z.file().max(VOICE_MAX_BYTES).meta({
      // The document generator has no mapping for a file schema; this is what it should say.
      type: "string",
      format: "binary",
      description:
        "A WAV of PCM samples: one channel, 16 bits, 16 kHz, one to thirty seconds. Anything else is refused.",
    }),
  })
  .strict()
  .meta({ id: "VoiceUploadRequest" });
export type VoiceUploadRequest = z.infer<typeof VoiceUploadRequest>;

export const VoiceParams = z.object({ id: VoiceId }).meta({ id: "VoiceParams" });

/** A signed link, good for fifteen minutes. Never a cache key: the app keeps a recording by its id. */
export const VoiceUrlResponse = z
  .object({ url: z.url(), expiresAt: z.iso.datetime() })
  .meta({ id: "VoiceUrlResponse" });
export type VoiceUrlResponse = z.infer<typeof VoiceUrlResponse>;

/** A recording as a card carries it: what it answers and how long it is; the sound itself on a tap. */
export const CardVoice = z
  .object({ id: VoiceId, question: VoiceQuestionKey, durationMs })
  .meta({ id: "CardVoice" });
export type CardVoice = z.infer<typeof CardVoice>;

/** The recording in the owner's export (ADR-007), its file in the zip. */
export const ExportedVoice = VoiceAnswer.extend({
  questionInWords: z.string(),
  stateInWords: z.string(),
  decidedByStaff: z.boolean().meta({
    description: "True when a person decided, false when the automatic check or the night did.",
  }),
  decidedAt: z.iso.datetime().nullable(),
  file: z.string().max(60).nullable().meta({
    description: "Where the recording lies inside the zip, or null when Kuutti no longer has it.",
  }),
}).meta({ id: "ExportedVoice" });
export type ExportedVoice = z.infer<typeof ExportedVoice>;

/**
 * What the check was not sure of, for the moderator who listens: something
 * that reads as a way to be reached, a word on the list, nothing it could make
 * out, a language or words it was not sure of, or no check at all.
 */
export const VoiceDoubt = z
  .enum(["contact_details", "word", "nothing_heard", "language", "unclear", "not_checked"])
  .meta({ id: "VoiceDoubt" });
export type VoiceDoubt = z.infer<typeof VoiceDoubt>;

/** One recording waiting for a person, as the panel lists it. */
export const VoiceReviewItem = z
  .object({
    voiceId: VoiceId,
    accountId: z.uuid(),
    question: VoiceQuestionKey,
    durationMs,
    createdAt: z.iso.datetime(),
    doubts: z.array(VoiceDoubt).max(VoiceDoubt.options.length),
  })
  .meta({ id: "VoiceReviewItem" });
export type VoiceReviewItem = z.infer<typeof VoiceReviewItem>;

export const VoiceReviewQueue = z
  .object({ items: z.array(VoiceReviewItem).max(100), total: z.int().min(0) })
  .meta({ id: "VoiceReviewQueue" });
export type VoiceReviewQueue = z.infer<typeof VoiceReviewQueue>;

/** Approve or reject one that waits, or take an approved one down; a reason with either no. */
export const VoiceDecisionRequest = z
  .discriminatedUnion("decision", [
    z.object({ decision: z.literal("approve") }).strict(),
    z.object({ decision: z.literal("reject"), reason: ModeratorVoiceReason }).strict(),
    z.object({ decision: z.literal("take_down"), reason: ModeratorVoiceReason }).strict(),
  ])
  .meta({ id: "VoiceDecisionRequest" });
export type VoiceDecisionRequest = z.infer<typeof VoiceDecisionRequest>;

export const VoiceDecisionResponse = z
  .object({
    voiceId: VoiceId,
    state: VoiceState,
    rejectionReason: VoiceRejectionReason.nullable(),
  })
  .meta({ id: "VoiceDecisionResponse" });
export type VoiceDecisionResponse = z.infer<typeof VoiceDecisionResponse>;
