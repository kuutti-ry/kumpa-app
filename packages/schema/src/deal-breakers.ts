import { z } from "zod";
import { DISTANCE_FILTER_BANDS, DistanceEdges } from "./distance.ts";
import {
  DEAL_BREAKER_FIELDS,
  NOT_TOLD,
  PROFILE_FIELDS,
  type ProfileFieldKey,
} from "./profile-fields.ts";

/**
 * Deal-breakers (#149, TD-16, the field sheet's disclose-to-filter rule):
 * hard rows of `preferences` on a whitelisted field of the registry, at most
 * `matching_config.deal_breakers_max` of them, each only on a field the
 * person has answered themselves. A deal-breaker whose own answer was taken
 * back is paused, which is read, never stored. #87 applies them in the pool,
 * both ways. `distance` is one with no field of the registry (ADR-061 §7): it
 * reads the home everybody has, so it is never paused, and it stores
 * `includeUnknown` true since nobody can leave it unanswered. One on a
 * special-category field (religion, #960; the parties, #958) says as much as an answer there: it
 * is set and changed only under the sensitive-answers consent, and goes with it
 * (ADR-019 §4).
 */

type DealBreakerKey = ProfileFieldKey | "distance";
const DEAL_BREAKER_KEYS: readonly DealBreakerKey[] = [...DEAL_BREAKER_FIELDS, "distance"];

/** One per field and the distance is the contract's ceiling; the number is the tunable's alone (the maintainer, #508). */
export const DEAL_BREAKERS_CAP = DEAL_BREAKER_KEYS.length;

export const DealBreakerField = z
  .enum(DEAL_BREAKER_KEYS as [DealBreakerKey, ...DealBreakerKey[]])
  .meta({ id: "DealBreakerField" });
export type DealBreakerField = z.infer<typeof DealBreakerField>;

/**
 * What a deal-breaker on the field may accept: the options of a list, the
 * relations of a number (#508) or of a list that has some (`not_vaping`,
 * #958), the bands of the distance. Never a list's
 * "other", which names no answer two people can be known to share: two who
 * chose Another language may speak none in common (the maintainer,
 * 07/11/2026, #616), and never "Prefer not to say", which the switch for
 * those who did not answer covers (#958). A stored filter that accepted one
 * reads without it, and one that accepted nothing else reads as none
 * (`dealBreakersFrom`).
 */
export function dealBreakerOptions(field: DealBreakerField): readonly string[] {
  if (field === "distance") return DISTANCE_FILTER_BANDS;
  const spec = PROFILE_FIELDS[field];
  if (spec.kind === "number") return spec.relations;
  if (spec.kind === "multi" && spec.relations) return spec.relations;
  return spec.kind === "single" || spec.kind === "multi"
    ? spec.options.filter((option) => option !== "other" && option !== NOT_TOLD)
    : [];
}

/**
 * Whether a new deal-breaker lets through who left its field unanswered, until
 * its switch says otherwise (TD-12, ADR-042 §8). Every field's does but two:
 * no answer on smoking may mean somebody smokes (the maintainer, 29/12/2026,
 * #861), and none on having kids may mean they have (31/12/2026, #958).
 * "Prefer not to say" is no answer here either, and goes with the same switch.
 * One already set keeps what it says.
 */
export const startsWithUnknown = (field: DealBreakerField): boolean =>
  field !== "smoking" && field !== "hasKids";

export const DealBreaker = z
  .object({
    field: DealBreakerField,
    /** The answers of others the person accepts; at least one, each an option of the field, and one alone on a number (the API holds that). */
    accept: z.array(z.string().min(1).max(40)).min(1).max(60),
    /** Whether a person who left the field unanswered, or preferred not to say, passes. */
    includeUnknown: z.boolean(),
  })
  .strict()
  .meta({ id: "DealBreaker" });
export type DealBreaker = z.infer<typeof DealBreaker>;

export const DealBreakersUpdate = z
  .object({ dealBreakers: z.array(DealBreaker).max(DEAL_BREAKERS_CAP) })
  .strict()
  .meta({ id: "DealBreakersUpdate" });
export type DealBreakersUpdate = z.infer<typeof DealBreakersUpdate>;

export const StoredDealBreaker = DealBreaker.extend({
  /** The person's own answer on the field is missing: the filter waits until they answer again. */
  paused: z.boolean(),
}).meta({ id: "StoredDealBreaker" });
export type StoredDealBreaker = z.infer<typeof StoredDealBreaker>;

export const DealBreakersResponse = z
  .object({
    dealBreakers: z.array(StoredDealBreaker).max(DEAL_BREAKERS_CAP),
    /** How many a person may have: `matching_config.deal_breakers_max`. */
    max: z.int().min(0).max(DEAL_BREAKERS_CAP),
    /**
     * The bands' edges now, for what the distance filter's buttons reach
     * (#960). When absent, from an API older than the app, the buttons say the
     * band alone.
     */
    distanceKm: DistanceEdges.optional(),
  })
  .meta({ id: "DealBreakersResponse" });
export type DealBreakersResponse = z.infer<typeof DealBreakersResponse>;
