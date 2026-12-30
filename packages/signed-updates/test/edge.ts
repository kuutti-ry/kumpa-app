import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

// `aws s3 cp <folder> s3://<bucket>/<prefix> --recursive ...`: the bytes and
// the headers S3 would answer with, and a line per call for the order.
const AWS = `#!/usr/bin/env node
const { appendFileSync, cpSync, readdirSync, statSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const [s3, cp, from, to, ...options] = process.argv.slice(2);
const flags = options.filter((option) => ["--recursive", "--only-show-errors"].includes(option));
const rest = options.filter((option) => !flags.includes(option));
if (s3 !== "s3" || cp !== "cp" || flags.length !== 2 || rest.length % 2) throw new Error(process.argv.join(" "));
const headers = {};
for (let n = 0; n < rest.length; n += 2) headers[rest[n].replace("--", "")] = rest[n + 1];
const store = process.env.STORE;
const target = join(store, to.replace("s3://", ""));
cpSync(from, target, { recursive: true });
for (const path of readdirSync(from, { recursive: true, encoding: "utf8" })) {
  if (statSync(join(from, path)).isFile()) writeFileSync(join(target, path + ".headers"), JSON.stringify(headers));
}
appendFileSync(join(store, "calls"), to + "\\n");
`;

export const BUCKET = "kuutti-updates-test";

export function upload(out: string, store: string, bucket = BUCKET): string {
  mkdirSync(store, { recursive: true });
  const bin = join(store, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "aws"), AWS);
  chmodSync(join(bin, "aws"), 0o755);
  return execFileSync(file(".github/scripts/updates-upload.sh"), [out], {
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      STORE: store,
      UPDATES_BUCKET: bucket,
    },
    encoding: "utf8",
    stdio: "pipe",
  });
}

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

export type Edge = { address: string; asked: IncomingMessage[]; close: () => Promise<void> };

/** `alter` stands for what could go wrong on the way: it may change an answer. */
export async function serve(
  store: string,
  alter: (path: string, bytes: Buffer, headers: Record<string, string>) => Buffer = (_p, b) => b,
): Promise<Edge> {
  const handler = edgeFunction();
  const asked: IncomingMessage[] = [];
  const server: Server = createServer((request, response) => {
    asked.push(request);
    let uri = String(request.url);
    if (uri === "/manifest") {
      const headers = Object.fromEntries(
        Object.entries(request.headers).map(([name, value]) => [name, { value: String(value) }]),
      );
      const answer = handler({ request: { method: "GET", uri, headers } });
      if ("statusCode" in answer) {
        response.writeHead(answer.statusCode).end();
        return;
      }
      uri = answer.uri;
    }
    try {
      const object = join(store, BUCKET, uri);
      const stored = JSON.parse(readFileSync(`${object}.headers`, "utf8")) as Record<
        string,
        string
      >;
      const headers = { ...stored, "expo-protocol-version": "1" };
      const bytes = alter(uri, readFileSync(object), headers);
      response.writeHead(200, headers).end(bytes);
    } catch {
      response.writeHead(403).end(); // what S3 answers for an object the reader may not list
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return {
    address: `http://127.0.0.1:${port}/manifest`,
    asked,
    close: () => new Promise((done) => server.close(() => done())),
  };
}
