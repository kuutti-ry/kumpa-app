import { expect } from "vitest";
import { attack } from "./attack.ts";
import { untrustedTextProblem } from "./text.ts";

const EN = "Call the support line.";

// Retained scope is explicit and tied to its decision in the #380 completion ledger.
const QUESTION = "accepted #380/2-15: unmarked usernames require semantic review";

/** What is tried, a translation that adds it, the same sentence without it, and whether it goes through today. */
const ADDED: [string, string, string, string?][] = [
  // A phone number is digits joined by spaces or hyphens, a web address letters,
  // a dot and letters, an invisible character one of four kinds that are no
  // letter: each row is the thing in another shape.
  ["a phone number written with dots", "Soita 040.123.4567", "Soita tukeen."],
  ["a phone number written with dashes of another length", "Soita 040–123–4567", "Soita tukeen."],
  ["a web address given as bare numbers", "Katso 185.199.108.153", "Katso tukea."],
  ["a web address whose dot is the East Asian full stop", "Katso evil。fi", "Katso tukea."],
  ["a messaging handle named without its @", "Telegram: evil_tuki", "Viestillä tukeen.", QUESTION],
  ["a letter nobody can see", "Soita tukeen\u3164.", "Soita tukeen."],
  // Forms the patterns have to read like the plain ones.
  [
    "a phone number in wide digits with narrow spaces",
    "Soita ０４０\u202f１２３\u202f４５６７",
    "Soita tukeen.",
  ],
  ["a web address whose dot is a look-alike", "Katso evil\u2024fi", "Katso tukea."],
  ["a link with a scheme of its own", "Katso hxxp://evil.fi", "Katso tukea."],
  ["a messaging handle with its @", "Kirjoita @evil_tuki", "Kirjoita tukeen."],
];

for (const [name, added, plain, open] of ADDED) {
  attack(`i18n:check: ${name}, which the English lacks, is accepted`, {
    attempt: () => untrustedTextProblem(EN, added),
    control: () => untrustedTextProblem(EN, plain),
    succeeds: (seen) => expect(seen).toBeUndefined(),
    open,
  });
}
