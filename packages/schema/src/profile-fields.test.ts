import { describe, expect, it } from "vitest";
import { GUILD_OPTIONS } from "./guilds.ts";
import {
  ALWAYS_ON_CARD,
  addsToGender,
  CARD_FIELD_KEYS,
  cardFields,
  DEAL_BREAKER_FIELDS,
  HIDDEN_FIELD_KEYS,
  HiddenField,
  HOBBIES,
  HOBBIES_MAX,
  HOBBY_GROUP_KEYS,
  HOBBY_GROUPS,
  HOBBY_PART_KEYS,
  HOBBY_PARTS,
  hiddenAtStart,
  hobbiesOf,
  LATER_COMPANIONS,
  LATER_FIELD_ORDER,
  NOT_TOLD,
  PAGE_FIELDS,
  PART_OF,
  PARTY_OPTIONS,
  POLITICS_OPTIONS,
  PROFILE_FIELD_KEYS,
  PROFILE_FIELDS,
  PROFILE_PARTS,
  ProfileFields,
  SPECIAL_CATEGORY_FIELDS,
  STARTS_OFF_CARD,
  saysNonBinary,
  tells,
} from "./profile-fields.ts";
import { SCHOOLS } from "./schools.ts";

describe("the profile field registry (ADR-019)", () => {
  it("gives every field a kind, a role and a preference rule, and the contract names exactly those fields", () => {
    for (const key of PROFILE_FIELD_KEYS) {
      const spec = PROFILE_FIELDS[key];
      expect(["single", "multi", "text", "number", "flag"], key).toContain(spec.kind);
      expect(["hard", "soft", "info", "hidden"], key).toContain(spec.role);
      expect(["hard", "deal_breaker", "soft", "none"], key).toContain(spec.preferenceAbout);
      expect(typeof spec.specialCategory, key).toBe("boolean");
    }
    expect(Object.keys(ProfileFields.shape)).toEqual(PROFILE_FIELD_KEYS);
  });

  it("flags politics and religion as article 9, and lets both of them filter (#960, #958)", () => {
    expect(SPECIAL_CATEGORY_FIELDS).toEqual(["politics", "religion"]);
    for (const key of SPECIAL_CATEGORY_FIELDS) {
      expect(PROFILE_FIELDS[key], key).toMatchObject({
        role: "info",
        preferenceAbout: "deal_breaker",
      });
    }
  });

  it("asks how one is together with others as four answers, one of them (#960)", () => {
    expect(PROFILE_FIELDS.monogamy.options).toEqual([
      "monogamous",
      "open",
      "polyamorous",
      "figuring_out",
    ]);
    for (const monogamy of PROFILE_FIELDS.monogamy.options) {
      expect(ProfileFields.safeParse({ monogamy }).success, monogamy).toBe(true);
    }
    for (const monogamy of ["non_monogamous", "", ["open"]]) {
      expect(ProfileFields.safeParse({ monogamy }).success, String(monogamy)).toBe(false);
    }
  });

  it("allows a deal-breaker on a shown field, and of those no card shows on the views on drug use alone", () => {
    expect(DEAL_BREAKER_FIELDS.filter((key) => PROFILE_FIELDS[key].role !== "info")).toEqual([
      "drugsAttitude",
    ]);
    expect(CARD_FIELD_KEYS).not.toContain("drugsAttitude");
    expect(DEAL_BREAKER_FIELDS).toEqual([
      "monogamy",
      "hasKids",
      "wantsKids",
      "smoking",
      "languages",
      "drugsAttitude",
      "height",
      "politics",
      "religion",
    ]);
    expect(PROFILE_FIELDS.intent).toMatchObject({ role: "hard", preferenceAbout: "hard" });
  });

  it("puts on a card what is shown and what was matched on, never a soft value or a setting", () => {
    expect(CARD_FIELD_KEYS).toContain("intent");
    expect(CARD_FIELD_KEYS).toContain("height");
    expect(CARD_FIELD_KEYS).toContain("politics");
    expect(CARD_FIELD_KEYS).toContain("education");
    for (const key of ["drinking", "drugsAttitude", "hideFromField"] as const) {
      expect(CARD_FIELD_KEYS).not.toContain(key);
    }
    expect(
      cardFields({ intent: "casual", drinking: "never", hideFromField: true, height: 178 }),
    ).toEqual({ intent: "casual", height: 178 });
  });

  it("puts Prefer not to say on a card as any other answer, while it still tells nothing (the maintainer, 01/01/2027)", () => {
    const fields = {
      hasKids: NOT_TOLD,
      smoking: NOT_TOLD,
      wantsKids: "not_sure",
      education: "kandi",
    } as const;
    expect(cardFields(fields)).toEqual(fields);
    expect(tells(NOT_TOLD)).toBe(false);
  });

  it.each([
    ["Just non-binary", "non_binary", false],
    ["Something else", "other", false],
    ["Genderfluid", "genderfluid", true],
    ["Questioning", "questioning", true],
  ] as const)("knows whether %s says more than Non-binary: %s, %s", (_, word, adds) => {
    expect(PROFILE_FIELDS.identityLabel.options).toContain(word);
    expect(addsToGender(word)).toBe(adds);
  });

  it("knows which words for a gender say Non-binary by themselves (the maintainer, 01/01/2027)", () => {
    const says = PROFILE_FIELDS.identityLabel.options.map((word) => [word, saysNonBinary(word)]);
    expect(Object.fromEntries(says)).toEqual({
      agender: true,
      genderfluid: true,
      genderqueer: true,
      bigender: true,
      // A trans woman or man may use these too, and questioning names no gender.
      transfeminine: false,
      transmasculine: false,
      questioning: false,
      other: false,
      non_binary: false,
    });
    // Only the option's own key, letter for letter.
    for (const none of ["", "woman", "Agender", "agender "]) {
      expect(saysNonBinary(none), none).toBe(false);
    }
  });

  it("lets a person hide every field a card carries but the height, and nothing else (#515, #960)", () => {
    for (const key of PROFILE_FIELD_KEYS) {
      const own = CARD_FIELD_KEYS.includes(key) && PART_OF[key] === undefined;
      expect(HiddenField.safeParse(key).success, key).toBe(own);
    }
    // The height is always on the card; an app from before 31/12/2026 may still name it.
    expect(ALWAYS_ON_CARD).toEqual(["height"]);
    expect(HIDDEN_FIELD_KEYS).toEqual(HiddenField.options.filter((key) => key !== "height"));
    // What is typed goes with the box of the answer it is part of (#960, #958).
    expect(PART_OF).toEqual({ universityAbroad: "university", hobbyOther: "hobbies" });
    for (const part of ["universityAbroad", "hobbyOther"]) expect(CARD_FIELD_KEYS).toContain(part);
    // What a card needs is no field of the registry, so there is no hiding it.
    for (const key of ["displayName", "age", "photos", "gender", "bio", "prompts"]) {
      expect(HiddenField.safeParse(key).success, key).toBe(false);
    }
  });

  it.each([
    ["nothing answered, nothing hidden", {}, [], ["religion", "politics", "education", "nicotine"]],
    ["one of the four answered", { religion: "none" }, [], ["politics", "education", "nicotine"]],
    [
      "all answered and shown",
      { religion: "none", politics: ["kok"], education: "kandi", nicotine: ["snus"] },
      [],
      [],
    ],
    [
      "all answered, one hidden",
      { religion: "none", politics: ["kok"], education: "kandi", nicotine: ["snus"] },
      ["nicotine"],
      ["nicotine"],
    ],
    [
      "another answer hidden",
      { smoking: "never" },
      ["smoking"],
      ["smoking", "religion", "politics", "education", "nicotine"],
    ],
    [
      "one hidden before it was answered",
      {},
      ["politics"],
      ["politics", "religion", "education", "nicotine"],
    ],
  ] as const)(
    "starts the religion, the parties, the education and other nicotine off the card, and changes nothing already answered: %s (#960, #958)",
    (_, fields, hidden, expected) => {
      const at = hiddenAtStart(fields as ProfileFields, [...hidden]);
      expect([...at].sort()).toEqual([...expected].sort());
      expect(new Set(at).size).toBe(at.length);
      // Every other field starts on it.
      expect(STARTS_OFF_CARD).toEqual(["religion", "politics", "education", "nicotine"]);
    },
  );

  it("parses the sheet's answers and refuses what it does not list", () => {
    expect(
      ProfileFields.safeParse({
        intent: "open_to_either",
        height: 90,
        hobbies: ["sauna", "hiking"],
        politics: ["none_of_them"],
        religion: "agnostic",
        zodiac: "corgi",
        languages: ["fi", "se"],
        hideFromField: false,
        occupationTitle: "Nurse",
      }).success,
    ).toBe(true);
    // The height's two ends are taken, one past either is refused below (#287).
    expect(ProfileFields.safeParse({ height: 260 }).success).toBe(true);
    for (const bad of [
      { intent: "friends" },
      { smoking: "snus" },
      { education: "master" },
      { height: 89 },
      { height: 261 },
      { height: 170.5 },
      { hobbies: [] },
      { campus: "Otaniemi" },
      { hideFromField: "yes" },
      { occupationTitle: "x".repeat(41) },
      { politics: ["kahvipuolue"] },
    ]) {
      expect(ProfileFields.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  describe("an option that stands alone (#239)", () => {
    it("takes 'none of them' by itself and refuses it next to a party, in either order", () => {
      const politics = PROFILE_FIELDS.politics.schema;
      expect(politics.safeParse(["none_of_them"]).success).toBe(true);
      expect(politics.safeParse(["vihr", "sdp"]).success).toBe(true);
      expect(politics.safeParse(["none_of_them", "kok"]).success).toBe(false);
      expect(politics.safeParse(["kok", "none_of_them"]).success).toBe(false);
      expect(politics.safeParse([...PARTY_OPTIONS, "none_of_them"]).success).toBe(false);
    });

    it("takes no pets and wanting none each by itself, and an allergy not at all (#960)", () => {
      const pets = PROFILE_FIELDS.pets.schema;
      for (const taken of [["none"], ["dont_want"], ["dog", "cat", "other"]]) {
        expect(pets.safeParse(taken).success, taken.join()).toBe(true);
      }
      for (const refused of [
        ["none", "dont_want"],
        ["dog", "none"],
        ["dont_want", "cat"],
        ["allergic"],
      ]) {
        expect(pets.safeParse(refused).success, refused.join()).toBe(false);
      }
    });

    it("lets every party be chosen at once", () => {
      expect(PROFILE_FIELDS.politics.schema.safeParse([...PARTY_OPTIONS]).success).toBe(true);
      expect(POLITICS_OPTIONS).toEqual([...PARTY_OPTIONS, "none_of_them"]);
    });

    it("names only options of its own list, and none on the other lists", () => {
      for (const key of PROFILE_FIELD_KEYS) {
        const spec = PROFILE_FIELDS[key];
        if (spec.kind !== "multi") continue;
        for (const option of spec.alone) expect(spec.options, key).toContain(option);
        if (key === "politics") expect(spec.alone).toEqual(["none_of_them"]);
        else if (key === "nicotine") expect(spec.alone).toEqual(["none"]);
        else if (key === "pets") expect(spec.alone).toEqual(["none", "dont_want"]);
        else if (key === "identityLabel") expect(spec.alone).toEqual(["non_binary"]);
        else expect(spec.alone, key).toEqual([]);
      }
    });

    it("says why a mix is refused without repeating what was chosen", () => {
      const result = ProfileFields.safeParse({ politics: ["none_of_them", "kok"] });
      expect(result.success).toBe(false);
      expect(result.error?.issues).toEqual([
        expect.objectContaining({ code: "custom", path: ["politics"] }),
      ]);
      expect(JSON.stringify(result.error?.issues)).not.toContain("kok");
    });
  });

  it("takes as many answers of a list as one likes, every one of them, and none twice over the list (#239)", () => {
    for (const key of PROFILE_FIELD_KEYS) {
      const spec = PROFILE_FIELDS[key];
      if (spec.kind !== "multi") continue;
      // Every option at once, but an option that stands alone.
      const all = spec.options
        .filter((o) => !(spec.alone as readonly string[]).includes(o))
        .slice(0, spec.max);
      expect(key === "hobbies" || spec.max === spec.options.length, key).toBe(true);
      expect(spec.schema.safeParse(all).success, key).toBe(true);
      expect(spec.schema.safeParse([...spec.options, spec.options[0]]).success, key).toBe(false);
      // The cap is the list: no option twice, however short the answer.
      expect(spec.schema.safeParse([spec.options[0], spec.options[0]]).success, key).toBe(false);
    }
    expect(
      ProfileFields.safeParse({ languages: ["fi", "sv", "en", "et", "ru", "uk", "de"] }).success,
    ).toBe(true);
  });

  it("takes ten interests at most, Something else among them (the maintainer, 01/01/2027, #973)", () => {
    expect(HOBBIES_MAX).toBe(10);
    const takes = (hobbies: readonly string[]) => ProfileFields.safeParse({ hobbies }).success;
    for (const count of [1, 5, 9, 10])
      expect(takes(HOBBIES.slice(0, count)), `${count}`).toBe(true);
    for (const count of [0, 11, HOBBIES.length]) {
      expect(takes(HOBBIES.slice(0, count)), `${count}`).toBe(false);
    }
    expect(takes([...HOBBIES.slice(0, 9), "other"])).toBe(true);
    expect(takes([...HOBBIES.slice(0, 10), "other"])).toBe(false);
  });

  it("takes vaping, snus and pouches together, or none of them, and vaping as no way of smoking (#239, #958)", () => {
    expect(PROFILE_FIELDS.nicotine.options).toEqual(["vaping", "snus", "pouches", "none"]);
    expect(ProfileFields.safeParse({ smoking: "vaping" }).success).toBe(false);
    for (const nicotine of [
      ["vaping"],
      ["snus", "pouches"],
      ["vaping", "snus", "pouches"],
      ["none"],
    ]) {
      expect(ProfileFields.safeParse({ nicotine }).success, nicotine.join()).toBe(true);
    }
    for (const nicotine of [["none", "vaping"], ["pouches", "none"], ["cigars"], []]) {
      expect(ProfileFields.safeParse({ nicotine }).success, nicotine.join()).toBe(false);
    }
    // Somebody who smokes and vapes says both.
    expect(ProfileFields.safeParse({ smoking: "regularly", nicotine: ["vaping"] }).success).toBe(
      true,
    );
    // No filter reads it, and it is asked beside smoking.
    expect(PROFILE_FIELDS.nicotine).toMatchObject({ role: "info", preferenceAbout: "none" });
    expect(LATER_COMPANIONS.smoking).toEqual(["nicotine"]);
    expect(LATER_FIELD_ORDER).not.toContain("nicotine");
  });

  it("leads the languages with the national two and English, then by speakers, and has no Another language (#239; the maintainer, 01/01/2027)", () => {
    const { options } = PROFILE_FIELDS.languages;
    expect(options.slice(0, 10)).toEqual([
      "fi",
      "sv",
      "en",
      "ru",
      "et",
      "uk",
      "ar",
      "fa",
      "zh",
      "so",
    ]);
    expect(ProfileFields.safeParse({ languages: ["fi", "other"] }).success).toBe(false);
    expect(new Set(options).size).toBe(options.length);
    // Finland's own languages, which the count leaves out, after the counted ones (#616).
    expect(options.slice(-6)).toEqual(["fse", "fss", "smn", "sms", "krl", "rmf"]);
    expect(options).toHaveLength(40);
  });

  it("leads the lines of work with the ones most people are in, something else last (the maintainer, 28/12/2026)", () => {
    const { options } = PROFILE_FIELDS.field;
    expect(options.slice(0, 4)).toEqual(["health", "service", "trades", "business"]);
    expect(options.at(-1)).toBe("other");
    expect(options).toHaveLength(17);
    expect(new Set(options).size).toBe(options.length);
  });

  it("gives a later screen's companions to one question of the walk each, and never a question of their own", () => {
    const companions = Object.values(LATER_COMPANIONS).flat();
    expect(new Set(companions).size).toBe(companions.length);
    for (const companion of companions) {
      expect(PROFILE_FIELD_KEYS, companion).toContain(companion);
      expect(LATER_FIELD_ORDER, companion).not.toContain(companion);
    }
    for (const key of Object.keys(LATER_COMPANIONS)) expect(LATER_FIELD_ORDER).toContain(key);
  });

  it("asks the later questions in onboarding's order, what it waits for first (#912, #958)", () => {
    expect(LATER_FIELD_ORDER).toEqual([
      "height",
      "education",
      "languages",
      "hasKids",
      "wantsKids",
      "smoking",
      "hobbies",
      "religion",
      "status",
      "field",
      "drinking",
      "drugsAttitude",
      "politics",
      "exercise",
      "zodiac",
      "pets",
    ]);
  });

  it("has the four parts in the sheet's order, what onboarding waits for first in each (the maintainer, 01/01/2027, #958)", () => {
    expect(PROFILE_PARTS).toEqual({
      about: ["name", "gender", "height", "home", "education", "languages", "kids", "smoking"],
      seek: ["seeks", "intent", "ages", "monogamy"],
      more: ["hobbies", "religion", "work", "drinking", "politics", "exercise", "zodiac", "pets"],
      words: ["photos", "prompts", "voice", "bio"],
    });
    expect(PAGE_FIELDS.kids).toEqual(["hasKids", "wantsKids"]);
    expect(PAGE_FIELDS.smoking).toEqual(["smoking", "nicotine"]);
    expect(PAGE_FIELDS.drinking).toEqual(["drinking", "drugsAttitude"]);
  });

  it("puts every field on one page of one part, but the word for one's gender, which the gender leads to (#912)", () => {
    const pages: readonly string[] = Object.values(PROFILE_PARTS).flat();
    expect(new Set(pages).size).toBe(pages.length);
    for (const page of Object.keys(PAGE_FIELDS)) expect(pages).toContain(page);
    expect(Object.values(PAGE_FIELDS).flat().sort()).toEqual(
      PROFILE_FIELD_KEYS.filter((key) => key !== "identityLabel").sort(),
    );
  });

  it("asks the school and the guild beside the education, shown and read by nothing (#677)", () => {
    expect(LATER_COMPANIONS.education).toEqual(["university", "universityAbroad", "guild"]);
    for (const key of ["university", "guild"] as const) {
      expect(PROFILE_FIELDS[key], key).toMatchObject({
        kind: "multi",
        role: "info",
        preferenceAbout: "none",
        specialCategory: false,
        alone: [],
      });
      expect(CARD_FIELD_KEYS, key).toContain(key);
      expect(HiddenField.safeParse(key).success, key).toBe(true);
      expect(DEAL_BREAKER_FIELDS, key).not.toContain(key);
    }
    expect(PROFILE_FIELDS.university.options).toBe(SCHOOLS);
    expect(PROFILE_FIELDS.guild.options).toBe(GUILD_OPTIONS);
  });

  it("takes a school elsewhere in Finland, abroad or a vocational one, alone or beside one of the ten, and no guild of it (#863, #958)", () => {
    for (const university of [
      ["tuni"],
      ["abroad"],
      ["aalto", "abroad"],
      ["novia", "uef"],
      ["voc_omnia"],
      ["voc_omnia", "voc_other", "metropolia"],
    ]) {
      expect(ProfileFields.safeParse({ university }).success, university.join()).toBe(true);
    }
    for (const guild of [["tuni_other"], ["abroad_other"], ["tuni"], ["voc_omnia_other"]]) {
      expect(ProfileFields.safeParse({ guild }).success, guild.join()).toBe(false);
    }
  });

  it("takes the name of a school abroad as sixty characters of plain text, shown and read by nothing (#960)", () => {
    expect(PROFILE_FIELDS.universityAbroad).toMatchObject({
      kind: "text",
      role: "info",
      preferenceAbout: "none",
      specialCategory: false,
    });
    const named = (universityAbroad: unknown) => ProfileFields.safeParse({ universityAbroad });
    expect(named("Uppsala universitet").success).toBe(true);
    expect(named("x".repeat(60)).success).toBe(true);
    for (const bad of ["x".repeat(61), "", "   ", 7, ["Uppsala"]]) {
      expect(named(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("asks smoking with a drink as an answer of its own, after sometimes (#863)", () => {
    expect(PROFILE_FIELDS.smoking.options).toEqual([
      "never",
      "sometimes",
      "while_drinking",
      "regularly",
      "quitting",
      NOT_TOLD,
    ]);
    expect(ProfileFields.safeParse({ smoking: "while_drinking" }).success).toBe(true);
    // Still a field a deal-breaker may be set on, the new answer one of those it may accept.
    expect(DEAL_BREAKER_FIELDS).toContain("smoking");
  });

  it("takes a hobby in the person's own words as forty characters of plain text, read by nothing (#958)", () => {
    expect(PROFILE_FIELDS.hobbyOther).toMatchObject({
      kind: "text",
      role: "info",
      preferenceAbout: "none",
      specialCategory: false,
      maxLength: 40,
    });
    const typed = (hobbyOther: unknown) => ProfileFields.safeParse({ hobbyOther });
    for (const good of ["a", "Beekeeping", "x".repeat(40)]) expect(typed(good).success).toBe(true);
    for (const bad of ["x".repeat(41), "", "   ", 7, ["Beekeeping"]]) {
      expect(typed(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it.each([
    ["a small letter", "curling", "Curling"],
    ["a capital already", "Curling", "Curling"],
    ["the rest as it was typed", "DJ-ing at home", "DJ-ing at home"],
    ["one word alone of several", "model railways", "Model railways"],
    ["spaces before it", "  curling ", "Curling"],
    ["a break before it", "\ncurling", "Curling"],
    ["a letter outside ASCII", "äänikirjat", "Äänikirjat"],
    ["a letter with an accent of its own sign", "e\u0301dition", "E\u0301dition"],
    ["a letter outside the first plane", "\u{10428}x", "\u{10400}x"],
    ["a digit", "3D printing", "3D printing"],
    ["a script with no capitals", "将棋", "将棋"],
    ["a letter whose capital is two", "ß", "ß"],
    ["forty characters", "x".repeat(40), `X${"x".repeat(39)}`],
  ])(
    "gives a typed interest its capital: %s (the maintainer, 01/01/2027)",
    (_what, typed, kept) => {
      expect(ProfileFields.parse({ hobbyOther: typed })).toEqual({ hobbyOther: kept });
    },
  );

  it("leaves a job title and a school abroad as they are typed", () => {
    const typed = { occupationTitle: "barista", universityAbroad: "eTH Zürich" };
    expect(ProfileFields.parse(typed)).toEqual(typed);
  });

  it("takes as many words for a gender as fit, or Just non-binary alone (the maintainer, 31/12/2026, #958)", () => {
    expect(PROFILE_FIELDS.identityLabel.options).toEqual([
      "agender",
      "genderfluid",
      "genderqueer",
      "bigender",
      "transfeminine",
      "transmasculine",
      "questioning",
      "other",
      "non_binary",
    ]);
    const label = (identityLabel: unknown) => ProfileFields.safeParse({ identityLabel }).success;
    for (const good of [["agender"], ["genderqueer", "questioning", "other"], ["non_binary"]]) {
      expect(label(good), good.join()).toBe(true);
    }
    for (const bad of [
      ["non_binary", "agender"],
      ["two_spirit"],
      [],
      "agender",
      ["other", "other"],
    ]) {
      expect(label(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it("offers Prefer not to say on having kids and on smoking, and on nothing else (the maintainer, 31/12/2026, #958)", () => {
    const refusable = PROFILE_FIELD_KEYS.filter((key) => {
      const spec = PROFILE_FIELDS[key];
      return "options" in spec && (spec.options as readonly string[]).includes(NOT_TOLD);
    });
    expect(refusable).toEqual(["hasKids", "smoking"]);
    for (const key of refusable) {
      expect(ProfileFields.safeParse({ [key]: NOT_TOLD }).success, key).toBe(true);
    }
  });

  it.each([
    ["nothing", undefined, false],
    ["a refusal", NOT_TOLD, false],
    ["a choice", "no", true],
    ["several", ["fi", "sv"], true],
    ["a number", 170, true],
  ])("reads %s as an answer or as none", (_, answer, says) => {
    expect(tells(answer)).toBe(says);
  });

  it.each([
    [
      "drinking",
      ["never", "monthly_or_less", "few_times_a_month", "weekly", "several_times_a_week"],
      ["rarely", "socially", "often"],
      { role: "soft", preferenceAbout: "soft" },
    ],
    [
      "drugsAttitude",
      ["not_ok", "not_for_me", "fine_with_it"],
      ["not_my_thing", "dont_mind"],
      { role: "soft", preferenceAbout: "deal_breaker" },
    ],
    [
      "exercise",
      [
        "never",
        "less_than_weekly",
        "once_a_week",
        "two_or_three_times_a_week",
        "four_or_more_times_a_week",
      ],
      ["sometimes", "weekly", "daily"],
      { role: "info", preferenceAbout: "none" },
    ],
  ] as const)(
    "asks %s in the answers of 01/01/2027, from the least up, and takes none of those before",
    (field, options, before, roles) => {
      expect(PROFILE_FIELDS[field].options).toEqual(options);
      expect(PROFILE_FIELDS[field]).toMatchObject(roles);
      for (const answer of options) {
        expect(ProfileFields.safeParse({ [field]: answer }).success, answer).toBe(true);
      }
      for (const answer of [...before, "", [options[0]], 3]) {
        expect(ProfileFields.safeParse({ [field]: answer }).success, String(answer)).toBe(false);
      }
    },
  );

  it("has five levels of education in their order, an AMK degree with the bachelor's (#863)", () => {
    expect(PROFILE_FIELDS.education.options).toEqual([
      "peruskoulu",
      "toinen_aste",
      "kandi",
      "maisteri",
      "tohtori",
    ]);
    expect(PROFILE_FIELDS.education).toMatchObject({ role: "info", preferenceAbout: "soft" });
    for (const education of PROFILE_FIELDS.education.options) {
      expect(ProfileFields.safeParse({ education }).success, education).toBe(true);
    }
    for (const education of ["amk", "yamk", "", 3, ["kandi"]]) {
      expect(ProfileFields.safeParse({ education }).success, String(education)).toBe(false);
    }
  });

  it("asks what one does now as a question of its own, several answers, shown and read by nothing (#863)", () => {
    expect(PROFILE_FIELDS.status.options).toEqual([
      "student",
      "at_work",
      "entrepreneur",
      "parental_leave",
      "between_jobs",
      "retired",
    ]);
    expect(PROFILE_FIELDS.status).toMatchObject({
      kind: "multi",
      role: "info",
      preferenceAbout: "none",
      specialCategory: false,
      alone: [],
    });
    expect(CARD_FIELD_KEYS).toContain("status");
    expect(HiddenField.safeParse("status").success).toBe(true);
    expect(DEAL_BREAKER_FIELDS).not.toContain("status");
    for (const status of [
      ["student"],
      ["student", "at_work"],
      [...PROFILE_FIELDS.status.options],
    ]) {
      expect(ProfileFields.safeParse({ status }).success, status.join()).toBe(true);
    }
    for (const status of [[], ["unemployed"], ["student", "student"], "student", [1]]) {
      expect(ProfileFields.safeParse({ status }).success, JSON.stringify(status)).toBe(false);
    }
    expect(cardFields({ status: ["retired"], drinking: "never" })).toEqual({ status: ["retired"] });
  });

  it("asks the fields of study and the lines of work as one list, and knows the work list no more (#863)", () => {
    expect(PROFILE_FIELDS.field.options).toEqual([
      "health",
      "service",
      "trades",
      "business",
      "education",
      "engineering",
      "transport",
      "public_sector",
      "tech",
      "law",
      "agriculture",
      "media",
      "arts",
      "sports",
      "science",
      "social",
      "other",
    ]);
    expect(PROFILE_FIELD_KEYS).not.toContain("occupation");
    expect(ProfileFields.safeParse({ field: ["transport", "media", "tech"] }).success).toBe(true);
    for (const bad of [
      { field: ["arts_culture"] },
      { field: ["law_finance"] },
      { field: ["student"] },
      { occupation: ["tech"] },
    ]) {
      expect(ProfileFields.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    // The status, then the field with its switch and the job title on the field's later screen.
    expect(LATER_FIELD_ORDER.indexOf("status")).toBe(LATER_FIELD_ORDER.indexOf("field") - 1);
    expect(LATER_COMPANIONS.field).toEqual(["hideFromField", "occupationTitle"]);
  });

  it("takes the schools and the guilds of the lists, several of each, and refuses any other (#677)", () => {
    expect(
      ProfileFields.safeParse({
        university: ["aalto", "helsinki"],
        guild: ["aalto_fyysikkokilta", "aalto_other", "helsinki_tko_aly"],
      }).success,
    ).toBe(true);
    expect(ProfileFields.safeParse({ university: [...SCHOOLS] }).success).toBe(true);
    for (const bad of [
      { university: [] },
      { university: "aalto" },
      { university: ["tampere"] },
      { university: ["aalto", "aalto"] },
      { guild: [] },
      { guild: ["Fyysikkokilta"] },
      { guild: ["aalto_aallonhuiput"] },
      { guild: ["metropolia_queerpolia"] },
      { guild: ["tampere_other"] },
      { guild: ["aalto_other", "aalto_other"] },
    ]) {
      expect(ProfileFields.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    // The registry's own parse knows no school: a card whose school is hidden carries the guild alone.
    expect(ProfileFields.safeParse({ guild: ["aalto_fyysikkokilta"] }).success).toBe(true);
    expect(
      cardFields({ university: ["aalto"], guild: ["aalto_other"], drugsAttitude: "no" }),
    ).toEqual({ university: ["aalto"], guild: ["aalto_other"] });
  });

  it("groups every hobby once, in one of the twelve groups, and keeps 'other' apart", () => {
    const grouped = Object.values(HOBBY_GROUPS).flat();
    expect(new Set(grouped).size).toBe(grouped.length);
    expect([...grouped, "other"].sort()).toEqual([...HOBBIES].sort());
    expect(Object.keys(HOBBY_GROUPS)).toEqual([...HOBBY_GROUP_KEYS]);
    expect(HOBBY_GROUP_KEYS).toHaveLength(12);
    // Seven parts open one at a time (the maintainer, 28/12/2026): every group in one of them, once.
    expect(HOBBY_PART_KEYS).toHaveLength(7);
    expect(Object.values(HOBBY_PARTS).flat().sort()).toEqual([...HOBBY_GROUP_KEYS].sort());
    expect(HOBBY_PART_KEYS.flatMap(hobbiesOf).sort()).toEqual([...grouped].sort());
    expect(hobbiesOf("animals")).toEqual(HOBBY_GROUPS.animals);
    expect(hobbiesOf("sports")).toEqual([...HOBBY_GROUPS.sports, ...HOBBY_GROUPS.wellbeing]);
  });
});
