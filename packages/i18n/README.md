# @kuutti/i18n

The app and API ship the wording on `main` (#55). Edit [messages.yaml](messages.yaml) directly. Each message shares a meaning and a set of arguments across languages. Use the [tone guide](../../docs/i18n/tone.md) and [glossary](glossary.yaml) for phrasing.

## Changing a message

1. Choose a semantic key like `profile.bio.required`. Explain where it appears and what people need to know in `description`. Write `fi`, `en` and `sv` for that situation.
2. Keep names and user values in the nominative. Use ICU for plurals. If a button has a fixed amount of space, give it a `max_length` in visible characters.
3. Run `pnpm i18n:check --release` and `pnpm i18n:build`. Commit the YAML and generated files together. Update any tests and Maestro flows that use the words.
4. Use the typed key through `t()`, for example `t("errors.rate_limited", { seconds })`. The compiler checks keys and argument types.

The moderation panel (`admin.*`) is English only (TD-17). Versioned `legal.*` text is in English and Finnish (ADR-010 §20). Swedish readers see the English legal wording. Changing what a person accepts also changes its consent version.

## Languages

The first screen offers English, Suomi and Svenska before the questions and consents. Settings also offers the phone default. The app uses the first supported language on the phone, then English if none match. It sends its choice to the API and bank chooser.

Stadin slangi (`fi-x-stadi`) is a preview choice in Settings (#521). Optional `slangi` text belongs only on keys that `isSlangKey` allows. Other keys use Finnish. The API, bank and consent records use Finnish for Stadi. Development builds also offer `en-XA` to test long text.

## What is where

| path | what |
|---|---|
| `messages.yaml`, `glossary.yaml` | the text and the product vocabulary |
| `src/generated/` | one catalogue per locale, the `en-XA` pseudo-locale, and `MessageKey` / `MessageParams`; generated, committed |
| `src/index.ts` | `createI18n`, `typedT`, `resolveLocale`, `realLocale`, `parseAcceptLanguage`, `formatDate`, `formatNumber` |
| `src/react.tsx` (`@kuutti/i18n/react`) | `createReactI18n`, `I18nProvider`, `useT` for app and admin; the API never imports it |
| `src/pseudo.ts` (`@kuutti/i18n/pseudo`) | the `en-XA` catalogue, a separate entry so only a dev build bundles it |
| `src/legal.ts` | `LEGAL_SITE`, `legalPageUrl`: the full text of a legal wording on the website, at the anchor of its version; `legalLinkPath`: the app's link to it, through the API's redirect (#208, ADR-010 §21) |
| `scripts/` | `build`, `check` (`--release`), `check:ui-strings` (part of `pnpm lint`), `check-legal-versions` (`pnpm check:legal-versions`) |

## Checks

CI runs `pnpm i18n:check --release` on pull requests. It checks language coverage, ICU arguments and branches, tags, inflection, invisible characters, unexpected contact details, fixed lengths and draft consent wording. CI rebuilds the catalogues and checks for drift. `pnpm lint` checks client TSX for inline text and date formatting.

`pnpm check:legal-versions` (CI job `i18n`, #208, ADR-010 §4): each kind's version in `CONSENT_VERSIONS` is the one the website publishes in `https://kumpa.fi/legal/versions.json`, the app's link to the full text (`legalPageUrl`) is the address the site gives for it, and the site's sensitive-answers text is this package's `legal.<kind>.title` and summary in the language the site names as the one that counts (by the site's fingerprint, `siteFingerprint`). The site's full English page binds and leads: a new version is published there first, and the app follows with the same `consent_version`. `--file <path>` reads a local copy instead of the deployed file.
