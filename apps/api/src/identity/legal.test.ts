import { CONSENT_VERSIONS, legalLinkPath, legalPageUrl, legalSitePage } from "@kuutti/i18n";
import { createApp } from "../app.ts";
import { captureLogger, describe, expect, test, testConfig } from "../test/harness.ts";

// The app's links to the legal texts (#208, ADR-010 §4): the API sends the
// browser on to the website's page, and the browser keeps the anchor.

async function appWith(ctx: { client: Parameters<typeof createApp>[0]["db"] }) {
  const captured = await captureLogger();
  return createApp({ config: testConfig(), logger: captured.logger, db: ctx.client });
}

describe("the legal texts' links", () => {
  test.for([
    ["/legal/terms", "https://kumpa.fi/legal/terms/"],
    ["/legal/privacy", "https://kumpa.fi/legal/privacy/"],
  ] as const)(
    "%s goes to the website's page, with no session and nothing kept",
    async ([path, site], { ctx }) => {
      const app = await appWith(ctx);
      const res = await app.request(path);
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe(site);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(await res.text()).toBe("");
    },
  );

  // What the phone opens is the API's path; the browser adds its anchor to
  // where the API sends it, which has to be the address the site publishes
  // (`pnpm check:legal-versions`).
  test("the app's links land on the newest terms and notice in the reader's language, and on the sensitive answers at their version", async ({
    ctx,
  }) => {
    const app = await appWith(ctx);
    const version = CONSENT_VERSIONS.special_category ?? "";
    for (const [path, site] of [
      [legalLinkPath("terms", { locale: "en" }), `${legalSitePage("terms")}#en`],
      [legalLinkPath("privacy", { locale: "sv" }), `${legalSitePage("privacy")}#sv`],
      [legalLinkPath("special_category", { version }), legalPageUrl("special_category", version)],
    ] as const) {
      const link = new URL(path, "https://api.test");
      const res = await app.request(link.pathname);
      expect(res.status).toBe(302);
      expect(`${res.headers.get("location")}${link.hash}`).toBe(site);
    }
  });

  test.for([
    ["a kind that is read on another page", "/legal/special_category"],
    ["a kind that is gone", "/legal/research"],
    ["the shelf", "/legal"],
    ["a page with a trailing slash", "/legal/terms/"],
    ["a page of the site that is no legal text", "/legal/bylaws"],
  ] as const)("%s is not a link of the app's, and goes nowhere", async ([, path], { ctx }) => {
    const app = await appWith(ctx);
    const res = await app.request(path);
    expect(res.status).toBe(404);
    expect(res.headers.get("location")).toBeNull();
  });

  test("only a read is answered", async ({ ctx }) => {
    const app = await appWith(ctx);
    const res = await app.request("/legal/terms", { method: "POST" });
    expect(res.status).toBe(404);
    expect(res.headers.get("location")).toBeNull();
  });
});
