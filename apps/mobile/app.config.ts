import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * app.json is the configuration. This file only stamps the git commit of the
 * JavaScript being exported or built into `extra.commit`, and the counted
 * version of the root package.json into `extra.version`, so the app can name
 * its own version in Settings and its release to the error tracker (#10, #172). CI sets
 * GITHUB_SHA, EAS builders EAS_BUILD_GIT_COMMIT_HASH, a checkout answers git.
 * The fingerprint skips `extra` (fingerprint.config.js): a new commit or a
 * new counted version is never a native change and never spends a build;
 * app.json's own `version` is the store's and moves with native batches.
 *
 * It also adds what the phone's own system says for the app, from
 * messages.yaml's `native.*` keys through the i18n build's native.json
 * (#418): English in Info.plist, where the lock's plugin finds the Face ID
 * purpose, and every language in `locales`, which iOS shows by the phone's
 * language (app.json's CFBundleAllowMixedLocalizations). Those are native:
 * a changed text moves the fingerprint, as it must.
 */
type NativeStrings = Record<string, { ios?: Record<string, string> }>;

function nativeStrings(): NativeStrings {
  return JSON.parse(
    readFileSync(join(__dirname, "../../packages/i18n/src/generated/native.json"), "utf8"),
  ) as NativeStrings;
}
function countedVersion(): string {
  const root = JSON.parse(readFileSync(join(__dirname, "../../package.json"), "utf8")) as {
    version?: unknown;
  };
  return typeof root.version === "string" ? root.version : "0.0.0";
}
function commit(): string {
  const fromEnv = process.env.GITHUB_SHA ?? process.env.EAS_BUILD_GIT_COMMIT_HASH;
  if (fromEnv) return fromEnv.slice(0, 7);
  try {
    return execSync("git rev-parse --short=7 HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return "unknown";
  }
}

/**
 * Where the store's build asks for its updates, and the root certificate it
 * holds them to (ADR-088 §6). The address is in every installed production
 * app, so it never changes without a new store build.
 */
const PRODUCTION_UPDATES = "https://updates.kumpa.fi/manifest";
const UPDATES_ROOT = "./updates-root.crt";

/**
 * Production's updates are signed and ours; staging's and development's are
 * Expo's, as app.json has them. Two things switch the settings on, both
 * needed: the root in the repository, and UPDATES_URL, which only EAS's
 * environment `production` has, for the build, and GitHub's `prod`, for the
 * export of its update, with one value, so the two have one runtime version. A
 * build of the profile `production` that has one without the other stops here:
 * it would be a store build that takes anybody's unsigned update from Expo.
 */
function signedUpdates(config: Partial<ExpoConfig>): Partial<ExpoConfig> {
  const root = join(__dirname, UPDATES_ROOT);
  const url = process.env.UPDATES_URL;
  const forStore = process.env.EAS_BUILD_PROFILE === "production";
  if (!existsSync(root)) {
    if (forStore && url) {
      throw new Error(
        `UPDATES_URL is set and ${UPDATES_ROOT} is not in this commit: the build would take unsigned updates (ADR-088 §6)`,
      );
    }
    return {};
  }
  if (forStore && url !== PRODUCTION_UPDATES) {
    throw new Error(
      `UPDATES_URL is ${url ? `"${url}"` : "not set"}: a production build needs ${PRODUCTION_UPDATES} from EAS's environment production (ADR-088 §6)`,
    );
  }
  if (!url) return {};
  return {
    updates: {
      ...config.updates,
      url,
      codeSigningCertificate: UPDATES_ROOT,
      codeSigningMetadata: { keyid: "signer", alg: "rsa-v1_5-sha256" },
      // EAS names the channel only in builds that ask Expo; the app knows by
      // it that it is the store's (src/lib/environment.ts).
      requestHeaders: { "expo-channel-name": "production" },
    },
    plugins: [
      ...(config.plugins ?? []),
      // The fingerprint has the path of the root and not what is in it. An app
      // with another root takes other updates, so its hash goes in as well.
      [
        "./plugins/withSignerCertificate.js",
        { root: createHash("sha256").update(readFileSync(root)).digest("hex") },
      ],
    ],
  };
}

export default ({ config }: ConfigContext): ExpoConfig => {
  const strings = nativeStrings();
  return {
    ...(config as ExpoConfig),
    ...signedUpdates(config),
    ios: { ...config.ios, infoPlist: { ...config.ios?.infoPlist, ...strings.en?.ios } },
    locales: Object.fromEntries(
      Object.entries(strings).map(([locale, platforms]) => [locale, { ios: platforms.ios ?? {} }]),
    ),
    extra: { ...config.extra, commit: commit(), version: countedVersion() },
  };
};
