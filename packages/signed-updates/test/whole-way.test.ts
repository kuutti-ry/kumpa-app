import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { run } from "../src/cli.ts";
import type { Manifest } from "../src/manifest.ts";
import { askForOut, askForUpdate, fetchFiles } from "../src/phone.ts";
import { openSigner } from "../src/signature.ts";
import { signAgain, signExport } from "../src/update.ts";
import { BUCKET, type Edge, edgeFunction, fetchEarlier, serve, upload } from "./edge.ts";
import { app, RUNTIMES, writeExport } from "./export.ts";
import { type Keys, realKeys, temporary } from "./keys.ts";

// From the export to the phone, on this computer: signed by the code CI runs,
// put in the bucket by the script CI runs, found by the function CloudFront
// runs, and asked for as a phone asks.
let keys: Keys;
beforeAll(() => {
  keys = realKeys();
});

let dir: string;
let remove: () => void;
let store: string;
let edges: Edge[];
beforeEach(() => {
  ({ dir, remove } = temporary());
  store = join(dir, "store");
  edges = [];
});
afterEach(async () => {
  for (const edge of edges) await edge.close();
  remove();
});

async function edge(alter?: Parameters<typeof serve>[1]): Promise<Edge> {
  const started = await serve(store, alter);
  edges.push(started);
  return started;
}
const signing = (address: string, now = new Date()) => ({
  signer: openSigner(keys.root, keys.signer, now),
  address,
  now,
});
function publish(address: string, folder = "out") {
  const from = join(dir, "export");
  const out = join(dir, folder);
  writeExport(from, { app: app(address) });
  const written = signExport(from, out, signing(address));
  upload(out, store);
  return { out, ...written };
}
const ios = (address: string, root = keys.root) =>
  askForUpdate({ platform: "ios", runtime: RUNTIMES.ios, root, address }, new Date());

describe("an update that was published", () => {
  it("reaches a phone of each platform, signed and whole", async () => {
    const { address } = await edge();
    const { out, name } = publish(address);
    expect(await askForOut(out, { root: keys.root, address })).toEqual([
      `android ${RUNTIMES.android}: ${name}, signed, 3 files whole`,
      `ios ${RUNTIMES.ios}: ${name}, signed, 3 files whole`,
    ]);
  });

  it("is asked for as the app asks: with the platform, the runtime and the channel", async () => {
    const { address, asked } = await edge();
    publish(address);
    await ios(address);
    expect(asked[0]?.headers).toMatchObject({
      "expo-platform": "ios",
      "expo-runtime-version": RUNTIMES.ios,
      "expo-protocol-version": "1",
      "expo-channel-name": "production",
      accept: "multipart/mixed,application/expo+json,application/json",
    });
  });

  it("goes in files first and manifests last, each with the headers phones need", async () => {
    publish("http://127.0.0.1:1/manifest");
    const calls = readFileSync(join(store, "calls"), "utf8").trim().split("\n");
    expect(calls).toEqual(
      ["assets", "bundles", "history", "manifest"].map((folder) => `s3://${BUCKET}/${folder}`),
    );
    const headers = (path: string) =>
      JSON.parse(readFileSync(join(store, BUCKET, `${path}.headers`), "utf8"));
    expect(headers(`manifest/ios/${RUNTIMES.ios}`)).toEqual({
      "cache-control": "public, max-age=0, s-maxage=60",
      "content-type": "multipart/mixed; boundary=kumpa-update",
    });
    const { launchAsset } = await manifestIn(join(dir, "out"));
    expect(headers(new URL(launchAsset.url).pathname)).toEqual({
      "cache-control": "public, max-age=0, s-maxage=86400",
      "content-type": "application/javascript",
      "content-encoding": "gzip",
    });
  });

  it("is replaced by an earlier one that is published again", async () => {
    const { address } = await edge();
    const first = publish(address);
    const good = await ios(address);
    publish(address, "bad");
    expect((await ios(address)).id).not.toBe(good.id);

    // What updates-rollback.yml does: the bucket's history is the source.
    const again = join(dir, "again");
    const history = join(dir, "earlier");
    fetchEarlier(first.name, history, store);
    const at = new Date(Date.now() + 1000);
    const { name } = signAgain(first.name, history, again, keys.root, signing(address, at));
    upload(again, store);
    const now = await ios(address);
    expect(now).toEqual({
      ...good,
      id: now.id,
      createdAt: at.toISOString(),
      metadata: { update: name },
    });
    expect(now.id).not.toBe(good.id);
    expect(now.createdAt > good.createdAt).toBe(true);
    expect(await askForOut(again, { root: keys.root, address })).toHaveLength(2);
  });
});

async function manifestIn(out: string): Promise<Manifest> {
  const text = readFileSync(join(out, "manifest/ios", RUNTIMES.ios), "utf8");
  return JSON.parse(String(text.split("\r\n").find((line) => line.startsWith("{"))));
}

describe("the check after the upload fails", () => {
  const asking = (address: string) => ({ root: keys.root, address, patience: 30, pause: 10 });

  it("when nothing is there for this runtime", async () => {
    const { address } = await edge();
    await expect(ios(address)).rejects.toThrow("answers ios with 403");
  });

  it("when a phone is still given the update before", async () => {
    const { address } = await edge();
    const { name } = publish(address);
    const from = join(dir, "export");
    const out = join(dir, "next");
    signExport(from, out, signing(address, new Date(Date.now() + 1000)));
    await expect(askForOut(out, asking(address))).rejects.toThrow(
      `android is not given the new update: it is still given ${name}`,
    );
  });

  it("not when the edge only needs a moment", async () => {
    const { address } = await edge();
    publish(address);
    const from = join(dir, "export");
    const out = join(dir, "next");
    signExport(from, out, signing(address, new Date(Date.now() + 1000)));
    const waiting = askForOut(out, { ...asking(address), patience: 10_000 });
    upload(out, store);
    await expect(waiting).resolves.toHaveLength(2);
  });

  it("when the update on the way is one of another key", async () => {
    const { address } = await edge();
    publish(address);
    await expect(ios(address, realKeys().root)).rejects.toThrow("not issued by the root");
  });

  it.each([
    [
      "a byte of the manifest is another",
      (path: string, bytes: Buffer) =>
        path.startsWith("/manifest") ? Buffer.from(String(bytes).replace("Kumpa", "Kumpo")) : bytes,
      "the manifest was changed",
    ],
    [
      "the header with the protocol is missing",
      (_path: string, bytes: Buffer, headers: Record<string, string>) => {
        delete headers["expo-protocol-version"];
        return bytes;
      },
      "expo-protocol-version is null, not 1",
    ],
    [
      "the type has lost its boundary",
      (_path: string, bytes: Buffer, headers: Record<string, string>) => {
        headers["content-type"] = "multipart/mixed";
        return bytes;
      },
      'the content type is "multipart/mixed"',
    ],
    [
      "there is no type at all",
      (_path: string, bytes: Buffer, headers: Record<string, string>) => {
        delete headers["content-type"];
        return bytes;
      },
      'the content type is ""',
    ],
  ])("when %s", async (_what, alter, why) => {
    const { address } = await edge(alter);
    const { out } = publish(address);
    await expect(askForOut(out, asking(address))).rejects.toThrow(why);
  });

  it("when one build is given the update of another", async () => {
    const { address } = await edge();
    publish(address);
    const other = "c".repeat(40);
    const place = join(store, BUCKET, "manifest/ios");
    for (const end of ["", ".headers"]) {
      writeFileSync(join(place, other + end), readFileSync(join(place, RUNTIMES.ios + end)));
    }
    await expect(
      askForUpdate({ platform: "ios", runtime: other, root: keys.root, address }, new Date()),
    ).rejects.toThrow(`the update for ${other} is one for ${RUNTIMES.ios}`);
  });

  it("when a file is missing, or is another file", async () => {
    const { address } = await edge((path, bytes) =>
      path.endsWith(".png") ? Buffer.from("another picture") : bytes,
    );
    publish(address);
    const manifest = await ios(address);
    await expect(fetchFiles(manifest)).rejects.toThrow("is not the file the manifest names");
    const gone = { ...manifest.launchAsset, url: `${new URL(address).origin}/bundles/none.hbc` };
    await expect(fetchFiles({ ...manifest, launchAsset: gone, assets: [] })).rejects.toThrow(
      "answers 403",
    );
  });
});

describe("the function that finds the manifest", () => {
  const ask = (headers: Record<string, string>) =>
    edgeFunction()({
      request: {
        method: "GET",
        uri: "/manifest",
        headers: Object.fromEntries(Object.entries(headers).map(([k, value]) => [k, { value }])),
      },
    });

  it("names the file for the platform and the runtime version", () => {
    for (const platform of ["ios", "android"]) {
      expect(
        ask({ "expo-platform": platform, "expo-runtime-version": RUNTIMES.ios }),
      ).toMatchObject({ uri: `/manifest/${platform}/${RUNTIMES.ios}` });
    }
  });

  it.each([
    ["no headers", {}],
    ["no runtime version", { "expo-platform": "ios" }],
    ["no platform", { "expo-runtime-version": RUNTIMES.ios }],
    ["another platform", { "expo-platform": "web", "expo-runtime-version": RUNTIMES.ios }],
    [
      "a platform with more to it",
      { "expo-platform": "ios/x", "expo-runtime-version": RUNTIMES.ios },
    ],
    ["a path", { "expo-platform": "ios", "expo-runtime-version": "../../history/x/ios" }],
    ["a line more", { "expo-platform": "ios", "expo-runtime-version": `${RUNTIMES.ios}\n` }],
    ["a runtime too short", { "expo-platform": "ios", "expo-runtime-version": "abc" }],
  ])("answers 400 to %s", (_what, headers) => {
    expect(ask(headers as Record<string, string>)).toEqual({
      statusCode: 400,
      statusDescription: "Bad Request",
    });
  });
});

describe("the upload", () => {
  it("wants the bucket's name", () => {
    mkdirSync(join(dir, "out"));
    expect(() => upload(join(dir, "out"), store, "")).toThrow("UPDATES_BUCKET must be set");
  });
});

describe("the fetch of an earlier update", () => {
  const said = (name: string) => {
    try {
      return fetchEarlier(name, join(dir, "earlier"), store);
    } catch (error) {
      return (error as { stdout: string }).stdout;
    }
  };

  it("names the ones there are, when it is asked for one the bucket has not", () => {
    const { name } = publish("http://127.0.0.1:1/manifest");
    expect(said("20250101T000000Z-0.1.0-0000000").trim().split("\n")).toEqual([
      "::error::the bucket has no update 20250101T000000Z-0.1.0-0000000; the newest it has:",
      name,
    ]);
  });

  it.each(["", "../manifest/ios", "20250101T000000Z-0.1.0-0000000/ios", "$(id)"])(
    'refuses "%s", which names none, before it asks',
    (name) => {
      // No bucket yet, so the stand-in would fail another way.
      expect(said(name)).toContain(name ? "::error::not an update's name" : "");
      expect(() => fetchEarlier(name, join(dir, "earlier"), store)).toThrow();
    },
  );
});

describe("the command line", () => {
  let said: string[];
  let env: NodeJS.ProcessEnv;
  let root: string;
  beforeEach(() => {
    said = [];
    env = { UPDATES_SIGNER: keys.signer };
    root = join(dir, "root.crt");
    writeFileSync(root, keys.root);
  });
  const cli = (args: string[], now = new Date()) =>
    run(args, { env, say: (line) => said.push(line), now: () => now });

  it("signs an export, asks for it, and publishes it again", async () => {
    const { address } = await edge();
    const place = ["--address", address, "--root", root];
    const [from, out, again] = ["export", "out", "again"].map((name) => join(dir, name)) as [
      string,
      string,
      string,
    ];
    writeExport(from, { app: app(address) });
    await cli(["sign", "--from", from, "--out", out, ...place]);
    const [name, ...runtimes] = said.splice(0);
    expect(name).toMatch(/^\d{8}T\d{6}Z-0\.166\.0-abc1234$/);
    expect(runtimes).toEqual([`ios ${RUNTIMES.ios}`, `android ${RUNTIMES.android}`]);
    upload(out, store);
    await cli(["ask", "--out", out, ...place]);
    expect(said.splice(0)).toHaveLength(2);

    const history = join(store, BUCKET, "history", String(name));
    const asked = ["--update", String(name), "--from", history];
    await cli(["again", ...asked, "--out", again, ...place], new Date(Date.now() + 2000));
    expect(said[0]).not.toBe(name);
    expect(said.slice(1)).toEqual(runtimes);
  });

  it("says how long the signer lasts, and fails while there is time to renew it", async () => {
    const days = (n: number) => new Date(Date.now() + n * 86_400_000);
    await cli(["days"], days(335));
    expect(said).toEqual(["the signer has 60 days left"]);
    await expect(cli(["days"], days(336))).rejects.toThrow("renew the signer: in 59 days");
  });

  it.each([
    ["no command", [], "usage: main.ts"],
    ["another command", ["publish", "--root", "x"], "usage: main.ts"],
    ["no folder", ["ask", "--root", "ROOT"], "--out is missing"],
    ["no root", ["sign"], "--root is missing"],
    [
      "a rollback to no update",
      ["again", "--root", "ROOT", "--address", "https://x.example/manifest"],
      "--update is missing",
    ],
    ["an option it does not have", ["sign", "--key", "x"], "Unknown option"],
  ])("refuses %s", async (_what, args, why) => {
    await expect(cli(args.map((arg) => (arg === "ROOT" ? root : arg)))).rejects.toThrow(why);
  });

  it("signs nothing without the signer", async () => {
    env = {};
    await expect(cli(["sign", "--root", root])).rejects.toThrow("UPDATES_SIGNER is not set");
  });

  // The process CI starts: its exit code, and no word of the key in what it says.
  it("ends in one line and an error for the workflow, which never holds the key", () => {
    const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
    const started = spawnSync(
      process.execPath,
      [main, "sign", "--root", root, "--from", dir, "--out", join(dir, "out"), "--address", "x:y"],
      { env: { ...process.env, ...env }, encoding: "utf8" },
    );
    expect(started.status).toBe(1);
    expect(started.stdout + started.stderr).not.toContain("PRIVATE");
    expect(started.stderr.trim().split("\n")).toHaveLength(1);
    const days = execFileSync(process.execPath, [main, "days"], {
      env: { ...process.env, ...env },
      encoding: "utf8",
    });
    expect(days).toBe("the signer has 395 days left\n");
  });
});
