import * as fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";
import { ADDRESS, app, RUNTIMES } from "../test/export.ts";
import { type Keys, realKeys } from "../test/keys.ts";
import { checked, type Manifest, open, seal, updateName } from "./manifest.ts";
import { writeMultipart } from "./multipart.ts";
import { openSigner, type Signer } from "./signature.ts";

const HASH = "A".repeat(43);
const manifest = (): Manifest => ({
  id: "0f0f0f0f-0000-4000-8000-0123456789ab",
  createdAt: "2026-12-30T10:11:12.345Z",
  runtimeVersion: RUNTIMES.ios,
  launchAsset: {
    hash: HASH,
    key: "k",
    contentType: "application/javascript",
    url: "https://updates.example/bundles/x.hbc",
  },
  assets: [
    {
      hash: HASH,
      key: "p",
      contentType: "image/png",
      fileExtension: ".png",
      url: "https://updates.example/assets/x.png",
    },
  ],
  metadata: { update: "20261230T101112Z-0.166.0-abc1234" },
  extra: { eas: { projectId: "the-project" }, scopeKey: "@kuutti/kuutti", expoClient: app() },
});

/** The manifest with what stands at `path` replaced, or gone where `value` is undefined. */
function but(path: string, value?: unknown): unknown {
  const whole = structuredClone(manifest()) as unknown as Record<string, unknown>;
  const keys = path.split(".");
  const last = String(keys.pop());
  const holder = keys.reduce((at, key) => at[key] as Record<string, unknown>, whole);
  if (value === undefined) delete holder[last];
  else holder[last] = value;
  return whole;
}

describe("a manifest", () => {
  it("passes as it is when a phone can use all of it", () => {
    expect(checked(manifest(), ADDRESS)).toEqual(manifest());
  });

  // Each of these a phone would take on trust, or lose something by: none is
  // ever signed, and none is ever published again.
  it.each([
    ["no hash for the bundle", but("launchAsset.hash"), "no hash for the bundle"],
    ["no hash for a file", but("assets.0.hash"), "no hash for file 1"],
    ["a hash that is none", but("assets.0.hash", "abc"), "no hash for file 1"],
    ["a hash in hexadecimal", but("launchAsset.hash", "a".repeat(64)), "no hash for the bundle"],
    ["no bundle", but("launchAsset"), "something else in the place of the bundle"],
    ["a word for a file", but("assets.0", "x.png"), "something else in the place of file 1"],
    ["no list of files", but("assets"), "lists no files"],
    ["a bundle from elsewhere", but("launchAsset.url", "https://evil.example/x"), "the bundle at"],
    [
      "a file from an address that begins alike",
      but("assets.0.url", "https://updates.example.evil.example/x"),
      "file 1 at another address",
    ],
    ["a file without a key", but("assets.0.key"), "no key or type for file 1"],
    ["a file without a type", but("assets.0.contentType", ""), "no key or type for file 1"],
    ["a file without an extension", but("assets.0.fileExtension"), "no extension for file 1"],
    ["no id", but("id"), "no UUID"],
    ["an id that is a number", but("id", 7), "no UUID"],
    ["a word for an id", but("id", "latest"), "no UUID"],
    ["no time", but("createdAt"), "no time"],
    ["a time that is none", but("createdAt", "yesterday"), "no time"],
    ["a day for a time", but("createdAt", "2026-12-30"), "no time"],
    ["no runtime version", but("runtimeVersion"), "no runtime version"],
    ["a path for a runtime version", but("runtimeVersion", "../ios"), "no runtime version"],
    ["no name", but("metadata.update"), "no name"],
    ["a path for a name", but("metadata.update", "../../x"), "no name"],
    ["no project id for the push token", but("extra.eas.projectId"), "no project id"],
    ["an app of another project", but("extra.expoClient.extra.eas.projectId", "b"), "no project"],
    ["no scope key", but("extra.scopeKey"), "no scope key"],
    ["no app", but("extra.expoClient"), "no project id"],
    ["an app without a version", but("extra.expoClient.extra.version"), "no version"],
    ["an app without a commit", but("extra.expoClient.extra.commit"), "no version"],
    [
      "an app that asks Expo",
      but("extra.expoClient.updates.url", "https://u.expo.dev/x"),
      "was exported for https://u.expo.dev/x",
    ],
    ["nothing", null, "is not an object"],
    ["a list", [], "is not an object"],
  ])("is refused with %s", (_what, value, why) => {
    expect(() => checked(value, ADDRESS)).toThrow(why);
  });
});

describe("an update's name", () => {
  it("says when it was signed, and what of", () => {
    const now = new Date("2026-12-30T10:11:12.345Z");
    expect(updateName(now, app())).toBe("20261230T101112Z-0.166.0-abc1234");
  });

  it("orders updates by their time", async () => {
    // A name has whole seconds, and a year of four digits.
    const time = fc.date({
      min: new Date("2026-01-01"),
      max: new Date("2099-01-01"),
      noInvalidDate: true,
    });
    await fc.assert(
      fc.property(time, time, (a, b) => {
        fc.pre(Math.floor(a.getTime() / 1000) < Math.floor(b.getTime() / 1000));
        expect(updateName(a, app()) < updateName(b, app())).toBe(true);
      }),
    );
  });

  it.each([
    ["no commit", { extra: { version: "0.166.0" } }],
    ["a commit nobody knows", { extra: { version: "0.166.0", commit: "unknown" } }],
    ["nothing", undefined],
  ])("is not made from an export with %s", (_what, value) => {
    expect(() => updateName(new Date(), value)).toThrow("is the export complete?");
  });
});

describe("a signed file", () => {
  let keys: Keys;
  let signer: Signer;
  let now: Date;
  beforeAll(() => {
    keys = realKeys();
    now = new Date();
    signer = openSigner(keys.root, keys.signer, now);
  });
  const opened = (file: Buffer) => open(file, { root: keys.root, address: ADDRESS }, now);

  it("opens to the manifest that was sealed", () => {
    expect(opened(seal(manifest(), signer, ADDRESS))).toEqual(manifest());
  });

  it("is never made of a manifest that does not pass", () => {
    const without = but("assets.0.hash") as Manifest;
    expect(() => seal(without, signer, ADDRESS)).toThrow("no hash for file 1");
  });

  it("does not open without a manifest, a signature or a certificate", () => {
    const body = JSON.stringify(manifest());
    const whole = {
      name: "manifest",
      type: "application/json",
      headers: { "expo-signature": signer.sign(body) },
      body,
    };
    const chain = { name: "certificate_chain", type: "text/plain", body: signer.certificate };
    expect(opened(writeMultipart([whole, chain]))).toEqual(manifest());
    expect(() => opened(writeMultipart([chain]))).toThrow("has no manifest");
    expect(() => opened(writeMultipart([whole]))).toThrow("holds 0 certificates");
    const unsigned = { ...whole, headers: {} };
    expect(() => opened(writeMultipart([unsigned, chain]))).toThrow("is not signed");
  });

  it("does not open to a manifest that does not pass, however well it is signed", () => {
    const body = JSON.stringify(but("launchAsset.hash"));
    const file = writeMultipart([
      { name: "manifest", type: "x", headers: { "expo-signature": signer.sign(body) }, body },
      { name: "certificate_chain", type: "x", body: signer.certificate },
    ]);
    expect(() => opened(file)).toThrow("no hash for the bundle");
  });
});
