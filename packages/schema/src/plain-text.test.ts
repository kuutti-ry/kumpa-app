import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { contactDetailsIn, onOneLine } from "./plain-text.ts";

describe("the plain-text rule", () => {
  it.each([
    ["write me at aino.v@example.com", "email"],
    ["see www.example.fi for more", "url"],
    ["https://example.com/me", "url"],
    ["my site is kuutti.app", "url"],
    ["+358 40 123 4567", "phone"],
    ["0401234567", "phone"],
    ["call 040-123 45 67 tonight", "phone"],
    ["find me @nick_name", "handle"],
    ["I am on Instagram a lot", "handle"],
    ["telegram works best", "handle"],
    ["Löydät mut instagramissa", "handle"],
    ["oon instassa aino_v", "handle"],
    ["IG: aino_v", "handle"],
    ["aino@exam\u200Bple\u200B.com", "email"],
    ["aino dot v at gmail dot com", "email"],
    ["aino (at) gmail (dot) com", "email"],
    ["\uFF10\uFF14\uFF10\uFF11\uFF12\uFF13\uFF14\uFF15\uFF16\uFF17", "phone"],
    ["\u0660\u0664\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667", "phone"],
    ["040/123/4567", "phone"],
    ["my site is example.xyz", "url"],
    ["find me:@nick", "handle"],
    ["@äiti kertoi", "handle"],
    ["0 4 0 · 1 2 3 · 4 5 6 7", "phone"],
  ] as const)("%s is refused as %s", (text, kind) => {
    expect(contactDetailsIn(text)).toBe(kind);
  });

  it.each([
    "I like coffee and long walks by the sea.",
    "Born in 1990, two cats, one sourdough starter",
    "Aalto 2024, guild of the year",
    "email me? no. talk to me here.",
    "10 out of 10 would hike again",
    "e.g. hiking, i.e. a lot of it",
    "3.5 km runs before breakfast",
  ])("%s passes", (text) => {
    expect(contactDetailsIn(text)).toBeNull();
  });
});

describe("a text for the card runs on, without line breaks (the maintainer, 01/01/2027)", () => {
  it.each([
    ["one break", "one\ntwo", "one two"],
    ["empty lines", "one\n\n\n\ntwo", "one two"],
    ["the spaces around a break", "one  \n\t two", "one two"],
    ["a break of Windows", "one\r\ntwo", "one two"],
    ["the separators of Unicode", "one\u2028two\u2029three\u0085four", "one two three four"],
    ["several breaks apart", "yksi\nkaksi\nkolme", "yksi kaksi kolme"],
    ["a break at each end", "\none\n", " one "],
    ["nothing to change", "one  two", "one  two"],
    ["an empty text", "", ""],
  ])("with %s", (_, text, expected) => {
    expect(onOneLine(text)).toBe(expected);
  });

  it("whatever is typed: no break is left, nothing but white space is lost, and a second time changes nothing", () => {
    const typed = fc
      .array(
        fc.oneof(fc.string({ unit: "grapheme" }), fc.constantFrom("\n", "\r\n", "\u2028", " ")),
      )
      .map((parts) => parts.join(""));
    fc.assert(
      fc.property(typed, (text) => {
        const line = onOneLine(text);
        expect(line).not.toMatch(/[\n\r\v\f\u0085\u2028\u2029]/u);
        expect(line.replace(/\s/gu, "")).toBe(text.replace(/\s/gu, ""));
        expect(onOneLine(line)).toBe(line);
      }),
      { seed: 20270101 },
    );
  });

  it("in time that grows with the text, not with its square: a run of spaces that ends in no break", () => {
    // The text comes here before its length is checked. Squared, this is minutes.
    expect(onOneLine(`${" ".repeat(200_000)}x`)).toHaveLength(200_001);
  });
});
