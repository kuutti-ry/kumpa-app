import { buildInfo, buildRelease } from "./build";

// The version and the commit a build names (#172, #287).

describe("buildInfo", () => {
  it("takes the counted version and the commit from extra, before app.json's version", () => {
    expect(
      buildInfo({ version: "1.2.3", extra: { version: "0.19.0", commit: "abc1234" } }),
    ).toEqual({ version: "0.19.0", commit: "abc1234" });
  });

  it("falls back to app.json's version when extra has none", () => {
    expect(buildInfo({ version: "1.2.3", extra: {} })).toEqual({ version: "1.2.3", commit: null });
  });

  it("names nothing for an empty or a wrong-typed value, or no config at all", () => {
    expect(buildInfo({ extra: { version: "", commit: "" } })).toEqual({
      version: null,
      commit: null,
    });
    expect(buildInfo({ extra: { version: 19, commit: ["abc"] } })).toEqual({
      version: null,
      commit: null,
    });
    expect(buildInfo(null)).toEqual({ version: null, commit: null });
    expect(buildInfo(undefined)).toEqual({ version: null, commit: null });
  });
});

describe("buildRelease", () => {
  it("distinguishes updates installed on the same native build", () => {
    const version = "0.127.0";
    expect(buildRelease({ version, extra: { version: "0.147.0", commit: "0d6a5a9" } })).toBe(
      "0.147.0-0d6a5a9",
    );
    expect(buildRelease({ version, extra: { version: "0.147.1", commit: "b0b06cc" } })).toBe(
      "0.147.1-b0b06cc",
    );
  });

  it.each([
    ["no config", null],
    ["only the store version", { version: "1.2.3", extra: { commit: "abc1234" } }],
    ["no commit", { extra: { version: "0.147.0" } }],
    ["no git checkout", { extra: { version: "0.147.0", commit: "unknown" } }],
  ] as const)("leaves Sentry's default release alone with %s", (_what, config) => {
    expect(buildRelease(config)).toBeUndefined();
  });
});
