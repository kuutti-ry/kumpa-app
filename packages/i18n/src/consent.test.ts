import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CONSENT_TEXT_HASHES,
  CONSENT_TEXT_LOCALES,
  CONSENT_VERSIONS,
} from "./generated/consent.ts";
import {
  isLegalTextKind,
  LEGAL_PAGES,
  legalLinkPath,
  legalPageUrl,
  legalSitePage,
} from "./legal.ts";

/**
 * A wording and its version move together (#46, #208, ADR-010 §4): an edit
 * to a legal.* text that keeps the version would let every existing consent
 * silently cover the new wording, whether the edit is to the English, which
 * binds, or to the Finnish, which a Finnish phone shows. When this test
 * fails, either bump the consent_version of that kind and update the row
 * here, or revert the text. The terms and the privacy notice are agreed to as
 * the website has them, and have no version here (§26).
 */
const GOLDEN: Record<string, { version: string; hash: string }> = {
  special_category: { version: "2026-11-1", hash: "2dec874099c7169d" },
};

describe("consent versions", () => {
  // The app says that the English counts above a legal text read in Finnish
  // and nowhere else (SensitiveConsent, on the walk before the bank, the terms
  // and onboarding): a Swedish phone reads
  // the English itself. A wording in a third language is a translation too,
  // and those screens have to say so of it before it lands here.
  it("names the consent worded in the app and no other, in English and Finnish and in no other language", () => {
    expect(Object.keys(CONSENT_VERSIONS)).toEqual(["special_category"]);
    expect(CONSENT_TEXT_LOCALES).toEqual({ special_category: ["en", "fi"] });
  });

  it("changes the version whenever a wording changes, in English or in Finnish", () => {
    expect(
      Object.fromEntries(
        Object.entries(CONSENT_VERSIONS).map(([kind, version]) => [
          kind,
          { version, hash: CONSENT_TEXT_HASHES[kind] },
        ]),
      ),
    ).toEqual(GOLDEN);
  });

  // The site's anchors (kumpa-app-site, #208): the sensitive answers are read
  // on the privacy page.
  it("links the consent to the site's page at the anchor of the version this app carries", () => {
    expect(
      Object.fromEntries(
        Object.entries(CONSENT_VERSIONS).map(([kind, version]) => [
          kind,
          isLegalTextKind(kind) ? legalPageUrl(kind, version) : null,
        ]),
      ),
    ).toEqual({
      special_category: `https://kumpa.fi/legal/privacy/#special_category-${CONSENT_VERSIONS.special_category}`,
    });
    expect(isLegalTextKind("toString")).toBe(false);
  });

  // The phone opens the API's path (ADR-010 §4, amendment of 2026-11-17),
  // which sends it to the site's page; the anchor rides along.
  it("links the app to the API's page of each kind, in the reader's language or at the anchor of a version", () => {
    expect(legalLinkPath("terms", { locale: "sv" })).toBe("/legal/terms#sv");
    expect(legalLinkPath("privacy", { locale: "fi" })).toBe("/legal/privacy#fi");
    expect(legalLinkPath("special_category", { version: "2026-11-1" })).toBe(
      "/legal/privacy#special_category-2026-11-1",
    );
    expect(LEGAL_PAGES.map(legalSitePage)).toEqual([
      "https://kumpa.fi/legal/terms/",
      "https://kumpa.fi/legal/privacy/",
    ]);
  });

  // The website's CI reads CONSENT_VERSIONS out of this module on main
  // (appVersionsFrom in kumpa-app-site src/lib/consent.ts: this expression,
  // then JSON of what the braces hold without its last comma). A change of
  // the generator's shape fails here first; change the site's reader with it
  // and merge that first, or the site's CI goes red on its next run (#208).
  it("keeps CONSENT_VERSIONS in the shape the website's mirror check reads", () => {
    const source = readFileSync(new URL("./generated/consent.ts", import.meta.url), "utf8");
    const block = /export const CONSENT_VERSIONS\b[^=]*=\s*\{([^}]*)\};/.exec(source);
    expect(block).not.toBeNull();
    expect(JSON.parse(`{${(block?.[1] ?? "").trim().replace(/,$/, "")}}`)).toEqual(
      CONSENT_VERSIONS,
    );
  });
});
