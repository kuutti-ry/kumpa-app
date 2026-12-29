import type { Queryable } from "@kuutti/db";
import { LEGAL_VERSION, LEGAL_VERSIONS_URL } from "@kuutti/i18n";
import { z } from "zod";
import type { Logger } from "../lib/logger.ts";
import { versionsInForce } from "./consent-versions.ts";

// The versions of the terms and the privacy notice, read from the website
// (#911, ADR-010 §26): behind everything a person does, so nothing waits for
// it, and while the website cannot be read the last ones stand.

/** How long a new text can go unnoticed. Whoever agrees in that time is asked once more. */
const READ_EVERY_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 10_000;
/** The file is half a kilobyte: what is longer is not it, and is not read to its end. */
const MAX_BYTES = 64 * 1024;

/** What the API reads of the file: the site's build says the rest for others. */
const Text = z.object({ version: z.string().regex(LEGAL_VERSION) });
const Published = z.object({ terms: Text, privacy: Text });

export type LegalVersionsDeps = { db: Queryable; logger: Logger; fetchImpl?: typeof fetch };

/** The answer's body, unpacked, up to `MAX_BYTES`. */
async function bodyOf(response: Response): Promise<string> {
  const decoder = new TextDecoder();
  let body = "";
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw new Error("the website's answer is too long");
    body += decoder.decode(chunk, { stream: true });
  }
  return body + decoder.decode();
}

/** Reads the file once and writes down each version not seen before, which is then the one in force. */
export async function readLegalVersions({
  db,
  logger,
  fetchImpl = fetch,
}: LegalVersionsDeps): Promise<void> {
  // A fixed address, and no other it might point to: whoever answers here can ask everybody to agree again.
  const response = await fetchImpl(LEGAL_VERSIONS_URL, {
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`the website answered ${response.status}`);
  const published = Published.parse(JSON.parse(await bodyOf(response)));
  for (const kind of ["terms", "privacy"] as const) {
    const { version } = published[kind];
    // One seen before is never in force again: a stale copy at an edge of the site's changes nothing.
    const { rowCount } = await db.query(
      `INSERT INTO legal_text (kind, version, seen_at) VALUES ($1, $2, clock_timestamp())
       ON CONFLICT DO NOTHING`,
      [kind, version],
    );
    if (rowCount) logger.info({ kind, version }, "new legal text: everybody is asked to agree");
  }
  // The site took a text back, or an old copy of it answered: only a new version there settles it.
  const inForce = await versionsInForce(db);
  for (const kind of ["terms", "privacy"] as const) {
    const { version } = published[kind];
    if (version !== inForce[kind]) {
      logger.warn(
        { kind, version, inForce: inForce[kind] },
        "the website shows another legal text than the one in force",
      );
    }
  }
}

/** Reads now and every few minutes after; the function it returns stops it. */
export function watchLegalVersions(deps: LegalVersionsDeps): () => void {
  const read = () =>
    readLegalVersions(deps).catch((err: unknown) =>
      deps.logger.warn({ err }, "legal versions not read from the website; the last ones stand"),
    );
  void read();
  const timer = setInterval(read, READ_EVERY_MS);
  timer.unref();
  return () => clearInterval(timer);
}
