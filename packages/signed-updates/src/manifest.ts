import { MULTIPART_TYPE, readMultipart, writeMultipart } from "./multipart.ts";
import { type Signer, verifySignature } from "./signature.ts";

/**
 * An update's manifest, in the form Expo's own server gives our staging phones
 * (read on 2026-12-30), and the only two ways in and out of a signed file:
 * `seal` and `open`. Both hold a manifest to `checked`, so nothing is signed
 * that a phone would take on trust.
 */
export type Platform = "ios" | "android";
export const PLATFORMS: readonly Platform[] = ["ios", "android"];

export type Asset = {
  hash: string;
  key: string;
  contentType: string;
  fileExtension?: string;
  url: string;
};
type Json = Record<string, unknown>;
export type Manifest = {
  id: string;
  createdAt: string;
  runtimeVersion: string;
  launchAsset: Asset;
  assets: Asset[];
  metadata: { update: string };
  extra: { eas: { projectId: string }; scopeKey: string; expoClient: Json };
};

/** What an update is called in the bucket and by the person who goes back to it. */
export const UPDATE_NAME = /^\d{8}T\d{6}Z-\d+\.\d+\.\d+-[0-9a-f]{7}$/;
/** `runtimeVersion` follows the fingerprint: SHA-1 in hexadecimal. It names a file, so nothing else passes. */
export const RUNTIME = /^[0-9a-f]{40}$/;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** SHA-256 in base64url, 43 characters and no padding. */
const HASH = /^[A-Za-z0-9_-]{43}$/;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const at = (value: unknown, ...path: string[]): unknown =>
  path.reduce<unknown>((found, key) => (isObject(found) ? found[key] : undefined), value);
const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

function must(holds: boolean, what: string): asserts holds {
  if (!holds) throw new Error(`the manifest ${what}`);
}

/**
 * Holds a manifest to what the phones need and do not all check themselves:
 * a file without a hash is accepted unchecked by both, and a file at another
 * address is fetched from there. `address` is where phones ask.
 */
export function checked(value: unknown, address: string): Manifest {
  const files = `${new URL(address).origin}/`;
  must(isObject(value), "is not an object");
  const { id, createdAt, runtimeVersion, launchAsset, assets } = value;
  must(isText(id) && UUID.test(id), "has no UUID of its own");
  must(
    isText(createdAt) &&
      !Number.isNaN(Date.parse(createdAt)) &&
      new Date(createdAt).toISOString() === createdAt,
    "has no time",
  );
  must(isText(runtimeVersion) && RUNTIME.test(runtimeVersion), "has no runtime version");
  must(Array.isArray(assets), "lists no files");
  for (const [n, asset] of [launchAsset, ...assets].entries()) {
    const name = n === 0 ? "the bundle" : `file ${n}`;
    must(isObject(asset), `has something else in the place of ${name}`);
    must(isText(asset.hash) && HASH.test(asset.hash), `has no hash for ${name}`);
    must(isText(asset.key) && isText(asset.contentType), `has no key or type for ${name}`);
    must(isText(asset.url) && asset.url.startsWith(files), `has ${name} at another address`);
    must(n === 0 || isText(asset.fileExtension), `has no extension for ${name}`);
  }
  must(UPDATE_NAME.test(String(at(value, "metadata", "update"))), "has no name");
  // The app reads its version, its commit and the project id of its push token
  // from here: without them pushes would stop at the first update (ADR-088 §5).
  const app = at(value, "extra", "expoClient");
  const project = at(value, "extra", "eas", "projectId");
  must(isText(project) && project === at(app, "extra", "eas", "projectId"), "has no project id");
  must(isText(at(value, "extra", "scopeKey")), "has no scope key");
  must(isText(at(app, "extra", "version")) && isText(at(app, "extra", "commit")), "has no version");
  must(
    at(app, "updates", "url") === address,
    `was exported for ${at(app, "updates", "url")}, not ${address}`,
  );
  return value as Manifest;
}

/** `20261230T101112Z-0.166.0-abc1234`: when it was signed, and what of. */
export function updateName(now: Date, app: unknown): string {
  const time = `${now.toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;
  const name = `${time}-${at(app, "extra", "version")}-${at(app, "extra", "commit")}`;
  if (!UPDATE_NAME.test(name))
    throw new Error(`"${name}" names no update: is the export complete?`);
  return name;
}

export function seal(manifest: Manifest, signer: Signer, address: string): Buffer {
  const body = JSON.stringify(checked(manifest, address));
  return writeMultipart([
    {
      name: "manifest",
      type: "application/json",
      headers: { "expo-signature": signer.sign(body) },
      body,
    },
    { name: "certificate_chain", type: "application/x-pem-file", body: signer.certificate },
  ]);
}

/** The manifest of a signed file, as a phone that holds `root` would take it, or an error. */
export function open(
  file: Buffer,
  { root, address, type = MULTIPART_TYPE }: { root: string; address: string; type?: string },
  now: Date,
): Manifest {
  const parts = readMultipart(file, type);
  const manifest = parts.get("manifest");
  if (!manifest) throw new Error("the file has no manifest");
  const header = manifest.headers?.["expo-signature"] ?? "";
  const chain = parts.get("certificate_chain")?.body ?? "";
  verifySignature({ root, chain, header, body: manifest.body }, now);
  return checked(JSON.parse(manifest.body), address);
}
