# Tone of the app's text

Write each language from the situation in the message description. Start with what the reader just did and what they can do next. [The glossary](../../packages/i18n/glossary.yaml) lists shared terms.

## Voice

- Plain and warm, the way a considerate person talks. Short sentences. No exclamation marks, no emoji in running text.
- Address the reader directly and informally: Finnish *sinä* (mostly through verb forms, without the pronoun), Swedish *du*. Never the formal plural.
- Calm, not urgent. Nothing in the app hurries anyone: no "don't miss out", no countdowns in words, no streak or score language (CLAUDE.md, Product constraints).
- Say what happened and what the person can do next. Never blame ("you entered an invalid…"); describe ("that date is not valid").
- Rejection-adjacent moments (a pass, no match, the end of a queue) are neutral and kind. They never judge the reader or the other person.
- A screen does not explain itself in words. No tagline, helper line or secondary label where the layout could say it (#581). A fact that protects a person keeps its words.

## Finnish and Swedish

- Idiomatic over literal. If the English sentence structure sounds translated, restructure it.
- Established Finnish and Swedish words over anglicisms, where an ordinary person would use them on a phone. Technical surfaces (the smoke screen) may keep "API" and "commit".
- Gender-neutral throughout. Finnish is by nature; in Swedish avoid constructions that force *han/hon*.
- Finnish runs about a third longer than English. Buttons and labels stay as short as the language allows; a description in `messages.yaml` says when space is tight.

## Examples from the app

| Situation | Suomi | English | Svenska |
|---|---|---|---|
| Before identification | Tunnistaudu suomalaisilla pankkitunnuksilla. | Verify your identity with a Finnish bank ID. | Identifiera dig med finländska bankkoder. |
| Choosing whom to meet | Ketä etsit? | Who are you looking for? | Vem söker du? |
| Signing in | Kirjaudu pankkitunnuksilla | Sign in with your bank | Logga in med bankkoder |
| A mutual like | Teistä tuli mätsi | It's a match | Ni har matchat |

In Finnish, read the question and its answers together. “Ketä etsit?” takes “Ketä tahansa”. In Finland Swedish, use “bankkoder” for the credentials issued by Finnish banks. In English, prefer a direct question like “Who are you looking for?” to a formal “Whom …?”.

## Formats (the field sheet's Formats line, #150)

- Dates are d.M.yyyy in every language: 19.9.2026. Never ISO (2026-09-19), never month first (9/19/2026), never a month name on a screen. `formatDate` in `packages/i18n`.
- Times are 24-hour with the language's own separator (14.14); a date with its time is `formatDateTime`, a time alone `formatTime`.
- A height is centimetres with the unit, `formatHeight` (171 cm); an age is a number of whole years and stands beside the name (`{name}, {years}`, #239); every account is bank-verified, so no text says so; a distance is a band said from the reader (Near you, Close to you, Around you, Far from you), never kilometres, and a place's name stands alone in the nominative, with no sentence built around it (ADR-061 §3, §5).
- A date or a number is never built from strings in a client; `pnpm lint` refuses `toLocaleDateString` and `Intl.DateTimeFormat` outside `packages/i18n`.

## Hard rules (checked by `pnpm i18n:check`)

- A dynamic value (`{name}`) stands only where it needs no inflection: after a colon, as a subject, in a list. Never "in {name}", never `{name}ssa`. A sentence that would need a case form is written so that it does not.
- ICU arguments are kept exactly as in the English source: same names, same plural and select structure, every plural category the language needs.
- Versioned legal texts (`legal.*`) keep their wording under `consent_version`. English binds, the Finnish carries a translation notice and Swedish readers see English (#208). The explanation above the consent's switch is ordinary copy, in all three (#973).
