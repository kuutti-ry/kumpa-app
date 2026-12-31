import { z } from "zod";

// A sanction's case number (#929, ADR-073 §3): what a person quotes when they
// write that staff got it wrong, and what leads staff from that mail to the
// decision. The first eight characters of the sanction's own id, so nothing
// more is kept; hexadecimal has no O, I or L to mistake for a digit.

/** `K-7F3A-91C2`. */
export const CaseNumber = z
  .string()
  .regex(/^K-[0-9A-F]{4}-[0-9A-F]{4}$/)
  .meta({ id: "CaseNumber" });
export type CaseNumber = z.infer<typeof CaseNumber>;

export const caseNumberOf = (sanctionId: string): CaseNumber =>
  `K-${sanctionId.slice(0, 4)}-${sanctionId.slice(4, 8)}`.toUpperCase();

/**
 * A number as somebody typed or pasted it: in any case, with or without its
 * hyphens, after the words the app puts before it ("Case number: …"), a full
 * stop behind it, and with O, I or L for the digits they look like. Null for
 * anything else, the K left out included: eight characters alone are how the
 * panel shortens every id.
 */
export function readCaseNumber(typed: string): CaseNumber | null {
  const [, first, second] =
    /^K([0-9A-F]{4})([0-9A-F]{4})$/.exec(
      typed
        .slice(typed.lastIndexOf(":") + 1)
        .toUpperCase()
        .replace(/[\s\p{P}]/gu, "")
        .replaceAll("O", "0")
        .replace(/[IL]/g, "1"),
    ) ?? [];
  return first && second ? `K-${first}-${second}` : null;
}
