import { CONSENT_VERSIONS } from "@kuutti/i18n";
import { describe, expect, it } from "vitest";
import { withMatchingConfig } from "../test/account.ts";
import { test } from "../test/harness.ts";
import {
  CURRENT_CONSENT_VERSIONS,
  countingVersions,
  EARLIER_CONSENT_DAYS_KEY,
  EARLIER_CONSENT_VERSIONS,
  versionsThatCount,
} from "./consent-versions.ts";

// Which versions of a legal text count (#911, ADR-010 §25), at a time the test names.

const NOW = { terms: "t3", privacy: "p3", special_category: "s3" };
const EARLIER = {
  terms: [{ version: "t2", replacedOn: "2026-12-10" }],
  privacy: [
    { version: "p2", replacedOn: "2026-12-28" },
    { version: "p1", replacedOn: "2026-12-10" },
  ],
};
const at = (time: string, days = 30) => countingVersions(days, new Date(time), EARLIER, NOW);

describe("the versions that count", () => {
  it.each([
    ["on the day the next one came", "2026-12-28T00:00:00.000Z", ["p3", "p2", "p1"]],
    ["in the last instant of the older one's days", "2027-01-08T23:59:59.999Z", ["p3", "p2", "p1"]],
    ["the moment the older one's days are over", "2027-01-09T00:00:00.000Z", ["p3", "p2"]],
    ["in the last instant of the newer one's days", "2027-01-26T23:59:59.999Z", ["p3", "p2"]],
    ["the moment every earlier one's days are over", "2027-01-27T00:00:00.000Z", ["p3"]],
  ])("%s", (_, time, privacy) => {
    expect(at(time).privacy).toEqual(privacy);
  });

  it("each text has its own days, and the sensitive answers count in their current wording alone", () => {
    expect(at("2026-12-28T00:00:00.000Z")).toMatchObject({
      terms: ["t3", "t2"],
      special_category: ["s3"],
    });
    expect(at("2027-01-09T00:00:00.000Z")).toMatchObject({ terms: ["t3"], privacy: ["p3", "p2"] });
  });

  it("no days: a version stops counting the day the next one comes", () => {
    expect(at("2026-12-28T00:00:00.000Z", 0).privacy).toEqual(["p3"]);
  });

  it("a day that is no date never counts", () => {
    const wrong = { terms: [], privacy: [{ version: "p2", replacedOn: "the 28th" }] };
    expect(countingVersions(30, new Date("2026-12-28"), wrong, NOW).privacy).toEqual(["p3"]);
  });

  test("the days are the config's, read at each call", async ({ ctx }) => {
    const evening = new Date("2027-01-26T22:00:00.000Z");
    const before = ["2026-12-3", "2026-12-2", "2026-12-1"];
    expect((await versionsThatCount(ctx.client, evening)).privacy).toEqual(before);
    await withMatchingConfig(ctx.client, { [EARLIER_CONSENT_DAYS_KEY]: 29 });
    expect((await versionsThatCount(ctx.client, evening)).privacy).toEqual([
      "2026-12-3",
      "2026-12-2",
    ]);
  });
});

describe("the list of earlier versions", () => {
  // What a bump of a legal text has to keep true (.claude/rules/i18n.md).
  it.each(["terms", "privacy"] as const)(
    "%s: none is the current one, none stands twice, and each has a day, the newest first",
    (kind) => {
      const versions = EARLIER_CONSENT_VERSIONS[kind].map((e) => e.version);
      expect(versions).not.toContain(CONSENT_VERSIONS[kind]);
      expect(new Set(versions).size).toBe(versions.length);
      const days = EARLIER_CONSENT_VERSIONS[kind].map((e) => e.replacedOn);
      for (const day of days) expect(new Date(day).toISOString().slice(0, 10)).toBe(day);
      expect(days).toEqual([...days].sort().reverse());
    },
  );

  it("starts from the versions as built", () => {
    expect(CURRENT_CONSENT_VERSIONS).toEqual(CONSENT_VERSIONS);
  });
});
