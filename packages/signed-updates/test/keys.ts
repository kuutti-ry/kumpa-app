import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Certificates for the tests, thrown away after them. The good ones come from
 * infra/scripts/updates-keys.sh, which makes the real ones, so a change there
 * that no phone would take fails here; the bad ones from openssl directly.
 */
const SCRIPT = fileURLToPath(new URL("../../../infra/scripts/updates-keys.sh", import.meta.url));

export type Keys = { root: string; signer: string };

export function temporary(): { dir: string; remove: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "kuutti-signed-updates-"));
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

/** A root and a signer of its own, as the maintainer's medium would hold them. */
export function realKeys(): Keys {
  const { dir, remove } = temporary();
  try {
    for (const what of ["root", "signer"]) execFileSync(SCRIPT, [what, dir], { stdio: "pipe" });
    const signer = readdirSync(dir).find((name) => name.startsWith("kuutti-updates-signer-"));
    return {
      root: readFileSync(join(dir, "kuutti-updates-root.crt"), "utf8"),
      signer: readFileSync(join(dir, String(signer)), "utf8"),
    };
  } finally {
    remove();
  }
}

type Wanted = { ca?: boolean; codeSigning?: boolean; algorithm?: string[]; days?: number };
const RSA = ["-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048"];
export const ELLIPTIC = ["-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256"];

/** A certificate with its private key, self-signed or issued by `issuer`, wrong in one way. */
export function certificate(wanted: Wanted, issuer?: string): string {
  const { ca = false, codeSigning = true, algorithm = RSA, days = 30 } = wanted;
  const { dir, remove } = temporary();
  const file = (name: string) => join(dir, name);
  const openssl = (...args: string[]) => execFileSync("openssl", args, { stdio: "pipe" });
  try {
    const usage = codeSigning ? "extendedKeyUsage = codeSigning\n" : "";
    writeFileSync(
      file("cnf"),
      `[req]\ndistinguished_name = dn\nprompt = no\n[dn]\nCN = ${issuer ? "leaf" : "top"}\n[ext]\nbasicConstraints = critical, CA:${ca ? "TRUE" : "FALSE"}\n${usage}`,
    );
    openssl("genpkey", ...algorithm, "-out", file("key"));
    const asked = ["-config", file("cnf"), "-key", file("key"), "-sha256"];
    if (issuer) {
      writeFileSync(file("issuer"), issuer);
      openssl("req", "-new", ...asked, "-out", file("csr"));
      openssl(
        ...["x509", "-req", "-sha256", "-in", file("csr"), "-days", String(days)],
        ...["-CA", file("issuer"), "-CAkey", file("issuer"), "-set_serial", "7"],
        ...["-extfile", file("cnf"), "-extensions", "ext", "-out", file("crt")],
      );
    } else {
      openssl(
        ...["req", "-x509", "-new", ...asked, "-days", String(days)],
        ...["-extensions", "ext", "-out", file("crt")],
      );
    }
    return readFileSync(file("crt"), "utf8") + readFileSync(file("key"), "utf8");
  } finally {
    remove();
  }
}
