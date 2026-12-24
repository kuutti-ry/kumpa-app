import { createHash, timingSafeEqual } from "node:crypto";

/**
 * What a presented value is to the secret an environment holds: `valid` when
 * it is one of the held values, `missing` or `wrong` when not, `unset` when
 * the environment holds none at all.
 */
export type SecretCheck = "valid" | "missing" | "wrong" | "unset";

/**
 * A checker for a secret the configuration holds: one value, or two while one
 * replaces the other (docs/runbooks/rotation.md). Each held value is compared
 * by its SHA-256 digest in constant time, every one of them every time, so the
 * time taken says neither how long the presented value was nor which held
 * value matched.
 */
export function heldSecretOf(
  secrets: readonly string[],
): (presented: string | undefined) => SecretCheck {
  const digests = secrets.map(digest);
  return (presented) => {
    if (digests.length === 0) return "unset";
    if (presented === undefined || presented === "") return "missing";
    const given = digest(presented);
    let valid = false;
    for (const expected of digests) valid = timingSafeEqual(given, expected) || valid;
    return valid ? "valid" : "wrong";
  };
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}
