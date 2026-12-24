import { heldSecretOf, type SecretCheck } from "./held-secret.ts";

/**
 * Kuutti's own CloudFront distribution proves that a request came through it
 * (ADR-066): a CloudFront Function puts the store's secret in this header on
 * every request of the default behaviour, after removing any value the viewer
 * sent. The box admits CloudFront's servers alone, but those are every
 * distribution's (ADR-008, History), so nothing else tells Kuutti's apart.
 */
export const ORIGIN_PROOF_HEADER = "x-kuutti-origin";

/**
 * What a request's header says: `valid` when it matches a configured secret,
 * `missing` or `wrong` when not, `unset` when no secret is configured at all.
 */
export type OriginProof = SecretCheck;

/**
 * A checker for the configured secrets: one, or two while one replaces the
 * other (docs/runbooks/rotation.md), each compared in constant time
 * (lib/held-secret.ts).
 */
export const originProofOf: (
  secrets: readonly string[],
) => (header: string | undefined) => OriginProof = heldSecretOf;
