import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef } from "react";
import { AppState } from "react-native";
import { askForRating } from "@/lib/store-rating";

/** Long enough to see home first, and not to get the dialog for the tap that led there. */
const PAUSE_MS = 3_000;

/**
 * When the phone's star dialog comes (#886): the person is back on home after
 * opening a match, and has stayed a few seconds with the app in front. Leaving
 * home or the app, or something on home that waits for an answer (`waiting`: an
 * unread notice, the offer of notifications), puts it off to the next return,
 * even once that is answered. Draws nothing.
 */
export function StoreRating({ waiting }: { waiting: boolean }) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const busy = useRef(waiting);
  useEffect(() => {
    busy.current = waiting;
    if (waiting) clearTimeout(timer.current);
  }, [waiting]);
  useFocusEffect(
    useCallback(() => {
      if (busy.current) return;
      timer.current = setTimeout(() => void askForRating(), PAUSE_MS);
      const away = AppState.addEventListener("change", () => clearTimeout(timer.current));
      return () => {
        clearTimeout(timer.current);
        away.remove();
      };
    }, []),
  );
  return null;
}
