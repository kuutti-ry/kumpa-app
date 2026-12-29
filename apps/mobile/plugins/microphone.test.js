/**
 * @jest-environment node
 */
const { join } = require("node:path");
const { getConfig } = require("expo/config");
const { compileModsAsync } = require("expo/config-plugins");

// The microphone for the voice answer (ADR-086 §2), through every plugin
// app.json names, as a prebuild would write it. Two plugins have a say: a
// `microphonePermission: false` of the image picker's blocks the permission for
// the whole app on Android and takes the sentence off the iPhone's, whatever
// expo-audio asked for.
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

it("lets an Android phone ask for the microphone, and for nothing that records or plays behind the app", async () => {
  const { manifest } = (await generated("android"))._internal.modResults.android.manifest;
  const permissions = manifest["uses-permission"].map(({ $ }) => $);
  const named = (name) => permissions.filter((each) => each["android:name"].endsWith(`.${name}`));
  expect(named("RECORD_AUDIO")).toEqual([{ "android:name": "android.permission.RECORD_AUDIO" }]);
  for (const name of [
    "FOREGROUND_SERVICE",
    "FOREGROUND_SERVICE_MICROPHONE",
    "FOREGROUND_SERVICE_MEDIA_PLAYBACK",
  ]) {
    // Absent, or taken out of what a package brings.
    expect(named(name).filter((each) => each["tools:node"] !== "remove")).toEqual([]);
  }
  const services = manifest.application[0].service ?? [];
  expect(services.filter(({ $ }) => /audio/i.test($["android:name"]))).toEqual([]);
}, 60_000);

it("tells an iPhone's owner what the microphone is for, and stops with the app", async () => {
  const { infoPlist } = (await generated("ios"))._internal.modResults.ios;
  expect(infoPlist.NSMicrophoneUsageDescription).toMatch(/voice answer when you press Record/);
  expect(infoPlist.UIBackgroundModes ?? []).not.toContain("audio");
}, 60_000);
