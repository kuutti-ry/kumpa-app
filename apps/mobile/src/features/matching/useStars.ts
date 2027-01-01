import { useCallback, useState } from "react";
import { statusOf } from "@/lib/api";
import { clearStar, fetchStars } from "./client";
import { useListed } from "./useListed";

/** The Later list (#575, ADR-064 §6, #681), and the way off it. */
export function useStars() {
  const { view, retry, keep } = useListed(fetchStars);
  const [clearFailed, setClearFailed] = useState(false);

  /** A star taken off: its row goes, also when another phone took it off first (404). */
  const clear = useCallback(
    async (id: string) => {
      setClearFailed(false);
      try {
        await clearStar(id);
      } catch (error) {
        if (statusOf(error) !== 404) {
          setClearFailed(true);
          return;
        }
      }
      keep((star) => star.id !== id);
    },
    [keep],
  );

  return { view, clearFailed, clear, retry };
}
