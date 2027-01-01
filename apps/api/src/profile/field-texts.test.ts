import { CONSENT_VERSIONS, createI18n } from "@kuutti/i18n";
import {
  GUILD_GROUP_KEYS,
  HOBBY_PART_KEYS,
  PARTY_OPTIONS,
  PROFILE_FIELD_KEYS,
  PROFILE_FIELDS,
  SCHOOLS,
  schoolName,
} from "@kuutti/schema";
import { describe, expect, it } from "vitest";

// The registry of packages/schema names fields, options and hobby groups by
// key; their texts are messages.yaml entries with the same key (ADR-019 §3).
// Here, where both packages are dependencies: a field or an option without a
// text in every catalogue would reach a card as its key. The guilds and the
// vocational schools are the options with no text: each is named by its own
// name, the same in every language (#677, guilds.ts; #958, schools.ts), and the
// catalogues hold only "another guild", Helsinki's faculties and "another
// vocational school".

describe("the texts of the profile registry", () => {
  const i18n = createI18n({ locale: "en" });
  const has = (locale: string, key: string) =>
    i18n.getResource(locale, "translation", key) !== undefined;

  it("exist in English, Finnish and Swedish for every field, option, part of the hobbies and faculty", () => {
    const named = SCHOOLS.filter((school) => schoolName(school) !== null).map(
      (school) => `profile.option.university.${school}`,
    );
    const keys = [
      ...PROFILE_FIELD_KEYS.map((field) => `profile.field.${field}`),
      ...PROFILE_FIELD_KEYS.flatMap((field) => {
        const spec = PROFILE_FIELDS[field];
        return field !== "guild" && (spec.kind === "single" || spec.kind === "multi")
          ? spec.options.map((option) => `profile.option.${field}.${option}`)
          : [];
      }),
      ...HOBBY_PART_KEYS.map((part) => `profile.hobbyPart.${part}`),
      ...GUILD_GROUP_KEYS.map((group) => `profile.guildGroup.${group}`),
      "profile.guild.other",
    ].filter((key) => !named.includes(key));
    expect(keys.length).toBeGreaterThan(200);
    expect(keys).toContain("profile.option.university.haaga_helia");
    expect(keys).toContain("profile.option.university.voc_other");
    expect(keys).toContain("profile.guildGroup.social_sciences");
    const missing = ["en", "fi", "sv"].flatMap((locale) =>
      keys.filter((key) => !has(locale, key)).map((key) => `${locale}: ${key}`),
    );
    expect(missing).toEqual([]);
    // One name, in one place: a text beside a school's own could only drift from it.
    expect(named.length).toBeGreaterThan(50);
    expect(named.filter((key) => has("fi", key))).toEqual([]);
  });

  it("bind the special-category answers to a wording with a version of its own", () => {
    expect(CONSENT_VERSIONS.special_category).toMatch(/^\d{4}-\d{2}-/);
    expect(has("en", "legal.special_category.summary")).toBe(true);
    expect(has("fi", "legal.special_category.summary")).toBe(true);
  });

  it("lists the parties in the order of their Finnish names, none of them last", () => {
    // People know the parties by name and logo (#213); the order is the Finnish names' (ADR-019 §3).
    const finnish = (option: string) =>
      String(i18n.getResource("fi", "translation", `profile.option.politics.${option}`));
    const collator = new Intl.Collator("fi");
    expect([...PARTY_OPTIONS]).toEqual(
      [...PARTY_OPTIONS].sort((a, b) => collator.compare(finnish(a), finnish(b))),
    );
    expect(PROFILE_FIELDS.politics.options.slice(PARTY_OPTIONS.length)).toEqual(["none_of_them"]);
  });
});
