import type { Photo } from "@kuutti/schema";
import { photosInSight } from "./in-sight";

// What others see of a person's photos, and whether what is in review is all
// that is left (the maintainer, 28/12/2026): two in sight are enough.

const photo = (state: Photo["state"], hidden = false) => ({ state, hidden }) as Photo;
const seen = photo("approved");
const hidden = photo("approved", true);
const pending = photo("pending");
const queued = photo("queued");
const refused = photo("rejected");

describe("photosInSight", () => {
  it.each<[string, Photo[], number, boolean]>([
    ["none", [], 0, false],
    ["one in review", [pending], 0, false],
    ["two in review, whichever way", [pending, queued], 0, true],
    ["one approved and one in review", [seen, pending], 1, true],
    ["one approved and one refused", [seen, refused], 1, false],
    ["one approved and one hidden", [seen, hidden], 1, false],
    ["one in review, one refused, one hidden", [pending, refused, hidden], 0, false],
    ["two approved", [seen, seen], 2, false],
    ["two approved and a third in review", [seen, seen, pending], 2, false],
    ["two approved, one hidden, one in review", [seen, seen, hidden, pending], 2, false],
  ])("counts %s", (_what, photos, approved, waiting) => {
    expect(photosInSight(photos)).toEqual({ approved, waiting });
  });
});
