import { createHash, randomUUID } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, sep } from "node:path";
import { gzipSync } from "node:zlib";
import {
  type Asset,
  type Manifest,
  open,
  PLATFORMS,
  type Platform,
  seal,
  updateName,
} from "./manifest.ts";
import { MULTIPART_TYPE } from "./multipart.ts";
import type { Signer } from "./signature.ts";

/**
 * Writes an update as the files the bucket holds (ADR-088 §3), for
 * .github/scripts/updates-upload.sh to put there:
 *
 *   assets/<hash>.<ext>                 pictures and typefaces, as they are
 *   bundles/<hash>.hbc                  the JavaScript, gzipped
 *   history/<name>/<platform>           every signed manifest, kept for a rollback
 *   manifest/<platform>/<runtime>       the same file, where phones find the newest
 *   content-type                        the type the last two are served as
 */
type Written = { name: string; runtimes: Partial<Record<Platform, string>> };
type Signing = { signer: Signer; address: string; now: Date };

// What Expo's server names them, by the extensions an export of ours has. The
// phones go by the extension; another one is a plain file to them.
const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  xml: "application/xml",
  json: "application/json",
};

const digest = (algorithm: string, bytes: Buffer, encoding: "hex" | "base64url"): string =>
  createHash(algorithm).update(bytes).digest(encoding);

function write(out: string, path: string, bytes: Buffer | string): void {
  const file = join(out, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
}

/**
 * A file the export names. The export ran the app's dependencies, so its list
 * is not believed: a path that leads out of the export would publish a file of
 * the runner that signs, its AWS token for one.
 */
function exported(dist: string, path: string): Buffer {
  const root = realpathSync(dist);
  const file = realpathSync(join(root, path));
  if (!file.startsWith(root + sep) || !statSync(file).isFile()) {
    throw new Error(`the export names ${path}, which is not a file of its own`);
  }
  return readFileSync(file);
}

function put(
  out: string,
  manifests: [Platform, Manifest][],
  name: string,
  signing: Signing,
): Written {
  const runtimes: Written["runtimes"] = {};
  for (const [platform, manifest] of manifests) {
    const file = seal(manifest, signing.signer, signing.address);
    write(out, `history/${name}/${platform}`, file);
    write(out, `manifest/${platform}/${manifest.runtimeVersion}`, file);
    runtimes[platform] = manifest.runtimeVersion;
  }
  write(out, "content-type", MULTIPART_TYPE);
  return { name, runtimes };
}

type Metadata = {
  fileMetadata: Record<Platform, { bundle: string; assets: { path: string; ext: string }[] }>;
};
type App = {
  owner: string;
  slug: string;
  extra: { eas: { projectId: string } };
};

/** Signs what export-update.sh wrote to `from` as a new update for both platforms. */
export function signExport(from: string, out: string, signing: Signing): Written {
  const json = (path: string): unknown => JSON.parse(exported(from, path).toString("utf8"));
  // Their shapes are Expo's; `checked` holds what matters of them before the signature.
  const { fileMetadata } = json("dist/metadata.json") as Metadata;
  const app = json("app.json") as App;
  const runtimes = json("runtime.json") as Record<Platform, string>;
  const { origin } = new URL(signing.address);
  const name = updateName(signing.now, app);
  const dist = join(from, "dist");

  const manifests = PLATFORMS.map((platform): [Platform, Manifest] => {
    const { bundle, assets } = fileMetadata[platform];
    const code = exported(dist, bundle);
    const hash = digest("sha256", code, "base64url");
    // Compressed here: CloudFront compresses nothing over 10,000,000 bytes.
    write(out, `bundles/${hash}.hbc`, gzipSync(code, { level: 9 }));
    const launchAsset: Asset = {
      hash,
      key: digest("md5", code, "hex"),
      contentType: "application/javascript",
      url: `${origin}/bundles/${hash}.hbc`,
    };
    const files = assets.map(({ path, ext }): Asset => {
      const bytes = exported(dist, path);
      const own = digest("sha256", bytes, "base64url");
      if (!/^[a-z0-9]+$/.test(ext))
        throw new Error(`the export gives ${path} the extension "${ext}"`);
      write(out, `assets/${own}.${ext}`, bytes);
      return {
        hash: own,
        // The app finds a file by its MD5, as Metro names it, and so knows the
        // ones it was built with and fetches only the others.
        key: digest("md5", bytes, "hex"),
        contentType: TYPES[ext] ?? "application/octet-stream",
        fileExtension: `.${ext}`,
        url: `${origin}/assets/${own}.${ext}`,
      };
    });
    const manifest: Manifest = {
      id: randomUUID(),
      createdAt: signing.now.toISOString(),
      runtimeVersion: runtimes[platform],
      launchAsset,
      assets: files,
      metadata: { update: name },
      extra: {
        eas: { projectId: app.extra.eas.projectId },
        scopeKey: `@${app.owner}/${app.slug}`,
        expoClient: app,
      },
    };
    return [platform, manifest];
  });
  return put(out, manifests, name, signing);
}

/**
 * A rollback (ADR-088 §7): the update `asked` for, whose signed files are in
 * `from`, under a new id and a new time, since phones only move to a newer one.
 * Its own signature is checked first, and the name that was signed with it, so
 * neither what somebody else put among the bucket's history nor another of our
 * own updates moved to its place is ever signed. Its files are in the bucket
 * already.
 */
export function signAgain(
  asked: string,
  from: string,
  out: string,
  root: string,
  signing: Signing,
): Written {
  const { signer, address, now } = signing;
  const found = readdirSync(from);
  const old = PLATFORMS.map((platform): [Platform, Manifest] => {
    if (!found.includes(platform)) {
      throw new Error(`the bucket's history has no ${asked} for ${platform}`);
    }
    const manifest = open(readFileSync(join(from, platform)), { root, address }, now);
    const { update } = manifest.metadata;
    if (update !== asked) throw new Error(`${update} lies in the place of ${asked}`);
    return [platform, manifest];
  });
  const name = updateName(now, old[0]?.[1].extra.expoClient);
  const manifests = old.map(([platform, manifest]): [Platform, Manifest] => [
    platform,
    { ...manifest, id: randomUUID(), createdAt: now.toISOString(), metadata: { update: name } },
  ]);
  return put(out, manifests, name, { signer, address, now });
}
