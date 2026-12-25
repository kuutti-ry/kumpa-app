/**
 * @jest-environment node
 */
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { build, submit } = require("../eas.json");

// EAS submits a store build itself once it is built: eas-build.yml passes
// --auto-submit, and EAS takes the submit profile of the build profile's own
// name (ADR-057 §3 and §7, ADR-063 §1 and §6). The job ends when the build is
// queued, so a submission that cannot be made fails on expo.dev, a build
// later, and turns nothing red here. These hold the two files to each other.
const workflow = readFileSync(join(__dirname, "../../../.github/workflows/eas-build.yml"), "utf8");
const store = Object.keys(build)
  .filter((name) => build[name].distribution === "store")
  .sort();

it("starts a submission for the store profiles and for no other", () => {
  const starts = workflow.split("\n").filter((line) => line.includes("submit=(--auto-submit)"));
  expect(starts).toHaveLength(1);
  const [, named] = starts[0].match(/case "\$profile" in (.+)\) submit=\(--auto-submit\) ;; esac/);
  expect(named.split(" | ").sort()).toEqual(store);
});

describe.each(store)("the submit profile %s", (name) => {
  // With nobody at the keyboard EAS stops at "Set ascAppId in the submit
  // profile" (docs/vendors/app-store.md, When something goes wrong).
  it("names the app's record and the team for Apple", () => {
    expect(submit[name].ios.ascAppId).toMatch(/^\d+$/);
    expect(submit[name].ios.appleTeamId).toMatch(/^[A-Z0-9]{10}$/);
  });

  // Open testing and production reach anybody, and the service account may
  // not release on production at all (ADR-057 §3 and §7): past the closed
  // track a release goes by a person's promotion in Play Console.
  it("names the internal or the closed testing track for Google", () => {
    expect(["internal", "alpha"]).toContain(submit[name].android.track);
  });
});

// One record in App Store Connect holds both apps' builds (ADR-063 §7). On
// Play a track's newest bundle is what its testers run, so a production bundle
// on staging's track would take the team's phones off the test environment.
it("keeps the store profiles on one Apple record and on Play tracks of their own", () => {
  expect(new Set(store.map((name) => submit[name].ios.ascAppId)).size).toBe(1);
  expect(new Set(store.map((name) => submit[name].android.track)).size).toBe(store.length);
});
