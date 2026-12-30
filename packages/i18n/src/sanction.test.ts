import { describe, expect, it } from "vitest";
import { createI18n, typedT } from "./index.ts";
import {
  caseNumberLine,
  SANCTION_REASON_WORDS,
  type SanctionStatementReason,
  sanctionStatement,
} from "./sanction.ts";

// A sanction's statement in words (#715, ADR-073 §1): the reason the API
// sends, said as the notices, the sign-in screen and the email say it: why,
// the terms' rule, that a moderator decided, and the contest with a second
// look. Only what staff applied is told; a rule's shadow ban never is.

const t = (locale: "en" | "fi" | "sv") => typedT(createI18n({ locale }), locale);
const REASONS = Object.keys(SANCTION_REASON_WORDS) as SanctionStatementReason[];
const CONTEST =
  "If you think we got this wrong, write to hello@kumpa.fi. Someone other than the person who decided will look at it again.";
const CONTEST_CASE =
  "If you think we got this wrong, write to hello@kumpa.fi and give your case number. Someone other than the person who decided will look at it again.";

describe("sanctionStatement", () => {
  it("says a moderator's decision: why, the terms' rule, who decided, and the contest with a second look", () => {
    expect(sanctionStatement(t("en"), "harassment", false)).toEqual([
      "Why: Harassment.",
      "The terms of use, section 4: you must not threaten, harass or pressure anyone, or ask anyone for money.",
      "A moderator decided this.",
      CONTEST,
    ]);
    expect(sanctionStatement(t("fi"), "under_age", false)).toEqual([
      expect.stringMatching(/^Syy: .+\.$/),
      "Käyttöehdot, kohta 3: sinun on oltava vähintään 18-vuotias.",
      "Tämän päätti moderaattori.",
      expect.stringContaining("hello@kumpa.fi"),
    ]);
  });

  it.each([
    ["en", CONTEST_CASE],
    [
      "fi",
      "Jos päätös on mielestäsi virheellinen, kirjoita osoitteeseen hello@kumpa.fi ja kerro viestissä tapausnumerosi. Joku muu kuin päätöksen tehnyt moderaattori käsittelee asian uudelleen.",
    ],
    [
      "sv",
      "Skriv till hello@kumpa.fi och uppge ditt ärendenummer om du anser att beslutet är fel. Någon annan än den som fattade beslutet granskar då ärendet på nytt.",
    ],
  ] as const)(
    "asks for the case number in %s where one is shown, and changes nothing else",
    (locale, contest) => {
      const without = sanctionStatement(t(locale), "scraping", false);
      expect(sanctionStatement(t(locale), "scraping", true)).toEqual([
        ...without.slice(0, 3),
        contest,
      ]);
      expect(without[3]).not.toBe(contest);
    },
  );

  it.each(REASONS)("gives the reason %s its own words and its own rule of the terms", (reason) => {
    const [why, ground] = sanctionStatement(t("en"), reason, true);
    expect(why).toBe(`Why: ${t("en")(SANCTION_REASON_WORDS[reason])}.`);
    expect(ground).toMatch(/^The terms of use, section [346]: /);
    // No two reasons share their words.
    const others = REASONS.filter((r) => r !== reason).map(
      (r) => sanctionStatement(t("en"), r, true)[0],
    );
    expect(others).not.toContain(why);
  });

  it.each(["en", "fi", "sv"] as const)(
    "leaves no placeholder unsaid, names the address and no court in %s, for every reason",
    (locale) => {
      const lines = REASONS.flatMap((reason) => sanctionStatement(t(locale), reason, true));
      for (const line of lines) expect(line).not.toMatch(/[{}]/);
      expect(lines.filter((line) => line.includes("hello@kumpa.fi"))).toHaveLength(REASONS.length);
      // The court sentence is dropped (the maintainer, 17/11/2026).
      expect(lines.join(" ")).not.toMatch(/court|tuomioistuin|domstol/i);
    },
  );
});

describe("caseNumberLine", () => {
  it.each([
    ["en", "Case number"],
    ["fi", "Tapausnumero"],
    ["sv", "Ärendenummer"],
  ] as const)(
    "gives the number to copy in %s, and to a screen reader character by character",
    (locale, words) => {
      expect(caseNumberLine(t(locale), "K-7F3A-91C2")).toEqual({
        text: `${words}: K-7F3A-91C2`,
        spoken: `${words}: K, 7 F 3 A, 9 1 C 2`,
      });
    },
  );
});
