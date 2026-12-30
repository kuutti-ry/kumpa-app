import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";

/**
 * Production's bucket and what stands before it, on this computer: the files
 * go in through .github/scripts/updates-upload.sh, with a stand-in for `aws`
 * that keeps what S3 keeps, and come out past the CloudFront function of
 * infra/modules/updates, run as CloudFront runs it, in a context of its own.
 */
const file = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));

// `aws s3 cp <folder> s3://<bucket>/<prefix> --recursive ...` and back, and
// `aws s3 ls`: the bytes and the headers S3 would answer with, and a line per
// upload for the order.
const AWS = `#!/usr/bin/env node
const { appendFileSync, cpSync, existsSync, readdirSync, statSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const [s3, command, from, to, ...options] = process.argv.slice(2);
const store = process.env.STORE;
const kept = (address) => join(store, address.replace("s3://", ""));
if (s3 === "s3" && command === "ls") {
  for (const name of readdirSync(kept(from))) console.log("                           PRE " + name + "/");
  process.exit(0);
}
const flags = options.filter((option) => ["--recursive", "--only-show-errors"].includes(option));
const rest = options.filter((option) => !flags.includes(option));
if (s3 !== "s3" || command !== "cp" || flags.length !== 2 || rest.length % 2) throw new Error(process.argv.join(" "));
if (from.startsWith("s3://")) {
  if (existsSync(kept(from))) cpSync(kept(from), to, { recursive: true, filter: (path) => !path.endsWith(".headers") });
  process.exit(0);
}
const headers = {};
for (let n = 0; n < rest.length; n += 2) headers[rest[n].replace("--", "")] = rest[n + 1];
cpSync(from, kept(to), { recursive: true });
for (const path of readdirSync(from, { recursive: true, encoding: "utf8" })) {
  if (statSync(join(from, path)).isFile()) writeFileSync(join(kept(to), path + ".headers"), JSON.stringify(headers));
}
appendFileSync(join(store, "calls"), to + "\\n");
`;

export const BUCKET = "kuutti-updates-test";

/** A script of CI's, over the stand-in's bucket. */
function script(name: string, args: string[], store: string, bucket: string): string {
  const bin = join(store, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "aws"), AWS);
  chmodSync(join(bin, "aws"), 0o755);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, STORE: store };
  return execFileSync(file(`.github/scripts/${name}`), args, {
    env: { ...env, UPDATES_BUCKET: bucket },
    encoding: "utf8",
    stdio: "pipe",
  });
}
export const upload = (out: string, store: string, bucket = BUCKET): string =>
  script("updates-upload.sh", [out], store, bucket);
export const fetchEarlier = (name: string, into: string, store: string): string =>
  script("updates-fetch.sh", [name, into], store, BUCKET);

type EdgeRequest = {
  method: string;
  uri: string;
  headers: Record<string, { value: string } | undefined>;
};
type Handler = (event: { request: EdgeRequest }) => EdgeRequest | { statusCode: number };

export function edgeFunction(): Handler {
  const context = createContext({});
  runInContext(readFileSync(file("infra/modules/updates/manifest.js"), "utf8"), context);
  return context.handler as Handler;
}

export type Answer = {
  status: number;
  headers: Record<string, string>;
  bytes: Buffer;
  path: string;
};

/** What the distribution would answer: the function for /manifest, then the bucket. */
export function answerFrom(store: string, request: IncomingMessage): Answer {
  const nothing = { headers: {}, bytes: Buffer.alloc(0) };
  let path = String(request.url);
  if (path === "/manifest") {
    const headers = Object.fromEntries(
      Object.entries(request.headers).map(([name, value]) => [name, { value: String(value) }]),
    );
    const answer = edgeFunction()({ request: { method: "GET", uri: path, headers } });
    if ("statusCode" in answer) return { ...nothing, status: answer.statusCode, path };
    path = answer.uri;
  }
  const object = join(store, BUCKET, path);
  // What S3 answers for an object the reader may not list.
  if (!existsSync(`${object}.headers`)) return { ...nothing, status: 403, path };
  const stored = JSON.parse(readFileSync(`${object}.headers`, "utf8")) as Record<string, string>;
  const headers = { ...stored, "expo-protocol-version": "1" };
  return { status: 200, headers, bytes: readFileSync(object), path };
}

export type Edge = { address: string; asked: IncomingMessage[]; close: () => Promise<void> };

/** `alter` stands for what could go wrong on the way: it may change an answer. */
export async function serve(
  store: string,
  alter: (path: string, bytes: Buffer, headers: Record<string, string>) => Buffer = (_p, b) => b,
): Promise<Edge> {
  const asked: IncomingMessage[] = [];
  const server: Server = createServer((request, response) => {
    asked.push(request);
    const { status, headers, bytes, path } = answerFrom(store, request);
    const given = status === 200 ? alter(path, bytes, headers) : bytes;
    response.writeHead(status, headers).end(given);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return {
    address: `http://127.0.0.1:${port}/manifest`,
    asked,
    close: () => new Promise((done) => server.close(() => done())),
  };
}
