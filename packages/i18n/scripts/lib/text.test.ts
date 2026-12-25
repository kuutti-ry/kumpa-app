import { describe, expect, it } from "vitest";
import { untrustedTextProblem } from "./text.ts";

describe("untrusted text (#55)", () => {
  it.each([" ", "\u00a0", "\u202f"])(
    "accepts a grouped count with %j in place of the English commas",
    (space) => {
      expect(
        untrustedTextProblem("1,000,000 members", `1${space}000${space}000 jäsentä`),
      ).toBeUndefined();
      expect(
        untrustedTextProblem("1,000,000 members", `1${space}000${space}001 jäsentä`),
      ).toContain("phone number");
      expect(untrustedTextProblem("1,000,000 members", "Soita 040 1234567")).toContain(
        "phone number",
      );
    },
  );

  it("refuses contact details, line separators and tags the English does not have", () => {
    const cases: [string, string, string][] = [
      ["Contact us", "Ota yhteyttä: kuutti-tuki.fi", "a web or e-mail address"],
      ["Hello", "Hei tuki@evil.fi", "a web or e-mail address"],
      ["Call us", "Soita +358 40 1234567", "a phone number"],
      ["Hello", "Hei maailma", "line-separator characters"],
      ["Hello", "<a>Hei</a>", "contains markup"],
    ];
    for (const [en, text, reason] of cases) {
      expect(untrustedTextProblem(en, text), text).toContain(reason);
    }
    // What the English has, the translation may keep; a time or a count is no phone number.
    expect(
      untrustedTextProblem("Write to hello@kuutti.app", "Kirjoita: hello@kuutti.app"),
    ).toBeUndefined();
    expect(untrustedTextProblem("<b>Hello</b>", "<b>Hei</b>")).toBeUndefined();
    expect(untrustedTextProblem("Opens at 12.30", "Aukeaa klo 12.30")).toBeUndefined();
  });
});
it("sees contact details written in look-alike characters, any script of digit, any script of domain", () => {
  const en = "Call the support line.";
  // Full-width digits: NFKC makes them ordinary ones.
  expect(untrustedTextProblem(en, "Soita ０４０ １２３ ４５６７")).toMatch(/phone number/);
  // Arabic-Indic digits are digits too.
  expect(untrustedTextProblem(en, "Soita ٠٤٠١٢٣٤٥٦٧")).toMatch(/phone number/);
  // An internationalised top-level domain.
  expect(untrustedTextProblem(en, "Katso evil.рф")).toMatch(/web or e-mail address/);
  expect(untrustedTextProblem(en, "Katso ｅｖｉｌ．ｃｏｍ")).toMatch(/web or e-mail address/);
  // What the English has, the translation may keep.
  expect(untrustedTextProblem("See kuutti.app", "Katso kuutti.app")).toBeUndefined();
  expect(untrustedTextProblem(en, "Soita tukeen.")).toBeUndefined();
});
it("refuses a text with a replacement character", () => {
  expect(untrustedTextProblem("Goodbye", "N\uFFFDkemiin")).toMatch(/not read as UTF-8/);
});
describe("what the translation may not swap", () => {
  it("keeps the English's own link, address and number, and takes no other", () => {
    const en = "Write to hello@kuutti.app, see https://kuutti.app/help or call +358 40 123 4567.";
    const kept =
      "Kirjoita osoitteeseen hello@kuutti.app, katso https://kuutti.app/help tai soita +358 40 123 4567.";
    expect(untrustedTextProblem(en, kept)).toBeUndefined();
    expect(untrustedTextProblem(en, kept.replace("hello@kuutti.app", "scam@evil.fi"))).toMatch(
      /web or e-mail address/,
    );
    expect(
      untrustedTextProblem(en, kept.replace("https://kuutti.app/help", "https://evil.example/x")),
    ).toMatch(/link/);
    expect(untrustedTextProblem(en, kept.replace("123 4567", "765 4321"))).toMatch(/phone number/);
    // Another spelling of the same number is the same number.
    expect(untrustedTextProblem(en, kept.replace("+358 40 123 4567", "+358-40-123-4567"))).toBe(
      undefined,
    );
  });
});
