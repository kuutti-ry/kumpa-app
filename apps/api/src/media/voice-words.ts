import { contactDetailsIn } from "@kuutti/schema";

// What in a voice answer is worth a person's ear (ADR-086 §3): something that
// reads as a way to be reached, and a few words. It decides nothing: a
// recording with any of it waits for a moderator, who hears how it was said.

/** The digits as people say them on the phone, in Finnish, Swedish and English, the spoken forms with the written. */
const DIGITS = new Set(
  `nolla yksi yks kaksi kaks kolme neljä viisi viis kuusi kuus seitsemän seittemän seiska
   kahdeksan kaheksan kasi yhdeksän yheksän ysi
   noll ett två tre fyra fem sex sju åtta nio
   zero oh one two three four five six seven eight nine double`.split(/\s+/),
);
/** The tens, and Finnish and Swedish compounds of them, since a number is read in pairs too. */
const TENS = /(?:kymmen(?:tä)?|toista|tjugo|trettio|fyrtio|femtio|sextio|sjuttio|åttio|nittio)/u;
const ENGLISH_TENS = /^(?:ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)$/u;
/** This many numbers in a row are a phone number and no longer a date or a count. */
const RUN = 5;

/** The words an address or a handle is spelled with aloud. */
const SPELLED =
  /(?<!\p{L})(?:miukumauku|ät[- ]merkki|snabel-?a|at sign|piste (?:fi|com)|punkt (?:fi|se|com)|dot (?:fi|com))(?!\p{L})/iu;

const words = (text: string): string[] =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");

/** Whether what was said reads as a way to be reached: the written rule's, a number said aloud, an address spelled out. */
export function saysContact(text: string): boolean {
  if (contactDetailsIn(text) !== null || SPELLED.test(text)) return true;
  let run = 0;
  for (const word of words(text)) {
    const number =
      /^\p{N}+$/u.test(word) || DIGITS.has(word) || TENS.test(word) || ENGLISH_TENS.test(word);
    run = number ? run + 1 : 0;
    if (run >= RUN) return true;
  }
  return false;
}

/**
 * The beginnings of words a moderator listens for: slurs, sex named outright and
 * threats. Ordinary swearing is none of it. A beginning, since Finnish and
 * Swedish inflect; `=` before one takes it as it stands, where its beginning is
 * another language's everyday word ("kukka" is a flower, "slut" is Swedish for
 * the end and so is not here).
 */
const LISTENED_FOR = [
  // Finnish
  ...["neekeri", "ryssä", "mutakuono", "hintti", "homottel", "vammai", "huora", "lutka"],
  ...["pillu", "kulli", "nussi", "=tapan sinut", "=hakkaan sinut", "raiska"],
  // Swedish
  ...["neger", "blatte", "bögjävel", "=hora", "=horan", "horunge", "fitta", "=kuk", "=kuken"],
  ...["knulla", "=dödar dig", "våldta"],
  // English
  ...["nigg", "fagg", "retard", "whore", "cunt", "=cock", "=dick", "pussy", "=fuck me"],
  ...["=rape", "=raped", "rapist", "=kill you"],
];
const LISTENED = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${LISTENED_FOR.map((entry) =>
    entry.startsWith("=") ? `${entry.slice(1)}(?![\\p{L}\\p{N}])` : entry,
  ).join("|")})`,
  "iu",
);

/** Whether a word on the list was said. */
export const saysListedWord = (text: string): boolean => LISTENED.test(text.normalize("NFKC"));
