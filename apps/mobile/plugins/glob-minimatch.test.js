/**
 * @jest-environment node
 */
const { execFileSync } = require("node:child_process");
const {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} = require("node:fs");
const { tmpdir } = require("node:os");
const { dirname, join } = require("node:path");

// pnpm-workspace.yaml overrides glob 10 and 13 to 14 and minimatch 10 to 11,
// each across a major (GHSA-3g3m-2fjr-6pw4, GHSA-qxr8-q827-836c,
// GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4, fixed in those majors alone).
// Each package that asked for an old copy is found here the way Node finds it
// for whoever requires it, and its own functions are called, so that they
// reach the glob or the minimatch the override hands them with the options
// they really pass. One that stops answering fails here and not in a build,
// a native fingerprint or an `eas` command. Nothing in this repository runs
// most of them: the app has no ios or android folder for eas-cli to search,
// nothing runs sucrase's command line, and of Sentry's bundler plugins the
// app takes the Babel one, which does not glob. The two that do run are the
// fingerprint's ignore list and eas-cli's own plugins. Goes with the override.
const asFrom = (from, name) => require.resolve(name, { paths: [dirname(from)] });

const easCli = require.resolve("eas-cli/package.json");
// eas-cli asks for an @expo/prebuild-config of an older SDK, which brings an
// @expo/config and an @expo/config-plugins of its own beside eas-cli's.
const prebuildConfig = asFrom(easCli, "@expo/prebuild-config");

function write(project, files) {
  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(project, path)), { recursive: true });
    writeFileSync(join(project, path), contents);
  }
}

function filesOf(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
    .sort();
}

// A project with its native folders checked in, which is where these lookups
// run. CocoaPods' folder holds files of the same names, and every iOS lookup
// leaves that folder out by its ignore list.
const NATIVE = {
  "package.json": "{}",
  "ios/Podfile": "",
  "ios/Kumpa/AppDelegate.swift": "",
  "ios/Kumpa/Info.plist": "",
  "ios/Kumpa/Kumpa.entitlements": "",
  "ios/Kumpa.xcodeproj/project.pbxproj": "",
  "ios/Kumpa.xcodeproj/xcshareddata/xcschemes/Kumpa.xcscheme": "",
  "ios/Pods/AppDelegate.swift": "",
  "ios/Pods/Info.plist": "",
  "ios/Pods/Pods.entitlements": "",
  "ios/Pods/Pods.xcodeproj/project.pbxproj": "",
  "android/build.gradle": "",
  "android/app/src/main/java/fi/old/app/MainApplication.kt": "package fi.old.app\n",
  "android/app/src/main/java/fi/old/app/MainActivity.kt": "package fi.old.app\n",
  "android/app/src/main/java/fi/old/app/deep/Helper.java": "package fi.old.app.deep;\n",
  "android/app/src/debug/java/fi/old/app/Debug.kt": "package fi.old.app\n",
};

let root;
let native;
let androidOnly;
let managed;

beforeAll(() => {
  // The real path: on a Mac the temporary folder is behind a symbolic link,
  // and the answers below are compared as whole paths.
  root = realpathSync(mkdtempSync(join(tmpdir(), "kuutti-glob-minimatch-")));
  native = join(root, "native");
  androidOnly = join(root, "android-only");
  managed = join(root, "managed");
  write(native, NATIVE);
  write(androidOnly, { "package.json": "{}", "android/app/build.gradle": "" });
  write(managed, { "package.json": "{}", "app.json": "{}" });
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe.each([
  ["eas-cli's @expo/config", asFrom(easCli, "@expo/config")],
  ["the @expo/config of eas-cli's @expo/prebuild-config", asFrom(prebuildConfig, "@expo/config")],
])("%s, through the glob the override gives it", (_name, entry) => {
  const { getDefaultTarget } = require(entry);

  it("calls a project with an Xcode project bare", () => {
    expect(getDefaultTarget(native, {})).toBe("bare");
  });

  it("calls a project with only a Gradle file bare, by its second search", () => {
    expect(getDefaultTarget(androidOnly, {})).toBe("bare");
  });

  it("calls a project with neither managed", () => {
    expect(getDefaultTarget(managed, {})).toBe("managed");
  });
});

describe.each([
  ["eas-cli's @expo/config-plugins", "eas", asFrom(easCli, "@expo/config-plugins")],
  [
    "the @expo/config-plugins of eas-cli's @expo/prebuild-config",
    "prebuild",
    asFrom(prebuildConfig, "@expo/config-plugins"),
  ],
])("%s, through the glob the override gives it", (_name, key, entry) => {
  const { AndroidConfig, IOSConfig } = require(entry);

  it("finds the app delegate by its extension, as a whole path", () => {
    expect(IOSConfig.Paths.getAppDelegateFilePath(native)).toBe(
      join(native, "ios/Kumpa/AppDelegate.swift"),
    );
  });

  it("finds the Podfile by a pattern with nothing to expand", () => {
    expect(IOSConfig.Paths.getPodfilePath(native)).toBe(join(native, "ios/Podfile"));
  });

  it("finds the one Xcode project from paths relative to the project, CocoaPods' left out", () => {
    expect(IOSConfig.Paths.getAllXcodeProjectPaths(native)).toEqual([
      join(native, "ios/Kumpa.xcodeproj"),
    ]);
  });

  it("finds the one Info.plist, CocoaPods' left out", () => {
    expect(IOSConfig.Paths.getAllInfoPlistPaths(native)).toEqual([
      join(native, "ios/Kumpa/Info.plist"),
    ]);
  });

  it("finds the one entitlements file, CocoaPods' left out", () => {
    expect(IOSConfig.Paths.getAllEntitlementsPaths(native)).toEqual([
      join(native, "ios/Kumpa/Kumpa.entitlements"),
    ]);
  });

  it("names the project's scheme", () => {
    expect(IOSConfig.Paths.findSchemeNames(native)).toEqual(["Kumpa"]);
  });

  it("finds an Android source file at any depth, in either language", () => {
    expect(AndroidConfig.Paths.getProjectFilePath(native, "MainActivity")).toBe(
      join(native, "android/app/src/main/java/fi/old/app/MainActivity.kt"),
    );
  });

  it("says so where there is no native project to find", () => {
    expect(() => IOSConfig.Paths.getAppDelegateFilePath(managed)).toThrow(
      "Could not locate a valid AppDelegate",
    );
    expect(() => IOSConfig.Paths.getAllXcodeProjectPaths(managed)).toThrow(
      "Failed to locate the ios/*.xcodeproj files",
    );
    expect(() => AndroidConfig.Paths.getProjectFilePath(managed, "MainActivity")).toThrow(
      'Project file "MainActivity" does not exist',
    );
  });

  // The rename searches three ways: by a whole path with no options (the
  // debug and release sources), for everything under a folder as relative
  // paths (what it moves), and under a folder that does not exist (jni).
  it("moves a package's sources to its new name, files at any depth", async () => {
    const project = join(root, `renamed-${key}`);
    write(project, NATIVE);

    await AndroidConfig.Package.renamePackageOnDisk({ android: { package: "fi.kumpa" } }, project);

    expect(filesOf(join(project, "android/app/src"))).toEqual([
      "debug/java/fi/kumpa/Debug.kt",
      "main/java/fi/kumpa/MainActivity.kt",
      "main/java/fi/kumpa/MainApplication.kt",
      "main/java/fi/kumpa/deep/Helper.java",
    ]);
    expect(
      readFileSync(join(project, "android/app/src/main/java/fi/kumpa/deep/Helper.java"), "utf8"),
    ).toBe("package fi.kumpa.deep;\n");
  });
});

describe("sucrase's command line, through the glob the override gives it", () => {
  it("compiles the files a project's tsconfig includes, by a whole path with no options", () => {
    write(join(root, "typed"), {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { outDir: "out", module: "commonjs" },
        include: ["src/*"],
      }),
      "src/one.ts": "export const one: number = 1;\n",
      "src/two.js": "export const two = 2;\n",
      "src/types.d.ts": "export type Three = 3;\n",
      "src/notes.md": "no source\n",
    });
    const sucrase = asFrom(asFrom(prebuildConfig, "@expo/config"), "sucrase/package.json");

    // It reads the project relative to where it runs.
    execFileSync(process.execPath, [join(dirname(sucrase), "bin/sucrase"), "-q", "-p", "typed"], {
      cwd: root,
    });

    expect(filesOf(join(root, "typed/out"))).toEqual(["src/one.js", "src/two.js"]);
    expect(readFileSync(join(root, "typed/out/src/one.js"), "utf8")).toContain("const one = 1;");
  });
});

describe("Sentry's bundler plugins, through the glob the override gives them", () => {
  const { globFiles } = require(
    asFrom(require.resolve("@sentry/react-native/package.json"), "@sentry/bundler-plugins/core"),
  );
  let dist;

  beforeAll(() => {
    dist = join(root, "dist");
    write(dist, {
      "index.js": "",
      "index.js.map": "",
      "chunks/a.mjs": "",
      "chunks/a.mjs.map": "",
      "chunks/b.cjs": "",
      "notes.txt": "",
    });
    // A folder with a file's name: only files are artifacts.
    mkdirSync(join(dist, "folder.js"));
  });

  it("finds a bundle's scripts and maps from the output folder as the root, files only", async () => {
    // The Rollup and Vite plugins' own list (rollup/index.js).
    const patterns = [
      "/**/*.js",
      "/**/*.mjs",
      "/**/*.cjs",
      "/**/*.js.map",
      "/**/*.mjs.map",
      "/**/*.cjs.map",
    ].map((q) => `${q}?(\\?*)?(#*)`);

    expect((await globFiles(patterns, { root: dist })).sort()).toEqual([
      join(dist, "chunks/a.mjs"),
      join(dist, "chunks/a.mjs.map"),
      join(dist, "chunks/b.cjs"),
      join(dist, "index.js"),
      join(dist, "index.js.map"),
    ]);
  });

  it("finds the assets to upload, with no ignore list and with one", async () => {
    const assets = [join(dist, "**/*")];

    expect((await globFiles(assets, { ignore: undefined })).sort()).toEqual([
      join(dist, "chunks/a.mjs"),
      join(dist, "chunks/a.mjs.map"),
      join(dist, "chunks/b.cjs"),
      join(dist, "index.js"),
      join(dist, "index.js.map"),
      join(dist, "notes.txt"),
    ]);
    // Whole paths in the ignore list too: glob reads a relative one against
    // the path from the working folder, which a temporary folder is outside of.
    const ignore = [join(dist, "chunks/**"), join(dist, "**/*.txt")];
    expect((await globFiles(assets, { ignore })).sort()).toEqual([
      join(dist, "index.js"),
      join(dist, "index.js.map"),
    ]);
  });

  it("finds the files to delete after an upload from one pattern, and none where none match", async () => {
    expect((await globFiles(join(dist, "**/*.map"))).sort()).toEqual([
      join(dist, "chunks/a.mjs.map"),
      join(dist, "index.js.map"),
    ]);
    expect(await globFiles(join(dist, "**/*.wasm"))).toEqual([]);
  });
});

describe.each([
  ["the app's @expo/fingerprint", require.resolve("@expo/fingerprint")],
  [
    "expo's own @expo/fingerprint",
    asFrom(require.resolve("expo/package.json"), "@expo/fingerprint"),
  ],
])("%s, through the minimatch the override gives it", (_name, entry) => {
  const { DEFAULT_IGNORE_PATHS } = require(join(dirname(entry), "Options.js"));
  const {
    buildDirMatchObjects,
    buildPathMatchObjects,
    isIgnoredPath,
    isIgnoredPathWithMatchObjects,
  } = require(join(dirname(entry), "utils/Path.js"));
  // The tool's own list and the one path fingerprint.config.js adds to it.
  const ignored = [...DEFAULT_IGNORE_PATHS, "eas.json"];

  it.each([
    ["a path named whole", "eas.json"],
    ["a build folder at any depth", "android/app/build/outputs/apk/debug/app-debug.apk"],
    ["CocoaPods' folder", "ios/Pods/Manifest.lock"],
    ["a file whose name starts with a dot", "ios/.xcode.env.local"],
    ["a folder whose name starts with a dot", "android/.gradle/8.14/checksums.lock"],
    ["a dot file at any depth", "assets/images/.DS_Store"],
    ["a file under a dot folder inside an ignored one", "ios/Pods/.build/checkouts/a.swift"],
    ["a file a wildcard reaches through a dot folder", "../../node_modules/.pnpm/a/b.node"],
    ["one of a class of letters", "../../node_modules/expo-sqlite/ios/sqlite3.c"],
    ["one of a list in braces", "../../node_modules/expo-modules-jsi/apple/.build/debug.yaml"],
    ["a name with a wildcard inside", "../../node_modules/expo-gradle-plugin/build/libs/a.jar"],
    ["a binary above the project", "../../node_modules/sharp/build/Release/sharp.node"],
  ])("leaves out %s", (_what, path) => {
    expect(isIgnoredPath(path, ignored)).toBe(true);
  });

  it.each([
    ["a config plugin", "plugins/withSaiga.js"],
    ["a file beside an ignored one", "../../node_modules/expo-sqlite/ios/SQLiteModule.swift"],
    ["a letter outside the class", "../../node_modules/expo-sqlite/ios/sqlite3.m"],
    ["a name that only ends like an ignored one", "config/eas.json"],
    ["a folder that only starts like an ignored one", "android/builds/notes.txt"],
  ])("keeps %s", (_what, path) => {
    expect(isIgnoredPath(path, ignored)).toBe(false);
  });

  it("takes a path back out of the list by a negated pattern after it", () => {
    const patterns = ["**/ios/Pods/**/*", "!**/ios/Pods/Local/**/*"];

    expect(isIgnoredPath("ios/Pods/Local/Kumpa.podspec", patterns)).toBe(false);
    expect(isIgnoredPath("ios/Pods/Manifest.lock", patterns)).toBe(true);
  });

  it("reads each pattern back without its negation, and whether it had one", () => {
    const [plain, negated] = buildPathMatchObjects(["**/ios/Pods/**/*", "!**/ios/Pods/Local/**/*"]);

    expect([plain.pattern, plain.negate]).toEqual(["**/ios/Pods/**/*", false]);
    expect([negated.pattern, negated.negate]).toEqual(["**/ios/Pods/Local/**/*", true]);
  });

  it("makes the folders to skip whole from the patterns, but for one a negation reaches into", () => {
    const folders = buildDirMatchObjects(
      buildPathMatchObjects([
        "**/android/build/**/*",
        "**/.swiftpm/**",
        "tmp/",
        "eas.json",
        "**/ios/Pods/**/*",
        "!**/ios/Pods/Local/**/*",
      ]),
    );

    expect(folders.map((folder) => folder.pattern)).toEqual([
      "**/android/build",
      "**/.swiftpm",
      "tmp",
    ]);
    expect(isIgnoredPathWithMatchObjects("../../node_modules/expo/android/build", folders)).toBe(
      true,
    );
    expect(isIgnoredPathWithMatchObjects("ios/.swiftpm", folders)).toBe(true);
    expect(isIgnoredPathWithMatchObjects("ios/Pods", folders)).toBe(false);
    expect(isIgnoredPathWithMatchObjects("android/builds", folders)).toBe(false);
  });
});

// oclif loads its platform by a dynamic import, which Jest's own module
// system refuses: a process of its own, as `eas` is.
const PLUGINS = `
const { Config } = require(process.argv[1]);
Config.load({ root: process.argv[2], devPlugins: false, userPlugins: false }).then((config) =>
  process.stdout.write(JSON.stringify([...config.plugins.keys()])),
);`;

describe.each([
  ["eas-cli's @oclif/core", asFrom(easCli, "@oclif/core")],
  [
    "the @oclif/core of eas-cli's autocomplete plugin",
    asFrom(asFrom(easCli, "@oclif/plugin-autocomplete"), "@oclif/core"),
  ],
])("%s, through the minimatch the override gives it", (_name, entry) => {
  it("finds every plugin eas-cli names among its dependencies", () => {
    const { oclif } = require(easCli);

    const loaded = execFileSync(process.execPath, ["-e", PLUGINS, entry, dirname(easCli)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });

    // With no plugin named, finding every one of them would show nothing.
    expect(oclif.plugins).not.toEqual([]);
    expect(JSON.parse(loaded).sort()).toEqual(["eas-cli", ...oclif.plugins].sort());
  });
});
