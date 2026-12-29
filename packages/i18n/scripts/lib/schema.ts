import { parse as parseYaml } from "yaml";
import { z } from "zod";

/** Stadin slangi is optional. A key without it uses the Finnish text (#521). */
export const SLANG = "slangi";
export const TEXT_LOCALES = ["fi", "sv", SLANG] as const;

const KEY_PATTERN = /^[a-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;

const Nonblank = z
  .string()
  .refine(
    (text) => text.replace(/[\s\p{Cf}\u3164]/gu, "").length > 0,
    "text must contain a visible character",
  );

const Message = z.strictObject({
  en: Nonblank,
  description: Nonblank,
  fi: Nonblank.optional(),
  sv: Nonblank.optional(),
  slangi: Nonblank.optional(),
  /** Characters the text may take where the room is fixed (a button in a row); no arguments. */
  max_length: z.int().positive().optional(),
  /** legal.* only, but for the website's texts: the consent version this wording belongs to (TD-17). */
  consent_version: z
    .string()
    .regex(/^[0-9A-Za-z._-]+$/, "a consent_version is letters, digits, dots and dashes")
    .optional(),
});
export type Message = z.infer<typeof Message>;
export type Messages = Record<string, Message>;

const File = z.record(z.string(), Message);

/** True for keys whose text is binding legal text: never machine-translated. */
export const isLegalKey = (key: string): boolean => key.startsWith("legal.");

/**
 * True for the summaries of the terms and the privacy notice. What a person
 * agrees to is the website's text, whose version the API reads there, so the
 * app names none (ADR-010 §26).
 */
const summarisesTheSite = (key: string): boolean => /^legal\.(terms|privacy)\./.test(key);

// Text that needs a consent version belongs under legal.*.
const LEGAL_WORD = /(^|[._])(legal|consent|privacy|terms|police|traceability)([._]|$)/i;
const wordsOf = (key: string) => key.replace(/([a-z])([A-Z])/g, "$1.$2");

/** True for keys of the English-only moderation panel (TD-17). */
export const isAdminKey = (key: string): boolean => key.startsWith("admin.");

// Where a joke is harmless (#521): the queue, home, the profile editor, settings.
const SLANG_NAMESPACE = /^(queue|home|profile|settings)\./;
// Inside them, what stays plain: what has to be understood the first time (a
// failure), consent and a person's data, their way out of danger or of a
// session, and the answers that say who somebody is.
const NEVER_SLANG =
  /failed|invalid|error|refused|contact|email|gender|consent|signout|sensitive|export|support|session|logout|lock|report|option/i;

/** True for keys a `slangi:` text may stand on: i18n:check refuses one anywhere else. */
export const isSlangKey = (key: string): boolean =>
  SLANG_NAMESPACE.test(key) && !NEVER_SLANG.test(key);

/**
 * Parses and validates messages.yaml. Throws with every problem at once: a
 * file that does not validate never reaches the compiler.
 */
export function parseMessages(yamlText: string): Messages {
  const parsed = File.safeParse(parseYaml(yamlText));
  const problems: string[] = parsed.success
    ? []
    : parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);

  for (const [key, message] of Object.entries(parsed.success ? parsed.data : {})) {
    if (!KEY_PATTERN.test(key)) {
      problems.push(`${key}: keys are dotted and semantic (profile.bio.required), never the text`);
    }
    if (!isLegalKey(key) && LEGAL_WORD.test(wordsOf(key))) {
      problems.push(
        `${key}: consent, privacy, terms and police-traceability texts live under legal.*`,
      );
    }
    if (summarisesTheSite(key)) {
      if (message.consent_version)
        problems.push(`${key}: the version is the website's, and the app names none`);
    } else if (isLegalKey(key)) {
      if (!message.consent_version) problems.push(`${key}: legal text needs a consent_version`);
    } else if (message.consent_version) {
      problems.push(`${key}: consent_version belongs to legal.* keys only`);
    }
  }

  if (problems.length > 0)
    throw new Error(`messages.yaml is not valid:\n  ${problems.join("\n  ")}`);
  if (!parsed.success) throw new Error("messages.yaml is not valid");
  return parsed.data;
}
