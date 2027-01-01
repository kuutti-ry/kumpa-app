import {
  AGE_MAX,
  AGE_MIN,
  GENDERS,
  type Gender,
  type GuildSchool,
  guildsOf,
  type HiddenField,
  HOBBIES,
  hasGuilds,
  otherGuildOf,
  POLITICS_OPTIONS,
  PROFILE_FIELDS,
  type ProfileFields,
  type PromptAnswer,
  type PromptKey,
  type SeeksBands,
  schoolsFor,
  seeksBand,
  type University,
} from "@kuutti/schema";
import { POSTAL_CODE_LENGTH } from "@kuutti/schema/postal-areas";
import { ageFromYearMonth } from "@kuutti-ry/tunnistus-oidc/hetu";
import { createRandom, type Random } from "./rng.ts";
import {
  BIOS,
  type Language,
  NAMES,
  OCCUPATION_TITLES,
  OTHER_HOBBIES,
  PROMPT_ANSWERS,
} from "./words.ts";

/**
 * The synthetic population (#73, ADR-014): a few hundred people who never
 * existed, made by a seeded generator so that the same command gives the same
 * pond on every machine. Never stored in the repository, never a copy of
 * anybody: the generator and its word lists are all there is.
 *
 * It is made to cross the product's thresholds, not only to fill screens:
 * from enough people up, the one pond shows the counter's number and its bar
 * (`BAR_PEOPLE`), by construction and not by luck. The gender shares are exact
 * counts, not draws; what is drawn is who gets which age, name and words, and,
 * from the list the API holds, where they live.
 *
 * Pure: no clock, no database. Every date derives from the epoch.
 */

/**
 * Every timestamp of the population derives from this instant, and none lies
 * after it. It is in the past, so nobody registered or agreed in the future.
 */
export const DEMO_EPOCH = new Date("2026-09-01T09:00:00Z");
export const DEMO_SEED = 73;
export const DEMO_SIZE = 300;
export const DEMO_SIZE_MAX = 5000;
/** A synthetic identity is known by its label; its hash is a hash of the label, never of a code. */
export const DEMO_LABEL_PREFIX = "demo-";

type GenderShares = Readonly<Record<Gender, number>>;

/**
 * Who onboarded, by gender: the data dictionary of docs/demo/population.md in
 * code. Where each of them lives is their home (ADR-061).
 */
export const GENDER_SHARES: GenderShares = { woman: 0.32, man: 0.62, non_binary: 0.06 };

/** Registered at the bank and gone before the first onboarding step: no gender, no home. */
export const NEVER_ONBOARDED_SHARE = 0.08;

/** How old people are, in years at the epoch: a young pond with a long tail. */
const AGE_BUCKETS = {
  "18-22": 14,
  "23-27": 30,
  "28-32": 24,
  "33-39": 16,
  "40-49": 10,
  "50-64": 5,
  "65-80": 1,
} as const;

const LANGUAGE_WEIGHTS: Readonly<Record<Language, number>> = { fi: 70, sv: 8, en: 22 };

/** Whom people seek, by their own gender: mostly one, sometimes several. */
const SEEKS: Readonly<Record<Gender, Readonly<Record<string, number>>>> = {
  woman: { man: 78, woman: 8, "man,woman": 6, "man,woman,non_binary": 5, "woman,non_binary": 3 },
  man: { woman: 82, man: 7, "woman,man": 5, "woman,man,non_binary": 4, "man,non_binary": 2 },
  non_binary: {
    "woman,man,non_binary": 50,
    "woman,non_binary": 18,
    "man,non_binary": 14,
    non_binary: 10,
    "woman,man": 8,
  },
};

/**
 * The kinds the population consents to, in this order: terms, privacy and the
 * special-category consent that the seek answer needs.
 */
export const POPULATION_CONSENTS = ["terms", "privacy", "special_category"] as const;

type SyntheticConsent = {
  /** The two of the welcome screen and the special-category consent of the seek screen (#146, ADR-019 §4). */
  kind: "terms" | "privacy" | "special_category";
  localeShown: Language;
  givenAt: Date;
  /** Given to a wording that has since changed: it reads as none, as a person's would. */
  olderWording?: boolean;
};

/** A home as `account` holds it (ADR-061 §2, §3): the kept place's key, written as it is, and what the card shows. */
export type SyntheticHome = { place: string; showsArea: boolean };

export type SyntheticProfile = {
  displayName: string;
  bio: string | null;
  fields: ProfileFields;
  /** What is kept off the card. */
  hiddenFields: HiddenField[];
  prompts: PromptAnswer[];
  /** When the special-category consent was given, with the other consents; null for most. A politics or religion answer needs it (ADR-019 §4). */
  specialCategoryConsentedAt: Date | null;
};

export type SyntheticPerson = {
  /** `demo-0001`: what the identity is known by, and what the reset finds it by. */
  label: string;
  state: "registered" | "active";
  birthYear: number;
  birthMonth: number;
  registeredAt: Date;
  /** Null for somebody who never onboarded, and for everybody where no list was handed in (`HomePlaces`). */
  home: SyntheticHome | null;
  /** Null for somebody who never onboarded. */
  gender: Gender | null;
  preferences: { seeks: Gender[]; ageWindow: { min: number; max: number } } | null;
  consents: SyntheticConsent[];
  profile: SyntheticProfile | null;
  /** One of `BAR_PEOPLE`: a finished profile, there for the counter's bar alone. */
  fillsTheBar?: boolean;
};

/**
 * The places a home can be kept in, by key, each with the people behind it.
 * Handed in, as the consents' versions are: the list and `keptPlace` are the
 * API's, and neither has a second copy here (ADR-061 §2, §4).
 */
export type HomePlaces = Readonly<Record<string, number>>;

export type PopulationOptions = {
  size?: number;
  seed?: number;
  epoch?: Date;
  /** Without it nobody has a home: people to read, whom the writer refuses. */
  homes?: HomePlaces;
};

/** Whole numbers in the proportions of the shares, summing to `total` (largest remainder). */
export function apportion<K extends string>(total: number, shares: Readonly<Record<K, number>>) {
  const keys = Object.keys(shares) as K[];
  const sum = keys.reduce((s, k) => s + shares[k], 0);
  const exact = keys.map((k) => (total * shares[k]) / sum);
  const counts = exact.map(Math.floor);
  let left = total - counts.reduce((s, n) => s + n, 0);
  const byRemainder = exact
    .map((x, i) => ({ i, remainder: x - Math.floor(x) }))
    .sort((a, b) => b.remainder - a.remainder || a.i - b.i);
  for (const { i } of byRemainder) {
    if (left === 0) break;
    counts[i] = (counts[i] ?? 0) + 1;
    left -= 1;
  }
  return Object.fromEntries(keys.map((k, i) => [k, counts[i] ?? 0])) as Record<K, number>;
}

/** How many people onboarded, and how many never did. */
export function planSizes(size: number): { onboarded: number; neverOnboarded: number } {
  if (!Number.isInteger(size) || size < 1 || size > DEMO_SIZE_MAX) {
    throw new Error(`a population is 1 to ${DEMO_SIZE_MAX} people, not ${size}`);
  }
  const neverOnboarded = Math.round(size * NEVER_ONBOARDED_SHARE);
  return { onboarded: size - neverOnboarded, neverOnboarded };
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** A person agrees to the terms at most this long after registering. */
const CONSENT_DELAY_MAX_MINUTES = 9;
/**
 * Nobody registered later than this before the epoch, so that what follows a
 * registration (the consents) is before the epoch too.
 */
const REGISTERED_BEFORE_EPOCH_MS = (CONSENT_DELAY_MAX_MINUTES + 1) * 60_000;

function bornFor(age: number, random: Random, epoch: Date): { year: number; month: number } {
  const month = random.int(1, 12);
  // The product counts a birthday on the last day of the birth month (TD-14):
  // a month that has not ended by the epoch makes the person a year younger,
  // so the year moves back and the age at the epoch is the age that was drawn.
  let year = epoch.getUTCFullYear() - age;
  if (ageFromYearMonth(year, month, epoch) < age) year -= 1;
  return { year, month };
}

function drawAge(random: Random): number {
  const [from, to] = random.weighted(AGE_BUCKETS).split("-").map(Number) as [number, number];
  return random.int(from, to);
}

/**
 * Kids, kids in the future and smoking: each is a step of onboarding (#958; the
 * maintainer, 31/12/2026), so everybody with a profile has an answer, and "Prefer
 * not to say" is one. Whoever the main stream leaves without gets theirs in
 * `giveSheetAnswers`, by the same shares.
 */
const HAS_KIDS = { no: 70, yes_with_me: 17, yes_not_with_me: 10, prefer_not_to_say: 3 } as const;
const SMOKING = {
  never: 58,
  sometimes: 14,
  while_drinking: 6,
  regularly: 9,
  quitting: 8,
  prefer_not_to_say: 5,
} as const;

/** How many of those with a profile answered each field; docs/demo/population.md says the same in words. */
const SPECIAL_CATEGORY_CONSENT_SHARE = 0.35;

function drawFields(random: Random, language: Language, consented: boolean): ProfileFields {
  const fields: ProfileFields = {};
  // Intent is an onboarding step (#146): everybody with a profile has one.
  fields.intent = random.weighted({ long_term: 55, casual: 20, open_to_either: 25 });
  if (random.chance(0.5)) {
    fields.monogamy = random.weighted({
      monogamous: 85,
      open: 5,
      polyamorous: 4,
      figuring_out: 6,
    });
  }
  if (random.chance(0.6)) fields.hasKids = random.weighted(HAS_KIDS);
  if (random.chance(0.55)) fields.wantsKids = random.pick(PROFILE_FIELDS.wantsKids.options);
  if (random.chance(0.65)) fields.smoking = random.weighted(SMOKING);
  // Other nicotine (#239): "none" stands alone, so it is never drawn with the others.
  if (random.chance(0.5)) {
    fields.nicotine = random
      .weighted({
        none: 65,
        snus: 14,
        pouches: 9,
        "snus,pouches": 4,
        vaping: 6,
        "vaping,snus": 2,
      })
      .split(",") as ProfileFields["nicotine"];
  }
  const others = PROFILE_FIELDS.languages.options.filter((l) => l !== language);
  // Languages, education and height are asked of everybody (28/12/2026).
  fields.languages = [language, ...random.sample(others, random.int(0, 2))];
  fields.education = random.pick(PROFILE_FIELDS.education.options);
  if (random.chance(0.65)) {
    fields.drinking = random.weighted({
      never: 15,
      monthly_or_less: 30,
      few_times_a_month: 30,
      weekly: 18,
      several_times_a_week: 7,
    });
  }
  if (random.chance(0.4)) fields.drugsAttitude = random.pick(PROFILE_FIELDS.drugsAttitude.options);
  // One to five, as people tend to: the list takes any number (#239), the demo need not.
  if (random.chance(0.7)) fields.hobbies = random.sample(HOBBIES, random.int(1, 5));
  fields.height = random.int(152, 198);
  if (random.chance(0.55)) fields.exercise = random.pick(PROFILE_FIELDS.exercise.options);
  if (random.chance(0.5)) {
    fields.pets = random
      .weighted({ none: 35, dog: 25, cat: 25, "dog,cat": 8, other: 4, dont_want: 3 })
      .split(",") as ProfileFields["pets"];
  }
  // Several fields are the rule for many (#178): one for most, two or three for some.
  if (random.chance(0.45)) {
    fields.field = random.sample(
      PROFILE_FIELDS.field.options,
      random.weighted({ "1": 70, "2": 22, "3": 8 }) === "1" ? 1 : random.int(2, 3),
    );
    if (random.chance(0.15)) fields.hideFromField = true;
  }
  // What one does now (#863): one answer for most, a student who works for some.
  if (random.chance(0.5)) {
    fields.status = random
      .weighted({
        at_work: 48,
        student: 20,
        "student,at_work": 8,
        entrepreneur: 8,
        parental_leave: 4,
        between_jobs: 6,
        retired: 6,
      })
      .split(",") as ProfileFields["status"];
  }
  if (random.chance(0.3)) fields.occupationTitle = random.pick(OCCUPATION_TITLES[language]);
  // Article 9 answers only behind the consent (ADR-019 §4), as the API would have it.
  if (consented) {
    if (random.chance(0.7)) {
      // "None of them" is an answer by itself (#239): drawn with parties, it is the answer alone.
      const drawn = random.sample(POLITICS_OPTIONS, random.int(1, 3));
      fields.politics = drawn.includes("none_of_them") ? ["none_of_them"] : drawn;
    }
    if (random.chance(0.6)) fields.religion = random.pick(PROFILE_FIELDS.religion.options);
  }
  if (random.chance(0.45)) fields.zodiac = random.pick(PROFILE_FIELDS.zodiac.options);
  return fields;
}

function drawProfile(
  random: Random,
  gender: Gender,
  language: Language,
  agreedAt: Date,
): SyntheticProfile {
  const consentedAt = random.chance(SPECIAL_CATEGORY_CONSENT_SHARE) ? agreedAt : null;
  // Three to six (#891), of the prompts the word lists have an answer to.
  const answered = Number(random.weighted({ "3": 60, "4": 20, "5": 10, "6": 10 }));
  const prompts = random
    .sample(Object.keys(PROMPT_ANSWERS) as PromptKey[], answered)
    .map((key) => ({ key, answer: random.pick(PROMPT_ANSWERS[key]?.[language] ?? []) }));
  return {
    displayName: random.pick(NAMES[gender]),
    bio: random.chance(0.65) ? random.pick(BIOS[language]) : null,
    fields: drawFields(random, language, consentedAt !== null),
    hiddenFields: ["education"],
    prompts,
    specialCategoryConsentedAt: consentedAt,
  };
}

function onboarded(random: Random, label: string, gender: Gender, epoch: Date): SyntheticPerson {
  const age = drawAge(random);
  const born = bornFor(age, random, epoch);
  const registeredAt = new Date(
    epoch.getTime() -
      REGISTERED_BEFORE_EPOCH_MS -
      random.int(0, 60) * DAY_MS -
      random.int(0, 1439) * 60_000,
  );
  const language = random.weighted(LANGUAGE_WEIGHTS);
  const seeks = random.weighted(SEEKS[gender]).split(",") as Gender[];
  const ageWindow = {
    min: Math.max(AGE_MIN, age - random.int(2, 8)),
    max: Math.min(AGE_MAX, age + random.int(2, 10)),
  };
  const agreedAt = new Date(
    registeredAt.getTime() + random.int(1, CONSENT_DELAY_MAX_MINUTES) * 60_000,
  );
  const consents: SyntheticConsent[] = POPULATION_CONSENTS.map((kind) => ({
    kind,
    localeShown: language,
    givenAt: agreedAt,
  }));
  return {
    label,
    state: "active",
    birthYear: born.year,
    birthMonth: born.month,
    registeredAt,
    home: null,
    gender,
    preferences: { seeks, ageWindow },
    consents,
    profile: random.chance(0.88) ? drawProfile(random, gender, language, agreedAt) : null,
  };
}

/**
 * How many people fill each band of the home card's bar (#507). The bar counts
 * finished profiles, and without a release of faces the population has none,
 * so these get two photos that have no picture (`PLACEHOLDER_PHOTO_PREFIX`).
 * They have not accepted the terms' latest wording, a state real people are in,
 * so the night's counter sees a finished profile, and no queue or card ever
 * sees them. Nobody is added: they are people the generator drew anyway, picked
 * by what they drew, which leaves everybody else as they were.
 */
export const BAR_PEOPLE: Readonly<Record<keyof SeeksBands, number>> = {
  seeksMen: 18,
  seeksEveryone: 12,
  seeksWomen: 20,
};

/** How many of these people fill each band: `BAR_PEOPLE`, unless the population is too small to hold them. */
export function barOf(people: readonly SyntheticPerson[]): Record<keyof SeeksBands, number> {
  const bar = { seeksMen: 0, seeksEveryone: 0, seeksWomen: 0 };
  for (const person of people) {
    const band = seeksBand(person.preferences?.seeks ?? null);
    if (band && person.fillsTheBar) bar[band] += 1;
  }
  return bar;
}

function fillTheBar(people: readonly SyntheticPerson[]): void {
  const left = { ...BAR_PEOPLE };
  for (const person of people) {
    const band = seeksBand(person.preferences?.seeks ?? null);
    if (band === null || left[band] === 0 || person.profile === null) continue;
    left[band] -= 1;
    person.fillsTheBar = true;
    for (const consent of person.consents) {
      if (consent.kind === "terms") consent.olderWording = true;
    }
  }
}

/** Of those whose area is kept, how many show its name on the card; a home starts from the town (ADR-061 §3). */
const SHOWS_AREA_SHARE = 0.2;

/**
 * A home for everybody who onboarded, drawn by the people behind each place,
 * so that the population is spread as Finland is. A stream of its own, as the
 * faces have (photos.ts), and last: nothing here moves any other draw, so the
 * people are who they are with or without a list, on any list. A key of five
 * digits is an area, the one thing the card's switch can show.
 */
function giveHomes(people: readonly SyntheticPerson[], homes: HomePlaces, seed: number): void {
  const random = createRandom((seed ^ 0x85ebca6b) >>> 0);
  for (const person of people) {
    if (person.gender === null) continue;
    const place = random.weighted(homes);
    const area = place.length === POSTAL_CODE_LENGTH;
    person.home = { place, showsArea: area && random.chance(SHOWS_AREA_SHARE) };
  }
}

/**
 * The schools of the capital area by where their students are, roughly
 * (#677). A bachelor's and an AMK degree are one level since #863, so that
 * level draws a university of applied sciences as often as a university, a
 * master's mostly a university (a YAMK for some), a doctorate a university.
 */
const UAS_WEIGHTS = {
  metropolia: 40,
  haaga_helia: 26,
  laurea: 20,
  arcada: 6,
  diak: 5,
  humak: 3,
} as const satisfies Partial<Record<GuildSchool, number>>;
const UNIVERSITY_WEIGHTS = {
  helsinki: 48,
  aalto: 34,
  hanken: 8,
  uniarts: 10,
} as const satisfies Partial<Record<GuildSchool, number>>;
/** How often each level's school is a university of applied sciences. */
const UAS_SHARE = { kandi: 0.5, maisteri: 0.15, tohtori: 0 } as const;
/**
 * Schools outside the capital area (#863): a few of the rest of Finland's
 * universities and a school abroad, so that the demo shows them. None has a
 * guild, and none is a university of applied sciences, so a doctorate still
 * never names one.
 */
const ELSEWHERE: readonly University[] = ["tuni", "utu", "oulu", "jyu", "abo", "abroad"];
const ELSEWHERE_SHARE = 0.2;
/** Of those with a higher education, how many name a school; of those, a second one, and a guild of each; docs/demo/population.md says the same in words. */
const SCHOOL_SHARE = 0.6;
const SECOND_SCHOOL_SHARE = 0.1;
const GUILD_SHARE = 0.6;
const OTHER_GUILD_SHARE = 0.15;

/**
 * A school, and for most a guild of it, for those whose education could have
 * been at one (#677). A stream of its own and after everything else, as the
 * homes have: the two fields arrived when the population existed, and nobody
 * is anybody else for them. A guild only of a school named, as the API has it.
 */
function giveSchools(people: readonly SyntheticPerson[], seed: number): void {
  const random = createRandom((seed ^ 0xc2b2ae35) >>> 0);
  for (const person of people) {
    const fields = person.profile?.fields;
    const education = fields?.education;
    if (!fields || !education || education === "peruskoulu" || education === "toinen_aste") {
      continue;
    }
    if (!random.chance(SCHOOL_SHARE)) continue;
    const uasShare = UAS_SHARE[education as keyof typeof UAS_SHARE] ?? 0;
    const school = (): University =>
      random.chance(ELSEWHERE_SHARE)
        ? random.pick(ELSEWHERE)
        : random.chance(uasShare)
          ? random.weighted(UAS_WEIGHTS)
          : random.weighted(UNIVERSITY_WEIGHTS);
    const schools = [school()];
    if (random.chance(SECOND_SCHOOL_SHARE)) {
      const second = school();
      if (second !== schools[0]) schools.push(second);
    }
    fields.university = schools as ProfileFields["university"];
    if (!random.chance(GUILD_SHARE)) continue;
    // A guild only of the ten that have them: an answer of none is no answer.
    const guilds = schools
      .filter(hasGuilds)
      .map((of) =>
        random.chance(OTHER_GUILD_SHARE) ? otherGuildOf(of) : random.pick(guildsOf(of)).id,
      );
    if (guilds.length > 0) fields.guild = guilds as ProfileFields["guild"];
  }
}

/** Of those whose education ended at upper secondary, how many name a vocational school (#958). */
const VOCATIONAL_SCHOOL_SHARE = 0.4;
/** Of those with "Something else" among their hobbies, how many say what it is. */
const OTHER_HOBBY_SHARE = 0.7;
/** The level of education starts off the card (`STARTS_OFF_CARD`), and a few put it there. */
const SHOWS_EDUCATION_SHARE = 0.2;

/**
 * What the maintainer's sheet of the onboarding added (#958): an answer on kids,
 * kids in the future and smoking for whoever had none, a vocational school, the
 * hobby in one's own words and the education on some cards. A stream of its own
 * and last, as the schools have, so nobody is anybody else for it.
 */
function giveSheetAnswers(people: readonly SyntheticPerson[], seed: number): void {
  const random = createRandom((seed ^ 0x27d4eb2f) >>> 0);
  for (const { profile, consents } of people) {
    if (!profile) continue;
    const { fields } = profile;
    fields.hasKids ??= random.weighted(HAS_KIDS);
    fields.wantsKids ??= random.pick(PROFILE_FIELDS.wantsKids.options);
    fields.smoking ??= random.weighted(SMOKING);
    if (fields.education === "toinen_aste" && random.chance(VOCATIONAL_SCHOOL_SHARE)) {
      // The list is biggest first, and a big school is the likelier one.
      const schools = schoolsFor(fields.education) ?? [];
      const school = schools[random.int(0, random.int(0, schools.length - 1))];
      if (school) fields.university = [school];
    }
    const language = consents[0]?.localeShown;
    if (language && fields.hobbies?.includes("other") && random.chance(OTHER_HOBBY_SHARE)) {
      fields.hobbyOther = random.pick(OTHER_HOBBIES[language]);
    }
    if (random.chance(SHOWS_EDUCATION_SHARE)) profile.hiddenFields = [];
  }
}

/** The same people for the same size, seed and epoch, on every machine. */
export function generatePopulation(options: PopulationOptions = {}): SyntheticPerson[] {
  const size = options.size ?? DEMO_SIZE;
  const epoch = options.epoch ?? DEMO_EPOCH;
  const seed = options.seed ?? DEMO_SEED;
  const random = createRandom(seed);
  const sizes = planSizes(size);
  const width = String(DEMO_SIZE_MAX).length;
  const people: SyntheticPerson[] = [];
  const label = () => `${DEMO_LABEL_PREFIX}${String(people.length + 1).padStart(width, "0")}`;

  const counts = apportion(sizes.onboarded, GENDER_SHARES);
  for (const gender of GENDERS) {
    for (let i = 0; i < counts[gender]; i += 1) {
      people.push(onboarded(random, label(), gender, epoch));
    }
  }
  for (let i = 0; i < sizes.neverOnboarded; i += 1) {
    const born = bornFor(drawAge(random), random, epoch);
    people.push({
      label: label(),
      state: "registered",
      birthYear: born.year,
      birthMonth: born.month,
      registeredAt: new Date(
        epoch.getTime() -
          REGISTERED_BEFORE_EPOCH_MS -
          random.int(0, 20) * DAY_MS -
          random.int(0, 1439) * 60_000,
      ),
      home: null,
      gender: null,
      preferences: null,
      consents: [],
      profile: null,
    });
  }
  fillTheBar(people);
  if (options.homes) giveHomes(people, options.homes, seed);
  giveSchools(people, seed);
  giveSheetAnswers(people, seed);
  return people;
}

/** The people who onboarded, by gender and in all. */
export type OnboardedSummary = Record<Gender, number> & { people: number };

/** The same counts as `summarise(generatePopulation({ size }))`, without drawing anybody. */
export function plannedPeople(size: number): OnboardedSummary {
  const people = planSizes(size).onboarded;
  return { ...apportion(people, GENDER_SHARES), people };
}

/** The people who onboarded, by gender. */
export function summarise(people: readonly SyntheticPerson[]): OnboardedSummary {
  const summary: OnboardedSummary = { woman: 0, man: 0, non_binary: 0, people: 0 };
  for (const person of people) {
    if (person.gender === null) continue;
    summary[person.gender] += 1;
    summary.people += 1;
  }
  return summary;
}
