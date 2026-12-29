import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONSENT_VERSIONS } from "../src/generated/consent.ts";
import { en } from "../src/generated/en.ts";
import { isLegalTextKind, legalPageUrl } from "../src/legal.ts";
import { compile } from "./lib/compile.ts";
import { siteFingerprint } from "./lib/legal-versions.ts";
import { parseMessages } from "./lib/schema.ts";
import { disk, MESSAGES, REPO, ROOT, run } from "./run-in-process.ts";

const SOURCE = `demo.greeting:
  en: Hello
  description: Greeting.
  fi: Hei
  sv: Hej
demo.bye:
  en: Goodbye
  description: Last screen.
  fi: Näkemiin
  sv: Hej då
admin.title:
  en: Admin
  description: English only.
`;

beforeEach(() => {
  disk.files.clear();
  disk.written.clear();
  disk.made.length = 0;
  disk.files.set(MESSAGES, SOURCE);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("pnpm i18n:build", () => {
  it("writes the compiled modules of messages.yaml to src/generated", async () => {
    const result = await run("build.ts");
    expect(result.code).toBe(0);
    const out = resolve(ROOT, "src", "generated");
    expect(disk.made).toEqual([out]);
    const expected = compile(parseMessages(SOURCE));
    expect([...disk.written.keys()].sort()).toEqual(
      Object.keys(expected)
        .map((file) => resolve(out, file))
        .sort(),
    );
    expect(disk.written.get(resolve(out, "fi.ts"))).toBe(expected["fi.ts"]);
    expect(result.out).toEqual(["✔ i18n:build: 3 keys to src/generated"]);
  });

  it("compiles nothing from a file that breaks the rules", async () => {
    disk.files.set(MESSAGES, `${SOURCE}demo.save:\n  en: Save\n  description: A button.\n`);
    const result = await run("build.ts");
    expect(result.code).toBe(1);
    expect(result.err).toEqual(["✖ demo.save: no fi text", "✖ demo.save: no sv text"]);
    expect(disk.written.size).toBe(0);
  });
});

describe("pnpm i18n:check", () => {
  it.each([[], ["--release"], ["--", "--release"]].map((args) => ({ args })))(
    "passes ordinary app text with $args",
    async ({ args }) => {
      const result = await run("check.ts", args);
      expect(result.code).toBe(0);
      expect(result.out).toEqual([
        `✔ i18n:check${args.length ? " --release" : ""}: 3 keys, 0 errors`,
      ]);
    },
  );

  it("checks for draft legal text after pnpm's --", async () => {
    disk.files.set(
      MESSAGES,
      SOURCE +
        'legal.special_category.title:\n  en: DRAFT Terms\n  fi: Ehdot\n  description: Terms\n  consent_version: "1"\n',
    );
    const result = await run("check.ts", ["--", "--release"]);
    expect(result.code).toBe(1);
    expect(result.err).toEqual([
      "✖ legal.special_category.title: legal text is still a draft (1); a release needs the final wording",
    ]);
  });

  it("annotates the pull request in GitHub Actions, escaped so a text cannot start a command", async () => {
    disk.files.set(
      MESSAGES,
      SOURCE.replace("  en: Hello\n", '  en: "Hello\\n::stop-commands::x"\n'),
    );
    const result = await run("check.ts", ["--release"], { GITHUB_ACTIONS: "true" });
    expect(result.code).toBe(1);
    expect(result.err.every((line) => line.startsWith("::error::"))).toBe(true);
    expect(result.err.join("\n")).not.toMatch(/\n::stop-commands/);
  });

  it("stops on a file that does not parse, with the reason", async () => {
    disk.files.set(MESSAGES, "Hello: world\n");
    const result = await run("check.ts");
    expect(result.code).toBe(1);
    expect(result.err[0]).toMatch(/^✖ messages\.yaml is not valid:/);
  });
});

describe("pnpm check:legal-versions", () => {
  // The site's /legal/versions.json as its build writes it (#208): the
  // sensitive answers at this app's version, fingerprinted from its own
  // wording, which the site carries as it is, in the language the site says
  // counts (the English), and the terms and the privacy notice at versions of
  // the site's own (#911, ADR-010 §26); `moved` replaces one kind's entry.
  // The network is a stand-in.
  const DEPLOYED = "https://kumpa.fi/legal/versions.json";
  const hashOf = (kind: string) =>
    kind === "special_category"
      ? siteFingerprint(en[`legal.${kind}.title`] ?? "", en[`legal.${kind}.summary`] ?? "")
      : "0123456789abcdef";
  const versions = (moved: Record<string, unknown> = {}) =>
    JSON.stringify({
      ...Object.fromEntries(
        Object.entries({
          ...CONSENT_VERSIONS,
          terms: "2099-01-1",
          privacy: "2099-02-1",
        }).map(([kind, version]) => [
          kind,
          {
            version,
            hash: hashOf(kind),
            language: "en",
            url: isLegalTextKind(kind) ? legalPageUrl(kind, version) : "",
            dated: "2026-10-17",
          },
        ]),
      ),
      ...moved,
    });
  const site = vi.fn(async (_url: string, _init?: RequestInit) => new Response(versions()));

  beforeEach(() => {
    site.mockClear();
    site.mockImplementation(async () => new Response(versions()));
    vi.stubGlobal("fetch", site);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("passes when the deployed site has the app's version of the consent and a version of each of its own texts, at the app's links", async () => {
    const result = await run("check-legal-versions.ts");
    expect(result.code).toBe(0);
    expect(site).toHaveBeenCalledTimes(1);
    expect(site.mock.calls[0]?.[0]).toBe(DEPLOYED);
    expect(result.out).toEqual([
      `✔ check:legal-versions: the app's consent versions are the site's (${DEPLOYED}): ` +
        Object.entries(CONSENT_VERSIONS)
          .map(([kind, version]) => `${kind} ${version}`)
          .join(", "),
    ]);
  });

  it("fails when the site published a version the app does not carry: the deliberate mismatch", async () => {
    site.mockImplementation(
      async () =>
        new Response(
          versions({
            special_category: {
              version: "2099-01-1",
              hash: "0123456789abcdef",
              language: "en",
              url: "https://kumpa.fi/legal/privacy/#special_category-2099-01-1",
            },
          }),
        ),
    );
    const result = await run("check-legal-versions.ts");
    expect(result.code).toBe(1);
    expect(result.err).toEqual([
      expect.stringMatching(
        `^✖ special_category: the app carries ${CONSENT_VERSIONS.special_category}, the site publishes 2099-01-1`,
      ),
      `✖ check:legal-versions: the app's consent versions are not the site's (${DEPLOYED})`,
    ]);
    expect(result.out).toEqual([]);
  });

  it("fails when the site's sensitive-answers text is not this app's wording in the site's language under the same version", async () => {
    site.mockImplementation(
      async () =>
        new Response(
          versions({
            special_category: {
              version: CONSENT_VERSIONS.special_category,
              hash: "72a206b59f5659c5",
              language: "en",
              url: legalPageUrl("special_category", CONSENT_VERSIONS.special_category ?? ""),
            },
          }),
        ),
    );
    const result = await run("check-legal-versions.ts");
    expect(result.code).toBe(1);
    expect(result.err[0]).toMatch(
      /^✖ special_category: the site's text of .* \(en, 72a206b59f5659c5\) is not this app's legal\.special_category\.title and summary in that language/,
    );
  });

  it("fails rather than passes when the site has not published the file", async () => {
    site.mockImplementation(async () => new Response("Not found", { status: 404 }));
    const result = await run("check-legal-versions.ts");
    expect(result.code).toBe(1);
    expect(result.err).toEqual([
      `✖ the site's versions (${DEPLOYED}) could not be read: ${DEPLOYED} answered 404`,
    ]);
  });

  it("reads a local copy with --file, after the -- pnpm passes through, and never the network", async () => {
    disk.files.set("/site/dist/legal/versions.json", versions());
    const result = await run("check-legal-versions.ts", [
      "--",
      "--file",
      "/site/dist/legal/versions.json",
    ]);
    expect(result.code).toBe(0);
    expect(result.out[0]).toMatch(/are the site's \(\/site\/dist\/legal\/versions\.json\)/);
    expect(site).not.toHaveBeenCalled();
  });

  it.each<[string, string | undefined, RegExp]>([
    ["a file that is not there", undefined, /could not be read: ENOENT/],
    ["a file that is not JSON", "<html></html>", /could not be read: is not JSON$/],
    ["a file without versions", '{"terms":{"url":"x"}}', /terms\.version: /],
  ])("stops on %s, with the reason", async (_, content, message) => {
    if (content !== undefined) disk.files.set("/fixture.json", content);
    const result = await run("check-legal-versions.ts", ["--file", "/fixture.json"]);
    expect(result.code).toBe(1);
    expect(result.err).toEqual([expect.stringMatching(message)]);
    expect(site).not.toHaveBeenCalled();
  });

  it("refuses --file with no value rather than checking the deployed file (#235)", async () => {
    const result = await run("check-legal-versions.ts", ["--file="]);
    expect(result).toMatchObject({ code: 1, err: ["✖ --file takes a value"] });
    expect(site).not.toHaveBeenCalled();
  });

  it("annotates the pull request in GitHub Actions, escaped so a text cannot start a command", async () => {
    site.mockImplementation(
      async () =>
        new Response(
          versions({
            special_category: {
              version: "x\n::stop-commands::y",
              hash: "0123456789abcdef",
              language: "en",
              url: "u",
            },
          }),
        ),
    );
    const result = await run("check-legal-versions.ts", [], { GITHUB_ACTIONS: "true" });
    expect(result.code).toBe(1);
    expect(result.err[0]).toMatch(
      /^::error::special_category: the app carries .*%0A::stop-commands::y/,
    );
    expect(result.err.join("\n")).not.toMatch(/\n::stop-commands/);
  });
});

describe("pnpm lint's check:ui-strings", () => {
  const file = (path: string, text: string) => disk.files.set(resolve(REPO, path), text);

  beforeEach(() => {
    file("apps/mobile/app/index.tsx", "export const A = () => <Text>{t('home.title')}</Text>;\n");
    file("apps/mobile/src/lib/clock.ts", "export const now = () => Date.now();\n");
    file("apps/admin/src/App.tsx", "export const App = () => <main>{t('admin.title')}</main>;\n");
  });

  it("passes clean screens and says how many files it read", async () => {
    const result = await run("check-ui-strings.ts");
    expect(result.code).toBe(0);
    expect(result.out).toEqual([
      "✔ check:ui-strings: 3 files, no inline user-facing strings, no date formatted outside @kuutti/i18n",
    ]);
  });

  it("names an inline string and a date formatted outside the package, by file, line and column", async () => {
    file(
      "apps/mobile/src/features/home/Card.tsx",
      "const x = 1;\nexport const C = () => <Text>Hello</Text>;\n",
    );
    file(
      "apps/admin/src/lib/when.ts",
      "export const when = (d: Date) =>\n  d.toLocaleDateString();\n",
    );
    const result = await run("check-ui-strings.ts");
    expect(result.code).toBe(1);
    expect(result.err).toEqual([
      expect.stringMatching(
        /^✖ apps\/mobile\/src\/features\/home\/Card\.tsx:2:\d+ inline string "Hello" \(.+\): add a key to packages\/i18n\/messages\.yaml and use t\(\)$/,
      ),
      "✖ apps/admin/src/lib/when.ts:2:5 date formatted outside @kuutti/i18n (toLocaleDateString(): use formatDate, formatDateTime or formatTime, d.M.yyyy on every screen",
    ]);
  });

  it.each([
    ["Intl.DateTimeFormat", "new Intl.DateTimeFormat('fi').format(d)", 5],
    ["dateStyle", "d.toString({ dateStyle: 'short' })", 14],
    ["timeStyle", "x({ timeStyle : 'short' })", 5],
    ["toLocaleTimeString", "d.toLocaleTimeString ()", 3],
    ["toUTCString", "d.toUTCString()", 3],
  ])("refuses %s in code", async (_, code, column) => {
    file("apps/mobile/src/x.ts", `const d = new Date();\n${code};\n`);
    const result = await run("check-ui-strings.ts");
    expect(result.err).toEqual([
      expect.stringMatching(new RegExp(`^✖ apps/mobile/src/x\\.ts:2:${column} `)),
    ]);
  });

  it("lets a comment name the API, and leaves tests and test folders alone", async () => {
    file(
      "apps/mobile/src/notes.ts",
      "// toLocaleDateString() is banned here\n/* Intl.DateTimeFormat\n   dateStyle: no */\nexport {};\n",
    );
    file("apps/mobile/src/Card.test.tsx", "<Text>Hello</Text>; d.toLocaleDateString();\n");
    file("apps/mobile/src/test/render.tsx", "<Text>Hello</Text>;\n");
    file("apps/mobile/src/readme.md", "toLocaleDateString()\n");
    expect((await run("check-ui-strings.ts")).code).toBe(0);
  });

  it("annotates the file in GitHub Actions", async () => {
    file("apps/admin/src/Bad.tsx", "export const B = () => <p>Hi</p>;\n");
    const result = await run("check-ui-strings.ts", [], { GITHUB_ACTIONS: "true" });
    expect(result.err).toEqual([
      expect.stringMatching(
        /^::error file=apps\/admin\/src\/Bad\.tsx,line=1,col=\d+::inline string "Hi"/,
      ),
    ]);
  });
});
