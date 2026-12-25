const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Characters as a reader counts them (an emoji or a letter with its accent is one), for max_length. */
export const graphemeLength = (text: string): number => [...graphemes.segment(text)].length;

const MARKUP = /<\/?[a-z][^>]*>/i;
// Invisible or direction-changing characters, and line or paragraph separators.
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u3164]/u;
// A replacement character can indicate a decoding error.
const REPLACEMENT = "\uFFFD";
// Contact details a translation must not add: a web address, an e-mail address,
// a phone number. On a dating app they are how a scam starts. The model is
// contactDetailsIn in apps/api/src/profile/text.ts (the plain-text rule of
// #47): this package cannot import from an app (rules/layout.md), so the
// patterns are kept alike by hand. Like there, the text is compatibility-
// normalised first (full-width and other look-alike digits and letters), a
// top-level domain is letters of any script, and a phone number is digits of
// any script. A false refusal (a date written out as 2026-09-27, "Valmis.Jatka"
// without its space) costs a rephrase; a false pass costs a person.
const DOMAIN =
  /(?<=^|[^\p{L}\p{N}.@-])\p{L}[\p{L}\p{N}-]*(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}(?![\p{L}\p{N}])/gu;
const PHONE = /\+?\p{Nd}[\p{Nd} .()\u00a0\u2010-\u2015-]{6,}\p{Nd}/gu;
const IP_ADDRESS = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const LINK = /[\p{L}][\p{L}\p{N}+.-]*:\/\/[^\s<>"']+/gu;
const ADDRESS = /[\p{L}\p{N}._%+-]*@[\p{L}\p{N}._-]*/gu;
const found = (pattern: RegExp, text: string, normalise: (match: string) => string): Set<string> =>
  new Set([...text.matchAll(pattern)].map((match) => normalise(match[0])));

/** True when `text` carries a match of `pattern` that `en` does not: one more, or another one. */
function adds(
  pattern: RegExp,
  en: string,
  text: string,
  normalise: (match: string) => string,
): boolean {
  const source = found(pattern, en, normalise);
  return [...found(pattern, text, normalise)].some((match) => !source.has(match));
}

const lower = (match: string): string => match.toLowerCase().replace(/[.,;:!?)]+$/, "");
const digits = (match: string): string => match.replace(/\P{Nd}/gu, "");
// English's thousands commas and Finnish's spaces name the same number.
const groupedNumbers = (text: string): string =>
  text.replace(/\b\d{1,3}(?:,\d{3})+\b/g, (number) => number.replaceAll(",", " "));

/** Reject invisible characters and links, markup or contact details added or swapped in a translation. */
export function untrustedTextProblem(en: string, text: string): string | undefined {
  if (text.trim().length === 0) return "empty";
  if (INVISIBLE.test(text)) return "contains control, bidirectional or line-separator characters";
  if (text.includes(REPLACEMENT)) {
    return "contains a replacement character: the text was not read as UTF-8";
  }
  const plain = text.normalize("NFKC").replace(/\u3002/g, ".");
  const source = en.normalize("NFKC").replace(/\u3002/g, ".");
  if (adds(LINK, source, plain, lower)) return "contains a link the English source does not have";
  if (MARKUP.test(plain) && !MARKUP.test(source)) {
    return "contains markup the English source does not have";
  }
  if (
    adds(ADDRESS, source, plain, lower) ||
    adds(DOMAIN, source, plain, lower) ||
    adds(IP_ADDRESS, source, plain, lower)
  ) {
    return "contains a web or e-mail address the English source does not have";
  }
  if (adds(PHONE, groupedNumbers(source), groupedNumbers(plain), digits)) {
    return "contains a phone number the English source does not have";
  }
  return undefined;
}
