import { readPreference, storedObject, writePreference } from "@/lib/preferences";
import { onSessionChange } from "@/lib/session";

/**
 * Which picture of the phone's library each of the person's photos came from,
 * by the picked file's fingerprint, so that the same one is not added twice by
 * mistake (the maintainer, 01/01/2027). The photo itself cannot say it: what is
 * uploaded was resized, and may have been cropped. It stays on this phone, is
 * never sent or logged, and goes when the phone signs out. A photo added on
 * another phone, or before this, has none and is added again as it always was.
 */
const KEY = "photoSources";
const FINGERPRINT = /^[0-9a-f]{32}$/;

/** A fingerprint as the phone stored it, or nothing where it does not read as one. */
export const asSource = (value: unknown): string | undefined =>
  typeof value === "string" && FINGERPRINT.test(value) ? value : undefined;

// One change after another, and a read after them: several photos go up in a row.
let pending: Promise<void> = Promise.resolve();

async function stored(): Promise<Record<string, unknown>> {
  return storedObject(await readPreference(KEY)) ?? {};
}

/** The photo `id` came from the picture `source`. */
export function rememberSource(id: string, source: string): Promise<void> {
  pending = pending.then(async () =>
    writePreference(KEY, JSON.stringify({ ...(await stored()), [id]: source })),
  );
  return pending;
}

/** The pictures the photos `ids` came from, where the phone knows; what it held of any other photo goes. */
export async function sourcesOf(ids: readonly string[]): Promise<string[]> {
  await pending;
  const all = await stored();
  const known = ids.flatMap((id) => {
    const source = asSource(all[id]);
    return source === undefined ? [] : [[id, source] as const];
  });
  if (known.length < Object.keys(all).length) {
    pending = pending.then(() => writePreference(KEY, JSON.stringify(Object.fromEntries(known))));
  }
  return known.map(([, source]) => source);
}

onSessionChange((session) => {
  if (session === null) pending = pending.then(() => writePreference(KEY, null));
});
