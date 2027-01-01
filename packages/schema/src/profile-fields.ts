import { z } from "zod";
import { GUILD_OPTIONS } from "./guilds.ts";
import { capitalized, onOneLine } from "./plain-text.ts";
import { EDUCATION_LEVELS, SCHOOLS } from "./schools.ts";

/**
 * The profile fields (#47, #145, TD-16, ADR-009, ADR-019): one registry, read
 * by the API for validation and for the card, by the app for the form and the
 * card, and by the population generator of the demo. Each field carries a kind with its options
 * or bounds, and two roles: what the person's own value may do (`role`) and
 * what preference about other people's value may exist (`preferenceAbout`).
 * The roles are data here and nowhere in code paths, so the card, the pool,
 * the queue's builder and the deal-breakers read one table (ADR-019 §2).
 * `specialCategory` marks an article 9 field: its value is refused until the
 * person has given the explicit consent of the current wording, and it never
 * is never logged (ADR-009 §2, ADR-019 §4). Option texts are messages.yaml
 * keys `profile.option.<field>.<option>`. A closed list keeps the card free of
 * contact details and of text a moderator would have to read; adding an
 * option is a change here and no migration.
 */

/**
 * What the person's own value may do (ADR-019 §1): `hard` is always in the
 * matching query, both ways; `soft` orders a queue and is never shown as a
 * score; `info` is shown on the card and never queried; `hidden` is stored
 * and never shown (a setting).
 */
export type FieldRole = "hard" | "soft" | "info" | "hidden";

/**
 * What preference about other people's value may exist: `hard` always on,
 * both ways; `deal_breaker` an optional hard filter from the whitelist of
 * #149, on a field the person answered themselves; `soft` ordering only;
 * `none` no preference exists.
 */
export type PreferenceAbout = "hard" | "deal_breaker" | "soft" | "none";

type Roles = { role: FieldRole; preferenceAbout: PreferenceAbout; specialCategory?: boolean };
type Options = readonly [string, ...string[]];

const roles = (r: Roles) => ({
  role: r.role,
  preferenceAbout: r.preferenceAbout,
  specialCategory: r.specialCategory ?? false,
});

const single = <T extends Options>(options: T, r: Roles) => ({
  kind: "single" as const,
  options,
  ...roles(r),
  schema: z.enum(options),
});

/**
 * What a multi-choice list may say beyond its options: `alone` names the
 * options that are an answer only by themselves ("none of them" next to a
 * party says both; the app clears the others and the contract refuses the
 * mix, #239). `max` is how many of them one may choose, where that is fewer
 * than all.
 */
type MultiExtra<T extends Options> = {
  alone?: readonly T[number][];
  max?: number;
};

/**
 * Several answers of a closed list, as many as the person likes (the
 * maintainer, #239: "we allow always more data"; what a card shows of them
 * and what matching reads are decisions of their own), but for the interests.
 * With no `max` the cap is the list itself, so the contract always names one.
 */
const multi = <T extends Options>(options: T, r: Roles, extra: MultiExtra<T> = {}) => {
  const alone: readonly string[] = extra.alone ?? [];
  const max = extra.max ?? options.length;
  return {
    kind: "multi" as const,
    options,
    alone,
    max,
    ...roles(r),
    schema: z
      .array(z.enum(options))
      .min(1)
      .max(max)
      .refine((chosen) => new Set(chosen).size === chosen.length, {
        message: "an option was chosen twice",
      })
      .refine((chosen) => chosen.length === 1 || !chosen.some((o) => alone.includes(o)), {
        message: "an option that stands alone was chosen with others",
      }),
  };
};

const text = (maxLength: number, r: Roles, written = (words: string) => words) => ({
  kind: "text" as const,
  maxLength,
  ...roles(r),
  schema: z.string().overwrite(onOneLine).trim().min(1).max(maxLength).overwrite(written),
});

/**
 * A whole number inside a closed range; the unit is in the text. `relations`
 * are what a deal-breaker on it may accept (#508): how the other person's
 * number stands to the holder's own, where a list field has its options.
 */
const integer = (min: number, max: number, relations: Options, r: Roles) => ({
  kind: "number" as const,
  min,
  max,
  relations,
  ...roles(r),
  schema: z.int().min(min).max(max),
});

/** A setting the person switches on; never shown to anybody. */
const flag = (r: Roles) => ({ kind: "flag" as const, ...roles(r), schema: z.boolean() });

/**
 * Languages by ISO 639-1 code, named in the reader's language like every
 * other option (Finnish, suomi, finska; ADR-019 §3 as amended by #238): a
 * language is not a country and no flag stands for one. In the order of use
 * (#239): the two national languages, English, then by the people of 20 to 64
 * who speak each as their registered language (Statistics Finland, StatFin
 * 11rl, 31.12.2025). After them Finland's own languages, which that count
 * does not order: the two sign languages, Inari and Skolt Sami, Karelian and
 * Romani, by their ISO 639-3 codes, since none has one of two letters (the
 * maintainer, 07/11/2026, #616; a sign language is no word on hearing, since
 * hearing people sign too, and the field can be hidden from the card). The
 * picker shows them a batch at a time in this order (28/12/2026). There is no
 * "Another language": it told a reader nothing, and a language somebody misses
 * is added by name (the maintainer, 01/01/2027).
 */
const LANGUAGES = [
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
  "vi",
  "sq",
  "ku",
  "tl",
  "th",
  "bn",
  "tr",
  "ne",
  "es",
  "ur",
  "de",
  "ro",
  "pl",
  "fr",
  "hi",
  "pt",
  "it",
  "lv",
  "hu",
  "nl",
  "lt",
  "ja",
  "se",
  "ko",
  "fse",
  "fss",
  "smn",
  "sms",
  "krl",
  "rmf",
] as const;

/** How many interests one may choose (the maintainer, 01/01/2027; five until 13/10/2026, then all of them). */
export const HOBBIES_MAX = 10;

/**
 * The hobbies, which the app calls interests (the maintainer, 01/01/2027): a
 * fixed list so that shared ones can be highlighted on a card
 * (#150), never a score. HOBBY_GROUPS sorts them for the icon each has on a
 * card, HOBBY_PARTS for the headings a person picks them under; "other" stands
 * outside both.
 */
export const HOBBIES = [
  "hiking",
  "cycling",
  "running",
  "skiing",
  "swimming",
  "sailing",
  "foraging",
  "fishing",
  "climbing",
  "gym",
  "football",
  "floorball",
  "ice_hockey",
  "yoga",
  "dance",
  "martial_arts",
  "padel",
  "photography",
  "drawing",
  "making_music",
  "writing",
  "crafts",
  "theatre",
  "cooking",
  "baking",
  "coffee",
  "wine_and_beer",
  "reading",
  "cinema",
  "museums",
  "concerts",
  "podcasts",
  "board_games",
  "video_games",
  "chess",
  "puzzles",
  "gardening",
  "sauna",
  "cottage",
  "diy",
  "travelling",
  "road_trips",
  "learning_languages",
  "dogs",
  "cats",
  "horses",
  "birdwatching",
  "programming",
  "electronics",
  "astronomy",
  "volunteering",
  "karaoke",
  "pub_quiz",
  "dinner_parties",
  "meditation",
  "winter_swimming",
  "forest_walks",
  "slow_mornings",
  "other",
] as const;
export type Hobby = (typeof HOBBIES)[number];

export const HOBBY_GROUP_KEYS = [
  "outdoors",
  "sports",
  "creative",
  "food",
  "culture",
  "games",
  "home",
  "travel",
  "animals",
  "tech",
  "social",
  "wellbeing",
] as const;
export type HobbyGroup = (typeof HOBBY_GROUP_KEYS)[number];

/** Every hobby but "other" in exactly one group (a test holds that): the group's icon stands before the hobby on a card. */
export const HOBBY_GROUPS: Readonly<Record<HobbyGroup, readonly Hobby[]>> = {
  outdoors: [
    "hiking",
    "cycling",
    "running",
    "skiing",
    "swimming",
    "sailing",
    "foraging",
    "fishing",
    "climbing",
  ],
  sports: ["gym", "football", "floorball", "ice_hockey", "yoga", "dance", "martial_arts", "padel"],
  creative: ["photography", "drawing", "making_music", "writing", "crafts", "theatre"],
  food: ["cooking", "baking", "coffee", "wine_and_beer"],
  culture: ["reading", "cinema", "museums", "concerts", "podcasts"],
  games: ["board_games", "video_games", "chess", "puzzles"],
  home: ["gardening", "sauna", "cottage", "diy"],
  travel: ["travelling", "road_trips", "learning_languages"],
  animals: ["dogs", "cats", "horses", "birdwatching"],
  tech: ["programming", "electronics", "astronomy"],
  social: ["volunteering", "karaoke", "pub_quiz", "dinner_parties"],
  wellbeing: ["meditation", "winter_swimming", "forest_walks", "slow_mornings"],
};

/**
 * The seven parts the hobbies' screen folds away and opens one at a time (the
 * maintainer, 28/12/2026, after the designers), each one or two whole groups;
 * texts are profile.hobbyPart.<part>.
 */
export const HOBBY_PARTS = {
  outdoors: ["outdoors"],
  sports: ["sports", "wellbeing"],
  culture: ["creative", "culture"],
  food: ["food", "social"],
  games: ["games", "tech"],
  home: ["home", "travel"],
  animals: ["animals"],
} as const satisfies Readonly<Record<string, readonly HobbyGroup[]>>;
export type HobbyPart = keyof typeof HOBBY_PARTS;
export const HOBBY_PART_KEYS = Object.keys(HOBBY_PARTS) as readonly HobbyPart[];

/** The hobbies of a part, its groups' one after the other. */
export const hobbiesOf = (part: HobbyPart): readonly Hobby[] =>
  HOBBY_PARTS[part].flatMap((group) => HOBBY_GROUPS[group]);

// Room for every adult (#287): the tallest person on record in Finland stood
// 251 cm, and adults of short stature are commonly between 90 and 140 cm.
const HEIGHT_MIN_CM = 90;
const HEIGHT_MAX_CM = 260;

/**
 * The parties by their usual abbreviation: the nine of the parliament and the
 * Pirate Party, in the order of their Finnish names, each shown with its logo
 * before the name (#213, ADR-019 §3); the list is refreshed after the
 * election of April 2027. "None of them" is an answer of its own, after the
 * parties and without a logo, and it stands alone (#239). The coffee party
 * left the list on the maintainer's word (#239).
 */
export const POLITICS_OPTIONS = [
  "kesk",
  "kok",
  "kd",
  "liik",
  "ps",
  "pp",
  "rkp",
  "sdp",
  "vas",
  "vihr",
  "none_of_them",
] as const;
/** The options of `politics` that are parties: the ones with a logo. */
export const PARTY_OPTIONS = POLITICS_OPTIONS.filter((option) => option !== "none_of_them");

/**
 * The answer that tells nothing (#958; the maintainer, 31/12/2026). It is
 * stored as given, so that a refusal is never mistaken for a question nobody
 * saw or for another answer. Every filter reads it as none; a card says it as
 * it says any other answer, unless its owner keeps it off (the maintainer,
 * 01/01/2027).
 */
export const NOT_TOLD = "prefer_not_to_say";

/** Whether an answer says something: neither missing nor "Prefer not to say". */
export const tells = (answer: unknown): boolean => answer !== undefined && answer !== NOT_TOLD;

export const PROFILE_FIELDS = {
  /** Asked in onboarding (#146); "open to either" matches long-term and casual (#147), a dance partner only a dance partner (#175). */
  intent: single(["long_term", "casual", "open_to_either", "dance_partner"], {
    role: "hard",
    preferenceAbout: "hard",
  }),
  /**
   * One's gender in more detail, as many words as fit, or none of them (#958,
   * the maintainer, 31/12/2026; one word until then). Asked after a non-binary
   * gender only (#146) and cleared by a change away from it (#552). "Something
   * else" and "Just non-binary" add no word (`addsToGender`), so a card says the
   * gender alone for them. Shown, and never a filter, an order or a
   * deal-breaker: one would let somebody call themselves non-binary to pick out
   * trans people, or to leave them out (the maintainer, 01/01/2027).
   */
  identityLabel: multi(
    [
      "agender",
      "genderfluid",
      "genderqueer",
      "bigender",
      "transfeminine",
      "transmasculine",
      "questioning",
      "other",
      "non_binary",
    ],
    { role: "info", preferenceAbout: "none" },
    { alone: ["non_binary"] },
  ),
  /** Four answers (#960) in place of monogamous and non-monogamous, which said two of them at once. */
  monogamy: single(["monogamous", "open", "polyamorous", "figuring_out"], {
    role: "info",
    preferenceAbout: "deal_breaker",
  }),
  /** Onboarding waits for it, for the next one and for smoking (#958), so it can be answered without saying. */
  hasKids: single(["no", "yes_with_me", "yes_not_with_me", NOT_TOLD], {
    role: "info",
    preferenceAbout: "deal_breaker",
  }),
  /** The same three answers; the texts adapt to hasKids on the screen (want more, no more; #148). `not_sure` is "Haven't decided yet" (#958). From no to yes, as every scale here (the maintainer, 01/01/2027). */
  wantsKids: single(["dont_want", "not_sure", "want"], {
    role: "info",
    preferenceAbout: "deal_breaker",
  }),
  /**
   * Smoking only with a drink stands after "sometimes" (the maintainer,
   * 26/12/2026, #863). Vaping was an answer here until #958: somebody who
   * smokes and vapes had to pick one.
   */
  smoking: single(["never", "sometimes", "while_drinking", "regularly", "quitting", NOT_TOLD], {
    role: "info",
    preferenceAbout: "deal_breaker",
  }),
  /**
   * Nicotine that is not smoked (#239, #958): a vape, snus, pouches, as many
   * as one uses, or none, which stands alone; no frequency. Asked beside
   * smoking, for the card alone: no deal-breaker takes it, vaping included
   * (the maintainer, 01/01/2027).
   */
  nicotine: multi(
    ["vaping", "snus", "pouches", "none"],
    { role: "info", preferenceAbout: "none" },
    { alone: ["none"] },
  ),
  languages: multi(LANGUAGES, { role: "info", preferenceAbout: "deal_breaker" }),
  /**
   * Five levels (the maintainer, 26/12/2026, #863): comprehensive school,
   * upper secondary or vocational school, bachelor's or AMK, master's or YAMK,
   * doctorate. An AMK degree and a bachelor's are one level, `kandi`, where
   * they were two steps beside each other (#87). The preference is "similar to
   * mine": the same level or the one next to it, in this order. A card says it
   * once its owner has chosen so (`STARTS_OFF_CARD`, #958); it was on none.
   */
  education: single(EDUCATION_LEVELS, { role: "info", preferenceAbout: "soft" }),
  /**
   * How often, in answers one can count (the maintainer, 01/01/2027): rarely,
   * socially and often were each person's own measure.
   */
  drinking: single(
    ["never", "monthly_or_less", "few_times_a_month", "weekly", "several_times_a_week"],
    { role: "soft", preferenceAbout: "soft" },
  ),
  /** An attitude, never behaviour: use is an offence, and this sits next to a bank-verified identity (ADR-019 §4). */
  /**
   * Three views that say apart who would not have it from who only keeps out
   * of it (the maintainer, 01/01/2027). It orders new people as drinking does,
   * and takes a deal-breaker besides, off until somebody sets one.
   */
  drugsAttitude: single(["not_ok", "not_for_me", "fine_with_it"], {
    role: "soft",
    preferenceAbout: "deal_breaker",
  }),
  hobbies: multi(HOBBIES, { role: "info", preferenceAbout: "none" }, { max: HOBBIES_MAX }),
  /**
   * The hobby the list lacks, in the person's words (#958): part of the
   * hobbies' answer, asked under "Something else" and kept off the card with
   * them (`PART_OF`). Under the plain-text rule like every free text, and
   * always with a capital, one stored without it too, since a read parses it.
   */
  hobbyOther: text(40, { role: "info", preferenceAbout: "none" }, capitalized),
  /** Centimetres. A deal-breaker on it is one relation to the holder's own height (#508); everyone is having none. */
  height: integer(
    HEIGHT_MIN_CM,
    HEIGHT_MAX_CM,
    ["taller", "at_least_mine", "at_most_mine", "shorter"],
    {
      role: "info",
      preferenceAbout: "deal_breaker",
    },
  ),
  /**
   * How often, in answers one can count, as drinking has them (the maintainer,
   * 01/01/2027). None says daily, which few could: the last is four or more.
   */
  exercise: single(
    [
      "never",
      "less_than_weekly",
      "once_a_week",
      "two_or_three_times_a_week",
      "four_or_more_times_a_week",
    ],
    { role: "info", preferenceAbout: "none" },
  ),
  /**
   * No pets and wanting none each stand alone (#960). An allergy is not asked:
   * it is health data (ADR-019 §6; the maintainer, 31/12/2026). The two come
   * first, as no does on a scale (the maintainer, 01/01/2027).
   */
  pets: multi(
    ["dont_want", "none", "dog", "cat", "other"],
    { role: "info", preferenceAbout: "none" },
    { alone: ["none", "dont_want"] },
  ),
  /**
   * What one does now, as many as apply (the maintainer, 26/12/2026, #863): a
   * student who works says both. They were lines of work until then, where
   * they answered another question. Shown on the card, and nothing reads it.
   */
  status: multi(
    ["student", "at_work", "entrepreneur", "parental_leave", "between_jobs", "retired"],
    { role: "info", preferenceAbout: "none" },
  ),
  /**
   * Fields of study or work, as many as apply (#178, #239). One list since
   * #863 (the maintainer, 26/12/2026): the fields of study and the lines of
   * work named the same things twice. The most common first (the maintainer,
   * 28/12/2026): the order is that of the people who work in each in Finland
   * (Statistics Finland, StatFin 115i, 2024), its industries joined as these
   * lines join them, and the picker shows them a batch at a time.
   */
  field: multi(
    [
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
    ],
    { role: "info", preferenceAbout: "none" },
  ),
  /** "Hide me from my field": people who named one of the same fields never see this person; the queue's builder of #95 reads it. */
  hideFromField: flag({ role: "hidden", preferenceAbout: "none" }),
  /** A short title in the person's words and no employer's name: under the plain-text rule like every free text. */
  occupationTitle: text(40, { role: "info", preferenceAbout: "none" }),
  /**
   * The schools one studies or studied at (#677): Finland's universities and a
   * school abroad (#863), and since #958 the vocational schools; which come
   * first follows the education (`schoolsFor`). The key is older than they are.
   * Shown, never a filter, an order or a deal-breaker.
   */
  university: multi(SCHOOLS, { role: "info", preferenceAbout: "none" }),
  /**
   * The name of a school abroad in the person's words (#960): part of the
   * school's answer, asked under "University abroad" and kept off the card
   * with it (`PART_OF`). Under the plain-text rule like every free text.
   */
  universityAbroad: text(60, { role: "info", preferenceAbout: "none" }),
  /** The guilds of those schools, as many as apply, or "another guild" (#677, guilds.ts); the update refuses one whose school is not named. Shown like the school, and nothing reads it. */
  guild: multi(GUILD_OPTIONS, { role: "info", preferenceAbout: "none" }),
  /**
   * Article 9: the parties the person could vote for, or none of them; shown
   * only when filled and chosen so. A deal-breaker since #958 (the maintainer,
   * 31/12/2026; ADR-019 §4), which any party in common passes.
   */
  politics: multi(
    POLITICS_OPTIONS,
    { role: "info", preferenceAbout: "deal_breaker", specialCategory: true },
    { alone: ["none_of_them"] },
  ),
  /**
   * Article 9, and a deal-breaker since #960 (the maintainer, 26 and
   * 31/12/2026; ADR-019 §4). The list is the maintainer's: the religions by
   * their share of the people of Finland (Statistics Finland, 2023; his of
   * 10/10/2026), the stances after them.
   */
  religion: single(
    [
      "lutheran",
      "orthodox",
      "other_christian",
      "muslim",
      "buddhist",
      "hindu",
      "jewish",
      "spiritual",
      "non_religious",
      "agnostic",
      "atheist",
      "other",
    ],
    { role: "info", preferenceAbout: "deal_breaker", specialCategory: true },
  ),
  /** Self-declared: nothing stored could derive it (no birth day, rule 3). The thirteenth sign is the attitude, and it sits among the twelve, not after them (the maintainer, 10/10/2026). */
  zodiac: single(
    [
      "aries",
      "taurus",
      "gemini",
      "cancer",
      "leo",
      "virgo",
      "corgi",
      "libra",
      "scorpio",
      "sagittarius",
      "capricorn",
      "aquarius",
      "pisces",
    ],
    { role: "info", preferenceAbout: "none" },
  ),
} as const;

export type ProfileFieldKey = keyof typeof PROFILE_FIELDS;
export const PROFILE_FIELD_KEYS = Object.keys(PROFILE_FIELDS) as ProfileFieldKey[];

/** The fields whose value needs the explicit consent of the current wording first (ADR-009 §2, ADR-019 §4). */
export const SPECIAL_CATEGORY_FIELDS = PROFILE_FIELD_KEYS.filter(
  (key) => PROFILE_FIELDS[key].specialCategory,
);

/**
 * The fields a card carries (ADR-019 §2): what is there to be seen (info) and
 * what both sides matched on (hard); never a soft value, never a setting.
 */
export const CARD_FIELD_KEYS = PROFILE_FIELD_KEYS.filter((key) => {
  const role = PROFILE_FIELDS[key].role;
  return role === "info" || role === "hard";
});

/** Whether a word for the gender in more detail says more than "Non-binary" does (the maintainer, 01/01/2027). */
export const addsToGender = (word: string): boolean => word !== "other" && word !== "non_binary";

const NON_BINARY_WORDS: readonly string[] = ["agender", "genderfluid", "genderqueer", "bigender"];
/**
 * Whether a word says by itself that somebody is non-binary, so that a card says
 * it in place of "Non-binary" (the maintainer, 01/01/2027). Transfeminine and
 * transmasculine do not, since a trans woman or man may use them too, and
 * questioning names no gender.
 */
export const saysNonBinary = (word: string): boolean => NON_BINARY_WORDS.includes(word);

/** A field that is part of another's answer: it is asked, shown and kept off the card with that one, never by itself. */
export const PART_OF: Readonly<Partial<Record<ProfileFieldKey, ProfileFieldKey>>> = {
  hobbyOther: "hobbies",
  universityAbroad: "university",
};

/** What a card always says once it is answered, with no box to untick: the height (the maintainer, 31/12/2026). */
export const ALWAYS_ON_CARD: readonly ProfileFieldKey[] = ["height"];

/**
 * A field a person may keep off their card (#515, ADR-019 §2): every field a
 * card carries but a part of another (`PART_OF`) and what is always on it
 * (`ALWAYS_ON_CARD`). Hidden, an answer is still an answer: the pool, both
 * sides' deal-breakers and the soft order read it as before, and only the card
 * leaves it out. The name, the age, the photos and the gender are no fields
 * here, since a card needs them; the soft fields never reach a card at all.
 */
export const HIDDEN_FIELD_KEYS = CARD_FIELD_KEYS.filter(
  (key) => PART_OF[key] === undefined && !ALWAYS_ON_CARD.includes(key),
);
/**
 * What an update may name as hidden. The height is still among them, since an
 * app from before 31/12/2026 sends it, and the API leaves it out (ADR-082).
 */
export const HiddenField = z
  .enum(
    CARD_FIELD_KEYS.filter((key) => PART_OF[key] === undefined) as unknown as [
      ProfileFieldKey,
      ...ProfileFieldKey[],
    ],
  )
  .meta({ id: "HiddenField" });
export type HiddenField = z.infer<typeof HiddenField>;

/**
 * Kept off the card until the person says otherwise, where every other field
 * starts on it: what one believes (the maintainer, 31/12/2026, #960), the
 * level of education, which no card said before (01/01/2027, #958), and other
 * nicotine (01/01/2027), while smoking starts on it.
 */
export const STARTS_OFF_CARD: readonly HiddenField[] = [
  "religion",
  "politics",
  "education",
  "nicotine",
];

/**
 * The hidden fields as a person starts to edit them: with those that start
 * off the card while they are unanswered. Whoever has answered keeps what
 * they chose.
 */
export function hiddenAtStart(
  fields: ProfileFields,
  hidden: readonly HiddenField[],
): HiddenField[] {
  const start = STARTS_OFF_CARD.filter((key) => fields[key] === undefined && !hidden.includes(key));
  return [...hidden, ...start];
}

/**
 * What a person fills in, a page each, in onboarding's four parts (#863,
 * ADR-010 §23; the maintainer, 28/12/2026): about oneself, whom one looks for,
 * more about oneself, and what others see, read and hear. Written once: the
 * profile's list puts them together again, about oneself and then whom one
 * looks for (the maintainer, 01/01/2027), and the later questions follow.
 * Inside each part they stand in the order onboarding asks them (#958): first
 * what it waits for, then the rest by how much an answer is worth to somebody
 * reading the card.
 */
export const PROFILE_PARTS = {
  about: ["name", "gender", "height", "home", "education", "languages", "kids", "smoking"],
  seek: ["seeks", "intent", "ages", "monogamy"],
  more: ["hobbies", "religion", "work", "drinking", "politics", "exercise", "zodiac", "pets"],
  words: ["photos", "prompts", "voice", "bio"],
} as const;
export type ProfilePage = (typeof PROFILE_PARTS)[keyof typeof PROFILE_PARTS][number];

/**
 * The fields a page asks, in the order it asks them; a page of something else
 * (the name, the home, the photos) has none here. The gender's own words are
 * on no page: the gender leads to them (ADR-019 §1).
 */
export const PAGE_FIELDS = {
  height: ["height"],
  education: ["education", "university", "universityAbroad", "guild"],
  languages: ["languages"],
  kids: ["hasKids", "wantsKids"],
  smoking: ["smoking", "nicotine"],
  intent: ["intent"],
  monogamy: ["monogamy"],
  hobbies: ["hobbies", "hobbyOther"],
  religion: ["religion"],
  work: ["status", "field", "hideFromField", "occupationTitle"],
  drinking: ["drinking", "drugsAttitude"],
  politics: ["politics"],
  exercise: ["exercise"],
  zodiac: ["zodiac"],
  pets: ["pets"],
} as const satisfies Partial<Record<ProfilePage, readonly ProfileFieldKey[]>>;

/**
 * What shares a later screen with the field it belongs to. The school and the
 * guild ride with the education (#677): not everybody has one to name, so they
 * are never a question of their own or a gap in a profile.
 */
export const LATER_COMPANIONS: Readonly<
  Partial<Record<ProfileFieldKey, readonly ProfileFieldKey[]>>
> = {
  smoking: ["nicotine"],
  education: ["university", "universityAbroad", "guild"],
  hobbies: ["hobbyOther"],
  field: ["hideFromField", "occupationTitle"],
};

/**
 * The fields as the profile's later screens ask them, one per screen with
 * "Skip" (#148, TD-16), in onboarding's order (#912; the maintainer,
 * 29/12/2026): those about oneself that onboarding waits for, then those
 * nobody has to answer. What one looks for has its own screens.
 */
export const LATER_FIELD_ORDER: readonly ProfileFieldKey[] = [
  ...PROFILE_PARTS.about,
  ...PROFILE_PARTS.more,
]
  .flatMap((page): readonly ProfileFieldKey[] =>
    page in PAGE_FIELDS ? PAGE_FIELDS[page as keyof typeof PAGE_FIELDS] : [],
  )
  .filter((field) => !Object.values(LATER_COMPANIONS).some((with_) => with_.includes(field)));

/** The fields a deal-breaker may be set on (#149), always one the person answered themselves. */
export const DEAL_BREAKER_FIELDS = PROFILE_FIELD_KEYS.filter(
  (key) => PROFILE_FIELDS[key].preferenceAbout === "deal_breaker",
);

/** Every field optional: unanswered is a legitimate state, never a default value. A test holds the keys to the registry's. */
export const ProfileFields = z
  .object({
    intent: PROFILE_FIELDS.intent.schema.optional(),
    identityLabel: PROFILE_FIELDS.identityLabel.schema.optional(),
    monogamy: PROFILE_FIELDS.monogamy.schema.optional(),
    hasKids: PROFILE_FIELDS.hasKids.schema.optional(),
    wantsKids: PROFILE_FIELDS.wantsKids.schema.optional(),
    smoking: PROFILE_FIELDS.smoking.schema.optional(),
    nicotine: PROFILE_FIELDS.nicotine.schema.optional(),
    languages: PROFILE_FIELDS.languages.schema.optional(),
    education: PROFILE_FIELDS.education.schema.optional(),
    drinking: PROFILE_FIELDS.drinking.schema.optional(),
    drugsAttitude: PROFILE_FIELDS.drugsAttitude.schema.optional(),
    hobbies: PROFILE_FIELDS.hobbies.schema.optional(),
    hobbyOther: PROFILE_FIELDS.hobbyOther.schema.optional(),
    height: PROFILE_FIELDS.height.schema.optional(),
    exercise: PROFILE_FIELDS.exercise.schema.optional(),
    pets: PROFILE_FIELDS.pets.schema.optional(),
    status: PROFILE_FIELDS.status.schema.optional(),
    field: PROFILE_FIELDS.field.schema.optional(),
    hideFromField: PROFILE_FIELDS.hideFromField.schema.optional(),
    occupationTitle: PROFILE_FIELDS.occupationTitle.schema.optional(),
    university: PROFILE_FIELDS.university.schema.optional(),
    universityAbroad: PROFILE_FIELDS.universityAbroad.schema.optional(),
    guild: PROFILE_FIELDS.guild.schema.optional(),
    politics: PROFILE_FIELDS.politics.schema.optional(),
    religion: PROFILE_FIELDS.religion.schema.optional(),
    zodiac: PROFILE_FIELDS.zodiac.schema.optional(),
  })
  .strict()
  .meta({ id: "ProfileFields" });
export type ProfileFields = z.infer<typeof ProfileFields>;

/** What of a profile's fields goes on a card: the card fields only (ADR-019 §2). */
export function cardFields(fields: ProfileFields): ProfileFields {
  const out: Record<string, unknown> = {};
  for (const key of CARD_FIELD_KEYS) {
    if (fields[key] !== undefined) out[key] = fields[key];
  }
  return out as ProfileFields;
}
