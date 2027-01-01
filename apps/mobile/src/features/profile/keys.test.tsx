import { createI18n, type Locale, typedT } from "@kuutti/i18n";
import {
  CompletenessItem,
  DealBreakerField,
  DISTANCE_BANDS,
  dealBreakerOptions,
  GENDERS,
  GUILD_SCHOOLS,
  type HomeSummary,
  otherGuildOf,
  PROFILE_FIELD_KEYS,
  SCHOOLS,
  schoolName,
} from "@kuutti/schema";
import { renderHook } from "@testing-library/react-native";
import { LocaleProvider, useT } from "@/lib/locale";
import {
  type Asked,
  captionOf,
  completenessText,
  fieldLabelKey,
  filterLabelKey,
  filterOptionKey,
  genderKey,
  optionKey,
  optionWords,
  partWords,
  placeName,
  promptKey,
  seeksKey,
  shownPlaceName,
} from "./keys";

// The registry's keys and the words for what the API names by kind (#47, #56):
// every completeness item and every tip has its own text, and the thresholds
// in the words are the contract's.

async function english() {
  const { result } = await renderHook(() => useT(), { wrapper: LocaleProvider });
  return result.current.t;
}

describe("the profile's message keys", () => {
  it("are built from the registry's names", () => {
    expect(genderKey("non_binary")).toBe("onboarding.gender.non_binary");
    expect(fieldLabelKey("height")).toBe("profile.field.height");
    expect(optionKey("intent", "long_term")).toBe("profile.option.intent.long_term");
    expect(promptKey("sunday")).toBe("profile.prompt.sunday");
  });

  it("name the distance, which is no field of the registry, the same way (ADR-061 §7)", () => {
    expect(fieldLabelKey("distance")).toBe("profile.field.distance");
    expect(optionKey("distance", "far")).toBe("profile.option.distance.far");
  });

  describe("an answer as a deal-breaker names it (#551)", () => {
    it.each([
      ["smoking", "never", "profile.filterOption.smoking.never"],
      ["hasKids", "yes_with_me", "profile.filterOption.hasKids.yes_with_me"],
      ["hasKids", "no", "profile.filterOption.hasKids.no"],
      ["wantsKids", "not_sure", "profile.filterOption.wantsKids.not_sure"],
      ["nicotine", "not_vaping", "profile.filterOption.nicotine.not_vaping"],
      ["drugsAttitude", "not_ok", "profile.filterOption.drugsAttitude.not_ok"],
      ["drugsAttitude", "not_for_me", "profile.filterOption.drugsAttitude.not_for_me"],
    ] as const)(
      "has words of its own for %s %s, which the person's own are not",
      (field, option, key) => {
        expect(filterOptionKey(field, option)).toBe(key);
      },
    );

    it.each([
      ["smoking", "regularly"],
      ["politics", "none_of_them"],
      ["monogamy", "monogamous"],
      ["languages", "fi"],
      ["drugsAttitude", "fine_with_it"],
      ["height", "taller"],
      ["distance", "nearby"],
    ] as const)(
      "reads %s %s as the person's own, since those words fit anybody",
      (field, option) => {
        expect(filterOptionKey(field, option)).toBe(optionKey(field, option));
      },
    );

    it.each(["en", "fi", "sv"] as const)(
      "has every answer of every deal-breaker in %s, none a key",
      (locale) => {
        const t = typedT(createI18n({ locale }));
        for (const field of DealBreakerField.options) {
          const words = dealBreakerOptions(field).map((option) => {
            const key = filterOptionKey(field, option);
            expect(t(key)).not.toBe(key);
            return t(key);
          });
          expect(new Set(words).size).toBe(words.length);
        }
      },
    );

    it("is in the third person in Finnish, where the person's own are in the first", () => {
      const t = typedT(createI18n({ locale: "fi" }));
      expect(t(filterOptionKey("smoking", "never"))).toBe("Ei koskaan");
      expect(t(optionKey("smoking", "never"))).toBe("En koskaan");
      expect(t(filterOptionKey("wantsKids", "want"))).toBe("Haluaa lapsia");
      expect(t(optionKey("wantsKids", "want"))).toBe("Haluan lapsia");
      expect(t(filterOptionKey("drugsAttitude", "not_ok"))).toBe("Ei hyväksy");
      expect(t(optionKey("drugsAttitude", "not_ok"))).toBe("En hyväksy");
    });
  });

  describe("the name of a deal-breaker (#958)", () => {
    it.each([
      ["nicotine", "Vaping"],
      ["politics", "Parties"],
    ] as const)("is its own for %s, which the question's is not", (field, words) => {
      const t = typedT(createI18n({ locale: "en" }));
      expect(t(filterLabelKey(field))).toBe(words);
      expect(t(fieldLabelKey(field))).not.toBe(words);
    });

    it("is the question's for the rest", () => {
      const own = ["nicotine", "politics"];
      for (const field of DealBreakerField.options.filter((each) => !own.includes(each))) {
        expect(filterLabelKey(field)).toBe(fieldLabelKey(field));
      }
    });

    it.each(["en", "fi", "sv"] as const)("is another for every deal-breaker in %s", (locale) => {
      const t = typedT(createI18n({ locale }));
      const words = DealBreakerField.options.map((field) => t(filterLabelKey(field)));
      expect(new Set(words).size).toBe(words.length);
      expect(words.filter((each) => each.startsWith("profile."))).toEqual([]);
    });
  });

  // The API builds the label's key from the field in the export (erasure.ts).
  it.each(["en", "fi", "sv"] as const)("have the distance's words in %s, none a key", (locale) => {
    const t = typedT(createI18n({ locale }));
    const words = [
      fieldLabelKey("distance"),
      ...DISTANCE_BANDS.map((b) => optionKey("distance", b)),
    ];
    for (const key of words) expect(t(key)).not.toBe(key);
    expect(new Set(words.map((key) => t(key))).size).toBe(words.length);
  });

  it("say the bands in the brief's English", () => {
    const t = typedT(createI18n({ locale: "en" }));
    expect(DISTANCE_BANDS.map((band) => t(optionKey("distance", band)))).toEqual([
      "Nearby",
      "Close",
      "Around",
      "Far",
    ]);
    expect(t(fieldLabelKey("distance"))).toBe("Distance");
  });

  // A woman one seeks is said apart from a woman one is: the seeks step's words (#146, #542).
  it.each([
    ["en", ["Women", "Men", "Non-binary people"]],
    ["fi", ["Naisia", "Miehiä", "Muunsukupuolisia"]],
    ["sv", ["Kvinnor", "Män", "Icke-binära personer"]],
  ] as const)("say whom one seeks in %s, a word for every gender", (locale, words) => {
    const t = typedT(createI18n({ locale }));
    expect(GENDERS).toEqual(["woman", "man", "non_binary"]);
    expect(GENDERS.map((gender) => t(seeksKey(gender)))).toEqual(words);
  });
});

describe("captionOf (#958)", () => {
  const ASKED: readonly Asked[] = [
    // The typed hobby is under the hobbies, whose caption speaks of it.
    ...PROFILE_FIELD_KEYS.filter((field) => field !== "hobbyOther"),
    "name",
    "gender",
    "home",
    "seeks",
    "ages",
    "prompts",
    "voice",
    "bio",
  ];

  it.each(["en", "fi", "sv"] as const)(
    "has a line of its own for every question in %s",
    (locale) => {
      const t = typedT(createI18n({ locale }));
      const lines = ASKED.map((asked) => captionOf(t, asked));
      expect(lines.filter((line) => line.startsWith("profile."))).toEqual([]);
      expect(new Set(lines).size).toBe(lines.length);
    },
  );

  it("takes its numbers from the contract", () => {
    const t = typedT(createI18n({ locale: "en" }));
    expect(captionOf(t, "prompts")).toBe(
      "Pick 3 to 6 questions and answer each in a sentence or two.",
    );
    expect(captionOf(t, "hobbies")).toBe(
      "Pick up to 10. If yours is missing, pick Something else and type it.",
    );
    expect(captionOf(t, "voice")).toBe("Pick a question and answer it out loud, up to 30 seconds.");
    expect(captionOf(t, "bio")).toBe("Write anything the questions missed, up to 500 characters.");
  });
});

describe("optionWords", () => {
  it.each(["en", "fi", "sv"] as const)(
    "names a listed guild by its own name in %s: a name is not translated (#677)",
    (locale) => {
      const t = typedT(createI18n({ locale }));
      expect(optionWords(t, "guild", "aalto_fyysikkokilta")).toBe("Fyysikkokilta (FK)");
      expect(optionWords(t, "guild", "hanken_shs")).toBe("Svenska Handelshögskolans Studentkår");
      expect(optionWords(t, "guild", "helsinki_tko_aly")).toBe("TKO-äly ry");
    },
  );

  it.each([
    ["en", "Another guild"],
    ["fi", "Muu kilta"],
    ["sv", "Annat gille"],
  ] as const)("says another guild in %s, the same of every school", (locale, words) => {
    const t = typedT(createI18n({ locale }));
    for (const university of GUILD_SCHOOLS) {
      expect(optionWords(t, "guild", otherGuildOf(university))).toBe(words);
    }
  });

  it("names every school: a vocational one by its own name in each language, the rest in the reader's (#958)", () => {
    const locales = (["en", "fi", "sv"] as const).map((locale) => typedT(createI18n({ locale })));
    for (const school of SCHOOLS) {
      const words = locales.map((t) => optionWords(t, "university", school));
      expect(words.filter((each) => each.startsWith("profile."))).toEqual([]);
      const name = schoolName(school);
      if (name !== null) expect(words).toEqual([name, name, name]);
    }
    expect(SCHOOLS.filter((school) => schoolName(school) !== null).length).toBeGreaterThan(0);
    expect(locales.map((t) => optionWords(t, "university", "aalto"))).toEqual([
      "Aalto University",
      "Aalto-yliopisto",
      "Aalto-universitetet",
    ]);
  });

  it("says any other answer in the reader's language", () => {
    const t = typedT(createI18n({ locale: "sv" }));
    expect(optionWords(t, "languages", "fi")).toBe("Finska");
  });
});

describe("placeName", () => {
  const KALLIO = { fi: "Kallio", sv: "Berghäll" };

  it.each<[Locale, string]>([
    ["en", "Kallio"],
    ["fi", "Kallio"],
    ["sv", "Berghäll"],
    ["fi-x-stadi", "Kallio"],
  ])("reads a place in %s as the list has it", (locale, name) => {
    expect(placeName(KALLIO, locale)).toBe(name);
  });

  it("reads the pseudo-locale as the English it stands for", () => {
    expect(placeName(KALLIO, "en-XA")).toBe("Kallio");
  });
});

describe("shownPlaceName", () => {
  const town = { fi: "Helsinki", sv: "Helsingfors" };
  const area = { fi: "Kallio", sv: "Berghäll" };

  it.each<[string, HomeSummary, string]>([
    ["the town by default", { town, area, showArea: false }, "Helsinki"],
    ["the area where the person chose it", { town, area, showArea: true }, "Kallio"],
    ["the town where no area is kept", { town, area: null, showArea: false }, "Helsinki"],
    [
      "the town if the answer ever says area with none",
      { town, area: null, showArea: true },
      "Helsinki",
    ],
  ])("says %s", (_what, home, name) => {
    expect(shownPlaceName(home, "en")).toBe(name);
  });

  it("says it in the reader's language", () => {
    expect(shownPlaceName({ town, area, showArea: false }, "sv")).toBe("Helsingfors");
    expect(shownPlaceName({ town, area, showArea: true }, "sv")).toBe("Berghäll");
  });
});

describe("completenessText", () => {
  it("says each missing item in its own words, with the contract's thresholds", async () => {
    const t = await english();
    expect(completenessText(t, "display_name")).toBe("A name on the card");
    expect(completenessText(t, "photos")).toBe("At least 2 approved photos");
    expect(completenessText(t, "prompts")).toBe("At least 3 answered questions");
    expect(completenessText(t, "seeks")).toBe("Who you’re looking for");
    expect(completenessText(t, "age_window")).toBe("Your preferred age range");
    const texts = CompletenessItem.options.map((item) => completenessText(t, item));
    expect(new Set(texts).size).toBe(CompletenessItem.options.length);
  });

  it("says of photos enough for the card that they are in review, and of nothing else", async () => {
    const t = await english();
    expect(completenessText(t, "photos", true)).toBe("Your photos are in review");
    for (const item of CompletenessItem.options.filter((each) => each !== "photos")) {
      expect(completenessText(t, item, true)).toBe(completenessText(t, item));
    }
  });

  // Nobody without these two reaches the list, so it points nowhere (#581).
  it.each([
    ["fi", "Ketä etsit", "Ikähaarukkasi"],
    ["sv", "Vem du söker", "Ditt åldersspann"],
  ] as const)("says whom and the ages in %s with no word of onboarding", (locale, whom, ages) => {
    const t = typedT(createI18n({ locale }));
    expect(completenessText(t, "seeks")).toBe(whom);
    expect(completenessText(t, "age_window")).toBe(ages);
  });
});

// The other parts are said on the screens that name them; the voice answer in
// each of the four places is said here, without its question (ADR-086 §2).
it.each([
  ["queue.anchor", "Liking their voice answer"],
  ["queue.likedYour", "Liked your voice answer"],
  ["chat.anchor.mine", "You liked their voice answer"],
  ["chat.anchor.theirs", "They liked your voice answer"],
] as const)("says a liked voice answer in %s", async (said, words) => {
  expect(partWords(await english(), said, { kind: "voice", question: "worst_joke" })).toBe(words);
});
