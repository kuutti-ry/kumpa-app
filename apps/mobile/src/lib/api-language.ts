import type { RealLocale } from "@kuutti/i18n";

// The shared client runs outside React. LocaleProvider sets this before screens fetch data.
export let apiLanguage: RealLocale = "en";

export function setApiLanguage(language: RealLocale) {
  apiLanguage = language;
}
