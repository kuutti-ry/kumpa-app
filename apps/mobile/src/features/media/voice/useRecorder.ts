import { VOICE_MAX_SECONDS, VOICE_MIN_SECONDS, VOICE_SAMPLE_RATE } from "@kuutti/schema";
import { AudioModule, type AudioStreamBuffer, requestRecordingPermissionsAsync } from "expo-audio";
import { useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import { type Sound, soundOf } from "./wav";

/** Why there is no recording: no permission, a microphone that gave nothing, a place that records nothing, a slip. */
export type Trouble = "permission" | "microphone" | "cannot" | "tooShort";

/** The microphone gives ten pieces a second; after this long without one a call or another app has it. */
const SILENT_MS = 2000;

type Taken = { parts: Int16Array[]; samples: number; rate: number; close: () => void };

/**
 * The microphone opened once, by the library's own stream and not its hook
 * (`useAudioStream`), which releases the stream with the page: a stop does
 * nothing while the start is still under way, so a page or an app left in that
 * moment would leave the microphone open. This close waits for the start.
 */
function openMicrophone(onBuffer: (buffer: AudioStreamBuffer) => void) {
  const stream = new AudioModule.AudioStream({
    sampleRate: VOICE_SAMPLE_RATE,
    channels: 1,
    encoding: "int16",
  });
  stream.addListener("audioStreamBuffer", onBuffer);
  const started = stream.start();
  const letGo = () => {
    stream.stop();
    stream.release();
  };
  // One that never started is let go of all the same.
  return { started, close: () => void started.then(letGo, letGo) };
}

/**
 * The microphone while the person holds it open (ADR-086 §2): asked for on the
 * press and never before, read as plain samples, and let go at the second
 * press, at thirty seconds, when the app leaves the screen, and when a call
 * takes it. What was said until then is the recording, handed to `onSound`.
 * The samples are in memory alone until then.
 */
export function useRecorder(onSound: (sound: Sound) => void) {
  const [state, setState] = useState<"still" | "starting" | "recording">("still");
  const [seconds, setSeconds] = useState(0);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const taken = useRef<Taken | null>(null);
  const silence = useRef<ReturnType<typeof setTimeout>>(undefined);
  const live = useRef(true);

  /** Lets go of the microphone, and gives what it had said. */
  const end = (): Taken | null => {
    const had = taken.current;
    if (had === null) return null;
    taken.current = null;
    clearTimeout(silence.current);
    had.close();
    setState("still");
    return had;
  };
  const stop = () => {
    const had = end();
    if (had === null) return;
    const sound = soundOf(had.parts, had.rate);
    if (sound.durationMs >= VOICE_MIN_SECONDS * 1000) onSound(sound);
    else setTrouble(had.samples === 0 ? "microphone" : "tooShort");
  };
  const listenOn = () => {
    clearTimeout(silence.current);
    silence.current = setTimeout(() => stopRef.current(), SILENT_MS);
  };
  const stopRef = useRef(stop);
  stopRef.current = stop;

  const hear = (had: Taken, { data, sampleRate, channels }: AudioStreamBuffer) => {
    // What still comes after it was let go is nobody's.
    if (taken.current !== had) return;
    // A phone that cannot give our samples gives its own: at another rate on
    // Android, which soundOf() turns into ours; of another kind on an iPhone,
    // which nothing here reads.
    if (channels !== 1 || (Platform.OS === "ios" && sampleRate !== VOICE_SAMPLE_RATE)) {
      end();
      setTrouble("microphone");
      return;
    }
    const part = new Int16Array(data);
    had.parts.push(part);
    had.samples += part.length;
    had.rate = sampleRate;
    setSeconds(Math.min(VOICE_MAX_SECONDS, Math.floor(had.samples / sampleRate)));
    if (had.samples >= VOICE_MAX_SECONDS * sampleRate) stopRef.current();
    else listenOn();
  };

  const start = async () => {
    setTrouble(null);
    setSeconds(0);
    // The web target has no such stream: a developer's page records nothing.
    if (!AudioModule.AudioStream) {
      setTrouble("cannot");
      return;
    }
    setState("starting");
    let mine: Taken | null = null;
    try {
      const { granted } = await requestRecordingPermissionsAsync();
      if (!live.current) return;
      if (!granted) {
        setState("still");
        setTrouble("permission");
        return;
      }
      const { started, close } = openMicrophone((buffer) => mine && hear(mine, buffer));
      mine = { parts: [], samples: 0, rate: VOICE_SAMPLE_RATE, close };
      taken.current = mine;
      await started;
      if (taken.current !== mine) return;
      listenOn();
      setState("recording");
    } catch {
      // Let go of before it had started, so nobody waits for it.
      if (taken.current !== mine) return;
      // In use elsewhere, or refused by the phone: said under the button, and the press can be made again.
      end();
      setState("still");
      setTrouble("microphone");
    }
  };

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "background") stopRef.current();
    });
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      const had = taken.current;
      taken.current = null;
      clearTimeout(silence.current);
      had?.close();
    };
  }, []);

  return { state, seconds, trouble, start, stop };
}
