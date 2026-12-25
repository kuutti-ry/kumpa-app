import { createHash } from "node:crypto";
import type { Queryable } from "@kuutti/db";

// AccountEmail admits ASCII addresses. Match the database's lower(... COLLATE "C")
// even if the submitting account was erased or the spelling changed (ADR-084).
export const addressHash = (address: string): string =>
  createHash("sha256").update(address.toLowerCase()).digest("hex");

export async function isMailSuppressed(db: Queryable, address: string): Promise<boolean> {
  const { rows } = await db.query("SELECT 1 FROM mail_suppression WHERE address_hash = $1", [
    addressHash(address),
  ]);
  return rows.length !== 0;
}

export async function suppressHash(db: Queryable, hash: string): Promise<void> {
  await db.query("INSERT INTO mail_suppression (address_hash) VALUES ($1) ON CONFLICT DO NOTHING", [
    hash,
  ]);
}
