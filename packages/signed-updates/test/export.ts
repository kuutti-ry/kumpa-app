import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** What apps/mobile/scripts/export-update.sh writes, small, with the paths a real one has. */
export const ADDRESS = "https://updates.example/manifest";
export const RUNTIMES = { ios: "a".repeat(40), android: "b".repeat(40) };

export const app = (address = ADDRESS) => ({
  name: "Kumpa",
  owner: "kuutti",
  slug: "kuutti",
  updates: { url: address },
  extra: { eas: { projectId: "the-project" }, commit: "abc1234", version: "0.166.0" },
});

export const metadata = () => ({
  version: 0,
  bundler: "metro",
  fileMetadata: {
    ios: {
      bundle: "_expo/static/js/ios/entry-1.hbc",
      assets: [
        { path: "assets/0a32", ext: "png" },
        { path: "assets/7d40", ext: "ttf" },
      ],
    },
    android: {
      bundle: "_expo/static/js/android/entry-2.hbc",
      assets: [
        { path: "assets/0a32", ext: "png" },
        { path: "assets/9c11", ext: "bin" },
      ],
    },
  },
});

export const FILES: Record<string, Buffer> = {
  "_expo/static/js/ios/entry-1.hbc": Buffer.from("the iPhone's code, ".repeat(500)),
  "_expo/static/js/android/entry-2.hbc": Buffer.from("Android's code, ".repeat(500)),
  "assets/0a32": Buffer.from([137, 80, 78, 71, 0, 255]),
  "assets/7d40": Buffer.from("a stand-in for a typeface"),
  "assets/9c11": Buffer.from("something else"),
};

export function writeExport(
  dir: string,
  changed: { app?: unknown; metadata?: unknown; runtimes?: unknown } = {},
): void {
  const write = (path: string, bytes: Buffer | string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), bytes);
  };
  for (const [path, bytes] of Object.entries(FILES)) write(`dist/${path}`, bytes);
  write("dist/metadata.json", JSON.stringify(changed.metadata ?? metadata()));
  write("app.json", JSON.stringify(changed.app ?? app()));
  write("runtime.json", JSON.stringify(changed.runtimes ?? RUNTIMES));
}
