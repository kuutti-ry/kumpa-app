/**
 * @jest-environment node
 */
const { join } = require("node:path");
const { getConfig } = require("expo/config");
const { compileModsAsync } = require("expo/config-plugins");
const { build } = require("../eas.json");

// SDK 57's default image uses Xcode 26. Apple requires the iOS 27 SDK
// for uploads from April 2027, including TestFlight (#843).
it.each(Object.keys(build))("%s builds iOS with Xcode 27 or later", (name) => {
  const image = build[name].ios?.image;
  expect(image).toMatch(/^macos-.+-xcode-\d+\.\d+$/);
  expect(Number.parseInt(image.split("-xcode-")[1], 10)).toBeGreaterThanOrEqual(27);
});

// An app linked against the iOS 27 SDK needs UIKit scenes to launch on
// iOS 27. Check the generated manifest, since SDK 58 drops the opt-in.
it("registers a scene delegate for the app's window", async () => {
  const projectRoot = join(__dirname, "..");
  const { exp } = getConfig(projectRoot, { skipSDKVersionRequirement: true, isModdedConfig: true });
  const config = await compileModsAsync(exp, {
    projectRoot,
    introspect: true,
    platforms: ["ios"],
    assertMissingModProviders: false,
  });
  const { UIApplicationSceneManifest } = config._internal.modResults.ios.infoPlist;
  expect(
    UIApplicationSceneManifest?.UISceneConfigurations.UIWindowSceneSessionRoleApplication,
  ).toContainEqual(
    expect.objectContaining({ UISceneDelegateClassName: expect.stringMatching(/\S/) }),
  );
}, 60_000);
