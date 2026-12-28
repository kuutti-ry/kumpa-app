import type { CompletenessItem } from "@kuutti/schema";
import { listPhotos, photosInSight } from "@/features/media";

/**
 * Whether the photos a profile lacks are only waiting for their check: enough
 * of them are sent, and the person has none left to add (the maintainer,
 * 28/12/2026). The list is asked for only while the photos are missing. One
 * that cannot be read says no: the line then asks for photos, and the photos
 * screen says what failed.
 */
export async function photosWaiting(missing: readonly CompletenessItem[]): Promise<boolean> {
  if (!missing.includes("photos")) return false;
  return listPhotos().then(
    ({ photos }) => photosInSight(photos).waiting,
    () => false,
  );
}
