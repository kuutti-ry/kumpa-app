/**
 * @jest-environment node
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

// intl-polyfill.native.ts runs on a phone alone: Metro picks it there, and Node,
// where the tests run, has every Intl API, so nothing else loads these packages.
// A major of one of them can move a file or change what the polyfill answers
// with nothing here noticing; this holds the files the phone asks for and the
// country names of the phone number's code (#511) through the polyfill itself.
const imports = [
  ...readFileSync(join(__dirname, "intl-polyfill.native.ts"), "utf8").matchAll(
    /^import "([^"]+)";$/gm,
  ),
].map((match) => match[1] as string);

describe("the Intl polyfills a phone loads", () => {
  it("are three, each with its data in the app's three languages where it has data", () => {
    expect(imports).toEqual([
      "@formatjs/intl-locale/polyfill.js",
      "@formatjs/intl-displaynames/polyfill.js",
      "@formatjs/intl-displaynames/locale-data/en.js",
      "@formatjs/intl-displaynames/locale-data/fi.js",
      "@formatjs/intl-displaynames/locale-data/sv.js",
      "@formatjs/intl-pluralrules/polyfill.js",
      "@formatjs/intl-pluralrules/locale-data/en.js",
      "@formatjs/intl-pluralrules/locale-data/fi.js",
      "@formatjs/intl-pluralrules/locale-data/sv.js",
    ]);
  });

  it.each(imports)("finds %s in what is installed", (specifier) => {
    expect(() => require.resolve(specifier)).not.toThrow();
  });
});

describe("country names on a phone without Intl.DisplayNames", () => {
  const real = Intl.DisplayNames;

  beforeAll(() => {
    // As Hermes has it: the polyfill installs itself only where the API is missing.
    Reflect.deleteProperty(Intl, "DisplayNames");
    jest.isolateModules(() => {
      for (const specifier of imports.filter((name) => name.includes("intl-displaynames"))) {
        require(specifier);
      }
    });
  });

  afterAll(() => {
    Object.defineProperty(Intl, "DisplayNames", {
      value: real,
      configurable: true,
      writable: true,
    });
  });

  it("come from the polyfill, not from Node", () => {
    expect(Intl.DisplayNames).not.toBe(real);
  });

  it.each([
    ["en", "FI", "Finland"],
    ["fi", "FI", "Suomi"],
    ["sv", "FI", "Finland"],
    ["en", "SE", "Sweden"],
    ["fi", "SE", "Ruotsi"],
    ["sv", "SE", "Sverige"],
    ["fi", "EE", "Viro"],
    ["sv", "DE", "Tyskland"],
  ])("in %s, %s is %s", (language, region, name) => {
    expect(new Intl.DisplayNames([language], { type: "region" }).of(region)).toBe(name);
  });

  it("refuse a code that is no region's shape", () => {
    expect(() => new Intl.DisplayNames(["fi"], { type: "region" }).of("Finland")).toThrow(
      RangeError,
    );
  });

  it("have data for the app's three languages and no other", () => {
    expect(Intl.DisplayNames.supportedLocalesOf(["de", "fi", "sv", "en"])).toEqual([
      "fi",
      "sv",
      "en",
    ]);
  });
});
