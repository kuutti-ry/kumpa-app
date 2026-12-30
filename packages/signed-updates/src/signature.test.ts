import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import * as fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";
import { certificate, ELLIPTIC, type Keys, realKeys, temporary } from "../test/keys.ts";
import { daysLeft, openSigner, verifySignature } from "./signature.ts";

const DAY = 86_400_000;
const BODY = '{"id":"ä 🦭"}';
let ours: Keys;
let theirs: Keys;
let now: Date;
beforeAll(() => {
  ours = realKeys();
  theirs = realKeys();
  now = new Date();
});

const later = (days: number) => new Date(now.getTime() + days * DAY);
const signed = (keys: Keys, body = BODY) => {
  const signer = openSigner(keys.root, keys.signer, now);
  return { root: keys.root, chain: signer.certificate, header: signer.sign(body), body };
};

describe("a signature", () => {
  it("is taken by whoever holds the root", () => {
    expect(() => verifySignature(signed(ours), now)).not.toThrow();
  });

  it("carries the signer's certificate and never its key", () => {
    const { chain } = signed(ours);
    expect(chain).toMatch(/^-----BEGIN CERTIFICATE-----/);
    expect(chain).not.toContain("PRIVATE");
  });

  // The other direction of the contract: a reader that is not ours.
  it("is one that openssl takes too, as RSA with SHA-256", () => {
    const { chain, header, body } = signed(ours);
    const { dir, remove } = temporary();
    try {
      const file = (name: string) => join(dir, name);
      const signature = /^sig="([^"]+)", keyid="signer", alg="rsa-v1_5-sha256"$/.exec(header)?.[1];
      const key = new X509Certificate(chain).publicKey.export({ type: "spki", format: "pem" });
      writeFileSync(file("pub"), key);
      writeFileSync(file("sig"), Buffer.from(String(signature), "base64"));
      writeFileSync(file("body"), body);
      const args = ["dgst", "-sha256", "-verify", file("pub"), "-signature", file("sig")];
      expect(execFileSync("openssl", [...args, file("body")]).toString()).toContain("Verified OK");
    } finally {
      remove();
    }
  });

  it("is refused once any character of the manifest is another", async () => {
    const update = signed(ours, "the manifest of an update");
    await fc.assert(
      fc.property(fc.nat(update.body.length - 1), fc.string({ maxLength: 2 }), (index, put) => {
        fc.pre(put !== update.body[index]);
        const body = update.body.slice(0, index) + put + update.body.slice(index + 1);
        expect(() => verifySignature({ ...update, body }, now)).toThrow("the manifest was changed");
      }),
    );
  });

  it("is refused when another key made it", () => {
    const { header } = signed(theirs);
    expect(() => verifySignature({ ...signed(ours), header }, now)).toThrow("not the signer's");
  });

  it("is refused when another root issued its signer", () => {
    const update = { ...signed(theirs), root: ours.root };
    expect(() => verifySignature(update, now)).toThrow("not issued by the root");
  });

  it.each([
    ["none", ""],
    ["one of another kind", 'sig="AAAA", keyid="signer", alg="ed25519"'],
    ["one that is not base64", 'sig="!", keyid="signer", alg="rsa-v1_5-sha256"'],
  ])("is refused when there is %s", (_what, header) => {
    expect(() => verifySignature({ ...signed(ours), header }, now)).toThrow("is not signed");
  });

  it("is refused once its signer has expired, and not on the day before", () => {
    const update = signed(ours);
    expect(() => verifySignature(update, later(395))).not.toThrow();
    expect(() => verifySignature(update, later(397))).toThrow("the signer is valid from");
    expect(() => verifySignature(update, later(-2))).toThrow("the root is valid from");
  });
});

/** The certificate and the private key of one file, which has them in that order. */
function halves(pem: string): [string, string] {
  const end = "-----END CERTIFICATE-----\n";
  const at = pem.indexOf(end) + end.length;
  return [pem.slice(0, at), pem.slice(at)];
}

describe("the signer", () => {
  it("has the days its certificate says", () => {
    expect([daysLeft(ours.signer, now), daysLeft(ours.signer, later(400))]).toEqual([395, -5]);
  });

  it("is refused without its own private key", () => {
    const [leaf] = halves(ours.signer);
    const [, other] = halves(theirs.signer);
    expect(() => openSigner(ours.root, `${leaf}${other}`, now)).toThrow("not the signer's");
    expect(() => openSigner(ours.root, leaf, now)).toThrow();
  });

  it("is refused when there is no certificate, or more than one", () => {
    expect(() => openSigner(ours.root, "", now)).toThrow("the signer holds 0 certificates");
    const two = ours.signer + theirs.signer;
    expect(() => openSigner(ours.root, two, now)).toThrow("the signer holds 2 certificates");
    expect(() => openSigner("", ours.signer, now)).toThrow("the root holds 0 certificates");
  });

  // Each is a chain that both phones refuse, and would leave every installed
  // app without updates if CI signed with it.
  describe("is refused under a chain no phone takes:", () => {
    let top: string;
    const root = (pem: string) => halves(pem)[0];
    beforeAll(() => {
      top = certificate({ ca: true, codeSigning: false });
    });

    it("a root that is no certificate authority", () => {
      const flat = certificate({ ca: false });
      expect(() => openSigner(root(flat), certificate({}, flat), now)).toThrow(
        "not a certificate authority",
      );
    });

    it("a root that somebody else issued", () => {
      const middle = certificate({ ca: true }, top);
      expect(() => openSigner(root(middle), certificate({}, middle), now)).toThrow(
        "not a certificate authority of its own",
      );
    });

    it.each([
      ["a signer that is not for signing code", { codeSigning: false }],
      ["a signer that may issue others", { ca: true }],
    ])("%s", (_what, wanted) => {
      expect(() => openSigner(root(top), certificate(wanted, top), now)).toThrow(
        "not a code-signing certificate",
      );
    });

    it("a signer whose key is not RSA", () => {
      const elliptic = certificate({ algorithm: ELLIPTIC }, top);
      expect(() => openSigner(root(top), elliptic, now)).toThrow("not RSA");
    });

    it("a root of the same name with another key", () => {
      const namesake = certificate({ ca: true, codeSigning: false });
      expect(() => openSigner(root(namesake), certificate({}, top), now)).toThrow(
        "not issued by the root",
      );
    });
  });
});
