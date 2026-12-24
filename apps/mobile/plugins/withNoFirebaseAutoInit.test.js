/**
 * @jest-environment node
 */
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { getConfig } = require("expo/config");
const { AndroidConfig, compileModsAsync } = require("expo/config-plugins");

// The app's own config, through every plugin app.json names, as a prebuild
// would write the Android manifest (`expo config --type introspect`). Jest has
// no phone to watch the network of, so the tests hold what the build is given:
// the two declarations that keep Firebase from registering a phone at its
// first start, and the Firebase file itself (#184, ADR-055).
const project = join(__dirname, "..");
const appConfig = () =>
  getConfig(project, { skipSDKVersionRequirement: true, isModdedConfig: true }).exp;

it("leaves a phone's registration with Firebase to the app's own asking", async () => {
  const config = await compileModsAsync(appConfig(), {
    projectRoot: project,
    introspect: true,
    platforms: ["android"],
    assertMissingModProviders: false,
  });
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(
    config._internal.modResults.android.manifest,
  );
  const declared = Object.fromEntries(
    (application["meta-data"] ?? []).map((item) => [
      item.$["android:name"],
      item.$["android:value"],
    ]),
  );
  expect(declared.firebase_messaging_auto_init_enabled).toBe("false");
  expect(declared.firebase_analytics_collection_enabled).toBe("false");
}, 60_000);

describe("the Firebase file the Android build is given", () => {
  const exp = appConfig();
  const file = JSON.parse(readFileSync(join(project, exp.android.googleServicesFile), "utf8"));

  // Gradle's google-services plugin fails a build whose package the file does
  // not name, after the build was queued and counted.
  it("names the app's own package", () => {
    const packages = file.client.map(
      (client) => client.client_info.android_client_info.package_name,
    );
    expect(packages).toEqual([exp.android.package]);
  });

  // `eas credentials` offers every JSON file of the project's directory, and
  // the service account's key is a JSON file too: that one is never here.
  it("is the public configuration, never a service account's key", () => {
    expect(file.project_info.project_id).toEqual(expect.any(String));
    expect(JSON.stringify(file)).not.toMatch(/private_key|client_email/);
  });
});
