import type { GestureResponderEvent } from "react-native";

/** Longer than a double tap takes, shorter than anybody reads a page in. */
const DOUBLE_TAP_MS = 500;

/** When a press made with this was last let through, by the touch's own clock. */
let pressedAt = Number.NEGATIVE_INFINITY;

/**
 * A press that takes the person to another page, once for a double tap. Where
 * the pages' buttons stand at the same place, as the onboarding's do, the
 * second tap lands on the next page's: it would pass a question, or accept the
 * terms, unseen, so it does nothing. So it is with the decisions on a person, where
 * another button or the next person comes under the finger. A press that carries no time (a screen
 * reader's) always counts.
 */
export const single = (go: () => void) => (event?: GestureResponderEvent) => {
  const at = event?.nativeEvent?.timestamp;
  if (at !== undefined) {
    const since = at - pressedAt;
    if (since >= 0 && since < DOUBLE_TAP_MS) return;
    pressedAt = at;
  }
  go();
};
