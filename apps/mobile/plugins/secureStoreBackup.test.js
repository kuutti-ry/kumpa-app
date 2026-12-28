/**
 * @jest-environment node
 */
const { readFileSync } = require("node:fs");
const { dirname, join } = require("node:path");
const { getConfig } = require("expo/config");
const { AndroidConfig, compileModsAsync } = require("expo/config-plugins");

// The app's own config, through every plugin app.json names, as a prebuild
// would write it (`expo config --type introspect`). Android backs up an app's
// shared preferences, where expo-secure-store keeps the session and the answers
// given before the bank login: encrypted, with a key that stays on the phone.
// The package ships the rules that leave its file out, and only its plugin in
// app.json puts them in the manifest (#900, ADR-010 §22).
const project = join(__dirname, "..");
const generated = (platform) =>
  compileModsAsync(
    getConfig(project, { skipSDKVersionRequirement: true, isModdedConfig: true }).exp,
    {
      projectRoot: project,
      introspect: true,
      platforms: [platform],
      assertMissingModProviders: false,
    },
  );
const rules = (name) =>
  readFileSync(
    join(
      dirname(require.resolve("expo-secure-store/package.json")),
      "android/src/main/res/xml",
      `${name}.xml`,
    ),
    "utf8",
  );

it("leaves the secure store out of Android's backup and of a move to another phone", async () => {
  const config = await generated("android");
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(
    config._internal.modResults.android.manifest,
  );
  // Android 11 and older read the first, 12 and newer the second.
  expect(application.$).toMatchObject({
    "android:fullBackupContent": "@xml/secure_store_backup_rules",
    "android:dataExtractionRules": "@xml/secure_store_data_extraction_rules",
  });
}, 60_000);

// The rules themselves are the package's: a version that moved its file, or
// backed up more than shared preferences, would leave the manifest as it is.
it("names the file the package keeps its values in, for a backup and for a move", () => {
  const module = readFileSync(
    join(
      dirname(require.resolve("expo-secure-store/package.json")),
      "android/src/main/java/expo/modules/securestore/SecureStoreModule.kt",
    ),
    "utf8",
  );
  expect(module).toMatch(/SHARED_PREFERENCES_NAME = "SecureStore"/);
  const said = (xml) => xml.match(/<(include|exclude) [^>]*>/g);
  const only = [
    '<include domain="sharedpref" path="."/>',
    '<exclude domain="sharedpref" path="SecureStore"/>',
  ];
  expect(said(rules("secure_store_backup_rules"))).toEqual(only);
  // Once for the cloud's copy and once for the other phone's.
  expect(said(rules("secure_store_data_extraction_rules"))).toEqual([...only, ...only]);
});

// The plugin writes a Face ID sentence of its own where it finds none.
it("keeps the app's own reason for Face ID", async () => {
  const config = await generated("ios");
  const { en } = JSON.parse(
    readFileSync(join(project, "../../packages/i18n/src/generated/native.json"), "utf8"),
  );
  expect(en.ios.NSFaceIDUsageDescription).toEqual(expect.any(String));
  expect(config._internal.modResults.ios.infoPlist.NSFaceIDUsageDescription).toBe(
    en.ios.NSFaceIDUsageDescription,
  );
}, 60_000);
