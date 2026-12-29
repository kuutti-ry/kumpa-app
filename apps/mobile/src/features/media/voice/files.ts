import type { VoiceQuestionKey } from "@kuutti/schema";
import { Directory, File, Paths } from "expo-file-system";
import { Platform } from "react-native";

/** A recording on the phone: its file, and how long it plays. */
export type Recording = { uri: string; durationMs: number };
/** With the question it answers, which is what the API takes. */
export type RecordedAnswer = Recording & { question: VoiceQuestionKey };

const FOLDER = "kumpa-voice";
/** A recording's file, as `keepRecording` names it. */
const NAME = /^\d+-\d+\.wav$/;

/** Names the files apart within one run; the time before it tells runs apart. */
let count = 0;

const folder = (): Directory => new Directory(Paths.cache, FOLDER);
const nameOf = (uri: string): string => uri.slice(uri.lastIndexOf("/") + 1);

/**
 * A recording written to a folder of the app's own cache, which no backup
 * takes and no other app reads, under a name that says nothing. It stays there
 * until it is up, taken back or made anew, as the photos picked before the
 * bank do (ADR-010 §23); the phone may clear it earlier.
 */
export function keepRecording(wav: Uint8Array, durationMs: number, now = Date.now()): Recording {
  const into = folder();
  into.create({ intermediates: true, idempotent: true });
  count += 1;
  const file = new File(into, `${now}-${count}.wav`);
  file.write(wav);
  return { uri: file.uri, durationMs };
}

/**
 * Where a recording lies today, or null when the phone no longer has it or it
 * is no file of this app's: by its name, since an update of the app can move
 * the folder. The web target records nothing, so it keeps none.
 */
export function recordingToday(uri: string): string | null {
  if (Platform.OS === "web" || !NAME.test(nameOf(uri))) return null;
  try {
    const file = new File(folder(), nameOf(uri));
    return file.exists ? file.uri : null;
  } catch {
    // A folder that cannot be read has no recording to offer: it is made again.
    return null;
  }
}

/** One recording's file removed: it is up, or the person made another. */
export function forgetRecording({ uri }: Recording): void {
  if (Platform.OS === "web") return;
  try {
    const here = recordingToday(uri);
    if (here !== null) new File(here).delete();
  } catch {
    // Left in the cache, which no backup takes and the phone clears itself.
  }
}

/** Every recording's file removed, but for the one still needed. */
export function forgetRecordings(except?: string): void {
  if (Platform.OS === "web") return;
  try {
    const kept = folder();
    if (!kept.exists) return;
    const needed = except === undefined ? undefined : nameOf(except);
    for (const one of kept.list()) if (one.name !== needed) one.delete();
  } catch {
    // Left in the cache, which no backup takes and the phone clears itself; the next removal tries again.
  }
}
