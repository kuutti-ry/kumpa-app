import { useEffect } from "react";

/** Tells `onShown` whether something is on the screen, and that it is gone once its component is. */
export function useTellShown(shown: boolean, onShown?: (shown: boolean) => void): void {
  useEffect(() => {
    if (!shown || !onShown) return;
    onShown(true);
    return () => onShown(false);
  }, [shown, onShown]);
}
