import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// The command lines themselves (#55): what a wrong invocation must refuse
// before it touches messages.yaml. Each runs the script as CI and a person do.

const root = resolve(import.meta.dirname, "..");
const run = (script: string, args: string[]) => {
  const result = spawnSync(process.execPath, [resolve(root, "scripts", script), ...args], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GITHUB_ACTIONS: "false" },
  });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
};

describe("pnpm i18n:check", () => {
  it.each<[string, RegExp]>([
    ["--release=", /Option '--release' does not take an argument/],
    ["--release=true", /Option '--release' does not take an argument/],
    ["--relase", /Unknown option '--relase'/],
    ["release", /Unexpected argument 'release'/],
  ])(
    "refuses %s rather than running the check without the release rules (#235)",
    (arg, message) => {
      const result = run("check.ts", [arg]);
      expect(result.code).toBe(1);
      expect(result.out).toMatch(message);
      expect(result.out).not.toMatch(/i18n:check.*: \d+ keys/);
    },
  );
});

describe("pnpm check:legal-versions", () => {
  // Each refusal comes before the site is asked, so none of these reaches the network.
  it.each<[string[], RegExp]>([
    [["--file="], /--file takes a value/],
    [["--file"], /Option '--file <value>' argument missing/],
    [["--fiel", "x.json"], /Unknown option '--fiel'/],
    [["x.json"], /Unexpected argument 'x\.json'/],
  ])("refuses %j rather than checking the deployed file (#235)", (args, message) => {
    const result = run("check-legal-versions.ts", args);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(message);
    expect(result.out).not.toMatch(/check:legal-versions: the app's consent versions/);
  });
});
