import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { checkMessages } from "./check.ts";
import { compile } from "./compile.ts";
import { argumentsOf, inflectionProblems, pseudoLocalise } from "./icu.ts";
import { type Messages, parseMessages } from "./schema.ts";

const ROOT = resolve(import.meta.dirname, "..", "..");
const SOURCE = readFileSync(resolve(ROOT, "messages.yaml"), "utf8");

const base: Messages = {
  "demo.greeting": {
    en: "Hello",
    description: "Greeting.",
    fi: "Hei",
    sv: "Hej",
  },
};

describe("messages.yaml schema", () => {
  it("accepts the committed file", () => {
    expect(Object.keys(parseMessages(SOURCE)).length).toBeGreaterThan(10);
  });

  it("requires a consent version for legal wording", () => {
    const unversioned = `legal.special_category.title:\n  en: Sensitive\n  description: d\n  fi: Arkaluonteiset\n`;
    expect(() => parseMessages(unversioned)).toThrow(/needs a consent_version/);
  });

  // What a person agrees to of these is the website's text (#911, ADR-010 §26).
  it.each(["terms", "privacy"])("refuses a consent version on the summary of the %s", (kind) => {
    const summary = `legal.${kind}.summary:\n  en: In short\n  description: d\n  fi: Lyhyesti\n`;
    expect(Object.keys(parseMessages(summary))).toEqual([`legal.${kind}.summary`]);
    expect(() => parseMessages(`${summary}  consent_version: "2026-12-1"\n`)).toThrow(
      `legal.${kind}.summary: the version is the website's, and the app names none`,
    );
  });

  it("refuses binding text filed outside legal.*", () => {
    const misfiled = "onboarding.consent.body:\n  en: I agree\n  description: d\n  fi: Hyväksyn\n";
    expect(() => parseMessages(misfiled)).toThrow(/live under legal\.\*/);
  });

  it("refuses English text as a key, and an unknown field", () => {
    expect(() => parseMessages(`Hello world:\n  en: x\n  description: d\n`)).toThrow(/dotted/);
    expect(() => parseMessages(`a.b:\n  en: x\n  description: d\n  de: y\n`)).toThrow(/not valid/);
  });
});

describe("i18n:check", () => {
  it.each([false, true])("passes the committed file (release %s)", (release) => {
    expect(checkMessages(parseMessages(SOURCE), { release }).errors).toEqual([]);
  });

  it.each([false, true])("requires both Finnish and Swedish (release %s)", (release) => {
    for (const locale of ["fi", "sv"] as const) {
      const entry = { ...(base["demo.greeting"] as Messages[string]) };
      delete entry[locale];
      expect(checkMessages({ "demo.greeting": entry }, { release }).errors).toEqual([
        `demo.greeting: no ${locale} text`,
      ]);
    }
  });

  it("accepts legal text in English and Finnish only", () => {
    const terms = { en: "Terms", description: "d", fi: "Ehdot" };
    expect(checkMessages({ "legal.terms.title": terms }, { release: true }).errors).toEqual([]);
    const { fi: _fi, ...englishOnly } = terms;
    expect(checkMessages({ "legal.terms.title": englishOnly }, { release: true }).errors).toEqual([
      "legal.terms.title: no fi text",
    ]);
  });

  it("lets admin.* stay English only", () => {
    const admin: Messages = { "admin.title": { en: "Admin", description: "d" } };
    expect(checkMessages(admin, { release: false })).toEqual({ errors: [] });
  });

  it("bans an inflected dynamic value: 'in {pond}' in English, a glued suffix anywhere", () => {
    const messages: Messages = {
      "queue.where": {
        en: "New people in {pond}",
        description: "d",
        fi: "Uusia ihmisiä: {pond}ssa",
        sv: "Nya personer: {pond}",
      },
    };
    const { errors } = checkMessages(messages, { release: false });
    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatch(/queue.where: en "in \{pond\}"/);
    expect(errors[1]).toMatch(/queue.where: fi \{pond\} has a suffix glued/);
  });

  it("does not mistake a number for a noun", () => {
    expect(
      inflectionProblems("Try again in {seconds, plural, one {# second} other {# seconds}}", "en"),
    ).toEqual([]);
  });

  it("refuses an argument named like an i18next option, which a caller's value could hijack", () => {
    const messages: Messages = {
      "demo.likes": {
        en: "{count, plural, one {# like} other {# likes}}",
        description: "d",
        fi: "{count, plural, one {# tykkäys} other {# tykkäystä}}",
        sv: "{count, plural, one {# gilla} other {# gillar}}",
      },
    };
    expect(checkMessages(messages, { release: false }).errors).toEqual([
      "demo.likes: {count} is an i18next option name; name the argument after what it counts or holds ({likes}, {seconds})",
    ]);
  });

  it("fails a translation whose arguments differ from the source, and invalid ICU", () => {
    const messages: Messages = {
      "demo.count": {
        en: "{likes, plural, one {# like} other {# likes}}",
        description: "d",
        fi: "{määrä, plural, one {# tykkäys} other {# tykkäystä}}",
        sv: "{likes, plural, one {# gilla",
      },
    };
    const { errors } = checkMessages(messages, { release: false });
    expect(errors[0]).toBe("demo.count: fi does not use the same arguments as en");
    expect(errors[1]).toMatch(/demo.count: sv is not valid ICU/);
  });
});

describe("ICU analysis", () => {
  it("types arguments by their format", () => {
    expect(
      argumentsOf("{name} liked you {times, plural, one {once} other {# times}} on {day, date}"),
    ).toEqual({
      name: "string",
      times: "number",
      day: "date",
    });
  });

  it("pseudo-localises text and leaves the ICU structure alone", () => {
    const pseudo = pseudoLocalise("Retry in {seconds, plural, one {# second} other {# seconds}}");
    expect(pseudo.startsWith("［") && pseudo.endsWith("］")).toBe(true);
    expect(argumentsOf(pseudo)).toEqual({ seconds: "number" });
    expect(pseudo).toContain("Réétrýý");
    // About a third longer, like Finnish against English.
    expect(pseudoLocalise("Reaching the API").length).toBeGreaterThan(
      "Reaching the API".length * 1.25,
    );
  });
});

describe("generated modules", () => {
  it("are what `pnpm i18n:build` produces from messages.yaml (commit them together)", () => {
    const expected = compile(parseMessages(SOURCE));
    const dir = resolve(ROOT, "src", "generated");
    expect(readdirSync(dir).sort()).toEqual(Object.keys(expected).sort());
    for (const [file, content] of Object.entries(expected)) {
      expect(readFileSync(resolve(dir, file), "utf8"), file).toBe(content);
    }
  });
});

describe("plural and select branches (#55)", () => {
  const likes = (fi: string, en = "{likes, plural, one {# like} other {# likes}}"): Messages => ({
    "demo.likes": { en, description: "d", fi, sv: en },
  });

  it("needs every plural form of the language, where =1 answers for one", () => {
    expect(
      checkMessages(likes("{likes, plural, other {# tykkäystä}}"), { release: false }).errors,
    ).toEqual(["demo.likes: fi {likes} lacks the fi plural forms one"]);
    expect(
      checkMessages(likes("{likes, plural, =1 {yksi tykkäys} other {# tykkäystä}}"), {
        release: false,
      }).errors,
    ).toEqual([]);
    expect(
      checkMessages(
        likes("{likes, plural, one {#} other {#}}", "{likes, plural, other {# likes}}"),
        {
          release: false,
        },
      ).errors,
    ).toEqual([
      "demo.likes: en {likes} lacks the en plural forms one",
      "demo.likes: sv {likes} lacks the sv plural forms one",
    ]);
  });

  it("keeps the exact cases and the select options of the English", () => {
    const zero = likes(
      "{likes, plural, one {# tykkäys} other {# tykkäystä}}",
      "{likes, plural, =0 {No likes} one {# like} other {# likes}}",
    );
    expect(checkMessages(zero, { release: false }).errors).toEqual([
      "demo.likes: fi {likes} lacks the exact cases =0 of en",
    ]);
    const gender: Messages = {
      "demo.seeks": {
        en: "{gender, select, woman {Women} man {Men} other {Everyone}}",
        description: "d",
        fi: "{gender, select, woman {Naiset} other {Kaikki} nonbinary {Muunsukupuoliset}}",
        sv: "{gender, select, woman {Kvinnor} man {Män} other {Alla}}",
      },
    };
    expect(checkMessages(gender, { release: false }).errors).toEqual([
      "demo.seeks: fi {gender} does not have the select options of en (missing man; extra nonbinary)",
    ]);
  });
});

describe("max_length and the release gate (#55)", () => {
  it("holds every language to a max_length, which only fits a text without arguments", () => {
    const button: Messages = {
      "demo.save": {
        en: "Save",
        description: "d",
        fi: "Tallenna muutokset",
        sv: "Spara",
        max_length: 10,
      },
      "demo.hello": {
        en: "Hi {name}",
        description: "d",
        fi: "Hei {name}",
        sv: "Hej {name}",
        max_length: 10,
      },
    };
    expect(checkMessages(button, { release: false }).errors).toEqual([
      "demo.save: fi is over its max_length of 10",
      "demo.hello: max_length fits a text without arguments only",
    ]);
  });

  it("refuses draft legal text at a release, and lets it pass before one", () => {
    const draft: Messages = {
      "legal.terms.title": {
        en: "DRAFT Terms",
        description: "d",
        fi: "LUONNOS Käyttöehdot",
        consent_version: "2026-09-draft-1",
      },
    };
    expect(checkMessages(draft, { release: false }).errors).toEqual([]);
    expect(checkMessages(draft, { release: true }).errors).toEqual([
      "legal.terms.title: legal text is still a draft (2026-09-draft-1); a release needs the final wording",
    ]);
  });
});

describe("what the file itself may hold (#55)", () => {
  it("fails a direction-changing character in any text", () => {
    const hidden: Messages = {
      "demo.greeting": {
        en: "Hello",
        description: "d",
        fi: "Hei",
        sv: "Hej ‮if.live‬",
      },
    };
    expect(checkMessages(hidden, { release: true }).errors).toEqual([
      "demo.greeting: sv contains control, bidirectional or line-separator characters",
    ]);
  });

  it("refuses a consent_version that is not a plain version name", () => {
    const legal = `legal.special_category.title:\n  en: Privacy\n  description: d\n  fi: Tietosuoja\n  consent_version: "draft\\n::add-mask::x"\n`;
    expect(() => parseMessages(legal)).toThrow(/letters, digits, dots and dashes/);
  });
});

describe("the release gate, after the review of #74", () => {
  it("sees a draft marker however it is capitalised", () => {
    const messages = parseMessages(`
legal.special_category.summary:
  en: "Draft: the terms."
  description: The terms the person accepts by version.
  fi: "Luonnos: ehdot."
  consent_version: "2026-10-1"
`);
    const { errors } = checkMessages(messages, { release: true });
    expect(errors.some((e) => e.includes("legal text is still a draft"))).toBe(true);
    expect(checkMessages(messages, { release: false }).errors).toEqual([]);
  });
});

describe("i18n:check, after Copilot's second look at #74", () => {
  it("sees a draft marker anywhere in the wording, as its own word", () => {
    const messages = parseMessages(`
legal.terms.summary:
  en: "The terms (draft)."
  description: The terms in short.
  fi: "Ehdot, LUONNOS."
legal.privacy.summary:
  en: "A draftsman's contract."
  description: A word that only contains the marker.
  fi: "Luonnoskirja ei ole luonnosteksti."
`);
    const drafts = checkMessages(messages, { release: true }).errors.filter((e) =>
      e.includes("legal text is still a draft"),
    );
    expect(drafts.map((e) => e.split(":")[0])).toEqual(["legal.terms.summary"]);
  });

  it("holds a text in the file to the tags of its English", () => {
    const messages: Messages = {
      "demo.bold": {
        en: "<b>Hello</b>",
        description: "d",
        fi: "<a>Hei</a>",
        sv: "<b>Hej</b>",
      },
    };
    expect(checkMessages(messages, { release: false }).errors).toContain(
      "demo.bold: fi does not keep the tags of en",
    );
  });

  it("does not let a translation flatten a plural or a select, or change its kind", () => {
    const messages: Messages = {
      "demo.likes": {
        en: "{likes, plural, one {# like} other {# likes}}",
        description: "d",
        fi: "{likes, number} tykkäystä",
        sv: "{likes, plural, one {# gillning} other {# gillningar}}",
      },
      "demo.who": {
        en: "{gender, select, woman {She} man {He} other {They}} liked you",
        description: "d",
        fi: "{gender} tykkäsi sinusta",
        sv: "{gender, select, woman {Hon} man {Han} other {Hen}} gillade dig",
      },
    };
    const { errors } = checkMessages(messages, { release: false });
    expect(errors).toContain("demo.likes: fi {likes} is a plural in en and is not one here");
    expect(errors).toContain("demo.who: fi {gender} is a select in en and is not one here");
  });
});
