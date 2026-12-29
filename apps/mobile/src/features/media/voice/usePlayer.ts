import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/** Where a recording is read from: a file of the phone's, or a link and the moment it stops working. */
export type Source = { uri: string; expiresAt?: string };

/**
 * Plays one recording, on a press alone (ADR-086 §2): `source` is asked for at
 * the first press, and again once its link has run out. A second press
 * pauses, the end goes back to the start, and it stops as its screen is left;
 * the phone stops it when the app is. Heard with the ringer off too, since
 * somebody pressed for it.
 */
export function usePlayer(source: () => Promise<Source>) {
  const player = useAudioPlayer(null, { updateInterval: 200 });
  const status = useAudioPlayerStatus(player);
  const [wanted, setWanted] = useState(false);
  const [failed, setFailed] = useState(false);
  /** The press the player answers to: one paused while its link was on its way starts nothing. */
  const press = useRef(0);
  const goodUntil = useRef(0);
  const live = useRef(true);
  // Before the player is released with the screen, which a call to it would then fail on.
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const pause = useCallback(() => {
    press.current += 1;
    setWanted(false);
    if (live.current) player.pause();
  }, [player]);
  useFocusEffect(useCallback(() => pause, [pause]));

  const play = async () => {
    press.current += 1;
    const mine = press.current;
    setWanted(true);
    setFailed(false);
    try {
      // The recorder leaves the phone set for the microphone alone.
      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: false,
        shouldPlayInBackground: false,
        interruptionMode: "doNotMix",
      });
      if (goodUntil.current <= Date.now()) {
        const { uri, expiresAt } = await source();
        if (!live.current) return;
        player.replace({ uri });
        goodUntil.current =
          expiresAt === undefined ? Number.POSITIVE_INFINITY : new Date(expiresAt).getTime();
      }
      if (live.current && mine === press.current) player.play();
    } catch {
      // No link, or a file that is gone: said beside the button, and the next press asks again.
      if (mine !== press.current) return;
      setWanted(false);
      setFailed(true);
    }
  };

  const { playing, isBuffering, didJustFinish, error } = status;
  useEffect(() => {
    if (!didJustFinish) return;
    // Paused first: an Android player sent back to the start goes on from it.
    pause();
    // A player that cannot go back starts from its end, which finishes at once and comes here again.
    player.seekTo(0).catch(() => undefined);
  }, [didJustFinish, pause, player]);
  useEffect(() => {
    if (!error) return;
    goodUntil.current = 0;
    setWanted(false);
    setFailed(true);
  }, [error]);
  // Stopped by the phone, a call for one: the button offers to go on.
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !playing && !isBuffering) setWanted(false);
    was.current = playing;
  }, [playing, isBuffering]);

  return { playing: wanted, at: status.currentTime, failed, toggle: wanted ? pause : play };
}
