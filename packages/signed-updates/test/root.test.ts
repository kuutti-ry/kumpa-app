import { existsSync, readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { openRoot } from "../src/signature.ts";
import { certificate, type Keys, medium, temporary } from "./keys.ts";

// The root is built into every production app, and a wrong one there costs
// everybody another store build (ADR-088 §2). The deploy would refuse it too,
// but nothing makes the store's builds wait for a deploy: this reads the file
// in the pull request that brings it.
const COMMITTED = new URL("../../../apps/mobile/updates-root.crt", import.meta.url);
const YEAR = 365 * 24 * 60 * 60 * 1000;

/** Throws unless `file` can be the root of an app that people keep for years. */
function fitForTheStores(file: string): void {
  if (file.includes("PRIVATE KEY")) throw new Error("the file holds a private key");
  const { validFrom, validTo } = openRoot(file);
  if (new Date(validTo).getTime() - new Date(validFrom).getTime() < 29 * YEAR) {
    throw new Error(`the root ends on ${validTo}, and every installed app's updates with it`);
  }
}

let keys: Keys & { issuer: string };
beforeAll(() => {
  const { dir, remove } = temporary();
  try {
    keys = medium(dir);
  } finally {
    remove();
  }
});

/** The certificate alone, of a file that has its key too. */
const without = (pem: string): string => {
  const end = "-----END CERTIFICATE-----";
  return pem.slice(0, pem.indexOf(end) + end.length);
};

describe("the root that the store's app is built with", () => {
  it("is what infra/scripts/updates-keys.sh makes", () => {
    expect(() => fitForTheStores(keys.root)).not.toThrow();
  });

  it("is never the file with the root's key, nor the signer, nor one that ends soon", () => {
    expect(() => fitForTheStores(keys.issuer)).toThrow("holds a private key");
    expect(() => fitForTheStores(without(keys.signer))).toThrow("not a certificate authority");
    expect(() => fitForTheStores(without(certificate({ ca: true })))).toThrow("the root ends on");
    expect(() => fitForTheStores("")).toThrow("holds 0 certificates");
  });

  // Nothing to read before the switch (infra/README.md, App updates, step 4).
  it.runIf(existsSync(COMMITTED))("is one in the repository", () => {
    expect(() => fitForTheStores(readFileSync(COMMITTED, "utf8"))).not.toThrow();
  });
});
