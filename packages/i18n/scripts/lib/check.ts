import {
  type ArgumentType,
  argumentsOf,
  branchProblems,
  inflectionProblems,
  sameArguments,
  sameTags,
} from "./icu.ts";
import {
  isAdminKey,
  isLegalKey,
  isSlangKey,
  type Message,
  type Messages,
  SLANG,
  TEXT_LOCALES,
} from "./schema.ts";
import { graphemeLength, untrustedTextProblem } from "./text.ts";

// i18next reads these from the same object as the ICU arguments: a message
// that declared one would let a caller's value choose the language, the
// namespace or the key variant instead of filling a gap in the text.
const RESERVED_ARGUMENTS = new Set([
  "lng",
  "lngs",
  "fallbackLng",
  "ns",
  "context",
  "count",
  "ordinal",
  "defaultValue",
  "replace",
  "interpolation",
  "keySeparator",
  "nsSeparator",
  "returnObjects",
  "returnDetails",
  "joinArrays",
  "postProcess",
]);

// A wording still marked a draft (#46, ADR-010 §7).
const DRAFT_VERSION = /draft|luonnos|utkast/i;
// Anywhere in the wording, as its own word, however it is capitalised.
const DRAFT_TEXT = /(?<![\p{L}])(DRAFT|LUONNOS|UTKAST)(?![\p{L}])/iu;

// A legal text is drawn as the website has it, in paragraphs and a list, so it
// alone holds line breaks (#960); to the check for invisible characters they are spaces.
const onOneLine = (key: string, text: string): string =>
  isLegalKey(key) ? text.replaceAll("\n", " ") : text;
/** A legal text's lines by kind: a line of its list with its two parts, any other line of the list, a blank one, a paragraph. */
const shapeOf = (text: string): string =>
  text
    .split("\n")
    .map((line) =>
      /^- [^:]+: \S/.test(line) ? "=" : /^\s*-/.test(line) ? "?" : line === "" ? "" : "p",
    )
    .join("|");

export type CheckResult = { errors: string[] };

/** True for legal text still in draft: its version or its wording says so. */
export function isDraftLegal(message: Message): boolean {
  return (
    DRAFT_VERSION.test(message.consent_version ?? "") ||
    [message.en, message.fi, message.sv].some((text) => text !== undefined && DRAFT_TEXT.test(text))
  );
}

/** Validate the three app languages, including ICU, fixed-width labels and optional slang. */
export function checkMessages(messages: Messages, options: { release: boolean }): CheckResult {
  const errors: string[] = [];

  for (const [key, message] of Object.entries(messages)) {
    let source: Record<string, ArgumentType>;
    try {
      source = argumentsOf(message.en);
    } catch (error) {
      errors.push(`${key}: en is not valid ICU (${(error as Error).message})`);
      continue;
    }
    for (const problem of inflectionProblems(message.en, "en"))
      errors.push(`${key}: en ${problem}`);
    const invisible = untrustedTextProblem(onOneLine(key, message.en), onOneLine(key, message.en));
    if (isLegalKey(key) && shapeOf(message.en).includes("?")) {
      errors.push(`${key}: en has a line of a list that is not "- name: what it says"`);
    }
    if (invisible) errors.push(`${key}: en ${invisible}`);
    for (const problem of branchProblems(message.en, message.en, "en"))
      errors.push(`${key}: en ${problem}`);
    for (const name of Object.keys(source)) {
      if (RESERVED_ARGUMENTS.has(name)) {
        errors.push(
          `${key}: {${name}} is an i18next option name; name the argument after what it counts or holds ({likes}, {seconds})`,
        );
      }
    }
    if (message.max_length !== undefined && Object.keys(source).length > 0) {
      errors.push(`${key}: max_length fits a text without arguments only`);
    } else if (
      message.max_length !== undefined &&
      graphemeLength(message.en) > message.max_length
    ) {
      errors.push(`${key}: en is over its max_length of ${message.max_length}`);
    }

    for (const locale of TEXT_LOCALES) {
      const text = message[locale];
      if (text === undefined) {
        if (locale === SLANG || isAdminKey(key)) continue;
        // Swedish readers see the binding English legal text (ADR-010 §20).
        if (locale === "sv" && isLegalKey(key)) continue;
        errors.push(`${key}: no ${locale} text`);
        continue;
      }
      if (locale === SLANG && !isSlangKey(key)) {
        errors.push(`${key}: slangi stands only where a joke is harmless (isSlangKey)`);
      }
      try {
        if (!sameArguments(source, argumentsOf(text))) {
          errors.push(`${key}: ${locale} does not use the same arguments as en`);
        }
        // The tags are markup the app renders: a translation keeps exactly the English's.
        if (!sameTags(text, message.en)) {
          errors.push(`${key}: ${locale} does not keep the tags of en`);
        }
        for (const problem of inflectionProblems(text, locale)) {
          errors.push(`${key}: ${locale} ${problem}`);
        }
        // Slang's plurals are Finnish's; Intl has never heard of it.
        for (const problem of branchProblems(message.en, text, locale === SLANG ? "fi" : locale)) {
          errors.push(`${key}: ${locale} ${problem}`);
        }
      } catch (error) {
        errors.push(`${key}: ${locale} is not valid ICU (${(error as Error).message})`);
      }
      if (message.max_length !== undefined && graphemeLength(text) > message.max_length) {
        errors.push(`${key}: ${locale} is over its max_length of ${message.max_length}`);
      }
      if (isLegalKey(key) && shapeOf(text) !== shapeOf(message.en)) {
        errors.push(`${key}: ${locale} does not keep the paragraphs and the list of en`);
      }
      const untrusted = untrustedTextProblem(onOneLine(key, message.en), onOneLine(key, text));
      if (untrusted) errors.push(`${key}: ${locale} ${untrusted}`);
    }

    if (options.release && isLegalKey(key) && isDraftLegal(message)) {
      errors.push(
        `${key}: legal text is still a draft (${message.consent_version ?? "no version"}); a release needs the final wording`,
      );
    }
  }
  return { errors };
}
