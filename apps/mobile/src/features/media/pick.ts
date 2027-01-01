import { Directory, File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { Platform } from "react-native";
import { checkPhoto } from "./localCheck";

/** The long edge the app sends (rules/mobile.md Images); the API makes the variants. */
export const UPLOAD_LONG_EDGE = 1600;
const JPEG_QUALITY = 0.9;

/** `source` is the fingerprint of the file the picker handed over, which a resize and a crop keep. */
export type PickedPhoto = {
  uri: string;
  width: number;
  height: number;
  mimeType: string;
  source?: string;
};

export type PickedAsset = { uri: string; width: number; height: number; source?: string };

export type PickOutcome =
  { kind: "picked"; assets: PickedAsset[] } | { kind: "cancelled" } | { kind: "denied" };

/**
 * Deletes one of the app's own copies of a picked photo (#884): the picker
 * puts one in the app's cache, whole, and the resize another beside it, and
 * the phone may keep them for weeks. Whoever holds a copy calls this once it
 * is done with it. Only a file in the app's own cache is touched, never a
 * picture in the person's library; the web target has no such file.
 */
export function dropPhotoCopy(uri: string): void {
  if (Platform.OS === "web") return;
  try {
    if (uri.startsWith(Paths.cache.uri)) new File(uri).delete();
  } catch {
    // Gone already, or left in the cache, which no backup takes and the phone
    // clears itself: never a reason to fail the upload.
  }
}

/**
 * The picked file's fingerprint: the picker copies a library picture as it is,
 * so the same one has the same each time. Nothing where the phone cannot say,
 * as on the web target: the picture is then added as any other.
 */
function sourceOf(uri: string): { source?: string } {
  if (Platform.OS === "web") return {};
  try {
    const source = new File(uri).md5;
    return source ? { source } : {};
  } catch {
    return {};
  }
}

/**
 * The picked pictures that are not among those `there` already, and how many
 * were: a picture is added once (the maintainer, 01/01/2027). The copies of the
 * others are deleted.
 */
export function withoutThoseThere(
  picked: readonly PickedAsset[],
  there: Iterable<string | undefined>,
): { fresh: PickedAsset[]; already: number } {
  const seen = new Set(there);
  const fresh = picked.filter(({ uri, source }) => {
    if (source === undefined || !seen.has(source)) {
      seen.add(source);
      return true;
    }
    dropPhotoCopy(uri);
    return false;
  });
  return { fresh, already: picked.length - fresh.length };
}

/** The folder of the app's cache the picker copies into, on both platforms. */
const PICKERS_FOLDER = "ImagePicker";

// iOS copies once its sheet has closed, so one screen's pick can begin while
// another's is still copying: how many are open, and how many ever began.
let picksOpen = 0;
let picksBegun = 0;

/** The names of the picker's copies now in the cache; null where that cannot be told. */
function pickersCopies(): string[] | null {
  if (Platform.OS === "web") return null;
  try {
    const folder = new Directory(Paths.cache, PICKERS_FOLDER);
    return folder.exists ? folder.list().map(({ name }) => name) : [];
  } catch {
    // Not known: the pick goes on, and one that fails leaves what it copied.
    return null;
  }
}

/**
 * Opens the phone's photo library for still images: up to `limit` of them,
 * in the order they were picked (#681), one when `limit` is one or less.
 * Denied covers a permission the person did not grant.
 */
export async function pickPhotos(limit = 1): Promise<PickOutcome> {
  const most = Math.max(1, Math.floor(limit));
  const before = picksOpen === 0 ? pickersCopies() : null;
  picksOpen += 1;
  picksBegun += 1;
  const mine = picksBegun;
  let result: ImagePicker.ImagePickerResult;
  try {
    result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      // A limit of 0 is the system's own most, so the picker is given one only for several.
      allowsMultipleSelection: most > 1,
      ...(most > 1 ? { selectionLimit: most, orderedSelection: true } : {}),
      allowsEditing: false,
      quality: 1,
      exif: false,
    });
  } catch {
    // The picker copies one photo after another, and one it cannot read (in
    // iCloud, with no network) fails them all without a word of the copies made
    // (#884). Only those: an earlier pick's may still be on their way, and
    // beside another open pick nobody can tell whose a copy is.
    const made =
      before && mine === picksBegun
        ? pickersCopies()?.filter((name) => !before.includes(name))
        : null;
    for (const name of made ?? []) dropPhotoCopy(new File(Paths.cache, PICKERS_FOLDER, name).uri);
    return { kind: "denied" };
  } finally {
    picksOpen -= 1;
  }
  if (result.canceled) return { kind: "cancelled" };
  const all = result.assets ?? [];
  // A picker that ignores the limit is held to it here.
  const assets = all
    .slice(0, most)
    .map(({ uri, width, height }) => ({ uri, width, height, ...sourceOf(uri) }));
  for (const { uri } of all.slice(most)) dropPhotoCopy(uri);
  if (assets.length === 0) return { kind: "cancelled" };
  return { kind: "picked", assets };
}

/**
 * Pre-resize to 1600 px and re-save as JPEG (rules/mobile.md Images): the
 * manipulator writes a new file without the original's EXIF, so location and
 * camera data never leave the phone even before the API strips them again
 * (rule 4). A picture already within the edge is re-saved all the same.
 */
export async function prepareForUpload(asset: {
  uri: string;
  width: number;
  height: number;
}): Promise<PickedPhoto> {
  const context = ImageManipulator.manipulate(asset.uri);
  if (Math.max(asset.width, asset.height) > UPLOAD_LONG_EDGE) {
    context.resize(
      asset.width >= asset.height ? { width: UPLOAD_LONG_EDGE } : { height: UPLOAD_LONG_EDGE },
    );
  }
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: JPEG_QUALITY });
  return { uri: saved.uri, width: saved.width, height: saved.height, mimeType: "image/jpeg" };
}

/** What the chain before an upload ended with: a picture ready to send, or why there is none. */
export type PreparedPick =
  | { kind: "picked"; photo: PickedPhoto }
  | { kind: "cancelled" }
  | { kind: "denied" }
  /** The on-device check refused the picture; nothing was sent. */
  | { kind: "refused_local" };

/**
 * One picked picture made ready to send (#48): the on-device check on the
 * picked file, before the resize and before any byte leaves the phone, then
 * the pre-resize. The picker's copy goes whatever comes of it; the resized one
 * is the caller's to drop (`dropPhotoCopy`).
 */
export async function prepareChecked(
  asset: PickedAsset,
): Promise<Extract<PreparedPick, { kind: "picked" | "refused_local" }>> {
  try {
    if ((await checkPhoto(asset.uri)) === "refuse") return { kind: "refused_local" };
    const photo = await prepareForUpload(asset);
    return { kind: "picked", photo: asset.source ? { ...photo, source: asset.source } : photo };
  } finally {
    dropPhotoCopy(asset.uri);
  }
}

/**
 * The chain on the phone before anything is sent, for one picture: the chat's
 * composer (#350). The photos screen picks several and prepares each in turn
 * (`usePhotos`, #681).
 */
export async function pickPrepared(): Promise<PreparedPick> {
  const picked = await pickPhotos(1);
  if (picked.kind !== "picked") return picked;
  const [asset] = picked.assets;
  return asset ? prepareChecked(asset) : { kind: "cancelled" };
}
