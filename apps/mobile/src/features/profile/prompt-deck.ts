import { PROMPT_KEYS, type PromptKey } from "@kuutti/schema";
import { getRandomValues } from "expo-crypto";
import { storedObject } from "@/lib/preferences";

/** How many of the hundred questions stand on the screen at a time (#891). */
export const PROMPTS_SHOWN = 10;

/**
 * The questions in this phone's own order, by their places in the list, and
 * how far it has been gone through (#891).
 */
export type Deck = { order: readonly number[]; at: number };

/** The questions shuffled, by a random number drawn for each. */
export function newDeck(): Deck {
  const drawn = [...getRandomValues(new Uint32Array(PROMPT_KEYS.length))];
  const order = drawn
    .map((number, place) => ({ number, place }))
    .sort((a, b) => a.number - b.number)
    .map(({ place }) => place);
  return { order, at: 0 };
}

/** The deck this phone kept, or null where it kept none, or one of another list of questions. */
export function deckOf(raw: string | null): Deck | null {
  const { order, at } = storedObject(raw) ?? {};
  if (!Array.isArray(order) || typeof at !== "number") return null;
  const whole =
    order.length === PROMPT_KEYS.length &&
    new Set(order).size === order.length &&
    order.every((place) => Number.isInteger(place) && place in PROMPT_KEYS);
  return whole ? { order, at } : null;
}

/**
 * The questions on the screen: the next ten nobody has taken yet, or what is
 * left of them, and where the ten after them begin. After the last question it
 * begins again, so none comes twice before every one has been shown.
 */
export function pageOf(
  { order, at }: Deck,
  taken: readonly PromptKey[],
): { keys: PromptKey[]; next: number } {
  const free = order.flatMap((place, spot) => {
    const key = PROMPT_KEYS[place];
    return key === undefined || taken.includes(key) ? [] : [{ key, spot }];
  });
  const ahead = free.filter(({ spot }) => spot >= at);
  const from = ahead.length > 0 ? ahead : free;
  return {
    keys: from.slice(0, PROMPTS_SHOWN).map(({ key }) => key),
    next: from[PROMPTS_SHOWN]?.spot ?? 0,
  };
}
