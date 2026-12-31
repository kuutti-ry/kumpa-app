import { createPrivateKey, sign, verify, X509Certificate } from "node:crypto";

/**
 * The two certificates of ADR-088 §2 and the one signature `expo-updates`
 * knows, RSA with SHA-256. The app holds the root; the signer's certificate
 * travels with each update. What is refused here is what a phone refuses.
 */
const CODE_SIGNING = "1.3.6.1.5.5.7.3.3";
const ALGORITHM = "rsa-v1_5-sha256";
const KEY_ID = "signer";
const DAY = 24 * 60 * 60 * 1000;

export type Signer = { certificate: string; sign: (body: string) => string };

function certificateIn(pem: string, what: string): X509Certificate {
  const found = pem.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g) ?? [];
  if (found.length !== 1) throw new Error(`${what} holds ${found.length} certificates, not one`);
  return new X509Certificate(String(found[0]));
}

const within = (certificate: X509Certificate, now: Date): boolean =>
  now >= new Date(certificate.validFrom) && now <= new Date(certificate.validTo);

/** The certificate every production app is built with, if a phone can hold a signer to it. */
export function openRoot(root: string): X509Certificate {
  const top = certificateIn(root, "the root");
  if (!top.ca || !top.checkIssued(top) || !top.verify(top.publicKey)) {
    throw new Error("the root is not a certificate authority of its own");
  }
  return top;
}

/** The signer's certificate, once every phone that holds `root` would take it. */
function trusted(root: string, signer: string, now: Date): X509Certificate {
  const top = openRoot(root);
  const leaf = certificateIn(signer, "the signer");
  if (!leaf.checkIssued(top) || !leaf.verify(top.publicKey)) {
    throw new Error("the signer was not issued by the root the app holds");
  }
  if (leaf.ca || !leaf.keyUsage?.includes(CODE_SIGNING)) {
    throw new Error("the signer is not a code-signing certificate");
  }
  if (leaf.publicKey.asymmetricKeyType !== "rsa") throw new Error("the signer's key is not RSA");
  if (!within(top, now)) {
    throw new Error(`the root is valid from ${top.validFrom} to ${top.validTo}`);
  }
  if (!within(leaf, now)) {
    throw new Error(`the signer is valid from ${leaf.validFrom} to ${leaf.validTo}`);
  }
  return leaf;
}

/** The whole days the signer has left. */
export function daysLeft(signer: string, now: Date): number {
  const { validTo } = certificateIn(signer, "the signer");
  return Math.floor((new Date(validTo).getTime() - now.getTime()) / DAY);
}

/** `signer` is the GitHub secret: the signer's certificate and its private key, both PEM. */
export function openSigner(root: string, signer: string, now: Date): Signer {
  const leaf = trusted(root, signer, now);
  const key = createPrivateKey(signer);
  if (!leaf.checkPrivateKey(key)) throw new Error("the private key is not the signer's");
  return {
    certificate: leaf.toString(),
    sign: (body) => {
      const signature = sign("sha256", Buffer.from(body, "utf8"), key).toString("base64");
      return `sig="${signature}", keyid="${KEY_ID}", alg="${ALGORITHM}"`;
    },
  };
}

/** Throws unless a phone that holds `root` would take `body` with this signature. */
export function verifySignature(
  { root, chain, header, body }: { root: string; chain: string; header: string; body: string },
  now: Date,
): void {
  const leaf = trusted(root, chain, now);
  const [, signature, algorithm] =
    /^sig="([A-Za-z0-9+/]+=*)", keyid="[a-z]+", alg="([a-z0-9_-]+)"$/.exec(header) ?? [];
  if (!signature || algorithm !== ALGORITHM) throw new Error("the manifest is not signed");
  if (
    !verify("sha256", Buffer.from(body, "utf8"), leaf.publicKey, Buffer.from(signature, "base64"))
  ) {
    throw new Error("the signature is not the signer's, or the manifest was changed");
  }
}
