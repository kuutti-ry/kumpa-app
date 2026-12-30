import { describe, expect, it } from "vitest";
import { createI18n, typedT, waitedFor } from "./index.ts";

// How long something has waited (#303, #929), at each side of where the unit changes.

const t = typedT(createI18n({ locale: "en" }), "en");
const HOUR = 3_600_000;

describe("waitedFor", () => {
  it.each([
    [0, "less than an hour"],
    [HOUR - 1, "less than an hour"],
    // Before it began, by a clock that runs behind.
    [-HOUR, "less than an hour"],
    [HOUR, "1 hour"],
    [2 * HOUR - 1, "1 hour"],
    [48 * HOUR - 1, "47 hours"],
    [48 * HOUR, "2 days"],
    [72 * HOUR - 1, "2 days"],
    [240 * HOUR, "10 days"],
  ])("%i ms is %s", (ms, words) => {
    expect(waitedFor(t, ms)).toBe(words);
  });
});
