import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Asset, type Manifest, open, type Platform } from "./manifest.ts";

/**
 * Asks for an update as an installed app does, headers and all, and holds the
 * answer to what the app would: the signature, the certificate that came with
 * it, and the hash of every file. Run after each upload (ADR-087 §4).
 */
const HEADERS = {
  accept: "multipart/mixed,application/expo+json,application/json",
  "expo-protocol-version": "1",
  "expo-api-version": "1",
  "expo-updates-environment": "BARE",
  "expo-channel-name": "production",
  "expo-expect-signature": 'sig, keyid="signer", alg="rsa-v1_5-sha256"',
};

export type Phone = { platform: Platform; runtime: string; root: string; address: string };

export async function askForUpdate(phone: Phone, now: Date): Promise<Manifest> {
  const { platform, runtime, root, address } = phone;
  const answer = await fetch(address, {
    headers: { ...HEADERS, "expo-platform": platform, "expo-runtime-version": runtime },
  });
  const body = Buffer.from(await answer.arrayBuffer());
  if (answer.status !== 200)
    throw new Error(`${address} answers ${platform} with ${answer.status}`);
  const protocol = answer.headers.get("expo-protocol-version");
  if (protocol !== "1") throw new Error(`the answer's expo-protocol-version is ${protocol}, not 1`);
  const type = answer.headers.get("content-type") ?? "";
  const manifest = open(body, { root, address, type }, now);
  if (manifest.runtimeVersion !== runtime) {
    throw new Error(`the update for ${runtime} is one for ${manifest.runtimeVersion}`);
  }
  return manifest;
}

/** Fetches every file of an update, a few at a time, and compares each with its hash. */
export async function fetchFiles({ launchAsset, assets }: Manifest): Promise<number> {
  const waiting: Asset[] = [launchAsset, ...assets];
  const total = waiting.length;
  const worker = async () => {
    for (let next = waiting.pop(); next; next = waiting.pop()) {
      const answer = await fetch(next.url);
      // Decompressed by fetch, as by the phone: the hash is of the file itself.
      const bytes = Buffer.from(await answer.arrayBuffer());
      if (answer.status !== 200) throw new Error(`${next.url} answers ${answer.status}`);
      if (createHash("sha256").update(bytes).digest("base64url") !== next.hash) {
        throw new Error(`${next.url} is not the file the manifest names`);
      }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return total;
}

export type Asking = {
  root: string;
  address: string;
  /** How long an edge may still answer with the update before: a minute, and some. */
  patience?: number;
  pause?: number;
};

async function untilGiven(id: string, phone: Phone, patience: number, pause: number) {
  const until = Date.now() + patience;
  for (;;) {
    let last: string;
    try {
      const given = await askForUpdate(phone, new Date());
      if (given.id === id) return given;
      last = `it is still given ${given.metadata.update}`;
    } catch (error) {
      last = String(error);
    }
    if (Date.now() >= until) {
      throw new Error(`${phone.platform} is not given the new update: ${last}`);
    }
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
}

/** Waits until both platforms are given the update that was just written to `out`, whole. */
export async function askForOut(out: string, asking: Asking): Promise<string[]> {
  const { root, address, patience = 150_000, pause = 5_000 } = asking;
  const said: string[] = [];
  for (const platform of readdirSync(join(out, "manifest")) as Platform[]) {
    for (const runtime of readdirSync(join(out, "manifest", platform))) {
      const file = readFileSync(join(out, "manifest", platform, runtime));
      const { id } = open(file, { root, address }, new Date());
      const given = await untilGiven(id, { platform, runtime, root, address }, patience, pause);
      const files = await fetchFiles(given);
      said.push(`${platform} ${runtime}: ${given.metadata.update}, signed, ${files} files whole`);
    }
  }
  return said;
}
