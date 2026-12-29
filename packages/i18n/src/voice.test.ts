import { describe, expect, it } from "vitest";
import { createI18n, typedT, voiceQuestion } from "./index.ts";

// A voice answer's question in words (ADR-086 §1): the written questions' own
// words, and the three only the voice has.

const t = (locale: "en" | "fi" | "sv") => typedT(createI18n({ locale }), locale);

describe("voiceQuestion", () => {
  it.each([
    ["en", "sunday", "My ideal Sunday"],
    ["en", "my_dialect", "A word in my dialect"],
    ["en", "song_in_head", "The song stuck in my head"],
    ["en", "worst_joke", "My worst joke"],
    ["fi", "worst_joke", "Huonoin vitsini"],
  ] as const)("in %s, %s: %s", (locale, question, words) => {
    expect(voiceQuestion(t(locale), question)).toBe(words);
  });

  it.each(["fi", "sv"] as const)("has words of its own for each of the three in %s", (locale) => {
    const said = (["my_dialect", "song_in_head", "worst_joke"] as const).map((question) =>
      voiceQuestion(t(locale), question),
    );
    expect(new Set(said).size).toBe(3);
    for (const words of said) expect(words).not.toMatch(/profile\.|^$/);
  });
});
