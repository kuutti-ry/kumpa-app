/**
 * @jest-environment node
 */
const { readdirSync, readFileSync } = require("node:fs");
const { dirname, join } = require("node:path");
const { stripVTControlCharacters } = require("node:util");

// pnpm-workspace.yaml overrides the diff 7 and the ts-deepmerge 6 under
// eas-cli, each across a major (GHSA-73rr-hh4g-fpgx and GHSA-87mf-gv2c-c62c,
// fixed in diff 8 and ts-deepmerge 8 alone). eas-cli's own diff printer is
// called here, so that it reaches the diff the override hands it: it is what
// `eas fingerprint:compare` shows a changed file with, the command by which
// eas-build.yml decides a native build (it asks for JSON there, which stops
// short of the printer). A diff that stops answering fails here and not in
// that command. The answers are those of diff 7.0.0, read from a clean install
// of the lockfile before the override. ts-deepmerge 8 does not answer its one
// call, by a default export it no longer has, in `eas new`, which nothing here
// runs; what is held is that no other file of eas-cli asks for either package,
// so a release of eas-cli that begins to fails here first. Goes with the
// override.
const build = join(dirname(require.resolve("eas-cli/package.json")), "build");
const { abridgedDiff } = require(join(build, "fingerprint", "diff.js"));

const json = (value) => JSON.stringify(value, null, 2);

/** What eas-cli prints for two texts, without its colours. */
function printed(before, after, context) {
  const lines = [];
  const log = jest.spyOn(console, "log").mockImplementation((...args) => {
    lines.push(args.join(" "));
  });
  try {
    if (context === undefined) abridgedDiff(before, after);
    else abridgedDiff(before, after, context);
  } finally {
    log.mockRestore();
  }
  return stripVTControlCharacters(lines.join("\n"));
}

/** The files of eas-cli's build whose text matches, as paths inside it. */
function filesWith(pattern) {
  return readdirSync(build, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".js"))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => pattern.test(readFileSync(file, "utf8")))
    .map((file) => file.slice(build.length + 1))
    .sort();
}

describe("the diff eas-cli prints, through the diff the override gives it", () => {
  // What it is, the two texts, the lines of context, and what is printed.
  // `eas fingerprint:compare` asks for no context and hands JSON pretty-printed.
  it.each([
    [
      "eas-cli's own example",
      "Line1\nLine2\nLine3",
      "Line1\nLineX\nLine3",
      1,
      "@@ -1,3 +1,3 @@\n Line1\n-Line2\n+LineX\n Line3",
    ],
    [
      "a changed value",
      json({ a: 1, b: 2, c: 3 }),
      json({ a: 1, b: 5, c: 3 }),
      0,
      '@@ -3,1 +3,1 @@\n-  "b": 2,\n+  "b": 5,',
    ],
    [
      "two changes apart",
      json({ a: 1, b: 2, c: 3, d: 4, e: 5 }),
      json({ a: 9, b: 2, c: 3, d: 4, e: 8 }),
      0,
      '@@ -2,1 +2,1 @@\n-  "a": 1,\n+  "a": 9,\n@@ -6,1 +6,1 @@\n-  "e": 5\n+  "e": 8',
    ],
    [
      "two changes apart, with the context eas-cli gives when asked for none",
      "a\nb\nc\nd\ne\nf\ng\nh\ni",
      "A\nb\nc\nd\ne\nf\ng\nh\nI",
      undefined,
      "@@ -1,3 +1,3 @@\n-a\n+A\n b\n c\n@@ -7,3 +7,3 @@\n g\n h\n-i\n+I",
    ],
    [
      "lines added",
      "one\ntwo",
      "one\ntwo\nthree\nfour",
      0,
      "@@ -2,1 +2,3 @@\n-two\n+two\n+three\n+four",
    ],
    ["lines removed", "one\ntwo\nthree\nfour", "one\nfour", 0, "@@ -2,2 +2,0 @@\n-two\n-three"],
    ["a text where there was none", "", "one\ntwo", 0, "@@ -1,0 +1,2 @@\n+one\n+two"],
    ["no text where there was one", "one\ntwo", "", 0, "@@ -1,2 +1,0 @@\n-one\n-two"],
    ["the same text twice", "one\ntwo", "one\ntwo", 0, ""],
    ["no text at all", "", "", 0, ""],
    [
      "text outside ASCII",
      "nimi: Kumpa\nkieli: suomi",
      "nimi: Kumpa\nkieli: på svenska 🦭",
      0,
      "@@ -2,1 +2,1 @@\n-kieli: suomi\n+kieli: på svenska 🦭",
    ],
  ])("prints %s as diff 7 had it printed", (_, before, after, context, expected) => {
    expect(printed(before, after, context)).toBe(expected);
  });
});

describe("who in eas-cli asks for the packages the override moves", () => {
  it("asks for diff in its diff printer alone, and there for diffLines alone", () => {
    expect(filesWith(/require\(["']diff["']\)/)).toEqual([join("fingerprint", "diff.js")]);
    const printer = readFileSync(join(build, "fingerprint", "diff.js"), "utf8");
    expect([...new Set(printer.match(/diff_1\.\w+/g))]).toEqual(["diff_1.diffLines"]);
  });

  it("asks for ts-deepmerge in the project files of `eas new` alone, which that command alone loads", () => {
    expect(filesWith(/require\(["']ts-deepmerge["']\)/)).toEqual([
      join("commandUtils", "new", "projectFiles.js"),
    ]);
    expect(filesWith(/require\(["'][./\w-]*\/projectFiles["']\)/)).toEqual([
      join("commands", "project", "new.js"),
    ]);
  });
});
