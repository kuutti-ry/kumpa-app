/**
 * @jest-environment node
 */
const { execFile } = require("node:child_process");
const {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { promisify } = require("node:util");

// Production's app takes signed updates from our own address, and every other
// build takes Expo's as before (ADR-088 §6). The root in the repository is one
// half of the switch, so the tests build a project of their own around a root
// of theirs: this app's files by links, and the certificate beside them. Each
// build is a process of its own: Jest's process.env is a copy, which the
// config that Expo loads never sees.
const app = join(__dirname, "..");
const repository = join(app, "../..");
const ADDRESS = "https://updates.kumpa.fi/manifest";
const EXPO = "https://u.expo.dev/aaea145c-d019-4411-988a-52772edf1fa8";
const ROOT = "-----BEGIN CERTIFICATE-----\na stand-in\n-----END CERTIFICATE-----\n";

const BUILD = `
const [project, asked] = process.argv.slice(1);
const { getConfig } = require(${JSON.stringify(require.resolve("expo/config"))});
const { compileModsAsync } = require(${JSON.stringify(require.resolve("expo/config-plugins"))});
const { createFingerprintAsync } = require(${JSON.stringify(require.resolve("@expo/fingerprint"))});
const config = (isModdedConfig) =>
  getConfig(project, { skipSDKVersionRequirement: true, isModdedConfig }).exp;
const compile = (platform) =>
  compileModsAsync(config(true), {
    projectRoot: project, introspect: true, platforms: [platform], assertMissingModProviders: false,
  }).then((compiled) => compiled._internal.modResults[platform]);
const answer = {
  url: async () => config(false).updates.url,
  native: async () => ({
    ios: (await compile("ios")).expoPlist,
    android: (await compile("android")).manifest,
  }),
  fingerprint: async () =>
    (await createFingerprintAsync(project, { platforms: ["android", "ios"] })).hash,
};
answer[asked]().then(
  (value) => process.stdout.write(JSON.stringify({ value })),
  (error) => process.stdout.write(JSON.stringify({ error: error.message })),
);`;

/** What a build of this project, on a machine with these variables, would say. */
async function build(project, asked, variables = {}) {
  const env = { ...process.env, ...variables };
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ["-e", BUILD, "--", project, asked],
    { cwd: project, env, maxBuffer: 64 * 1024 * 1024 },
  );
  return JSON.parse(stdout);
}

let dir;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "kuutti-signer-certificate-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function projectWith(root, name) {
  const top = join(dir, name);
  const project = join(top, "apps/mobile");
  mkdirSync(project, { recursive: true });
  for (const each of ["node_modules", "package.json", "packages", "scripts"]) {
    symlinkSync(join(repository, each), join(top, each));
  }
  for (const each of readdirSync(app)) {
    // ios/ and android/ are a local prebuild's, never the repository's.
    if (["ios", "android", "updates-root.crt"].includes(each)) continue;
    symlinkSync(join(app, each), join(project, each));
  }
  if (root) writeFileSync(join(project, "updates-root.crt"), root);
  return project;
}

let before;
let after;
beforeAll(() => {
  before = projectWith(undefined, "before");
  after = projectWith(ROOT, "after");
});

/** The meta-data expo-updates reads on Android, by name. */
function metaData(manifest) {
  const items = manifest.manifest.application[0]["meta-data"] ?? [];
  return Object.fromEntries(
    items.map(({ $ }) => [
      $["android:name"].replace("expo.modules.updates.", ""),
      $["android:value"],
    ]),
  );
}

it("gives production's app the root, the address, the channel and the signer's chain", async () => {
  const { value } = await build(after, "native", { UPDATES_URL: ADDRESS });
  const metadata = { keyid: "signer", alg: "rsa-v1_5-sha256" };
  const channel = { "expo-channel-name": "production" };
  expect(value.ios).toMatchObject({
    EXUpdatesURL: ADDRESS,
    EXUpdatesCodeSigningCertificate: ROOT,
    EXUpdatesCodeSigningMetadata: metadata,
    EXUpdatesCodeSigningIncludeManifestResponseCertificateChain: true,
    EXUpdatesRequestHeaders: channel,
  });
  const android = metaData(value.android);
  expect(android).toMatchObject({
    EXPO_UPDATE_URL: ADDRESS,
    CODE_SIGNING_CERTIFICATE: ROOT,
    CODE_SIGNING_INCLUDE_MANIFEST_RESPONSE_CERTIFICATE_CHAIN: "true",
  });
  expect(JSON.parse(android.CODE_SIGNING_METADATA)).toEqual(metadata);
  expect(JSON.parse(android.UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY)).toEqual(channel);
}, 120_000);

it("leaves the app with Expo's updates, unsigned, while one half of the switch is missing", async () => {
  const halves = await Promise.all([
    build(before, "native", { UPDATES_URL: ADDRESS }), // no root yet
    build(after, "native"), // staging's build, and development's
  ]);
  for (const { value } of halves) {
    const android = metaData(value.android);
    expect([value.ios.EXUpdatesURL, android.EXPO_UPDATE_URL]).toEqual([EXPO, EXPO]);
    const names = [...Object.keys(value.ios), ...Object.keys(android)];
    expect(names.filter((name) => /signing/i.test(name))).toEqual([]);
  }
}, 120_000);

it("stops a build of the profile production that has one half of the switch", async () => {
  const production = { EAS_BUILD_PROFILE: "production" };
  const said = await Promise.all([
    build(after, "url", production),
    build(after, "url", { ...production, UPDATES_URL: "https://updates.example/" }),
    build(after, "url", { ...production, UPDATES_URL: EXPO }),
    build(after, "url", { ...production, UPDATES_URL: ADDRESS }),
    build(before, "url", { ...production, UPDATES_URL: ADDRESS }),
    build(before, "url", production),
    build(after, "url", { EAS_BUILD_PROFILE: "staging" }),
  ]);
  const needs = "a production build needs https://updates.kumpa.fi/manifest";
  expect(said).toEqual([
    { error: expect.stringContaining(`UPDATES_URL is not set: ${needs}`) },
    { error: expect.stringContaining(`UPDATES_URL is "https://updates.example/": ${needs}`) },
    { error: expect.stringContaining(`UPDATES_URL is "${EXPO}": ${needs}`) },
    { value: ADDRESS },
    { error: expect.stringContaining("./updates-root.crt is not in this commit") },
    { value: EXPO }, // neither yet: as it always was
    { value: EXPO },
  ]);
}, 120_000);

// The runtime version follows the fingerprint. Staging's must not move when
// the root arrives, or every installed build is orphaned; production's must
// move, and again with another root, whose updates the first one's apps refuse.
it("moves production's fingerprint with the root, and nobody else's", async () => {
  const another = projectWith(ROOT.replace("a stand-in", "another"), "another");
  const [staging, still, production, renewed] = await Promise.all([
    build(before, "fingerprint"),
    build(after, "fingerprint"),
    build(after, "fingerprint", { UPDATES_URL: ADDRESS }),
    build(another, "fingerprint", { UPDATES_URL: ADDRESS }),
  ]);
  expect(staging.value).toMatch(/^[0-9a-f]{40}$/);
  expect(still).toEqual(staging);
  expect(new Set([staging.value, production.value, renewed.value]).size).toBe(3);
}, 240_000);
