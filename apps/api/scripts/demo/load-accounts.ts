import { createHash } from "node:crypto";

// Both ends of the staging rehearsal know the ordered digests. Derive a fresh
// set of account IDs from them, so the laptop can check every driver and like
// only its own fixtures. These IDs confer no authority. The database inserts
// every account from scratch and refuses the whole run on a collision.
export function loadAccountIds(hashes: readonly string[]): string[] {
  const run = createHash("sha256").update(hashes.join("\n")).digest("hex");
  return Array.from({ length: 5_000 }, (_, i) => {
    const bytes = createHash("sha256").update(`kuutti-load-686/${run}/${i}`).digest();
    // RFC 9562 custom UUID (v8), 122 bits from the digest.
    bytes[6] = 0x80 | (bytes.readUInt8(6) & 0x0f);
    bytes[8] = 0x80 | (bytes.readUInt8(8) & 0x3f);
    const hex = bytes.toString("hex", 0, 16);
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  });
}
