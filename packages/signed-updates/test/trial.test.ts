import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, it } from "vitest";

// Whether phones still take our updates is the update library's to say, and no
// test here runs it: only the trial does, by hand (ADR-088, Consequences). An
// upgrade that skipped it would leave every deploy green and every phone
// refusing, so the version it was run with is written down and held here.
it("the trial was run with the update library the app has", () => {
  const app = createRequire(new URL("../../../apps/mobile/package.json", import.meta.url));
  const { version } = app("expo-updates/package.json") as { version: string };
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const [, tried] = /^Last run with `expo-updates` (\S+), on /m.exec(readme) ?? [];
  expect(
    tried,
    `the app has expo-updates ${version}: repeat the trial (packages/signed-updates/README.md) and write the version there`,
  ).toBe(version);
});
