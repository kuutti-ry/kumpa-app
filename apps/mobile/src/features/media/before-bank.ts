import {
  PHOTO_CHECK_HEADER,
  PhotoCheckAnswer,
  PhotoCheckState,
  PhotoRejectionReason,
} from "@kuutti/schema";
import { bytesToHex } from "@noble/hashes/utils.js";
import { getRandomValues } from "expo-crypto";
import { readAnswer } from "@/lib/answer";
import { api } from "@/lib/api";
import { sendPictureUnsigned } from "./client";
import type { PickedPhoto } from "./pick";

// The check of a photo picked before the bank (#959, ADR-090). The API looks
// at the picture, answers and keeps nothing. It is a kindness and no gate: the
// upload after the bank is checked whatever came of this one, so whatever goes
// wrong here lets the photo through.

/** Longer than a check takes on a slow line, and short enough to stand and wait for. */
const PATIENCE_MS = 15_000;

/**
 * What this run's checks are counted under: random, made at the first check
 * and kept in memory only, so it names neither the phone nor the person.
 */
let number: string | null = null;

/** Whether the API checks photos before the bank: none is sent until it says so. */
export async function photosCheckedBeforeBank(): Promise<boolean> {
  try {
    const { data } = await api.GET("/photo-check");
    return data ? readAnswer(PhotoCheckState, data).on : false;
  } catch {
    return false;
  }
}

/** Why the photo cannot be used, or null: the check found nothing it is sure of, or could not be asked. */
export async function checkBeforeBank(photo: PickedPhoto): Promise<PhotoRejectionReason | null> {
  number ??= bytesToHex(getRandomValues(new Uint8Array(16)));
  try {
    const { status, body } = await sendPictureUnsigned(
      "/photo-check",
      photo,
      [PHOTO_CHECK_HEADER, number],
      PATIENCE_MS,
    );
    if (status !== 200) return null;
    const { refused } = body as { refused?: unknown };
    // A reason of a newer API that this build has no words for is still a refusal.
    if (typeof refused === "string" && !PhotoRejectionReason.safeParse(refused).success) {
      return "other";
    }
    return readAnswer(PhotoCheckAnswer, body).refused;
  } catch {
    return null;
  }
}
