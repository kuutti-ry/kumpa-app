import type { RealLocale } from "./locales.ts";

/**
 * Where the full text of each legal wording is read (#208, ADR-010 §4): the
 * website (`kuutti-ry/kumpa-app-site`). The terms and the privacy notice are
 * linked as they stand there today (§26). The sensitive answers' consent is
 * worded in the app too, and is linked at the anchor of the version this
 * build has. The site's build publishes the address of each in
 * /legal/versions.json, and the app's CI holds these to it
 * (`pnpm check:legal-versions`). A link to the public site, not a web surface
 * of the product (CLAUDE.md rule 8).
 *
 * The app does not link the site itself: it opens the API's `/legal/<page>`,
 * which sends the browser on to the site's page (ADR-010 §4, amendment of
 * 2026-11-17), so the site can move without a build of the app.
 */
const LEGAL_SITE = "https://kumpa.fi";

/** The versions the site publishes: the API reads the terms' and the privacy notice's, and CI the sensitive answers'. */
export const LEGAL_VERSIONS_URL = `${LEGAL_SITE}/legal/versions.json`;

/**
 * How the site names a version in force: the year, the month and which one of
 * that month, `2026-12-3`. The API takes no other for one, a draft's least of all.
 */
export const LEGAL_VERSION = /^\d{4}-\d{2}-\d{1,3}$/;

/** The page each kind is read on: the sensitive answers are on the privacy page. */
const PAGE = {
  terms: "terms",
  privacy: "privacy",
  special_category: "privacy",
} as const;

export type LegalTextKind = keyof typeof PAGE;

/** The pages of the legal texts: the API answers for each (`/legal/terms`, `/legal/privacy`). */
export type LegalPage = (typeof PAGE)[LegalTextKind];
export const LEGAL_PAGES: readonly LegalPage[] = ["terms", "privacy"];

export const isLegalTextKind = (kind: string): kind is LegalTextKind => Object.hasOwn(PAGE, kind);

/** A legal page on the website: `https://kumpa.fi/legal/privacy/`. */
export function legalSitePage(page: LegalPage): string {
  return `${LEGAL_SITE}/legal/${page}/`;
}

/** The full text of a kind on the site, at the anchor of a version: `https://kumpa.fi/legal/privacy/#special_category-2026-11-1`. */
export function legalPageUrl(kind: LegalTextKind, version: string): string {
  return `${legalSitePage(PAGE[kind])}#${kind}-${version}`;
}

/**
 * The app's link to a text, through the API: the newest there is in the
 * reader's language, `/legal/terms#sv`, or a version of it,
 * `/legal/privacy#special_category-2026-11-1`. The site's `language.js` reads
 * both, and opens in Finnish without one. The browser keeps the fragment across
 * the API's redirect (RFC 9110 §10.2.2).
 */
export function legalLinkPath(
  kind: LegalTextKind,
  at: { locale: RealLocale } | { version: string },
): string {
  const fragment = "locale" in at ? at.locale : `${kind}-${at.version}`;
  return `/legal/${PAGE[kind]}#${fragment}`;
}
