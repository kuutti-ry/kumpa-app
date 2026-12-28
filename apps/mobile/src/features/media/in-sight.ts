import { PHOTOS_FOR_COMPLETENESS, type Photo } from "@kuutti/schema";

/**
 * What others see of a person's own photos: how many, and whether they are
 * enough for the card once those in review are through. A hidden photo is
 * nobody's to see, and a refused one never comes.
 */
export type PhotosInSight = { approved: number; waiting: boolean };

export function photosInSight(photos: readonly Photo[]): PhotosInSight {
  const coming = photos.filter((photo) => !photo.hidden && photo.state !== "rejected");
  const approved = coming.filter((photo) => photo.state === "approved").length;
  return {
    approved,
    waiting: approved < PHOTOS_FOR_COMPLETENESS && coming.length >= PHOTOS_FOR_COMPLETENESS,
  };
}
