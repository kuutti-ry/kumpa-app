import { getRandomValues } from "expo-crypto";
import { useEffect, useState } from "react";
import {
  type PreferenceKey,
  readPreference,
  storedObject,
  writePreference,
} from "@/lib/preferences";

/**
 * A list of questions in this phone's own order, by their places in it, and
 * how far it has been gone through: the hundred the profile asks (#891) and
 * those of the voice answer (ADR-086 §1).
 */
export type Deck = { order: readonly number[]; at: number };

/**
 * `count` questions shuffled, by a random number drawn for each. The first
 * `standing` of the list come first, in the list's order.
 */
export function newDeck(count: number, standing = 0): Deck {
  const drawn = [...getRandomValues(new Uint32Array(count))];
  const order = drawn
    .map((number, place) => ({ number: place < standing ? place - standing : number, place }))
    .sort((a, b) => a.number - b.number)
    .map(({ place }) => place);
  return { order, at: 0 };
}

/** The deck this phone kept, or null where it kept none, or one of another list of questions. */
export function deckOf(raw: string | null, count: number): Deck | null {
  const { order, at } = storedObject(raw) ?? {};
  if (!Array.isArray(order) || typeof at !== "number") return null;
  const whole =
    order.length === count &&
    new Set(order).size === count &&
    order.every((place) => Number.isInteger(place) && place >= 0 && place < count);
  return whole ? { order, at } : null;
}

/**
 * The questions on the screen: the next `shown` nobody has taken yet, or what
 * is left of them, and where those after them begin. After the last question it
 * begins again, so none comes twice before every one has been shown.
 */
export function pageOf<Key extends string>(
  { order, at }: Deck,
  keys: readonly Key[],
  shown: number,
  taken: readonly string[],
): { keys: Key[]; next: number } {
  const free = order.flatMap((place, spot) => {
    const key = keys[place];
    return key === undefined || taken.includes(key) ? [] : [{ key, spot }];
  });
  const ahead = free.filter(({ spot }) => spot >= at);
  const from = ahead.length > 0 ? ahead : free;
  return {
    keys: from.slice(0, shown).map(({ key }) => key),
    next: from[shown]?.spot ?? 0,
  };
}

/**
 * The deck a phone keeps under a preference of its own, shuffled once for good:
 * the questions on the screen now, null for the moment it is read, and the
 * press that brings others in their place.
 */
export function useQuestionDeck<Key extends string>({
  kept,
  keys,
  shown,
  standing = 0,
  taken,
}: {
  kept: PreferenceKey;
  /** Every question, one list for good: a deck of another list is shuffled anew. */
  keys: readonly Key[];
  /** How many stand on the screen at a time. */
  shown: number;
  /** How many of the list's first come first, in its order. */
  standing?: number;
  /** Questions left out: those answered already. */
  taken: readonly string[];
}): { page: Key[] | null; at: number; others: () => void } {
  const [deck, setDeck] = useState<Deck | null>(null);
  const count = keys.length;
  useEffect(() => {
    let live = true;
    void readPreference(kept).then((raw) => {
      if (!live) return;
      const stored = deckOf(raw, count);
      const mine = stored ?? newDeck(count, standing);
      setDeck(mine);
      if (stored === null) void writePreference(kept, JSON.stringify(mine));
    });
    return () => {
      live = false;
    };
  }, [kept, count, standing]);
  const page = deck && pageOf(deck, keys, shown, taken);
  return {
    page: page?.keys ?? null,
    at: deck?.at ?? 0,
    others: () => {
      if (!deck || !page) return;
      const next = { ...deck, at: page.next };
      setDeck(next);
      void writePreference(kept, JSON.stringify(next));
    },
  };
}
