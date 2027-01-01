import { describe, expect, it } from "vitest";
import { createI18n, type MessageKey } from "./index.ts";

// The line under a question (#958) names an option by its own words: a text
// that moved without them would send the person looking for a choice that is
// not there.

const LOCALES = ["en", "fi", "sv"] as const;
const i18n = createI18n({ locale: "en" });
const text = (locale: string, key: string): string | undefined =>
  i18n.getResource(locale, "translation", key);

/** The key whose text names an option, and the option it names. */
const NAMED: readonly (readonly [MessageKey, MessageKey])[] = [
  ["profile.caption.hobbies", "profile.option.hobbies.other"],
  ["profile.caption.politics", "profile.option.politics.none_of_them"],
  ["profile.caption.pets", "profile.option.pets.none"],
];

/** An option as a caption names it: in quotation marks in Finnish and Swedish, and as it is in English, which is the maintainer's. */
const named = (locale: (typeof LOCALES)[number], option: string): string =>
  locale === "en" ? option : `”${option}”`;

describe("a text that names an option", () => {
  it.each(
    LOCALES.flatMap((locale) => NAMED.map(([key, option]) => [locale, key, option] as const)),
  )("in %s, %s uses the words of %s", (locale, key, option) => {
    const words = text(locale, option);
    expect(words).toBeTruthy();
    expect(text(locale, key)).toContain(named(locale, words as string));
  });
});

describe("the captions", () => {
  const keys = Object.keys(i18n.getResourceBundle("en", "translation")).filter((key) =>
    key.startsWith("profile.caption."),
  );

  it("say how to answer, in every language, and never name Kumpa or raise their voice", () => {
    expect(keys.length).toBeGreaterThan(30);
    for (const locale of LOCALES) {
      for (const key of keys) {
        expect(text(locale, key), `${locale}: ${key}`).toMatch(/\.$/);
        expect(text(locale, key), `${locale}: ${key}`).not.toMatch(/Kumpa|Kuutti|!/);
      }
    }
  });
});
