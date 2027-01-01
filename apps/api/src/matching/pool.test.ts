import {
  AGE_MAX,
  AGE_MIN,
  DEAL_BREAKER_FIELDS,
  type DealBreaker,
  DealBreakerField,
  DISTANCE_FILTER_BANDS,
  dealBreakerOptions,
  GENDERS,
  NOT_TOLD,
  PROFILE_FIELD_KEYS,
  PROFILE_FIELDS,
  type ProfileFieldKey,
  type ProfileFields,
} from "@kuutti/schema";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pausedOf } from "./deal-breakers.ts";
import {
  accepts,
  bandBetween,
  type Intent,
  inEachOthersPool,
  intentsFit,
  kmBetween,
  type PoolHome,
  type PoolPerson,
  passesFiltersOf,
  relaxedBy,
} from "./pool.ts";

// features/matching/filters.feature (#94, #147, ADR-015): who is in whose pool;
// features/safety/blocks.feature (#84, ADR-030): a block, set by either;
// features/matching/filters.feature (#87, #514): the deal-breakers, both ways,
// the one on distance among them, and the soft answers, which no pool reads;
// features/matching/queue.feature: the band of two homes (ADR-061 §5).

type Gender = PoolPerson["gender"];

const EDGES = { nearby: 5, close: 15, around: 50 };
/** A home this many kilometres along one line, so that two of them are as far apart as they read. */
const homeAt = (km: number): PoolHome => ({ x: km * 1000, y: 0, edges: EDGES });

let identities = 0;
const person = (
  gender: Gender,
  age: number,
  seeks: string,
  min: number,
  max: number,
  intent: Intent = "open_to_either",
): PoolPerson => ({
  gender,
  age,
  seeks: seeks.split(",") as Gender[],
  ageWindow: { min, max },
  intent,
  home: homeAt(0),
  identityId: `identity-${++identities}`,
  blocks: new Set(),
  fields: { intent },
  dealBreakers: [],
});

describe("Two people are in each other's pool only when each passes what the other asked for", () => {
  it.each([
    [
      "woman",
      30,
      "man",
      25,
      40,
      "open_to_either",
      "man",
      35,
      "woman",
      25,
      40,
      "open_to_either",
      "in",
    ],
    [
      "woman",
      30,
      "man",
      25,
      40,
      "open_to_either",
      "man",
      35,
      "man",
      25,
      40,
      "open_to_either",
      "not in",
    ],
    [
      "woman",
      30,
      "man",
      25,
      34,
      "open_to_either",
      "man",
      35,
      "woman",
      25,
      40,
      "open_to_either",
      "not in",
    ],
    [
      "woman",
      41,
      "man",
      25,
      45,
      "open_to_either",
      "man",
      35,
      "woman",
      25,
      40,
      "open_to_either",
      "not in",
    ],
    [
      "woman",
      30,
      "woman",
      25,
      40,
      "open_to_either",
      "woman",
      28,
      "woman",
      25,
      40,
      "open_to_either",
      "in",
    ],
    [
      "non_binary",
      30,
      "man,non_binary",
      25,
      40,
      "open_to_either",
      "man",
      35,
      "non_binary",
      25,
      40,
      "open_to_either",
      "in",
    ],
    [
      "non_binary",
      30,
      "man",
      25,
      40,
      "open_to_either",
      "man",
      35,
      "woman",
      25,
      40,
      "open_to_either",
      "not in",
    ],
    [
      "woman",
      25,
      "man",
      25,
      40,
      "open_to_either",
      "man",
      40,
      "woman",
      25,
      40,
      "open_to_either",
      "in",
    ],
    ["woman", 30, "man", 25, 40, "long_term", "man", 35, "woman", 25, 40, "long_term", "in"],
    ["woman", 30, "man", 25, 40, "long_term", "man", 35, "woman", 25, 40, "casual", "not in"],
    ["woman", 30, "man", 25, 40, "long_term", "man", 35, "woman", 25, 40, "open_to_either", "in"],
    ["woman", 30, "man", 25, 40, "open_to_either", "man", 35, "woman", 25, 40, "casual", "in"],
    ["woman", 30, "man", 25, 40, "casual", "man", 35, "woman", 25, 40, "casual", "in"],
    [
      "woman",
      30,
      "man",
      25,
      40,
      "dance_partner",
      "man",
      35,
      "woman",
      25,
      40,
      "dance_partner",
      "in",
    ],
    [
      "woman",
      30,
      "man",
      25,
      40,
      "dance_partner",
      "man",
      35,
      "woman",
      25,
      40,
      "long_term",
      "not in",
    ],
    ["woman", 30, "man", 25, 40, "dance_partner", "man", 35, "woman", 25, 40, "casual", "not in"],
    [
      "woman",
      30,
      "man",
      25,
      40,
      "dance_partner",
      "man",
      35,
      "woman",
      25,
      40,
      "open_to_either",
      "not in",
    ],
  ] as const)(
    "a %s of %i who seeks %s between %i and %i, here for %s, and a %s of %i who seeks %s between %i and %i, here for %s: %s",
    (aGender, aAge, aSeeks, aMin, aMax, aIntent, bGender, bAge, bSeeks, bMin, bMax, bIntent, expected) => {
      const a = person(aGender, aAge, aSeeks, aMin, aMax, aIntent);
      const b = person(bGender, bAge, bSeeks, bMin, bMax, bIntent);
      expect(inEachOthersPool(a, b)).toBe(expected === "in");
      expect(inEachOthersPool(b, a)).toBe(expected === "in");
    },
  );
});

describe("The sheet's examples of who is shown to whom, by gender and seek", () => {
  // The "3. Examples" table of the field sheet's gender model (#147, TD-14):
  // A appears in B's queue exactly when A's gender is among B's seeks and the other way round.
  // Each example again with two dance partners, whom the same rule holds to (#175).
  it.each([
    ["man", "man", "man", "man", "open_to_either", "yes"],
    ["man", "man", "man", "man", "dance_partner", "yes"],
    ["woman", "woman,man", "man", "woman", "open_to_either", "yes"],
    ["woman", "woman,man", "man", "woman", "dance_partner", "yes"],
    ["woman", "non_binary", "non_binary", "woman", "open_to_either", "yes"],
    ["woman", "non_binary", "non_binary", "woman", "dance_partner", "yes"],
    ["woman", "non_binary", "non_binary", "man", "open_to_either", "no"],
    ["woman", "non_binary", "non_binary", "man", "dance_partner", "no"],
    ["non_binary", "woman", "woman", "man", "open_to_either", "no"],
    ["non_binary", "woman", "woman", "man", "dance_partner", "no"],
    ["man", "woman", "woman", "woman,man,non_binary", "open_to_either", "yes"],
    ["man", "woman", "woman", "woman,man,non_binary", "dance_partner", "yes"],
    ["non_binary", "woman,man,non_binary", "man", "woman", "open_to_either", "no"],
    ["non_binary", "woman,man,non_binary", "man", "woman", "dance_partner", "no"],
  ] as const)(
    "a %s seeking %s and a %s seeking %s, both here for %s: shown to each other, %s",
    (aGender, aSeeks, bGender, bSeeks, intent, shown) => {
      const a = person(aGender, 30, aSeeks, 18, 99, intent);
      const b = person(bGender, 30, bSeeks, 18, 99, intent);
      expect(inEachOthersPool(a, b)).toBe(shown === "yes");
      expect(inEachOthersPool(b, a)).toBe(shown === "yes");
    },
  );
});

/** What orders people (soft.test.ts holds the registry to these). */
const SOFT_FIELDS: readonly ProfileFieldKey[] = ["education", "drinking", "drugsAttitude"];

const { min: HEIGHT_MIN, max: HEIGHT_MAX, relations: HEIGHT_RELATIONS } = PROFILE_FIELDS.height;
const heightArb = fc.integer({ min: HEIGHT_MIN, max: HEIGHT_MAX });

/** A few of these, at least one. */
const someOf = (options: readonly string[]) =>
  fc.subarray([...options], { minLength: 1, maxLength: Math.min(3, options.length) });

/**
 * An answer as the registry takes it, "Prefer not to say" and "Something else" among them: one
 * option, for a list one or more of them or one that stands alone, a number in its range.
 */
const answerArb = (key: ProfileFieldKey): fc.Arbitrary<unknown> => {
  const spec = PROFILE_FIELDS[key];
  if (spec.kind === "number") return fc.integer({ min: spec.min, max: spec.max });
  if (spec.kind === "single") return fc.constantFrom(...spec.options);
  if (spec.kind !== "multi") throw new Error(`no answers to draw for ${key}`);
  const together = someOf(spec.options.filter((option) => !spec.alone.includes(option)));
  return spec.alone.length === 0
    ? together
    : fc.oneof({ weight: 3, arbitrary: together }, fc.constantFrom(...spec.alone.map((o) => [o])));
};
/** Any of the given fields answered or left open: an open one is a missing key, as the registry reads it. */
const answersArb = (keys: readonly ProfileFieldKey[]) =>
  fc.record(Object.fromEntries(keys.map((key) => [key, answerArb(key)])), { requiredKeys: [] });
/** What a filter on distance accepts: the bands up to one (ADR-061 §7). */
const bandsArb = fc
  .integer({ min: 1, max: DISTANCE_FILTER_BANDS.length })
  .map((n): string[] => DISTANCE_FILTER_BANDS.slice(0, n));
const acceptArb = (field: DealBreakerField): fc.Arbitrary<string[]> => {
  if (field === "distance") return bandsArb;
  // A number's deal-breaker is one relation (#508), a list's as many options as one accepts.
  return field === "height"
    ? fc.constantFrom(...HEIGHT_RELATIONS).map((r) => [r])
    : someOf(dealBreakerOptions(field));
};
const dealBreakerArb: fc.Arbitrary<DealBreaker> = fc
  .constantFrom(...DealBreakerField.options)
  .chain((field) =>
    fc.record({
      field: fc.constant(field),
      accept: acceptArb(field),
      includeUnknown: field === "distance" ? fc.constant(true) : fc.boolean(),
    }),
  );

/** What a deal-breaker asks of the other person: their answer, or the band of the two homes. */
const askedOf = (dealBreaker: DealBreaker, holder: PoolPerson, other: PoolPerson) =>
  dealBreaker.field === "distance"
    ? bandBetween(holder.home, other.home)
    : other.fields[dealBreaker.field];
const ownOf = (dealBreaker: DealBreaker, holder: PoolPerson) =>
  dealBreaker.field === "distance" ? undefined : holder.fields[dealBreaker.field];
const lets = (dealBreaker: DealBreaker, holder: PoolPerson, other: PoolPerson) =>
  accepts(dealBreaker, askedOf(dealBreaker, holder, other), ownOf(dealBreaker, holder));

const genderArb = fc.constantFrom(...GENDERS);
const intentArb = fc.constantFrom(...PROFILE_FIELDS.intent.options);
// A few identities, so that two people drawn at random often have blocked each other, or one the other.
const identityArb = fc.constantFrom("identity-a", "identity-b", "identity-c", "identity-d");
// Within 85 km of each other, so that two people drawn at random fall into every band.
const homeArb: fc.Arbitrary<PoolHome> = fc.record({
  x: fc.integer({ min: 0, max: 60_000 }),
  y: fc.integer({ min: 0, max: 60_000 }),
  edges: fc.constant(EDGES),
});
const personArb: fc.Arbitrary<PoolPerson> = fc
  .record({
    gender: genderArb,
    age: fc.integer({ min: AGE_MIN, max: AGE_MAX }),
    seeks: fc.uniqueArray(genderArb, { minLength: 1, maxLength: GENDERS.length }),
    a: fc.integer({ min: AGE_MIN, max: AGE_MAX }),
    b: fc.integer({ min: AGE_MIN, max: AGE_MAX }),
    intent: intentArb,
    home: homeArb,
    identityId: identityArb,
    blocks: fc.uniqueArray(identityArb, { maxLength: 3 }),
    answers: answersArb([...DEAL_BREAKER_FIELDS, ...SOFT_FIELDS]),
    // Up to two, each on a field of its own (#149), which leaves pairs in each other's pool to
    // ask the rules of; paused when the field is open. The number is the config's (#508).
    dealBreakers: fc.uniqueArray(dealBreakerArb, { maxLength: 2, selector: (d) => d.field }),
  })
  .map(({ gender, age, seeks, a, b, intent, home, identityId, blocks, answers, dealBreakers }) => ({
    gender,
    age,
    seeks,
    ageWindow: { min: Math.min(a, b), max: Math.max(a, b) },
    intent,
    home,
    identityId,
    blocks: new Set(blocks),
    fields: { ...answers, intent } as ProfileFields,
    dealBreakers,
  }));

/**
 * Two people every filter but the deal-breakers lets through, both ways:
 * each one's gender among the other's seeks, any age, the same intent, no
 * block. Two people drawn apart are rarely in each other's pool, and a rule
 * about who stays in it says little about people who are out anyway.
 */
const pairArb: fc.Arbitrary<readonly [PoolPerson, PoolPerson]> = fc
  .tuple(personArb, personArb)
  .map(([a, b]) => {
    const anyAge = { min: AGE_MIN, max: AGE_MAX };
    const gender = a.seeks[0] ?? a.gender;
    const seeks = b.seeks.includes(a.gender) ? b.seeks : [...b.seeks, a.gender];
    return [
      { ...a, ageWindow: anyAge, blocks: new Set<string>(), identityId: "identity-a" },
      {
        ...b,
        gender,
        seeks,
        ageWindow: anyAge,
        intent: a.intent,
        fields: { ...b.fields, intent: a.intent },
        blocks: new Set<string>(),
        identityId: "identity-b",
      },
    ] as const;
  });

/** Two people drawn apart, or two whom everything but their deal-breakers lets meet. */
const twoArb = fc.oneof(pairArb, fc.tuple(personArb, personArb));

/** The person with their soft answers replaced, every other answer kept. */
const withSoft = (person: PoolPerson, soft: Record<string, unknown>): PoolPerson => {
  const rest = Object.fromEntries(
    Object.entries(person.fields).filter(([key]) => !SOFT_FIELDS.includes(key as ProfileFieldKey)),
  );
  return { ...person, fields: { ...rest, ...soft } as ProfileFields };
};

describe("the pool, for any two people", () => {
  it("is the same asked from either side", async () => {
    await fc.assert(
      fc.property(twoArb, ([a, b]) => {
        expect(inEachOthersPool(a, b)).toBe(inEachOthersPool(b, a));
      }),
    );
  });

  it("is the same with Prefer not to say as with no answer, on either side and in every filter (#958)", async () => {
    // Every field that offers it, so that a new one is held to this too.
    const fields = PROFILE_FIELD_KEYS.filter((key) => {
      const spec = PROFILE_FIELDS[key];
      return spec.kind === "single" && (spec.options as readonly string[]).includes(NOT_TOLD);
    });
    expect(fields).toEqual(["hasKids", "smoking"]);
    await fc.assert(
      fc.property(
        pairArb,
        fc.constantFrom(...fields),
        fc.boolean(),
        fc.boolean(),
        ([a, b], field, accepting, mine) => {
          const holder: PoolPerson = {
            ...a,
            dealBreakers: [
              ...a.dealBreakers.filter((d) => d.field !== field),
              { field, accept: ["no", "never"], includeUnknown: accepting },
            ] as DealBreaker[],
          };
          const answering = (person: PoolPerson, answer: unknown) => ({
            ...person,
            fields: { ...person.fields, [field]: answer } as ProfileFields,
          });
          const open = (person: PoolPerson) => {
            const { [field]: _gone, ...fields } = person.fields;
            return { ...person, fields: fields as ProfileFields };
          };
          const [told, left] = mine
            ? [inEachOthersPool(answering(holder, NOT_TOLD), b), inEachOthersPool(open(holder), b)]
            : [inEachOthersPool(holder, answering(b, NOT_TOLD)), inEachOthersPool(holder, open(b))];
          expect(told).toBe(left);
        },
      ),
    );
  });

  it("The words for one's gender change nobody's pool", async () => {
    const words = fc.option(answerArb("identityLabel"), { nil: undefined });
    const saying = (person: PoolPerson, identityLabel: unknown): PoolPerson => {
      const { identityLabel: _was, ...fields } = person.fields;
      return {
        ...person,
        fields: (identityLabel === undefined
          ? fields
          : { ...fields, identityLabel }) as ProfileFields,
      };
    };
    await fc.assert(
      fc.property(twoArb, words, words, ([a, b], ofA, ofB) => {
        expect(inEachOthersPool(saying(a, ofA), saying(b, ofB))).toBe(inEachOthersPool(a, b));
      }),
    );
    // Nor do they let anybody in: whom one seeks is asked of the gender alone.
    const seeker = person("man", 30, "woman", 18, 99, "casual");
    const other = person("non_binary", 30, "woman,man,non_binary", 18, 99, "casual");
    for (const said of [["transfeminine"], ["non_binary"], undefined]) {
      expect(inEachOthersPool(seeker, saying(other, said))).toBe(false);
      expect(inEachOthersPool(saying(other, said), seeker)).toBe(false);
      expect(inEachOthersPool({ ...seeker, seeks: ["non_binary"] }, saying(other, said))).toBe(
        true,
      );
    }
  });

  it("lets through a filter on vaping exactly those who do not vape, for any other nicotine (#958)", async () => {
    await fc.assert(
      fc.property(answerArb("nicotine"), fc.boolean(), (nicotine, includeUnknown) => {
        const holder: PoolPerson = {
          ...person("woman", 30, "woman", 25, 40),
          fields: { nicotine: ["vaping"] },
          dealBreakers: [{ field: "nicotine", accept: ["not_vaping"], includeUnknown }],
        };
        const other: PoolPerson = {
          ...person("woman", 30, "woman", 25, 40),
          fields: { nicotine } as ProfileFields,
        };
        const expected = !(nicotine as string[]).includes("vaping");
        expect(inEachOthersPool(holder, other)).toBe(expected);
        expect(inEachOthersPool(other, holder)).toBe(expected);
      }),
    );
  });

  it("holds both people's filters on the views on drug use, whoever of the two comes first (the maintainer, 01/01/2027)", () => {
    const views = [undefined, ...PROFILE_FIELDS.drugsAttitude.options] as const;
    type View = (typeof views)[number];
    type Filter = { accept: string[]; includeUnknown: boolean } | undefined;
    const filters: Filter[] = [undefined];
    for (const accept of [
      ["not_ok"],
      ["not_for_me"],
      ["fine_with_it"],
      ["not_ok", "not_for_me"],
      ["not_ok", "fine_with_it"],
      ["not_for_me", "fine_with_it"],
      ["not_ok", "not_for_me", "fine_with_it"],
    ]) {
      filters.push({ accept, includeUnknown: true }, { accept, includeUnknown: false });
    }
    const holding = (view: View, filter: Filter): PoolPerson => ({
      ...person("woman", 30, "woman", 25, 40),
      fields: { intent: "open_to_either", ...(view && { drugsAttitude: view }) },
      dealBreakers: filter ? [{ field: "drugsAttitude", ...filter }] : [],
    });
    /** The rule in words: no filter, or one that waits for its holder's own view, asks nothing. */
    const passes = (own: View, filter: Filter, theirs: View) =>
      !filter || !own || (theirs ? filter.accept.includes(theirs) : filter.includeUnknown);
    for (const mine of views) {
      for (const theirs of views) {
        for (const a of filters) {
          for (const b of filters) {
            const expected = passes(mine, a, theirs) && passes(theirs, b, mine);
            const [one, other] = [holding(mine, a), holding(theirs, b)];
            const said = JSON.stringify({ mine, a, theirs, b });
            expect(inEachOthersPool(one, other), said).toBe(expected);
            expect(inEachOthersPool(other, one), said).toBe(expected);
          }
        }
      }
    }
  });

  it("never holds somebody a hard filter excludes, in either direction (rule 7)", async () => {
    await fc.assert(
      fc.property(personArb, personArb, (a, b) => {
        if (!inEachOthersPool(a, b)) return;
        for (const [viewer, candidate] of [
          [a, b],
          [b, a],
        ] as const) {
          expect(viewer.seeks).toContain(candidate.gender);
          expect(candidate.age).toBeGreaterThanOrEqual(viewer.ageWindow.min);
          expect(candidate.age).toBeLessThanOrEqual(viewer.ageWindow.max);
        }
        // Intent fits both ways: two answers that differ are "open to either" beside
        // long-term or casual (#147), never beside a dance partner (#175).
        expect(intentsFit(a.intent, b.intent)).toBe(true);
        // Nobody has blocked the other (#84).
        expect(a.blocks.has(b.identityId)).toBe(false);
        expect(b.blocks.has(a.identityId)).toBe(false);
        // Every deal-breaker of either that is not paused accepts the other's answer (#87).
        for (const [holder, other] of [
          [a, b],
          [b, a],
        ] as const) {
          for (const dealBreaker of holder.dealBreakers) {
            if (pausedOf(dealBreaker.field, holder.fields)) continue;
            expect(lets(dealBreaker, holder, other)).toBe(true);
          }
        }
        if (a.intent !== b.intent) {
          expect([a.intent, b.intent]).toContain("open_to_either");
          expect([a.intent, b.intent]).not.toContain("dance_partner");
        }
      }),
    );
  });

  it("lets a dance partner meet a dance partner and nobody else, asked from either side (#175)", async () => {
    await fc.assert(
      fc.property(personArb, personArb, (a, b) => {
        const dancer = { ...a, intent: "dance_partner" as const };
        expect(inEachOthersPool(dancer, b)).toBe(inEachOthersPool(b, dancer));
        if (b.intent !== "dance_partner") expect(inEachOthersPool(dancer, b)).toBe(false);
        expect(intentsFit("dance_partner", b.intent)).toBe(b.intent === "dance_partner");
        expect(intentsFit(b.intent, "dance_partner")).toBe(b.intent === "dance_partner");
      }),
    );
  });

  it("leaves out two people a block stands between, whoever set it, asked from either side (#84)", async () => {
    await fc.assert(
      fc.property(personArb, personArb, (a, b) => {
        if (a.blocks.has(b.identityId) || b.blocks.has(a.identityId)) {
          expect(inEachOthersPool(a, b)).toBe(false);
          expect(inEachOthersPool(b, a)).toBe(false);
        }
      }),
    );
  });

  it("leaves out two people a deal-breaker of either excludes, asked from either side (#87)", async () => {
    await fc.assert(
      fc.property(personArb, personArb, (a, b) => {
        const excludes = (holder: PoolPerson, other: PoolPerson) =>
          holder.dealBreakers.some(
            (d) => !pausedOf(d.field, holder.fields) && !lets(d, holder, other),
          );
        if (excludes(a, b) || excludes(b, a)) {
          expect(inEachOthersPool(a, b)).toBe(false);
          expect(inEachOthersPool(b, a)).toBe(false);
        }
      }),
    );
  });

  it("is the same with a paused deal-breaker as without it (#87)", async () => {
    await fc.assert(
      fc.property(twoArb, ([a, b]) => {
        const live = a.dealBreakers.filter((d) => !pausedOf(d.field, a.fields));
        expect(inEachOthersPool({ ...a, dealBreakers: live }, b)).toBe(inEachOthersPool(a, b));
        expect(inEachOthersPool(b, { ...a, dealBreakers: live })).toBe(inEachOthersPool(b, a));
      }),
    );
  });

  it("Soft preferences never take anybody out of a pool, nor bring anybody into one", async () => {
    // The views on drug use are soft and take a deal-breaker besides, which is no soft
    // preference (the maintainer, 01/01/2027): nobody here has one.
    const unasked = (p: PoolPerson): PoolPerson => ({
      ...p,
      dealBreakers: p.dealBreakers.filter((d) => d.field !== "drugsAttitude"),
    });
    await fc.assert(
      fc.property(
        twoArb.map(([a, b]) => [unasked(a), unasked(b)] as const),
        answersArb(SOFT_FIELDS),
        answersArb(SOFT_FIELDS),
        ([a, b], softA, softB) => {
          const changed = inEachOthersPool(withSoft(a, softA), withSoft(b, softB));
          expect(changed).toBe(inEachOthersPool(a, b));
          expect(inEachOthersPool(withSoft(b, softB), withSoft(a, softA))).toBe(changed);
        },
      ),
    );
    // Two in each other's pool stay in it, as far apart as the soft answers go;
    // two out of it stay out, the same in every soft answer.
    const far = (p: PoolPerson, answers: Record<string, string>) => withSoft(p, answers);
    const [a, b] = [person("woman", 30, "woman", 25, 40), person("woman", 30, "woman", 25, 40)];
    const lowest = { education: "peruskoulu", drinking: "never", drugsAttitude: "not_ok" };
    const highest = {
      education: "tohtori",
      drinking: "several_times_a_week",
      drugsAttitude: "fine_with_it",
    };
    expect(inEachOthersPool(far(a, lowest), far(b, highest))).toBe(true);
    expect(inEachOthersPool(far(b, highest), far(a, lowest))).toBe(true);
    const out = person("man", 30, "woman", 25, 40);
    expect(inEachOthersPool(far(a, lowest), far(out, lowest))).toBe(false);
    expect(inEachOthersPool(far(out, lowest), far(a, lowest))).toBe(false);
  });

  it("holds everybody who passes both ways: nobody is left out for anything else", async () => {
    await fc.assert(
      fc.property(personArb, personArb, (a, b) => {
        expect(inEachOthersPool(a, b)).toBe(passesFiltersOf(a, b) && passesFiltersOf(b, a));
      }),
    );
  });
});

describe("the band of two homes (ADR-061 §5)", () => {
  describe("Two homes are in the band of the straight line between their kept places", () => {
    it.each([
      [0, "nearby"],
      [4.99, "nearby"],
      [5, "close"],
      [14.99, "close"],
      [15, "around"],
      [49.99, "around"],
      [50, "far"],
      [900, "far"],
    ] as const)("%s km apart: %s", (km, band) => {
      expect(bandBetween(homeAt(0), homeAt(km))).toBe(band);
      expect(bandBetween(homeAt(km), homeAt(0))).toBe(band);
    });
  });

  it("is the straight line, in kilometres, in any direction", () => {
    const here = { x: 100_000, y: 200_000, edges: EDGES };
    expect(kmBetween(here, { ...here, x: 103_000, y: 204_000 })).toBe(5);
    expect(kmBetween(here, here)).toBe(0);
  });

  it("is the same asked from either side, for any two homes", async () => {
    await fc.assert(
      fc.property(homeArb, homeArb, (a, b) => {
        expect(kmBetween(a, b)).toBe(kmBetween(b, a));
        expect(bandBetween(a, b)).toBe(bandBetween(b, a));
      }),
      { seed: 514 },
    );
  });
});

describe("blocks", () => {
  it("A block takes two people out of each other's pool, whoever set it", () => {
    const fits = () =>
      [person("woman", 30, "man", 25, 40), person("man", 35, "woman", 25, 40)] as const;
    const [a, b] = fits();
    expect(inEachOthersPool(a, b)).toBe(true);
    // A blocks B: out of each other's pool, asked from either side.
    const [c, d] = fits();
    const blocker = { ...c, blocks: new Set([d.identityId]) };
    expect(inEachOthersPool(blocker, d)).toBe(false);
    expect(inEachOthersPool(d, blocker)).toBe(false);
    // The other way round, and both, read the same.
    const [e, f] = fits();
    const blocked = { ...f, blocks: new Set([e.identityId]) };
    expect(inEachOthersPool(e, blocked)).toBe(false);
    expect(inEachOthersPool(blocked, e)).toBe(false);
    expect(inEachOthersPool({ ...e, blocks: new Set([f.identityId]) }, blocked)).toBe(false);
    // A block of somebody else leaves the two as they were.
    const [g, h] = fits();
    expect(inEachOthersPool({ ...g, blocks: new Set(["identity-elsewhere"]) }, h)).toBe(true);
  });
});

// features/matching/filters.feature (#87, #149): the deal-breakers in the pool.
describe("deal-breakers", () => {
  /** Two people in each other's pool by everything else: women of thirty who seek women. */
  const pair = () => [person("woman", 30, "woman", 25, 40), person("woman", 30, "woman", 25, 40)];
  /** The holder's own answer on each field, which keeps the deal-breaker from pausing. */
  const OWN: Partial<Record<DealBreaker["field"], unknown>> = {
    smoking: "never",
    languages: ["fi"],
    hasKids: "no",
    monogamy: "monogamous",
    religion: "agnostic",
    politics: ["vihr"],
    drugsAttitude: "not_ok",
    height: 170,
  };
  const answered = (field: ProfileFieldKey, answer: string) => {
    if (answer === "nothing") return {};
    return { [field]: PROFILE_FIELDS[field].kind === "multi" ? answer.split(",") : answer };
  };
  /** The two in each other's pool or not, as both of them read it. */
  const expectPool = (holder: PoolPerson, other: PoolPerson, expected: boolean) => {
    expect(inEachOthersPool(holder, other)).toBe(expected);
    expect(inEachOthersPool(other, holder)).toBe(expected);
  };

  describe("A deal-breaker lets through only the answers its holder accepts, asked from either side", () => {
    it.each([
      ["smoking", "never", "without", "never", "in"],
      ["smoking", "never", "without", "regularly", "not in"],
      ["smoking", "never,quitting", "without", "quitting", "in"],
      ["smoking", "never", "without", "nothing", "not in"],
      ["smoking", "never", "with", "nothing", "in"],
      ["languages", "fi", "without", "sv,fi", "in"],
      ["languages", "fi,sv", "without", "en", "not in"],
      ["languages", "fi", "with", "nothing", "in"],
      ["hasKids", "no", "without", "yes_not_with_me", "not in"],
      ["monogamy", "monogamous", "without", "monogamous", "in"],
      ["monogamy", "monogamous", "without", "open", "not in"],
      ["monogamy", "open,polyamorous", "without", "polyamorous", "in"],
      ["monogamy", "open,polyamorous", "without", "figuring_out", "not in"],
      ["monogamy", "figuring_out", "with", "nothing", "in"],
      ["religion", "atheist,agnostic", "without", "agnostic", "in"],
      ["religion", "atheist", "without", "lutheran", "not in"],
      ["religion", "atheist", "without", "nothing", "not in"],
      ["religion", "atheist", "with", "nothing", "in"],
      ["politics", "vihr,vas", "without", "sdp,vas", "in"],
      ["politics", "vihr,vas", "without", "sdp", "not in"],
      ["politics", "vihr", "with", "none_of_them", "not in"],
      ["politics", "none_of_them", "without", "none_of_them", "in"],
      ["politics", "vihr", "without", "nothing", "not in"],
      ["politics", "vihr", "with", "nothing", "in"],
      ["drugsAttitude", "not_ok,not_for_me", "without", "not_for_me", "in"],
      ["drugsAttitude", "not_ok,not_for_me", "with", "fine_with_it", "not in"],
      ["drugsAttitude", "not_ok", "without", "nothing", "not in"],
      ["drugsAttitude", "not_ok", "with", "nothing", "in"],
    ] as const)(
      "a deal-breaker on %s accepting %s, %s people who did not answer, and the other answered %s: %s",
      (field, accept, unknown, answer, expected) => {
        const [first, second] = pair();
        if (!first || !second) throw new Error("no pair");
        const holder: PoolPerson = {
          ...first,
          fields: { ...first.fields, [field]: OWN[field] },
          dealBreakers: [{ field, accept: accept.split(","), includeUnknown: unknown === "with" }],
        };
        const other: PoolPerson = {
          ...second,
          fields: { ...second.fields, ...answered(field, answer) },
        };
        // The holder first and second: the same answer from either side.
        expectPool(holder, other, expected === "in");
      },
    );
  });

  describe("Prefer not to say counts as no answer under a deal-breaker", () => {
    it.each([
      ["hasKids", "no", "without", "not in"],
      ["hasKids", "no", "with", "in"],
      ["smoking", "never", "without", "not in"],
      ["smoking", "never", "with", "in"],
    ] as const)(
      "a deal-breaker on %s accepting %s, %s people who did not answer: %s",
      (field, accept, unknown, expected) => {
        const [first, second] = pair();
        if (!first || !second) throw new Error("no pair");
        const holder: PoolPerson = {
          ...first,
          fields: { ...first.fields, [field]: OWN[field] },
          dealBreakers: [{ field, accept: [accept], includeUnknown: unknown === "with" }],
        };
        const silent: PoolPerson = {
          ...second,
          fields: { ...second.fields, [field]: NOT_TOLD },
        };
        expectPool(holder, silent, expected === "in");
        expectPool(holder, second, expected === "in");
      },
    );
  });

  it("Preferring not to say pauses one's own deal-breaker", () => {
    const [first, second] = pair();
    if (!first || !second) throw new Error("no pair");
    const holder: PoolPerson = {
      ...first,
      fields: { ...first.fields, hasKids: "no" },
      dealBreakers: [{ field: "hasKids", accept: ["no"], includeUnknown: false }],
    };
    const parent: PoolPerson = { ...second, fields: { ...second.fields, hasKids: "yes_with_me" } };
    expectPool(holder, parent, false);
    const silent: PoolPerson = { ...holder, fields: { ...holder.fields, hasKids: NOT_TOLD } };
    expectPool(silent, parent, true);
    // Whatever they answer, it is asked again.
    const again: PoolPerson = { ...holder, fields: { ...holder.fields, hasKids: "yes_with_me" } };
    expectPool(again, parent, false);
  });

  describe("A deal-breaker on vaping leaves out whoever vapes, whatever else they use", () => {
    it.each([
      ["with", "vaping", "not in"],
      ["with", "vaping,snus", "not in"],
      ["with", "vaping,snus,pouches", "not in"],
      ["without", "snus", "in"],
      ["without", "snus,pouches", "in"],
      ["without", "none", "in"],
      ["without", "nothing", "not in"],
      ["with", "nothing", "in"],
    ] as const)(
      "%s people who did not answer, and other nicotine %s: %s",
      (unknown, answer, expected) => {
        const [first, second] = pair();
        if (!first || !second) throw new Error("no pair");
        const dealBreakers: DealBreaker[] = [
          { field: "nicotine", accept: ["not_vaping"], includeUnknown: unknown === "with" },
        ];
        // Whichever of the two holds it; the holder's own vaping is an answer, and asks nothing of them.
        for (const [one, two] of [
          [first, second],
          [second, first],
        ] as const) {
          const holder: PoolPerson = {
            ...one,
            fields: { ...one.fields, nicotine: ["vaping"] },
            dealBreakers,
          };
          const other: PoolPerson = {
            ...two,
            fields: { ...two.fields, ...answered("nicotine", answer) },
          };
          expectPool(holder, other, expected === "in");
        }
      },
    );
  });

  describe("A height deal-breaker compares the other person's height with the holder's own, asked from either side", () => {
    it.each([
      ["taller", "without", 171, "in"],
      ["taller", "without", 170, "not in"],
      ["taller", "without", 169, "not in"],
      ["at_least_mine", "without", 171, "in"],
      ["at_least_mine", "without", 170, "in"],
      ["at_least_mine", "without", 169, "not in"],
      ["at_most_mine", "without", 171, "not in"],
      ["at_most_mine", "without", 170, "in"],
      ["at_most_mine", "without", 169, "in"],
      ["shorter", "without", 169, "in"],
      ["shorter", "without", 170, "not in"],
      ["shorter", "without", 171, "not in"],
      ["taller", "without", "nothing", "not in"],
      ["taller", "with", "nothing", "in"],
      ["shorter", "with", 171, "not in"],
    ] as const)(
      "a holder of 170 cm accepting %s, %s people who did not answer, and the other's height %s: %s",
      (relation, unknown, theirs, expected) => {
        const [first, second] = pair();
        if (!first || !second) throw new Error("no pair");
        const holder: PoolPerson = {
          ...first,
          fields: { ...first.fields, height: 170 },
          dealBreakers: [
            { field: "height", accept: [relation], includeUnknown: unknown === "with" },
          ],
        };
        const other: PoolPerson = {
          ...second,
          fields: theirs === "nothing" ? second.fields : { ...second.fields, height: theirs },
        };
        // The holder first and second: the same answer from either side.
        expect(inEachOthersPool(holder, other)).toBe(expected === "in");
        expect(inEachOthersPool(other, holder)).toBe(expected === "in");
      },
    );
  });

  const asking = (base: PoolPerson, height: number, relation: string): PoolPerson => ({
    ...base,
    fields: { ...base.fields, height },
    dealBreakers: [{ field: "height", accept: [relation], includeUnknown: false }],
  });

  it("Two height deal-breakers are each asked from their holder's own height", async () => {
    const [first, second] = pair();
    if (!first || !second) throw new Error("no pair");
    const shorter = asking(first, 165, "taller");
    const taller = asking(second, 180, "shorter");
    expect(inEachOthersPool(shorter, taller)).toBe(true);
    expect(inEachOthersPool(taller, shorter)).toBe(true);
    // Whatever the heights, one of two who both ask for somebody taller is refused.
    await fc.assert(
      fc.property(heightArb, heightArb, (a, b) => {
        expect(inEachOthersPool(asking(first, a, "taller"), asking(second, b, "taller"))).toBe(
          false,
        );
      }),
    );
  });

  it("A height deal-breaker waits for its holder's own height", () => {
    const [first, second] = pair();
    if (!first || !second) throw new Error("no pair");
    const holder = asking(first, 170, "taller");
    const other: PoolPerson = { ...second, fields: { ...second.fields, height: 165 } };
    expect(inEachOthersPool(holder, other)).toBe(false);
    // The holder takes their own height back: there is nothing to compare with, and the filter waits.
    const paused: PoolPerson = { ...holder, fields: { intent: holder.intent } };
    expect(inEachOthersPool(paused, other)).toBe(true);
    expect(inEachOthersPool(other, paused)).toBe(true);
    // Answering again takes it up again.
    const again: PoolPerson = { ...paused, fields: { ...paused.fields, height: 170 } };
    expect(inEachOthersPool(again, other)).toBe(false);
    expect(inEachOthersPool(other, again)).toBe(false);
  });

  it("reads the four relations of any two heights as one comparison (#508, #861)", async () => {
    const relation = (accept: string) => ({
      field: "height" as const,
      accept: [accept],
      includeUnknown: false,
    });
    const taller = relation("taller");
    const mine = relation("at_least_mine");
    const mineOrLess = relation("at_most_mine");
    const shorter = relation("shorter");
    await fc.assert(
      fc.property(heightArb, heightArb, (theirs, own) => {
        // Taller seen from one side is shorter seen from the other.
        expect(accepts(taller, theirs, own)).toBe(accepts(shorter, own, theirs));
        // My height or taller is everything shorter than me is not.
        expect(accepts(mine, theirs, own)).toBe(!accepts(shorter, theirs, own));
        // And it is taller, or the very same number.
        expect(accepts(mine, theirs, own)).toBe(accepts(taller, theirs, own) || theirs === own);
        // My height or shorter mirrors it: seen from the other side, it is my height or taller.
        expect(accepts(mineOrLess, theirs, own)).toBe(accepts(mine, own, theirs));
        expect(accepts(mineOrLess, theirs, own)).toBe(!accepts(taller, theirs, own));
      }),
    );
  });

  it("refuses a height against a relation that left the registry, and a holder with no number (#508)", () => {
    const retired = { field: "height" as const, accept: ["much_taller"], includeUnknown: true };
    expect(accepts(retired, 180, 170)).toBe(false);
    // A pause keeps this from the pool (`passesFiltersOf`); asked anyway, it refuses.
    const taller = { field: "height" as const, accept: ["taller"], includeUnknown: true };
    expect(accepts(taller, 180, undefined)).toBe(false);
  });

  it("The deal-breakers of both people are asked, each against the other's answers", () => {
    const [first, second] = pair();
    if (!first || !second) throw new Error("no pair");
    const a: PoolPerson = {
      ...first,
      fields: { ...first.fields, smoking: "never", hasKids: "no" },
      dealBreakers: [{ field: "smoking", accept: ["never"], includeUnknown: false }],
    };
    const b: PoolPerson = {
      ...second,
      fields: { ...second.fields, smoking: "never", hasKids: "no" },
      dealBreakers: [{ field: "hasKids", accept: ["no"], includeUnknown: false }],
    };
    expect(inEachOthersPool(a, b)).toBe(true);
    // B now smokes, which A's deal-breaker does not accept.
    const bSmokes = { ...b, fields: { ...b.fields, smoking: "regularly" as const } };
    expect(inEachOthersPool(a, bSmokes)).toBe(false);
    expect(inEachOthersPool(bSmokes, a)).toBe(false);
    // A now has children, which B's deal-breaker does not accept.
    const aHasKids = { ...a, fields: { ...a.fields, hasKids: "yes_with_me" as const } };
    expect(inEachOthersPool(aHasKids, b)).toBe(false);
    expect(inEachOthersPool(b, aHasKids)).toBe(false);
  });

  it("A paused deal-breaker filters nothing", () => {
    const [first, second] = pair();
    if (!first || !second) throw new Error("no pair");
    const smoker: PoolPerson = { ...second, fields: { ...second.fields, smoking: "regularly" } };
    const dealBreakers = [{ field: "smoking" as const, accept: ["never"], includeUnknown: false }];
    const holder: PoolPerson = {
      ...first,
      fields: { ...first.fields, smoking: "never" },
      dealBreakers,
    };
    expect(inEachOthersPool(holder, smoker)).toBe(false);
    // The holder takes their own smoking answer back: the filter waits.
    const paused: PoolPerson = { ...holder, fields: { intent: holder.intent } };
    expect(inEachOthersPool(paused, smoker)).toBe(true);
    expect(inEachOthersPool(smoker, paused)).toBe(true);
    // Answering again, whatever the answer, takes it up again.
    const again: PoolPerson = { ...paused, fields: { ...paused.fields, smoking: "sometimes" } };
    expect(inEachOthersPool(again, smoker)).toBe(false);
    expect(inEachOthersPool(smoker, again)).toBe(false);
  });
});

// features/matching/filters.feature (#514, ADR-061 §7): the deal-breaker on distance, the seventh.
describe("a deal-breaker on distance", () => {
  const onDistance = (accept: readonly string[]): DealBreaker => ({
    field: "distance",
    accept: [...accept],
    includeUnknown: true,
  });
  /** Two women of thirty who seek women, in each other's pool by everything else, `km` apart. */
  const apart = (km: number) =>
    [
      { ...person("woman", 30, "woman", 25, 40), home: homeAt(0) },
      { ...person("woman", 30, "woman", 25, 40), home: homeAt(km) },
    ] as const;

  describe("A distance deal-breaker lets through only the bands its holder accepts, asked from either side", () => {
    it.each([
      ["nearby", 0, "in"],
      ["nearby", 4.99, "in"],
      ["nearby", 5, "not in"],
      ["nearby,close", 5, "in"],
      ["nearby,close", 14.99, "in"],
      ["nearby,close", 15, "not in"],
      ["nearby,close,around", 15, "in"],
      ["nearby,close,around", 49.99, "in"],
      ["nearby,close,around", 50, "not in"],
      ["nearby,close,around", 900, "not in"],
    ] as const)("accepting %s, %s km apart: %s", (accept, km, expected) => {
      const [here, there] = apart(km);
      const dealBreakers = [onDistance(accept.split(","))];
      // Whichever of them holds it, asked from either side.
      for (const [holder, other] of [
        [{ ...here, dealBreakers }, there],
        [{ ...there, dealBreakers }, here],
      ] as const) {
        expect(inEachOthersPool(holder, other)).toBe(expected === "in");
        expect(inEachOthersPool(other, holder)).toBe(expected === "in");
      }
    });
  });

  it("Without a deal-breaker on distance the whole country is one pool", () => {
    const [here, there] = apart(900);
    expect(inEachOthersPool(here, there)).toBe(true);
    expect(inEachOthersPool(there, here)).toBe(true);
  });

  it("Two distance deal-breakers are both asked, so the narrower decides", () => {
    const [here, there] = apart(10);
    const wide = { ...here, dealBreakers: [onDistance(["nearby", "close", "around"])] };
    const narrow = { ...there, dealBreakers: [onDistance(["nearby"])] };
    expect(inEachOthersPool(wide, narrow)).toBe(false);
    expect(inEachOthersPool(narrow, wide)).toBe(false);
    const nearer = { ...narrow, home: homeAt(3) };
    expect(inEachOthersPool(wide, nearer)).toBe(true);
    expect(inEachOthersPool(nearer, wide)).toBe(true);
  });

  it("A distance deal-breaker is never paused, for everybody has a home", () => {
    const [here, there] = apart(10);
    const holder = { ...here, fields: {}, dealBreakers: [onDistance(["nearby"])] };
    expect(inEachOthersPool(holder, there)).toBe(false);
    expect(inEachOthersPool(there, holder)).toBe(false);
    expect(pausedOf("distance", holder.fields)).toBe(false);
  });

  it("asks the band alone: an answer of the same name on nobody's card lets nobody through", () => {
    const [here, there] = apart(10);
    const holder = { ...here, dealBreakers: [onDistance(["nearby"])] };
    const named = { ...there, fields: { ...there.fields, distance: "nearby" } as ProfileFields };
    expect(inEachOthersPool(holder, named)).toBe(false);
  });

  it("is set aside for the day like any other, and asked again of whoever is not the one who set it aside", () => {
    const [here, there] = apart(10);
    const holder = { ...here, dealBreakers: [onDistance(["nearby"])] };
    const wider = relaxedBy(holder, [{ field: "distance", kind: "aside" }]);
    expect(wider.dealBreakers).toEqual([]);
    expect(inEachOthersPool(wider, there)).toBe(true);
    const theirs = { ...there, dealBreakers: [onDistance(["nearby"])] };
    expect(inEachOthersPool(wider, theirs)).toBe(false);
    expect(inEachOthersPool(theirs, wider)).toBe(false);
  });

  it("holds for any two homes, any edges and any two filters, the same from either side (rule 7)", async () => {
    const edgesArb = fc.record({
      // The panel holds an edge to being a number, so they may stand in any order.
      nearby: fc.integer({ min: 0, max: 120 }),
      close: fc.integer({ min: 0, max: 120 }),
      around: fc.integer({ min: 0, max: 120 }),
    });
    await fc.assert(
      fc.property(
        homeArb,
        homeArb,
        edgesArb,
        fc.option(bandsArb),
        fc.option(bandsArb),
        (here, there, edges, mine, theirs) => {
          const [first, second] = apart(0);
          const a: PoolPerson = {
            ...first,
            home: { ...here, edges },
            dealBreakers: mine ? [onDistance(mine)] : [],
          };
          const b: PoolPerson = {
            ...second,
            home: { ...there, edges },
            dealBreakers: theirs ? [onDistance(theirs)] : [],
          };
          const band = bandBetween(a.home, b.home);
          const passes = (accept: string[] | null) => accept === null || accept.includes(band);
          const expected = passes(mine) && passes(theirs);
          expect(inEachOthersPool(a, b)).toBe(expected);
          expect(inEachOthersPool(b, a)).toBe(expected);
          // Nobody passes one way and not the other: each side's own filter holds alone.
          expect(passesFiltersOf(a, b)).toBe(passes(mine));
          expect(passesFiltersOf(b, a)).toBe(passes(theirs));
        },
      ),
      { seed: 514 },
    );
  });
});

describe("a person's deal-breakers relaxed for the day (#99, ADR-042 §3)", () => {
  const relaxationArb = fc.record({
    field: fc.constantFrom(...DealBreakerField.options),
    kind: fc.constantFrom("unanswered" as const, "aside" as const),
  });

  it("never lets in somebody whose own filters exclude the person, and never leaves out anybody", async () => {
    await fc.assert(
      fc.property(pairArb, fc.array(relaxationArb, { maxLength: 3 }), ([a, b], relaxations) => {
        const wider = relaxedBy(a, relaxations);
        // The other side's filters still hold: whoever passes is somebody who lets the person through.
        if (inEachOthersPool(wider, b)) expect(passesFiltersOf(b, wider)).toBe(true);
        expect(passesFiltersOf(b, wider)).toBe(passesFiltersOf(b, a));
        // Loosening only ever widens.
        if (inEachOthersPool(a, b)) expect(inEachOthersPool(wider, b)).toBe(true);
      }),
    );
  });

  it("changes nothing of the person but their deal-breakers", async () => {
    await fc.assert(
      fc.property(personArb, fc.array(relaxationArb, { maxLength: 3 }), (a, relaxations) => {
        const { dealBreakers: _relaxed, ...rest } = relaxedBy(a, relaxations);
        const { dealBreakers: _stored, ...before } = a;
        expect(rest).toEqual(before);
      }),
    );
  });

  it("lets through those who did not answer, or sets the deal-breaker aside, and leaves the others as they are", () => {
    const smoking = { field: "smoking" as const, accept: ["never"], includeUnknown: false };
    const kids = { field: "hasKids" as const, accept: ["no"], includeUnknown: false };
    const holder: PoolPerson = {
      ...person("woman", 30, "woman", 25, 40),
      dealBreakers: [smoking, kids],
    };
    expect(relaxedBy(holder, [{ field: "smoking", kind: "unanswered" }]).dealBreakers).toEqual([
      { ...smoking, includeUnknown: true },
      kids,
    ]);
    expect(relaxedBy(holder, [{ field: "smoking", kind: "aside" }]).dealBreakers).toEqual([kids]);
    expect(relaxedBy(holder, [{ field: "languages", kind: "aside" }]).dealBreakers).toEqual([
      smoking,
      kids,
    ]);
    expect(relaxedBy(holder, [])).toBe(holder);
  });
});
