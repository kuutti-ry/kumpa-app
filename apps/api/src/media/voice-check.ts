import {
  LanguageCode,
  StartStreamTranscriptionCommand,
  type TranscribeStreamingClient,
} from "@aws-sdk/client-transcribe-streaming";
import type { Queryable } from "@kuutti/db";
import {
  VOICE_BYTES_PER_SECOND,
  VOICE_HEADER_BYTES,
  VOICE_MAX_SECONDS,
  type VoiceDoubt,
} from "@kuutti/schema";
import pLimit from "p-limit";
import { finnishDay } from "../lib/finnish-day.ts";
import type { Logger } from "../lib/logger.ts";
import { matchingConfigNumbers } from "../lib/matching-config.ts";
import { type MediaStore, voiceObjectKey } from "./store.ts";
import * as repo from "./voice-repo.ts";
import { saysContact, saysListedWord } from "./voice-words.ts";

// The voice answer's check (ADR-086 §3, the maintainer, 29/12/2026: "Machine
// first, person if unsure"). Amazon Transcribe says what it heard; what is
// clear may be heard by others at once and the rest waits for a person. The
// machine refuses nothing. The words it heard are read here, in memory, and go
// nowhere: no row, no log line, no answer has them.

/**
 * What was heard. `words` is how many; the confidences are shares of one, null
 * where none was given, and each is the least sure passage's: an average would
 * hide a part nobody understood behind the rest. `quietSeconds` is the longest
 * stretch without a word.
 */
type Heard = {
  text: string;
  words: number;
  wordConfidence: number | null;
  languageConfidence: number | null;
  quietSeconds: number;
};

export type SpeechChecker =
  | { kind: "transcribe"; listen(samples: Uint8Array): Promise<Heard> }
  /** No machine here: every recording waits for a person. */
  | { kind: "queue" };

export const queueAllSpeech = (): SpeechChecker => ({ kind: "queue" });

/** A tenth of a second of samples: within the 50 to 200 ms the service asks for. */
const CHUNK_MS = 100;
const CHUNK_BYTES = (VOICE_BYTES_PER_SECOND * CHUNK_MS) / 1000;
/** The recording's own length at the pace it is sent, and as long again for the answer. */
const LISTEN_TIMEOUT_MS = 2 * VOICE_MAX_SECONDS * 1000;
/** Kuutti's three languages; the service picks the nearest and says how sure it is. */
const LANGUAGES = [LanguageCode.FI_FI, LanguageCode.SV_SE, LanguageCode.EN_US];
/** Words in a row that are judged together: one unclear among clear ones is ordinary speech, most of five is a passage not heard. */
const PASSAGE_WORDS = 5;

/** How sure the service was of the passage it was least sure of; null for no words. */
function leastSure(confidences: readonly number[]): number | null {
  if (confidences.length === 0) return null;
  let least = 1;
  for (let from = 0; from <= Math.max(0, confidences.length - PASSAGE_WORDS); from += 1) {
    const passage = confidences.slice(from, from + PASSAGE_WORDS);
    least = Math.min(least, passage.reduce((sum, one) => sum + one, 0) / passage.length);
  }
  return least;
}

/** The service's stream ended before it had heard the whole recording. */
class CutOffError extends Error {
  override name = "CutOffError";
}

/**
 * Transcribe over its stream, so that nothing of a recording is put in a bucket
 * for it and no transcript is stored anywhere to be deleted. The samples go as fast
 * as they would be spoken, which is how the service asks for them.
 *
 * A stream that is cut off ends as one that is finished does: the client says
 * nothing. So what was heard counts only once every sample has gone, within the
 * time, and the last words are finished ones; anything else is a failure, and a
 * person listens.
 */
export function transcribeChecker(
  client: Pick<TranscribeStreamingClient, "send">,
  pause: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
): SpeechChecker {
  return {
    kind: "transcribe",
    async listen(samples) {
      let allSent = false;
      async function* spoken() {
        for (let at = 0; at < samples.byteLength; at += CHUNK_BYTES) {
          yield { AudioEvent: { AudioChunk: samples.subarray(at, at + CHUNK_BYTES) } };
          await pause(CHUNK_MS);
        }
        allSent = true;
      }
      const signal = AbortSignal.timeout(LISTEN_TIMEOUT_MS);
      const answer = await client.send(
        new StartStreamTranscriptionCommand({
          IdentifyLanguage: true,
          LanguageOptions: LANGUAGES.join(","),
          MediaEncoding: "pcm",
          MediaSampleRateHertz: VOICE_BYTES_PER_SECOND / 2,
          AudioStream: spoken(),
        }),
        { abortSignal: signal },
      );
      const texts: string[] = [];
      const confidences: number[] = [];
      let languageConfidence: number | null = null;
      let unfinished = false;
      let quietSeconds = 0;
      let spokenUntil = 0;
      const wordFrom = (start: number, end: number) => {
        quietSeconds = Math.max(quietSeconds, start - spokenUntil);
        spokenUntil = Math.max(spokenUntil, end);
      };
      for await (const event of answer.TranscriptResultStream ?? []) {
        // Whatever is no transcript is one of the service's errors, sent down the stream.
        if (!event.TranscriptEvent) {
          throw Object.values(event)[0] ?? new Error("transcribe: an empty event");
        }
        for (const result of event.TranscriptEvent.Transcript?.Results ?? []) {
          unfinished = result.IsPartial === true;
          if (unfinished) continue;
          const scores = (result.LanguageIdentification ?? []).flatMap(({ Score }) => Score ?? []);
          if (scores.length > 0) {
            languageConfidence = Math.min(languageConfidence ?? 1, Math.max(...scores));
          }
          const said = result.Alternatives?.[0];
          if (said?.Transcript) texts.push(said.Transcript);
          for (const item of said?.Items ?? []) {
            if (item.Type !== "pronunciation") continue;
            // A word it says nothing of is one it is not sure of, and one without its times fills no silence.
            confidences.push(item.Confidence ?? 0);
            if (item.StartTime !== undefined && item.EndTime !== undefined) {
              wordFrom(item.StartTime, item.EndTime);
            }
          }
        }
      }
      if (!allSent || signal.aborted || unfinished) throw new CutOffError();
      const seconds = samples.byteLength / VOICE_BYTES_PER_SECOND;
      wordFrom(seconds, seconds);
      return {
        text: texts.join(" "),
        words: confidences.length,
        wordConfidence: leastSure(confidences),
        languageConfidence,
        quietSeconds,
      };
    },
  };
}

/** The three lines (`matching_config`): two confidences in percent, and the seconds without a word. */
export type VoiceLines = { word: number; language: number; quiet: number };

/** Below the line, or not said at all: the machine's silence is no yes. */
const unsure = (confidence: number | null, line: number) =>
  confidence === null || confidence * 100 < line;

/** What a person is to listen for; nothing when what was heard is clear. */
export function doubtsOf(heard: Heard, lines: VoiceLines): VoiceDoubt[] {
  if (heard.words === 0 || heard.text.trim() === "") return ["nothing_heard"];
  const doubts: VoiceDoubt[] = [];
  if (saysContact(heard.text)) doubts.push("contact_details");
  if (saysListedWord(heard.text)) doubts.push("word");
  if (unsure(heard.languageConfidence, lines.language)) doubts.push("language");
  if (unsure(heard.wordConfidence, lines.word) || heard.quietSeconds > lines.quiet) {
    doubts.push("unclear");
  }
  return doubts;
}

const WORD_KEY = "voice_check_word_confidence";
const LANGUAGE_KEY = "voice_check_language_confidence";
const QUIET_KEY = "voice_check_quiet_seconds";
const PER_DAY_KEY = "voice_checks_per_day";

export type VoiceCheckDeps = {
  db: Queryable;
  logger: Logger;
  now: () => Date;
  store: MediaStore;
  speech: SpeechChecker;
};

/**
 * One recording's check, and what came of it: approved, or queued for a person
 * with what to listen for. A check that cannot run is one that is not sure, so a
 * person listens then too, and nothing waits for a machine that is away.
 * Null when there is nothing left to decide: the recording is gone or replaced.
 */
export async function checkVoice(
  deps: VoiceCheckDeps,
  voice: repo.PendingVoice,
  machine = true,
): Promise<"approved" | "queued" | null> {
  let doubts: VoiceDoubt[] = ["not_checked"];
  if (machine && deps.speech.kind === "transcribe") {
    try {
      const file = await deps.store.get(voiceObjectKey(voice.key));
      if (!file) throw new Error("the recording has no file");
      const lines = await matchingConfigNumbers(deps.db, [WORD_KEY, LANGUAGE_KEY, QUIET_KEY]);
      const heard = await deps.speech.listen(file.subarray(VOICE_HEADER_BYTES));
      doubts = doubtsOf(heard, {
        word: lines[WORD_KEY],
        language: lines[LANGUAGE_KEY],
        quiet: lines[QUIET_KEY],
      });
    } catch (error) {
      // The error's name and nothing it says: a service's message may quote what it was sent.
      deps.logger.error(
        { voiceId: voice.id, failure: error instanceof Error ? error.name : "unknown" },
        "voice check failed, a person listens",
      );
    }
  }
  const state = await repo.recordVoiceCheck(deps.db, { id: voice.id, doubts, at: deps.now() });
  if (state) {
    // How many doubts and never which: that would say what kind of thing the person said (ADR-006 §3).
    deps.logger.info(
      { accountId: voice.accountId, voiceId: voice.id, state, doubts: doubts.length },
      "voice checked",
    );
  }
  return state;
}

/** Streams open at once; the service gives an account twenty-five. */
const CHECKS_AT_ONCE = 10;

/** The checks an upload starts and does not wait for. */
export type VoiceChecks = {
  /** Checks a recording just stored, after its answer has gone. Returns at once. */
  start(voice: repo.PendingVoice): void;
  /** Every check under way, done: for tests. */
  settled(): Promise<void>;
};

/**
 * The background the uploads hand their checks to. Past `voice_checks_per_day`
 * of one person in a Finnish day the machine is not asked again and a person
 * listens instead: every check is paid for by its seconds, and one recording a
 * person waits in the queue however often it is replaced.
 */
// shortcut: the day's count is this process's own, so a restart begins it
// again; a table lifts it, if anybody is ever seen to need more than ten.
export function createVoiceChecks(deps: VoiceCheckDeps): VoiceChecks {
  const limit = pLimit(CHECKS_AT_ONCE);
  const inFlight = new Set<Promise<void>>();
  let day = "";
  const today = new Map<string, number>();
  const within = async (accountId: string) => {
    const now = finnishDay(deps.now());
    if (now !== day) {
      day = now;
      today.clear();
    }
    const used = (today.get(accountId) ?? 0) + 1;
    today.set(accountId, used);
    const { [PER_DAY_KEY]: most } = await matchingConfigNumbers(deps.db, [PER_DAY_KEY]);
    return used <= most;
  };
  return {
    start(voice) {
      const running = limit(async () => {
        await checkVoice(deps, voice, await within(voice.accountId));
      }).catch((err: unknown) => {
        // The row stays pending, which nobody else hears, and the night looks again.
        deps.logger.error({ voiceId: voice.id, err }, "voice check could not be recorded");
      });
      inFlight.add(running);
      void running.finally(() => inFlight.delete(running));
    },
    async settled() {
      while (inFlight.size > 0) await Promise.all(inFlight);
    },
  };
}

/** A recording pending this long lost its check to a restart. */
export const RECHECK_VOICE_AFTER_MS = 10 * 60 * 1000;

/** The night's look at every recording whose check never ended. */
export async function sweepPendingVoices(
  deps: VoiceCheckDeps,
): Promise<{ approved: number; queued: number }> {
  const counts = { approved: 0, queued: 0 };
  const before = new Date(deps.now().getTime() - RECHECK_VOICE_AFTER_MS);
  for (const voice of await repo.listPendingVoices(deps.db, before)) {
    const state = await checkVoice(deps, voice);
    if (state) counts[state] += 1;
  }
  return counts;
}

const QUEUE_REJECT_DAYS_KEY = "photo_queue_reject_days";

/** The night's limit on the queue, the photos' own (#376): a recording nobody listened to in that time is rejected as not reviewed. */
export async function rejectUnreviewedVoices(deps: {
  db: Queryable;
  now: () => Date;
}): Promise<{ rejected: number }> {
  const { [QUEUE_REJECT_DAYS_KEY]: days } = await matchingConfigNumbers(deps.db, [
    QUEUE_REJECT_DAYS_KEY,
  ]);
  if (days <= 0) return { rejected: 0 };
  const at = deps.now();
  return {
    rejected: await repo.rejectQueuedVoicesSince(deps.db, {
      waitingSince: new Date(at.getTime() - days * 86_400_000),
      at,
    }),
  };
}
