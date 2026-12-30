import { createHash } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ADDRESS, app, FILES, metadata, RUNTIMES, writeExport } from "../test/export.ts";
import { type Keys, realKeys, temporary } from "../test/keys.ts";
import { open, type Platform } from "./manifest.ts";
import { MULTIPART_TYPE } from "./multipart.ts";
import { openSigner, type Signer } from "./signature.ts";
import { signAgain, signExport } from "./update.ts";

const NAME = /^\d{8}T\d{6}Z-0\.166\.0-abc1234$/;
let keys: Keys;
let signer: Signer;
let now: Date;
beforeAll(() => {
  keys = realKeys();
  now = new Date();
  signer = openSigner(keys.root, keys.signer, now);
});

let dir: string;
let remove: () => void;
let from: string;
let out: string;
beforeEach(() => {
  ({ dir, remove } = temporary());
  from = join(dir, "export");
  out = join(dir, "out");
});
afterEach(() => remove());

const signing = (at = now) => ({ signer, address: ADDRESS, now: at });
const manifestAt = (path: string, at = now) =>
  open(readFileSync(join(out, path)), { root: keys.root, address: ADDRESS }, at);
const filesOf = (folder: string) =>
  readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((path) => statSync(join(folder, path)).isFile())
    .sort();
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("base64url");
const md5 = (bytes: Buffer) => createHash("md5").update(bytes).digest("hex");
const bytesOf = (path: string) => FILES[path] as Buffer;

describe("signing an export", () => {
  it("writes each file once under its hash, and a signed manifest for each platform", () => {
    writeExport(from);
    const { name, runtimes } = signExport(from, out, signing());
    expect(name).toMatch(NAME);
    expect(runtimes).toEqual(RUNTIMES);
    const code = (path: string) => `bundles/${sha256(bytesOf(path))}.hbc`;
    expect(filesOf(out)).toEqual(
      [
        `assets/${sha256(bytesOf("assets/0a32"))}.png`,
        `assets/${sha256(bytesOf("assets/7d40"))}.ttf`,
        `assets/${sha256(bytesOf("assets/9c11"))}.bin`,
        code("_expo/static/js/ios/entry-1.hbc"),
        code("_expo/static/js/android/entry-2.hbc"),
        "content-type",
        `history/${name}/android`,
        `history/${name}/ios`,
        `manifest/android/${RUNTIMES.android}`,
        `manifest/ios/${RUNTIMES.ios}`,
      ].sort(),
    );
    expect(readFileSync(join(out, "content-type"), "utf8")).toBe(MULTIPART_TYPE);
    for (const platform of ["ios", "android"] as Platform[]) {
      const [kept, served] = [`history/${name}/${platform}`, `manifest/${platform}`].map(
        (path, n) => readFileSync(join(out, path, n ? RUNTIMES[platform] : "")),
      );
      expect(served).toEqual(kept);
    }
  });

  it("names every file by its own hash, and as the app knows it by its MD5", () => {
    writeExport(from);
    signExport(from, out, signing());
    const { launchAsset, assets, ...rest } = manifestAt(`manifest/ios/${RUNTIMES.ios}`);
    const code = bytesOf("_expo/static/js/ios/entry-1.hbc");
    const picture = bytesOf("assets/0a32");
    const face = bytesOf("assets/7d40");
    expect(launchAsset).toEqual({
      hash: sha256(code),
      key: md5(code),
      contentType: "application/javascript",
      url: `https://updates.example/bundles/${sha256(code)}.hbc`,
    });
    expect(assets).toEqual([
      {
        hash: sha256(picture),
        key: md5(picture),
        contentType: "image/png",
        fileExtension: ".png",
        url: `https://updates.example/assets/${sha256(picture)}.png`,
      },
      {
        hash: sha256(face),
        key: md5(face),
        contentType: "font/ttf",
        fileExtension: ".ttf",
        url: `https://updates.example/assets/${sha256(face)}.ttf`,
      },
    ]);
    expect(rest).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      createdAt: now.toISOString(),
      runtimeVersion: RUNTIMES.ios,
      metadata: { update: expect.stringMatching(NAME) },
      extra: {
        eas: { projectId: "the-project" },
        scopeKey: "@kuutti/kuutti",
        expoClient: app(),
      },
    });
  });

  it("gives a file of a kind it does not know as a plain one", () => {
    writeExport(from);
    signExport(from, out, signing());
    const { assets } = manifestAt(`manifest/android/${RUNTIMES.android}`);
    expect(assets[1]).toMatchObject({
      contentType: "application/octet-stream",
      fileExtension: ".bin",
    });
  });

  it("compresses the code, whose hash is of what comes out again", () => {
    writeExport(from);
    signExport(from, out, signing());
    const code = bytesOf("_expo/static/js/ios/entry-1.hbc");
    const stored = readFileSync(join(out, `bundles/${sha256(code)}.hbc`));
    expect(stored.length).toBeLessThan(code.length);
    expect(gunzipSync(stored)).toEqual(code);
  });

  it("gives each platform an update of its own id", () => {
    writeExport(from);
    signExport(from, out, signing());
    const ios = manifestAt(`manifest/ios/${RUNTIMES.ios}`);
    const android = manifestAt(`manifest/android/${RUNTIMES.android}`);
    expect(ios.id).not.toBe(android.id);
  });

  // The export ran the app's dependencies. Nothing it says may publish a file
  // of the computer that signs.
  describe("refuses a file that is not the export's own:", () => {
    const naming = (path: string, ext = "png") => {
      const named = metadata();
      named.fileMetadata.ios.assets = [{ path, ext }];
      writeExport(from, { metadata: named });
    };
    const refused = (why: string) => {
      expect(() => signExport(from, out, signing())).toThrow(why);
      expect(() => readdirSync(join(out, "manifest"))).toThrow("ENOENT");
    };

    it("one above it", () => {
      naming("../app.json");
      refused("names ../app.json, which is not a file of its own");
    });
    it("a link that leads out of it", () => {
      naming("assets/link");
      writeFileSync(join(dir, "token"), "a secret of the runner's");
      symlinkSync(join(dir, "token"), join(from, "dist/assets/link"));
      refused("names assets/link, which is not a file of its own");
    });
    it.each(["app.json", "runtime.json", "dist/metadata.json"])("%s as a link", (path) => {
      writeExport(from);
      renameSync(join(from, path), join(dir, "elsewhere.json"));
      symlinkSync(join(dir, "elsewhere.json"), join(from, path));
      refused(`names ${path}, which is not a file of its own`);
    });
    it("a folder beside it whose name begins alike", () => {
      naming("../dist-of-another/x");
      mkdirSync(join(from, "dist-of-another"));
      writeFileSync(join(from, "dist-of-another/x"), "x");
      refused("is not a file of its own");
    });
    it("a folder", () => {
      naming("assets");
      refused("names assets, which is not a file of its own");
    });
    it("one that is not there", () => {
      naming("assets/none");
      refused("ENOENT");
    });
    it("one whose extension is a path", () => {
      naming("assets/0a32", "png/../../x");
      refused('the extension "png/../../x"');
    });
  });

  it.each([
    ["for another address", { app: app("https://u.expo.dev/x") }, "was exported for"],
    ["without a runtime version", { runtimes: { ios: RUNTIMES.ios } }, "no runtime version"],
    ["of an unknown commit", { app: { ...app(), extra: {} } }, "is the export complete?"],
    [
      "for one platform alone",
      { metadata: { fileMetadata: { ios: metadata().fileMetadata.ios } } },
      "undefined",
    ],
  ])("refuses an export %s", (_what, changed, why) => {
    writeExport(from, changed);
    expect(() => signExport(from, out, signing())).toThrow(why);
  });
});

describe("publishing an earlier update again", () => {
  let history: string;
  let name: string;
  let later: Date;
  beforeEach(() => {
    writeExport(from);
    ({ name } = signExport(from, out, signing()));
    history = join(dir, "history");
    mkdirSync(history);
    for (const platform of ["ios", "android"]) {
      writeFileSync(join(history, platform), readFileSync(join(out, "history", name, platform)));
    }
    later = new Date(now.getTime() + 3_600_000);
  });

  it("is the same update under a new id, a later time and a name of its own", () => {
    const old = manifestAt(`manifest/ios/${RUNTIMES.ios}`);
    out = join(dir, "again");
    const again = signAgain(name, history, out, keys.root, signing(later));
    expect(again.runtimes).toEqual(RUNTIMES);
    expect(again.name > name).toBe(true);
    const renewed = manifestAt(`manifest/ios/${RUNTIMES.ios}`, later);
    expect(renewed.id).not.toBe(old.id);
    expect(renewed).toEqual({
      ...old,
      id: renewed.id,
      createdAt: later.toISOString(),
      metadata: { update: again.name },
    });
    // The files are in the bucket since the first time.
    expect(filesOf(out).filter((path) => /^(assets|bundles)/.test(path))).toEqual([]);
    expect(filesOf(join(out, "history"))).toEqual([`${again.name}/android`, `${again.name}/ios`]);
  });

  const refused = (asked: string, why: string) => {
    out = join(dir, "again");
    expect(() => signAgain(asked, history, out, keys.root, signing(later))).toThrow(why);
    expect(() => readdirSync(out)).toThrow("ENOENT");
  };

  it.each(["ios", "android"])("is refused whole when %s has none", (platform) => {
    rmSync(join(history, platform));
    refused(name, `the bucket's history has no ${name} for ${platform}`);
  });

  // Whoever can write the bucket could otherwise have us give an old, vulnerable
  // update of our own a new time, and phones would take it.
  it("never signs another of our own updates in its place", () => {
    refused("20270101T000000Z-0.200.0-abcdef0", `${name} lies in the place of 20270101T000000Z`);
  });

  it("never signs what somebody else put in the bucket", () => {
    const file = readFileSync(join(history, "ios"), "utf8");
    writeFileSync(join(history, "ios"), file.replace("the-project", "a-project"));
    refused(name, "was changed");
  });
});
