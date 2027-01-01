import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";

export type Listed<T> =
  { status: "loading" } | { status: "ready"; items: T[] } | { status: "failed"; error: unknown };

/**
 * A list of the person's own choices, read whenever the screen comes to the front,
 * since the API asks the filters on every read and a card opened from it may have
 * changed it. What is shown stays until the new answer is there, and a read that
 * fails takes nothing away that was known. It signs nothing: a row's thumb is
 * asked for as any photo's. `fetchList` is a function of the module, never one
 * made on a render.
 */
export function useListed<T>(fetchList: () => Promise<T[]>) {
  const [view, setView] = useState<Listed<T>>({ status: "loading" });
  const asked = useRef(0);

  const read = useCallback(async () => {
    asked.current += 1;
    const mine = asked.current;
    try {
      const items = await fetchList();
      if (mine === asked.current) setView({ status: "ready", items });
    } catch (error) {
      if (mine !== asked.current) return;
      setView((was) => (was.status === "ready" ? was : { status: "failed", error }));
    }
  }, [fetchList]);

  useFocusEffect(
    useCallback(() => {
      void read();
    }, [read]),
  );

  return {
    view,
    retry: useCallback(() => {
      setView({ status: "loading" });
      void read();
    }, [read]),
    /** Leaves some of them out at once; a read on its way no longer counts. */
    keep: useCallback((stays: (item: T) => boolean) => {
      asked.current += 1;
      setView((was) =>
        was.status === "ready" ? { status: "ready", items: was.items.filter(stays) } : was,
      );
    }, []),
  };
}
