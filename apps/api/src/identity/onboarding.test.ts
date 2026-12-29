import { gender } from "@kuutti/db";
import {
  ConsentsResponse,
  GENDERS,
  ONBOARDING_STEPS,
  OnboardingStatus,
  ProfileResponse,
} from "@kuutti/schema";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { ageInYears } from "../profile/index.ts";
import { signedInAccount, withMatchingConfig } from "../test/account.ts";
import { exportOf } from "../test/export.ts";
import { captureLogger, jsonHeaders, type TestContext, test, testConfig } from "../test/harness.ts";
import { fixturePng, testMediaDeps } from "../test/media.ts";
import { CURRENT_CONSENT_VERSIONS, EARLIER_CONSENT_DAYS_KEY } from "./consent-versions.ts";
import { activationWaitsFor, missingSteps, shownLocale } from "./onboarding.ts";
import { CONSENT_CHURN_PER_DAY } from "./repo.ts";

// features/identity/onboarding.feature (#46, #146, ADR-010).

async function appWith(ctx: TestContext) {
  const { logger, lines } = await captureLogger();
  const media = testMediaDeps({ concurrency: 2 });
  return {
    app: createApp({ config: testConfig(), logger, db: ctx.client, media: media.deps }),
    logs: lines,
  };
}
type App = Awaited<ReturnType<typeof appWith>>["app"];
type Headers = Record<string, string>;

const consent = (app: App, headers: Headers, kind: string, version: string) =>
  app.request("/consents", {
    method: "POST",
    headers: jsonHeaders(headers),
    body: JSON.stringify({ kind, version, locale: "fi" }),
  });
const status = async (app: App, headers: Headers) =>
  OnboardingStatus.parse(await (await app.request("/onboarding", { headers })).json());
const consentRows = async (ctx: TestContext, accountId: string, kind?: string) => {
  const { rows } = await ctx.client.query<{ n: string }>(
    "SELECT count(*) AS n FROM consent WHERE account_id = $1 AND ($2::consent_kind IS NULL OR kind = $2)",
    [accountId, kind ?? null],
  );
  return Number(rows[0]?.n ?? 0);
};

const putHome = (app: App, headers: Headers, postalCode: string) =>
  app.request("/account/home", {
    method: "PUT",
    headers: jsonHeaders(headers),
    body: JSON.stringify({ postalCode }),
  });

/** The privacy notice's version before (#911), and its days as good as endless or none, so that no test waits on today's date. */
const PRIVACY_BEFORE = "2026-12-2";
const NOT_OVER = { [EARLIER_CONSENT_DAYS_KEY]: 100_000 };
const OVER = { [EARLIER_CONSENT_DAYS_KEY]: 0 };

/** Every answer activation needs but the home, in the order the app asks (#146). */
async function answerUpToTheHome(app: App, headers: Headers, versions = {}) {
  const { terms, privacy } = { ...CURRENT_CONSENT_VERSIONS, ...versions };
  await consent(app, headers, "terms", terms);
  await consent(app, headers, "privacy", privacy);
  await app.request("/account/gender", {
    method: "PUT",
    headers: jsonHeaders(headers),
    body: JSON.stringify({ gender: "woman" }),
  });
  // The seek answer needs the special-category consent (ADR-019 §4): the app records it on the same screen.
  await consent(app, headers, "special_category", CURRENT_CONSENT_VERSIONS.special_category);
  await app.request("/preferences", {
    method: "PUT",
    headers: jsonHeaders(headers),
    body: JSON.stringify({ seeks: ["man", "non_binary"], ageWindow: { min: 25, max: 35 } }),
  });
}

/** Every answer activation needs, the home last: its write sets the one pond (ADR-061 §8). */
async function onboard(app: App, headers: Headers, versions: { privacy?: string } = {}) {
  await answerUpToTheHome(app, headers, versions);
  expect((await putHome(app, headers, "00530")).status).toBe(200);
}

const PROFILE = {
  displayName: "Aino",
  bio: "A bio long enough to count for completeness, which is fifty characters.",
  fields: { intent: "casual", height: 170, education: "kandi", languages: ["fi"] },
  prompts: [
    { key: "sunday", answer: "A long breakfast." },
    { key: "ask_me", answer: "The bees." },
    { key: "forest", answer: "Chanterelles." },
  ],
};
const putProfile = (app: App, headers: Headers, body: unknown) =>
  app.request("/profile", {
    method: "PUT",
    headers: jsonHeaders(headers),
    body: JSON.stringify(body),
  });
const profileOf = async (app: App, headers: Headers) =>
  ProfileResponse.parse(await (await app.request("/profile", { headers })).json());
const declare = (app: App, headers: Headers, gender: string) =>
  app.request("/account/gender", {
    method: "PUT",
    headers: jsonHeaders(headers),
    body: JSON.stringify({ gender }),
  });
/** A profile with an identity label, and a hide on it (#515). */
const LABELLED = {
  ...PROFILE,
  fields: { ...PROFILE.fields, identityLabel: "genderfluid" },
  hiddenFields: ["identityLabel"],
};
async function uploadPhotos(app: App, headers: Headers, n: number) {
  for (let i = 0; i < n; i += 1) {
    const form = new FormData();
    const bytes = await fixturePng(48 + i, 48);
    form.append("photo", new Blob([new Uint8Array(bytes)], { type: "image/png" }), "p.png");
    const response = await app.request("/photos", { method: "POST", headers, body: form });
    expect(response.status).toBe(201);
  }
}

describe("onboarding and consents", () => {
  test("A consent for a version that no longer counts is refused", async ({ ctx }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client, undefined, { state: "registered" });
    const refused = await consent(app, a.headers, "terms", "2020-01-old");
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
      "agreement_outdated",
    );
    expect(await consentRows(ctx, a.accountId)).toBe(0);
    const accepted = await consent(app, a.headers, "terms", CURRENT_CONSENT_VERSIONS.terms);
    expect(accepted.status).toBe(200);
    const body = ConsentsResponse.parse(await accepted.json());
    expect(body.consents).toMatchObject([
      { kind: "terms", version: CURRENT_CONSENT_VERSIONS.terms, locale: "fi", withdrawnAt: null },
    ]);
    expect(body.currentVersions).toEqual(CURRENT_CONSENT_VERSIONS);
    expect((await status(app, a.headers)).consents.terms).toBe(CURRENT_CONSENT_VERSIONS.terms);
  });

  test("The privacy notice's version before counts until its days are over", async ({ ctx }) => {
    await withMatchingConfig(ctx.client, NOT_OVER);
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client, undefined, { state: "registered" });
    await onboard(app, a.headers, { privacy: PRIVACY_BEFORE });
    const inside = await status(app, a.headers);
    expect(inside.missing).not.toContain("privacy");
    expect(inside.missing).not.toContain("terms");
    expect(inside.state).toBe("active");
    // An installed app holds these two against each other before it saves what it kept (save-held.ts).
    expect(inside.consents.privacy).toBe(PRIVACY_BEFORE);
    expect(inside.currentVersions).toEqual({
      ...CURRENT_CONSENT_VERSIONS,
      privacy: PRIVACY_BEFORE,
    });
    // The list of consents names the newest wording to whoever asks.
    const listed = ConsentsResponse.parse(
      await (await app.request("/consents", { headers: a.headers })).json(),
    );
    expect(listed.currentVersions).toEqual(CURRENT_CONSENT_VERSIONS);

    await withMatchingConfig(ctx.client, OVER);
    const after = await status(app, a.headers);
    expect(after.missing).toContain("privacy");
    expect(after.missing).not.toContain("terms");
    expect(after.consents.privacy).toBeNull();
    expect(after.currentVersions).toEqual(CURRENT_CONSENT_VERSIONS);
    expect((await consent(app, a.headers, "privacy", PRIVACY_BEFORE)).status).toBe(409);
    expect(await consentRows(ctx, a.accountId, "privacy")).toBe(1);
  });

  test("an app with both texts from before is let on with both, until their days are over (#910)", async ({
    ctx,
  }) => {
    await withMatchingConfig(ctx.client, NOT_OVER);
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client, undefined, { state: "registered" });
    const before = { terms: "2026-11-1", privacy: PRIVACY_BEFORE };
    await onboard(app, a.headers, before);
    const inside = await status(app, a.headers);
    expect(inside.state).toBe("active");
    expect(inside.consents).toMatchObject(before);
    expect(inside.currentVersions).toEqual({ ...CURRENT_CONSENT_VERSIONS, ...before });

    await withMatchingConfig(ctx.client, OVER);
    const after = await status(app, a.headers);
    expect(after.missing).toEqual(expect.arrayContaining(["terms", "privacy"]));
    expect(after.currentVersions).toEqual(CURRENT_CONSENT_VERSIONS);
  });

  test("while one of the two texts is to be agreed to, the status names the newest version of both (#911)", async ({
    ctx,
  }) => {
    await withMatchingConfig(ctx.client, NOT_OVER);
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client, undefined, { state: "registered" });
    await consent(app, a.headers, "privacy", PRIVACY_BEFORE);
    const shown = await status(app, a.headers);
    expect(shown.consents).toMatchObject({ terms: null, privacy: PRIVACY_BEFORE });
    expect(shown.missing).toContain("terms");
    expect(shown.currentVersions).toEqual(CURRENT_CONSENT_VERSIONS);
  });

  test("the newest version is recorded over the one before, and stands (#911)", async ({ ctx }) => {
    await withMatchingConfig(ctx.client, NOT_OVER);
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    await consent(app, a.headers, "terms", CURRENT_CONSENT_VERSIONS.terms);
    // The same version twice is one row, the one before as the newest.
    await consent(app, a.headers, "privacy", PRIVACY_BEFORE);
    await consent(app, a.headers, "privacy", PRIVACY_BEFORE);
    expect(await consentRows(ctx, a.accountId, "privacy")).toBe(1);
    await ctx.client.query(
      "UPDATE consent SET given_at = given_at - interval '1 day' WHERE account_id = $1",
      [a.accountId],
    );
    await consent(app, a.headers, "privacy", CURRENT_CONSENT_VERSIONS.privacy);
    expect(await consentRows(ctx, a.accountId, "privacy")).toBe(2);
    const shown = await status(app, a.headers);
    expect(shown.consents.privacy).toBe(CURRENT_CONSENT_VERSIONS.privacy);
    expect(shown.currentVersions).toEqual(CURRENT_CONSENT_VERSIONS);
  });

  test("An app with the version before takes nothing from a newer consent", async ({ ctx }) => {
    await withMatchingConfig(ctx.client, NOT_OVER);
    const { app, logs } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const b = await signedInAccount(ctx.client);
    await consent(app, a.headers, "privacy", CURRENT_CONSENT_VERSIONS.privacy);
    const older = await consent(app, a.headers, "privacy", PRIVACY_BEFORE);
    expect(older.status).toBe(200);
    expect(ConsentsResponse.parse(await older.json()).consents).toMatchObject([
      { kind: "privacy", version: CURRENT_CONSENT_VERSIONS.privacy, withdrawnAt: null },
    ]);
    expect(logs().filter((l) => l.msg === "consent given")).toHaveLength(1);
    expect((await status(app, a.headers)).consents.privacy).toBe(CURRENT_CONSENT_VERSIONS.privacy);
    // Another person's newer consent is no reason to write nothing for this one.
    await consent(app, b.headers, "privacy", PRIVACY_BEFORE);
    expect((await status(app, b.headers)).consents.privacy).toBe(PRIVACY_BEFORE);
  });

  test("of two active consents the newer version stands, whichever was written last (#911)", async ({
    ctx,
  }) => {
    // Two phones at once: the older app's request can take its time later and the lock first.
    await withMatchingConfig(ctx.client, NOT_OVER);
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    await consent(app, a.headers, "terms", CURRENT_CONSENT_VERSIONS.terms);
    await ctx.client.query(
      `INSERT INTO consent (account_id, kind, version, locale_shown, given_at)
       VALUES ($1, 'privacy', $2, 'fi', now()), ($1, 'privacy', $3, 'fi', now() + interval '1 second')`,
      [a.accountId, CURRENT_CONSENT_VERSIONS.privacy, PRIVACY_BEFORE],
    );
    expect((await status(app, a.headers)).consents.privacy).toBe(CURRENT_CONSENT_VERSIONS.privacy);
    await withMatchingConfig(ctx.client, OVER);
    const after = await status(app, a.headers);
    expect(after.consents.privacy).toBe(CURRENT_CONSENT_VERSIONS.privacy);
    expect(after.missing).not.toContain("privacy");
  });

  test("The sensitive answers' consent counts in its current wording alone", async ({ ctx }) => {
    await withMatchingConfig(ctx.client, NOT_OVER);
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    for (const version of ["2026-10-1", PRIVACY_BEFORE]) {
      const refused = await consent(app, a.headers, "special_category", version);
      expect(refused.status).toBe(409);
      expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
        "agreement_outdated",
      );
    }
    // Nor do the terms take the privacy notice's version.
    expect((await consent(app, a.headers, "terms", PRIVACY_BEFORE)).status).toBe(409);
    expect(await consentRows(ctx, a.accountId)).toBe(0);
  });

  test("The same consent is recorded once", async ({ ctx }) => {
    const { app, logs } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    await consent(app, a.headers, "privacy", CURRENT_CONSENT_VERSIONS.privacy);
    await consent(app, a.headers, "privacy", CURRENT_CONSENT_VERSIONS.privacy);
    expect(await consentRows(ctx, a.accountId, "privacy")).toBe(1);
    expect(logs().filter((l) => l.msg === "consent given")).toHaveLength(1);
  });

  test("The special-category consent can be withdrawn and given again", async ({ ctx }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const version = CURRENT_CONSENT_VERSIONS.special_category;
    await consent(app, a.headers, "special_category", version);
    const withdrawn = await app.request("/consents/special_category", {
      method: "DELETE",
      headers: a.headers,
    });
    expect(withdrawn.status).toBe(200);
    expect(ConsentsResponse.parse(await withdrawn.json()).consents[0]?.withdrawnAt).not.toBeNull();
    expect((await status(app, a.headers)).consents.specialCategory).toBeNull();
    await consent(app, a.headers, "special_category", version);
    const { rows } = await ctx.client.query<{ withdrawn_at: Date | null }>(
      "SELECT withdrawn_at FROM consent WHERE account_id = $1 AND kind = 'special_category' ORDER BY given_at",
      [a.accountId],
    );
    expect(rows.map((r) => r.withdrawn_at !== null)).toEqual([true, false]);
    expect((await status(app, a.headers)).consents.specialCategory).toBe(version);
  });

  test("Terms and privacy have no withdrawal route", async ({ ctx }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    await consent(app, a.headers, "terms", CURRENT_CONSENT_VERSIONS.terms);
    // research: a kind taken out with research (#208, ADR-071), withdrawn no more.
    for (const kind of ["terms", "privacy", "research", "anything"]) {
      expect(
        (await app.request(`/consents/${kind}`, { method: "DELETE", headers: a.headers })).status,
      ).toBe(400);
    }
    expect(await consentRows(ctx, a.accountId, "terms")).toBe(1);
  });

  test("The account becomes active when every required answer is there", async ({ ctx }) => {
    const { app, logs } = await appWith(ctx);
    const a = await signedInAccount(ctx.client, undefined, { state: "registered" });
    const before = await status(app, a.headers);
    expect(before).toMatchObject({
      state: "registered",
      complete: false,
      missing: [...ONBOARDING_STEPS],
      // signedInAccount registers the account as born 1990-06; the default age window is built around this.
      age: ageInYears(1990, 6, new Date()),
    });
    await app.request("/account/gender", {
      method: "PUT",
      headers: jsonHeaders(a.headers),
      body: JSON.stringify({ gender: "non_binary" }),
    });
    expect((await status(app, a.headers)).missing).toEqual(
      ONBOARDING_STEPS.filter((step) => step !== "gender"),
    );
    await answerUpToTheHome(app, a.headers);
    const waiting = await status(app, a.headers);
    expect(waiting.state).toBe("registered");
    expect(waiting.missing).toEqual([
      "name",
      "height",
      "home",
      "education",
      "languages",
      "intent",
      "photos",
      "prompts",
    ]);
    expect((await putHome(app, a.headers, "00530")).status).toBe(200);
    const after = await status(app, a.headers);
    // Active on the six of ADR-010 §6; the profile steps of the sheet stay open (#146).
    expect(after).toMatchObject({
      state: "active",
      complete: false,
      missing: ["name", "height", "education", "languages", "intent", "photos", "prompts"],
      gender: "woman",
      home: { town: { fi: "Helsinki", sv: "Helsingfors" }, area: { fi: "Kallio", sv: "Berghäll" } },
      preferences: { seeks: ["man", "non_binary"], ageWindow: { min: 25, max: 35 } },
      consents: { specialCategory: CURRENT_CONSENT_VERSIONS.special_category },
    });
    const { rows } = await ctx.client.query<{ state: string }>(
      "SELECT state FROM account WHERE id = $1",
      [a.accountId],
    );
    expect(rows[0]?.state).toBe("active");
    expect(logs().filter((l) => l.msg === "account activated")).toHaveLength(1);
    // Read again: still active, activated once.
    expect((await status(app, a.headers)).state).toBe("active");
    expect(logs().filter((l) => l.msg === "account activated")).toHaveLength(1);
    // Nothing in the log says whom the person seeks or which gender they declared.
    expect(JSON.stringify(logs())).not.toContain("non_binary");
  });

  test("The home is a required step, missing until a postal code is given", async ({ ctx }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client, undefined, { state: "registered" });
    await answerUpToTheHome(app, a.headers);
    expect((await putProfile(app, a.headers, PROFILE)).status).toBe(200);
    const before = await status(app, a.headers);
    expect(before.missing).toEqual(["home", "photos"]);
    expect(before.state).toBe("registered");
    expect(before.home).toBeNull();
    expect((await putHome(app, a.headers, "00530")).status).toBe(200);
    const after = await status(app, a.headers);
    expect(after.state).toBe("active");
    expect(after.missing).toEqual(["photos"]);
  });

  test("Erasure removes the preferences and the consents and blanks the gender", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client, undefined, { state: "registered" });
    await onboard(app, a.headers);
    expect(await consentRows(ctx, a.accountId)).toBe(3);
    const deleted = await app.request("/account/delete", {
      method: "POST",
      headers: jsonHeaders(a.headers),
      body: JSON.stringify({ confirm: true }),
    });
    expect(deleted.status).toBe(204);
    const preferences = await ctx.client.query("SELECT 1 FROM preferences WHERE account_id = $1", [
      a.accountId,
    ]);
    expect(preferences.rows).toHaveLength(0);
    // ADR-010 §14: the rows go with the account.
    expect(await consentRows(ctx, a.accountId)).toBe(0);
    const { rows } = await ctx.client.query<{
      state: string;
      gender: string | null;
      home_place: string | null;
    }>("SELECT state, gender, home_place FROM account WHERE id = $1", [a.accountId]);
    expect(rows[0]).toEqual({ state: "deleted", gender: null, home_place: null });
  });

  test("The export lists gender, preferences and every consent", async ({ ctx }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client, undefined, { state: "registered" });
    await onboard(app, a.headers);
    // Withdrawn and given again: the seek answer goes with the withdrawal and is given anew.
    await app.request("/consents/special_category", { method: "DELETE", headers: a.headers });
    await consent(app, a.headers, "special_category", CURRENT_CONSENT_VERSIONS.special_category);
    await app.request("/preferences", {
      method: "PUT",
      headers: jsonHeaders(a.headers),
      body: JSON.stringify({ seeks: ["man", "non_binary"], ageWindow: { min: 25, max: 35 } }),
    });
    const exported = await exportOf(app, a.headers);
    expect(exported.account.gender).toBe("woman");
    expect(exported.preferences).toEqual({
      seeks: ["man", "non_binary"],
      ageWindow: { min: 25, max: 35 },
    });
    expect(exported.consents.map((c) => [c.kind, c.withdrawnAt !== null])).toEqual([
      ["terms", false],
      ["privacy", false],
      ["special_category", true],
      ["special_category", false],
    ]);
  });

  test("A change of gender is possible once in the cadence", async ({ ctx }) => {
    const { app, logs } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const declare = (gender: string) =>
      app.request("/account/gender", {
        method: "PUT",
        headers: jsonHeaders(a.headers),
        body: JSON.stringify({ gender }),
      });
    expect((await declare("woman")).status).toBe(204);
    expect((await status(app, a.headers)).nextChange.gender).toBeNull();
    expect((await declare("man")).status).toBe(204);
    const from = (await status(app, a.headers)).nextChange.gender;
    expect(from).not.toBeNull();
    expect(Date.parse(from as string)).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    const refused = await declare("non_binary");
    expect(refused.status).toBe(429);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
      "change_too_soon",
    );
    expect((await status(app, a.headers)).gender).toBe("man");
    expect((await declare("man")).status).toBe(204);
    expect((await status(app, a.headers)).nextChange.gender).toBe(from);
    // The values stay out of the log, the refusal included.
    expect(JSON.stringify(logs())).not.toContain("non_binary");
  });

  test("A change away from non-binary clears the identity label", async ({ ctx }) => {
    const { app, logs } = await appWith(ctx);
    const a = await signedInAccount(ctx.client, "a");
    const b = await signedInAccount(ctx.client, "b");
    for (const who of [a, b]) {
      expect((await declare(app, who.headers, "non_binary")).status).toBe(204);
      expect((await putProfile(app, who.headers, LABELLED)).status).toBe(200);
    }
    expect((await declare(app, a.headers, "woman")).status).toBe(204);
    const { profile } = await profileOf(app, a.headers);
    expect(profile?.fields).toEqual(PROFILE.fields);
    expect(profile?.hiddenFields).toEqual(["identityLabel"]);
    expect(profile?.displayName).toBe(PROFILE.displayName);
    expect(profile?.bio).toBe(PROFILE.bio);
    expect((await status(app, a.headers)).gender).toBe("woman");
    // The caller's alone (rule 6).
    expect((await profileOf(app, b.headers)).profile?.fields.identityLabel).toBe("genderfluid");
    // What was left stays out of the log: a line of its own would say it.
    expect(JSON.stringify(logs())).not.toContain("genderfluid");
    expect(logs().filter((l) => l.msg === "gender declared")).toHaveLength(3);
    expect(logs().filter((l) => /label/i.test(l.msg ?? ""))).toEqual([]);
  });

  test("the label stays through the same answer again, a change between other genders and a refused change", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const same = await signedInAccount(ctx.client, "same");
    await declare(app, same.headers, "non_binary");
    await putProfile(app, same.headers, LABELLED);
    const stored = await profileOf(app, same.headers);
    expect((await declare(app, same.headers, "non_binary")).status).toBe(204);
    expect(await profileOf(app, same.headers)).toEqual(stored);

    // The screens never offer it here, the API lets it through, and the rule is only about leaving non-binary.
    const other = await signedInAccount(ctx.client, "other");
    await declare(app, other.headers, "woman");
    await putProfile(app, other.headers, LABELLED);
    expect((await declare(app, other.headers, "man")).status).toBe(204);
    expect((await profileOf(app, other.headers)).profile?.fields.identityLabel).toBe("genderfluid");

    // The first change starts the limit, and a refusal changes nothing.
    const refused = await signedInAccount(ctx.client, "refused");
    await declare(app, refused.headers, "woman");
    await declare(app, refused.headers, "non_binary");
    await putProfile(app, refused.headers, LABELLED);
    expect((await declare(app, refused.headers, "man")).status).toBe(429);
    expect((await profileOf(app, refused.headers)).profile?.fields.identityLabel).toBe(
      "genderfluid",
    );
    expect((await status(app, refused.headers)).gender).toBe("non_binary");
  });

  test("a change away from non-binary writes nothing to a profile with no label, or none at all", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const updatedAt = async (accountId: string) => {
      const { rows } = await ctx.client.query<{ updated_at: Date }>(
        "SELECT updated_at FROM profile WHERE account_id = $1",
        [accountId],
      );
      return rows[0]?.updated_at;
    };
    const none = await signedInAccount(ctx.client, "no profile");
    await declare(app, none.headers, "non_binary");
    expect((await declare(app, none.headers, "man")).status).toBe(204);
    expect((await status(app, none.headers)).gender).toBe("man");
    expect(await updatedAt(none.accountId)).toBeUndefined();

    const bare = await signedInAccount(ctx.client, "no label");
    await declare(app, bare.headers, "non_binary");
    await putProfile(app, bare.headers, PROFILE);
    const before = await updatedAt(bare.accountId);
    expect((await declare(app, bare.headers, "man")).status).toBe(204);
    expect(await updatedAt(bare.accountId)).toEqual(before);
  });

  test("unauthenticated: 401 on every onboarding, consent, home and preference route", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    for (const [method, path] of [
      ["GET", "/onboarding"],
      ["PUT", "/account/gender"],
      ["GET", "/consents"],
      ["POST", "/consents"],
      ["DELETE", "/consents/special_category"],
      ["PUT", "/account/home"],
      ["GET", "/preferences"],
      ["PUT", "/preferences"],
    ] as const) {
      expect((await app.request(path, { method })).status, `${method} ${path}`).toBe(401);
    }
  });

  test("wrong user: the onboarding, gender and consent routes act on the caller only", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client, "a");
    const b = await signedInAccount(ctx.client, "b");
    // A answers; B's status, list and rows show none of it (rule 6).
    expect((await consent(app, a.headers, "terms", CURRENT_CONSENT_VERSIONS.terms)).ok).toBe(true);
    expect(
      (await consent(app, a.headers, "special_category", CURRENT_CONSENT_VERSIONS.special_category))
        .ok,
    ).toBe(true);
    await app.request("/account/gender", {
      method: "PUT",
      headers: jsonHeaders(a.headers),
      body: JSON.stringify({ gender: "woman" }),
    });
    const theirs = await status(app, b.headers);
    expect(theirs.consents.terms).toBeNull();
    expect(theirs.consents.specialCategory).toBeNull();
    expect(theirs.missing).toContain("gender");
    const listed = ConsentsResponse.parse(
      await (await app.request("/consents", { headers: b.headers })).json(),
    );
    expect(listed.consents).toEqual([]);
    expect(await consentRows(ctx, b.accountId)).toBe(0);
    // B's writes change B only: a gender, a consent and a withdrawal.
    await app.request("/account/gender", {
      method: "PUT",
      headers: jsonHeaders(b.headers),
      body: JSON.stringify({ gender: "man" }),
    });
    expect(
      (await consent(app, b.headers, "special_category", CURRENT_CONSENT_VERSIONS.special_category))
        .ok,
    ).toBe(true);
    expect(
      (await app.request("/consents/special_category", { method: "DELETE", headers: b.headers }))
        .ok,
    ).toBe(true);
    const { rows } = await ctx.client.query<{ id: string; gender: string | null }>(
      "SELECT id, gender FROM account WHERE id = ANY($1::uuid[]) ORDER BY id = $2 DESC",
      [[a.accountId, b.accountId], a.accountId],
    );
    expect(rows.map((r) => r.gender)).toEqual(["woman", "man"]);
    const hers = await status(app, a.headers);
    expect(hers.consents.specialCategory).not.toBeNull();
    expect(hers.consents.terms).not.toBeNull();
    expect(await consentRows(ctx, a.accountId)).toBe(2);
  });

  test("validation: a gender or a consent outside the closed lists is refused", async ({ ctx }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const post = (path: string, method: string, body: unknown) =>
      app.request(path, { method, headers: jsonHeaders(a.headers), body: JSON.stringify(body) });
    for (const [path, method, body] of [
      ["/account/gender", "PUT", { gender: "female" }],
      ["/account/gender", "PUT", { gender: "woman", extra: 1 }],
      ["/consents", "POST", { kind: "cookies", version: "1", locale: "fi" }],
      // The research opt-in's kind, taken out with research (#208, ADR-071).
      ["/consents", "POST", { kind: "research", version: "2026-09-draft-1", locale: "fi" }],
      [
        "/consents",
        "POST",
        { kind: "terms", version: CURRENT_CONSENT_VERSIONS.terms, locale: "de" },
      ],
      ["/account/home", "PUT", { postalCode: "not-a-code" }],
    ] as const) {
      const response = await post(path, method, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
    expect(await consentRows(ctx, a.accountId)).toBe(0);
  });

  test("The language on the row is one the wording exists in", async ({ ctx }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    // No Swedish legal text has been written: a Swedish phone read the English fallback.
    const response = await app.request("/consents", {
      method: "POST",
      headers: jsonHeaders(a.headers),
      body: JSON.stringify({
        kind: "terms",
        version: CURRENT_CONSENT_VERSIONS.terms,
        locale: "sv",
      }),
    });
    expect(response.status).toBe(200);
    expect(ConsentsResponse.parse(await response.json()).consents[0]?.locale).toBe("en");
    expect(shownLocale("terms", "fi")).toBe("fi");
    expect(shownLocale("terms", "sv")).toBe("en");
  });

  test("The special-category consent cannot be toggled without bound", async ({ ctx }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    const version = CURRENT_CONSENT_VERSIONS.special_category;
    for (let i = 0; i < CONSENT_CHURN_PER_DAY; i += 1) {
      expect((await consent(app, a.headers, "special_category", version)).status).toBe(200);
      await app.request("/consents/special_category", { method: "DELETE", headers: a.headers });
    }
    const refused = await consent(app, a.headers, "special_category", version);
    expect(refused.status).toBe(429);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
      "too_many_changes",
    );
    expect(await consentRows(ctx, a.accountId, "special_category")).toBe(CONSENT_CHURN_PER_DAY);
    // The list stays within the cap of the contract however many rows exist.
    const listed = ConsentsResponse.parse(
      await (await app.request("/consents", { headers: a.headers })).json(),
    );
    expect(listed.consents.length).toBeLessThanOrEqual(100);
  });

  test("A long consent history hides neither the required consents nor any proof row", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    await consent(app, a.headers, "terms", CURRENT_CONSENT_VERSIONS.terms);
    await consent(app, a.headers, "privacy", CURRENT_CONSENT_VERSIONS.privacy);
    // More rows than GET /consents lists, written straight in: the churn cap keeps a day to ten.
    await ctx.client.query(
      `INSERT INTO consent (account_id, kind, version, locale_shown, given_at, withdrawn_at)
       SELECT $1, 'special_category', $2, 'fi', now() + (g || ' seconds')::interval, now() + (g || ' seconds')::interval
       FROM generate_series(1, 120) AS g`,
      [a.accountId, CURRENT_CONSENT_VERSIONS.special_category],
    );
    const shown = await status(app, a.headers);
    expect(shown.consents.terms).toBe(CURRENT_CONSENT_VERSIONS.terms);
    expect(shown.consents.privacy).toBe(CURRENT_CONSENT_VERSIONS.privacy);
    expect(shown.missing).not.toContain("terms");
    const listed = ConsentsResponse.parse(
      await (await app.request("/consents", { headers: a.headers })).json(),
    );
    expect(listed.consents).toHaveLength(100);
    const exported = await exportOf(app, a.headers);
    expect(exported.consents).toHaveLength(122);
  });

  test("Withdrawing on an erased account writes nothing", async ({ ctx }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client);
    await consent(app, a.headers, "special_category", CURRENT_CONSENT_VERSIONS.special_category);
    await ctx.client.query("UPDATE account SET state = 'deleted' WHERE id = $1", [a.accountId]);
    const refused = await app.request("/consents/special_category", {
      method: "DELETE",
      headers: a.headers,
    });
    // The guard may already refuse the token of a deleted account; the writer refuses on its own too.
    expect([401, 404]).toContain(refused.status);
    const { rows } = await ctx.client.query(
      "SELECT 1 FROM consent WHERE account_id = $1 AND withdrawn_at IS NOT NULL",
      [a.accountId],
    );
    expect(rows).toHaveLength(0);
  });

  it("GENDERS mirrors the database enum", () => {
    expect([...GENDERS]).toEqual([...gender.enumValues]);
  });

  it("missingSteps names the open steps in the order the app asks them, and activation waits for six of them", () => {
    const nothing = {
      name: false,
      height: false,
      education: false,
      languages: false,
      intent: false,
      photos: false,
      prompts: false,
    };
    const none = missingSteps({
      gender: null,
      preferences: { seeks: null, ageWindow: null },
      home: null,
      terms: null,
      privacy: null,
      specialCategory: null,
      profile: nothing,
    });
    expect(none).toEqual([...ONBOARDING_STEPS]);
    const answered = {
      gender: "man" as const,
      preferences: { seeks: ["woman" as const], ageWindow: { min: 20, max: 30 } },
      home: {
        town: { fi: "Helsinki", sv: "Helsingfors" },
        area: null,
        showArea: false,
      },
      terms: "v",
      privacy: "v",
      specialCategory: "v",
      profile: {
        name: true,
        height: true,
        education: true,
        languages: true,
        intent: true,
        photos: true,
        prompts: true,
      },
    };
    expect(missingSteps(answered)).toEqual([]);
    // A seek answer without the special-category consent is no answer (ADR-019 §4);
    // the profile steps keep the flow open and never hold the state (ADR-010 §6, §10).
    const open = missingSteps({
      ...answered,
      specialCategory: null,
      profile: nothing,
    });
    expect(open).toEqual([
      "name",
      "height",
      "education",
      "languages",
      "seeks",
      "intent",
      "photos",
      "prompts",
    ]);
    expect(activationWaitsFor(open)).toEqual(["seeks"]);
    // Each of the profile's own steps is open for its own answer alone.
    for (const step of ["height", "education", "languages", "prompts"] as const) {
      expect(
        missingSteps({ ...answered, profile: { ...answered.profile, [step]: false } }),
        step,
      ).toEqual([step]);
    }
    // The home is asked before the bank since #681, and holds activation back (ADR-061 §1).
    const homeless = missingSteps({ ...answered, home: null });
    expect(homeless).toEqual(["home"]);
    expect(activationWaitsFor(homeless)).toEqual(["home"]);
  });

  test("The onboarding lists the profile steps, in the order the app asks them", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client, undefined, { state: "registered" });
    await onboard(app, a.headers);
    const missing = async () => (await status(app, a.headers)).missing;
    expect(await missing()).toEqual([
      "name",
      "height",
      "education",
      "languages",
      "intent",
      "photos",
      "prompts",
    ]);
    const answered = (many: number) =>
      putProfile(app, a.headers, { ...PROFILE, prompts: PROFILE.prompts.slice(0, many) });
    expect((await answered(0)).status).toBe(200);
    expect(await missing()).toEqual(["photos", "prompts"]);
    // Uploaded counts here, with the moderator still to look (ADR-006); the card waits for approval.
    await uploadPhotos(app, a.headers, 3);
    expect(await missing()).toEqual(["prompts"]);
    // One the person hides is not one of the two a card needs (the maintainer, 28/12/2026).
    const hide = (from: number) =>
      ctx.client.query("UPDATE photo SET hidden = position >= $2 WHERE account_id = $1", [
        a.accountId,
        from,
      ]);
    await hide(1);
    expect(await missing()).toEqual(["photos", "prompts"]);
    await hide(2);
    expect(await missing()).toEqual(["prompts"]);
    // Two questions are not three (#891).
    expect((await answered(2)).status).toBe(200);
    expect(await missing()).toEqual(["prompts"]);
    expect((await answered(3)).status).toBe(200);
    const done = await status(app, a.headers);
    expect(done.missing).toEqual([]);
    expect(done.complete).toBe(true);
    expect(done.state).toBe("active");
  });

  test("The seek consent is recorded with the answer and withdrawing it blanks the seek rows", async ({
    ctx,
  }) => {
    const { app, logs } = await appWith(ctx);
    const a = await signedInAccount(ctx.client, undefined, { state: "registered" });
    await onboard(app, a.headers);
    const saved = await putProfile(app, a.headers, {
      ...PROFILE,
      fields: { ...PROFILE.fields, politics: ["vihr"] },
    });
    expect(saved.status).toBe(200);
    const withdrawn = await app.request("/consents/special_category", {
      method: "DELETE",
      headers: a.headers,
    });
    expect(withdrawn.status).toBe(200);
    expect(
      ConsentsResponse.parse(await withdrawn.json()).consents.find(
        (c) => c.kind === "special_category",
      )?.withdrawnAt,
    ).not.toBeNull();
    const after = await status(app, a.headers);
    expect(after.preferences).toEqual({ seeks: null, ageWindow: { min: 25, max: 35 } });
    expect(after.consents.specialCategory).toBeNull();
    expect(after.missing).toContain("seeks");
    const profile = ProfileResponse.parse(
      await (await app.request("/profile", { headers: a.headers })).json(),
    );
    expect(profile.profile?.fields).toEqual(PROFILE.fields);
    expect(profile.profile?.specialCategoryConsent).toBeNull();
    expect(logs().filter((l) => l.msg === "special-category answers cleared")).toHaveLength(1);
    // The value never reached a log line (rule 5).
    expect(JSON.stringify(logs())).not.toContain("vihr");
  });
});

describe("onboarding and consents: the quiet branches", () => {
  test("Withdrawing a special-category consent that was never given takes no answer with it", async ({
    ctx,
  }) => {
    const { app, logs } = await appWith(ctx);
    const a = await signedInAccount(ctx.client, undefined, { state: "registered" });
    // A seek answer from before the consent existed (ADR-019 §4): no consent row to withdraw.
    await ctx.client.query(
      `INSERT INTO preferences (account_id, field, value, mode, include_unknown)
       VALUES ($1, 'seeks', '["man"]', 'hard', false)`,
      [a.accountId],
    );
    const res = await app.request("/consents/special_category", {
      method: "DELETE",
      headers: a.headers,
    });
    expect(res.status).toBe(200);
    expect(ConsentsResponse.parse(await res.json()).consents).toEqual([]);
    // Nothing was there, so nothing goes: the seek row stays.
    const seeks = await ctx.client.query(
      "SELECT value FROM preferences WHERE account_id = $1 AND field = 'seeks'",
      [a.accountId],
    );
    expect(seeks.rows).toEqual([{ value: ["man"] }]);
    expect(
      logs().filter((l) =>
        ["consent withdrawn", "special-category answers cleared"].includes(l.msg ?? ""),
      ),
    ).toEqual([]);
  });
});

describe("onboarding: what a sanctioned person reads (#307, ADR-024 §7)", () => {
  test("The onboarding status of a shadow-banned account says active and changes nothing", async ({
    ctx,
  }) => {
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client, "a");
    const changed = new Date("2026-10-01T08:30:00Z");
    await ctx.client.query(
      "UPDATE account SET state = 'shadow_banned', state_changed_at = $2 WHERE id = $1",
      [a.accountId, changed],
    );
    const res = await app.request("/onboarding", { headers: a.headers });
    expect(res.status).toBe(200);
    expect(OnboardingStatus.parse(await res.json()).state).toBe("active");
    // The read hides the ban; it neither lifts it nor moves the date.
    const { rows } = await ctx.client.query(
      "SELECT state, state_changed_at FROM account WHERE id = $1",
      [a.accountId],
    );
    expect(rows).toEqual([{ state: "shadow_banned", state_changed_at: changed }]);
  });

  test("The onboarding status of a paused account still says paused", async ({ ctx }) => {
    // Only a shadow ban is read as something else; a break is the person's own.
    const { app } = await appWith(ctx);
    const a = await signedInAccount(ctx.client, "a");
    await ctx.client.query(
      "UPDATE account SET state = 'paused', paused_from = 'shadow_banned' WHERE id = $1",
      [a.accountId],
    );
    expect((await status(app, a.headers)).state).toBe("paused");
  });
});
