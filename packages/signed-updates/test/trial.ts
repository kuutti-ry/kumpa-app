import { X509Certificate } from "node:crypto";
import { rmSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Manifest } from "../src/manifest.ts";
import { MULTIPART_TYPE, readMultipart, writeMultipart } from "../src/multipart.ts";
import { openSigner } from "../src/signature.ts";
import { signExport } from "../src/update.ts";
import { type Answer, answerFrom, upload } from "./edge.ts";
import { certificate, medium } from "./keys.ts";

/**
 * The trial of ADR-088: production's bucket and its edge on this computer, for
 * a release build on a simulator or an emulator. By hand, at each Expo upgrade
 * (../README.md says how):
 *
 *   node packages/signed-updates/test/trial.ts <folder>
 *   curl 'localhost:8099/be?what=other-key&from=<export>'
 *
 * The folder is for keys made for the trial, kept between runs since the app
 * is built with their root, <folder>/ours/kuutti-updates-root.crt. The server
 * begins with no update, then gives what it was last told to: the export at
 * `from`, signed as a new update, and wrong in one way.
 */
const PORT = 8099;
const address = `http://localhost:${PORT}/manifest`;
const [, , dir = ""] = process.argv;
if (!dir) throw new Error("usage: trial.ts <folder for the trial's keys>");
const ours = medium(join(dir, "ours"));
const other = medium(join(dir, "other"));
const store = join(dir, "store");
rmSync(store, { recursive: true, force: true });

/** A second at the beginning of the root's own life, long gone by the time a phone asks. */
function lastingASecond(certificate: string): [string, string] {
  const from = Date.parse(new X509Certificate(certificate).validFrom);
  const stamp = (at: number) => `${new Date(at).toISOString().replace(/\D/g, "").slice(0, 14)}Z`;
  return [stamp(from), stamp(from + 1000)];
}

type Alter = (path: string, answer: Answer) => Answer;
const manifestOnly =
  (alter: (answer: Answer) => Answer): Alter =>
  (path, answer) =>
    path.startsWith("/manifest/") ? alter(answer) : answer;
const parts = (body: Buffer) => [...readMultipart(body, MULTIPART_TYPE).values()];

/** What is wrong with the update: the keys it is signed with, or what happened to it afterwards. */
const WRONG: Record<string, { keys?: () => { root: string; signer: string }; alter?: Alter }> = {
  nothing: {},
  "new-signer": { keys: () => ({ root: ours.root, signer: ours.another() }) },
  unsigned: {
    alter: manifestOnly((answer) => {
      const bare = parts(answer.bytes).map((part) => ({ ...part, headers: {} }));
      return { ...answer, bytes: writeMultipart(bare) };
    }),
  },
  "no-chain": {
    alter: manifestOnly((answer) => {
      const [manifest] = parts(answer.bytes);
      return manifest ? { ...answer, bytes: writeMultipart([manifest]) } : answer;
    }),
  },
  "other-key": { keys: () => other },
  "expired-signer": {
    keys: () => ({
      root: ours.root,
      signer: certificate({ dates: lastingASecond(ours.root) }, ours.issuer),
    }),
  },
  "changed-manifest": {
    alter: manifestOnly((answer) => {
      const text = answer.bytes.toString("utf8");
      return { ...answer, bytes: Buffer.from(text.replace('"createdAt":"20', '"createdAt":"21')) };
    }),
  },
  "changed-file": {
    alter: (path, answer) => {
      if (!path.startsWith("/bundles/")) return answer;
      const bundle = gunzipSync(answer.bytes);
      const last = bundle.length - 1;
      bundle.writeUInt8(bundle.readUInt8(last) ^ 1, last);
      return { ...answer, bytes: gzipSync(bundle) };
    },
  },
};

let alter: Alter = (_path, answer) => answer;
let what = "no update yet";

function be(name: string, from: string): string {
  const wrong = WRONG[name];
  if (!wrong) throw new Error(`it can be: ${Object.keys(WRONG).join(", ")}`);
  const keys = wrong.keys?.() ?? ours;
  const { validFrom } = new X509Certificate(keys.signer);
  const signer = openSigner(keys.root, keys.signer, new Date(validFrom));
  const out = join(dir, "out");
  rmSync(out, { recursive: true, force: true });
  signExport(from, out, { signer, address, now: new Date() });
  upload(out, store);
  alter = wrong.alter ?? ((_path, answer) => answer);
  what = name;
  return name;
}

createServer((request, response) => {
  const url = new URL(String(request.url), address);
  try {
    if (url.pathname === "/be") {
      const said = be(String(url.searchParams.get("what")), String(url.searchParams.get("from")));
      // What was asked for comes back: text, never a page.
      response.setHeader("content-type", "text/plain; charset=utf-8");
      response.end(`${said}\n`);
      return;
    }
    const answer = answerFrom(store, request);
    const given = answer.status === 200 ? alter(answer.path, answer) : answer;
    response.writeHead(given.status, given.headers).end(given.bytes);
    const id = url.pathname === "/manifest" ? idOf(given.bytes) : "";
    console.log(
      `${what}: ${request.headers["expo-platform"] ?? "-"} ${url.pathname} ${given.status} ${id}`,
    );
  } catch (error) {
    response.statusCode = 500;
    response.setHeader("content-type", "text/plain; charset=utf-8");
    response.end(`${error}\n`);
  }
}).listen(PORT, "127.0.0.1", () => console.log(`no update yet at ${address}`));

function idOf(bytes: Buffer): string {
  const body = bytes.length ? parts(bytes)[0]?.body : undefined;
  return body ? (JSON.parse(body) as Manifest).id : "";
}
