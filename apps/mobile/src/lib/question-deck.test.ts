import { PROMPT_KEYS, PROMPTS_MAX, type PromptKey } from "@kuutti/schema";
import * as fc from "fast-check";
import { type Deck, deckOf, newDeck, pageOf } from "./question-deck";

// The hundred questions in a phone's own order, ten on the screen at a time
// (#891): nothing twice before all of them were shown, and what is kept of it.

const ALL = PROMPT_KEYS.length;
const SHOWN = 10;
/** The questions as the list has them. */
const straight: Deck = { order: PROMPT_KEYS.map((_, place) => place), at: 0 };
const key = (place: number) => PROMPT_KEYS[place] as PromptKey;

/** The page of ten a deck stands at. */
const page = (deck: Deck, taken: readonly PromptKey[]) => pageOf(deck, PROMPT_KEYS, SHOWN, taken);

/** Pages gone through from where a deck stands, until every question had its turn. */
function through(deck: Deck, taken: readonly PromptKey[]): PromptKey[][] {
  const pages: PromptKey[][] = [];
  let { at } = deck;
  do {
    const shown = page({ ...deck, at }, taken);
    pages.push(shown.keys);
    at = shown.next;
  } while (at !== 0 && pages.length <= ALL);
  return pages;
}

describe("newDeck", () => {
  it("holds every question once, from the start, and another order each time", () => {
    const decks = Array.from({ length: 5 }, () => newDeck(ALL));
    for (const { order, at } of decks) {
      expect(at).toBe(0);
      expect([...order].sort((a, b) => a - b)).toEqual(straight.order);
    }
    // The chance of two alike among a hundred is none.
    expect(new Set(decks.map(({ order }) => order.join())).size).toBe(5);
  });
});

describe("newDeck with some that stand", () => {
  it("has the first of the list first, in its order, and shuffles the rest", () => {
    const decks = Array.from({ length: 5 }, () => newDeck(ALL, 7));
    for (const { order } of decks) {
      expect(order.slice(0, 7)).toEqual([0, 1, 2, 3, 4, 5, 6]);
      expect([...order].sort((a, b) => a - b)).toEqual(straight.order);
    }
    expect(new Set(decks.map(({ order }) => order.join())).size).toBe(5);
  });
});

describe("deckOf", () => {
  it("reads back the deck a phone kept", () => {
    const deck = { ...newDeck(ALL), at: 40 };
    expect(deckOf(JSON.stringify(deck), ALL)).toEqual(deck);
  });

  const { order } = straight;
  it.each([
    ["nothing", null],
    ["no JSON", "{"],
    ["no object", "7"],
    ["no order", JSON.stringify({ at: 0 })],
    ["no place in it", JSON.stringify({ order })],
    ["a place that is no number", JSON.stringify({ order, at: "0" })],
    ["a shorter list of questions", JSON.stringify({ order: order.slice(1), at: 0 })],
    ["a longer one", JSON.stringify({ order: [...order, ALL], at: 0 })],
    ["one question twice", JSON.stringify({ order: [1, ...order.slice(1)], at: 0 })],
    ["one that is not in the list", JSON.stringify({ order: [ALL, ...order.slice(1)], at: 0 })],
    ["a place between two", JSON.stringify({ order: [0.5, ...order.slice(1)], at: 0 })],
  ])("has none where the phone kept %s", (_what, raw) => {
    expect(deckOf(raw, ALL)).toBeNull();
  });
});

describe("pageOf", () => {
  it("shows ten of the hundred, and says where the next ten begin", () => {
    const { keys, next } = page(straight, []);
    expect(keys).toEqual(PROMPT_KEYS.slice(0, SHOWN));
    expect(next).toBe(10);
    expect(page({ ...straight, at: next }, []).keys).toEqual(PROMPT_KEYS.slice(10, 20));
  });

  it("leaves out the questions taken and shows ten others", () => {
    const { keys, next } = page(straight, [key(0), key(9)]);
    expect(keys).toEqual([...PROMPT_KEYS.slice(1, 9), key(10), key(11)]);
    expect(next).toBe(12);
  });

  it("begins again after the last question", () => {
    const last = page({ ...straight, at: ALL - 10 }, []);
    expect(last.keys).toEqual(PROMPT_KEYS.slice(-10));
    expect(last.next).toBe(0);
    // Where what is left ahead was taken, too: a page is never empty.
    expect(page({ ...straight, at: ALL - 1 }, [key(ALL - 1)]).keys).toEqual(
      PROMPT_KEYS.slice(0, 10),
    );
  });

  it("brings every question not taken once, whichever are taken and whatever the order", async () => {
    await fc.assert(
      fc.property(
        fc.shuffledSubarray([...straight.order], { minLength: ALL }),
        fc.shuffledSubarray([...PROMPT_KEYS], { maxLength: PROMPTS_MAX }),
        (order, taken) => {
          const pages = through({ order, at: 0 }, taken);
          expect(pages.every((page) => page.length > 0 && page.length <= SHOWN)).toBe(true);
          const shown = pages.flat();
          expect(new Set(shown).size).toBe(shown.length);
          expect(new Set([...shown, ...taken])).toEqual(new Set(PROMPT_KEYS));
          expect(shown.some((one) => taken.includes(one))).toBe(false);
        },
      ),
      { seed: 891, numRuns: 100 },
    );
  });
});
