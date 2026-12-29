import { SPECIAL_CATEGORY_CONSENT_VERSION } from "../profile/index.ts";
import { describe, expect, test } from "../test/harness.ts";
import { versionsInForce } from "./consent-versions.ts";

// legal-versions.test.ts holds which of the website's versions is in force (#911, ADR-010 §26).

describe("the versions in force", () => {
  test("the sensitive answers' is this build's, whatever the website's texts are at", async ({
    ctx,
  }) => {
    await ctx.client.query(
      "INSERT INTO legal_text (kind, version, seen_at) VALUES ('terms', '2099-01-1', clock_timestamp())",
    );
    expect((await versionsInForce(ctx.client)).special_category).toBe(
      SPECIAL_CATEGORY_CONSENT_VERSION,
    );
  });

  test.for(["terms", "privacy"] as const)(
    "with no version of the %s nothing is said to be agreed to",
    async (kind, { ctx }) => {
      await ctx.client.query("DELETE FROM legal_text WHERE kind = $1", [kind]);
      await expect(versionsInForce(ctx.client)).rejects.toThrow(
        `legal_text has no version of the ${kind}`,
      );
    },
  );
});
