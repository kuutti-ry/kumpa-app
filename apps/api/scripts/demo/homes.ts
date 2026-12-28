import { MATCHING_CONFIG_V1 } from "@kuutti/db";
import { castPeople, generatePopulation, type HomePlaces } from "@kuutti/db/demo";
import { keptPlace, PLACE_AREA_ROWS } from "@kuutti/schema/places";

/**
 * Where the synthetic population lives (#514, ADR-061 §2): every place a home
 * can be kept in, with the people behind it. What is kept is `keptPlace`'s to
 * say, so a small area's people count for the municipality or the neighbour
 * that keeps them, and the population is spread as the country's people are.
 * Here and not with the generator: packages/db knows no list of places, and is
 * handed this as it is handed the consents' versions.
 */
export function populationHomes(
  minInhabitants: number = MATCHING_CONFIG_V1.home_min_inhabitants,
): HomePlaces {
  const homes: Record<string, number> = {};
  for (const row of PLACE_AREA_ROWS.split("\n")) {
    const [code = "", , , , inhabitants] = row.split("|");
    const kept = keptPlace(code, minInhabitants);
    if (kept !== null) homes[kept] = (homes[kept] ?? 0) + Number(inhabitants);
  }
  return homes;
}

/** The population a command writes: everybody who onboarded has a home, or the writer refuses them all. */
export const populationWithHomes = (options: { size: number; seed: number }) =>
  generatePopulation({ ...options, homes: populationHomes() });

/** The cast (#560), each at what is kept of the postal code they would type (ADR-061 §2), by the API's own rule. */
export const castWithHomes = (minInhabitants: number = MATCHING_CONFIG_V1.home_min_inhabitants) =>
  castPeople((postalCode) => keptPlace(postalCode, minInhabitants));

/**
 * Who a write of the population writes: those it draws, whom the pool's faces are
 * for, and with faces the cast, who are nobody's card without them. So a write
 * with no pictures, as the e2e jobs make, is what it always was.
 */
export function peopleToWrite(options: { size: number; seed: number; photos: boolean }) {
  const drawn = populationWithHomes(options);
  return { drawn, people: options.photos ? [...drawn, ...castWithHomes()] : drawn };
}
