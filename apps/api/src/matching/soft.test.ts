import { PROFILE_FIELD_KEYS, PROFILE_FIELDS, type ProfileFields } from "@kuutti/schema";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { readersOf, withoutComments } from "../test/sources.ts";
import { softMatches } from "./soft.ts";

// features/matching/filters.feature (#87): the soft preferences, which only
// order a queue. Whether they leave anybody out of a pool is pool.test.ts's.

/** "education=kandi,drinking=weekly" as answers; "nothing" as none. */
const answers = (text: string): ProfileFields =>
  text === "nothing"
    ? {}
    : (Object.fromEntries(text.split(",").map((pair) => pair.split("="))) as ProfileFields);

describe("Soft preferences count only what is similar from both sides", () => {
  it.each([
    ["drinking=never", "drinking=never", 1],
    ["drinking=never", "drinking=monthly_or_less", 1],
    ["drinking=never", "drinking=few_times_a_month", 0],
    ["drinking=weekly", "drinking=several_times_a_week", 1],
    ["education=kandi", "education=kandi", 1],
    ["education=toinen_aste", "education=kandi", 1],
    ["education=toinen_aste", "education=maisteri", 0],
    ["education=maisteri", "education=tohtori", 1],
    ["education=peruskoulu", "education=tohtori", 0],
    ["drugsAttitude=not_ok", "drugsAttitude=not_for_me", 1],
    ["drugsAttitude=not_ok", "drugsAttitude=fine_with_it", 0],
    ["drinking=never", "nothing", 0],
    ["drinking=never", "education=kandi", 0],
    [
      "education=kandi,drinking=monthly_or_less,drugsAttitude=not_for_me",
      "education=maisteri,drinking=few_times_a_month,drugsAttitude=fine_with_it",
      3,
    ],
    [
      "education=kandi,drinking=monthly_or_less",
      "education=peruskoulu,drinking=monthly_or_less",
      1,
    ],
  ] as const)("%s and %s: similar on %i", (mine, theirs, count) => {
    expect(softMatches(answers(mine), answers(theirs))).toBe(count);
    expect(softMatches(answers(theirs), answers(mine))).toBe(count);
  });
});

const SOFT = ["education", "drinking", "drugsAttitude"] as const;
/** Any of the soft fields answered or left open, and any other answer beside them. */
const softArb = fc.record(
  {
    ...Object.fromEntries(
      SOFT.map((key) => [key, fc.constantFrom(...PROFILE_FIELDS[key].options)]),
    ),
    smoking: fc.constantFrom(...PROFILE_FIELDS.smoking.options),
    intent: fc.constantFrom(...PROFILE_FIELDS.intent.options),
  },
  { requiredKeys: [] },
) as fc.Arbitrary<ProfileFields>;

describe("the soft count, for any two people", () => {
  it("is the same from either side, and at most the soft fields both answered", async () => {
    await fc.assert(
      fc.property(softArb, softArb, (a, b) => {
        const both = SOFT.filter((key) => a[key] !== undefined && b[key] !== undefined).length;
        expect(softMatches(a, b)).toBe(softMatches(b, a));
        expect(softMatches(a, b)).toBeGreaterThanOrEqual(0);
        expect(softMatches(a, b)).toBeLessThanOrEqual(both);
      }),
    );
  });

  it("counts every soft field of the registry, and nothing else", async () => {
    // The fields are the registry's, each a single choice whose order is its steps.
    // Education is on a card and the views on drug use take a deal-breaker, so neither
    // the role nor the preference names all three (the maintainer, 01/01/2027).
    const soft = PROFILE_FIELD_KEYS.filter((key) => {
      const { role, preferenceAbout } = PROFILE_FIELDS[key];
      return role === "soft" || preferenceAbout === "soft";
    });
    expect(soft).toEqual(SOFT);
    for (const key of SOFT) expect(PROFILE_FIELDS[key].kind).toBe("single");
    await fc.assert(
      fc.property(softArb, (a) => {
        // A person is similar to themselves on each soft field they answered, and on nothing else.
        expect(softMatches(a, a)).toBe(SOFT.filter((key) => a[key] !== undefined).length);
      }),
    );
  });

  it("is nothing for a person who answered none of them", async () => {
    await fc.assert(
      fc.property(softArb, (a) => {
        expect(softMatches({}, a)).toBe(0);
        expect(softMatches({ smoking: "never", intent: "casual" }, a)).toBe(0);
      }),
    );
  });
});

describe("the soft count's readers", () => {
  it("The soft count is read by the queue's order alone", () => {
    // Never a card, an event, a log line or a route: the matching document's
    // invariant 6. The queue's builder (#95) orders a queue's places with it.
    expect(readersOf((source) => /\bsoftMatches\b/.test(withoutComments(source)))).toEqual([
      "apps/api/src/matching/queue-order.ts",
      "apps/api/src/matching/soft.ts",
    ]);
  });
});
