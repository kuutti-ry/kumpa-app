import { Directory, File, Paths } from "expo-file-system";
import { Platform, type TurboModule, TurboModuleRegistry } from "react-native";
import type { openCropper } from "react-native-image-crop-picker";
import { useT } from "@/lib/locale";
import { type PickedAsset, UPLOAD_LONG_EDGE } from "./pick";

// Cropping and turning a photo (#959): the phone's own cropper, through
// react-native-image-crop-picker, and nothing else done to the picture. Kumpa
// has no filters.

/** The library's module by its name, never by an import, which throws where a build has none: the web target. */
interface Cropper extends TurboModule {
  openCropper: typeof openCropper;
}
const cropper = () =>
  Platform.OS === "web" ? null : TurboModuleRegistry.get<Cropper>("RNCImageCropPicker");

/** The shape the card draws a photo in (`ProfileCardView`), so what is in the frame is what others see. */
const CARD_SHAPE = 3 / 4;

/** Where the library leaves its files: in the app's cache on Android (by our patch), in the system's temporary folder on an iPhone. */
const LIBRARYS_FOLDER = "react-native-image-crop-picker";

let cropped = 0;

export type Cropped =
  /** A file of the app's own cache, the caller's to drop (`dropPhotoCopy`). */
  | { kind: "cropped"; asset: PickedAsset }
  | { kind: "cancelled" }
  /** The phone could not open the picture there, or keep what was cut from it. */
  | { kind: "failed" };

/** The library's file moved to where the app's other copies of a photo lie. */
async function takeOver(path: string): Promise<string> {
  // An iPhone answers with a bare path.
  const made = new File(path.startsWith("file://") ? path : `file://${path}`);
  try {
    cropped += 1;
    const ours = new File(Paths.cache, `crop-${Date.now()}-${cropped}.jpg`);
    await made.copy(ours);
    return ours.uri;
  } finally {
    try {
      made.delete();
    } catch {
      // Left where the phone clears it itself.
    }
  }
}

/**
 * What else the library left, however it ended: on Android the cropper's first
 * file stays beside the one it answers with, and with the place the picture
 * was taken in it.
 */
function clearLeftovers(): void {
  try {
    const left = new Directory(Paths.cache, LIBRARYS_FOLDER);
    if (left.exists) left.delete();
  } catch {
    // Left in the cache, which the phone clears itself; the next crop tries again.
  }
}

/**
 * The phone's cropper over a photo: a frame of the card's shape to move the
 * picture under, and buttons that turn it. `can` is false where the build has
 * no cropper, and nothing offers it there.
 */
export function useCropper(): { can: boolean; crop: (asset: PickedAsset) => Promise<Cropped> } {
  const { t } = useT();
  return {
    can: cropper() !== null,
    crop: async ({ uri, width, height }) => {
      const module = cropper();
      if (!module) return { kind: "failed" };
      // Never larger than the picture: the library scales what was cut to this size.
      const tall = Math.min(UPLOAD_LONG_EDGE, Math.max(width, height));
      const size = { width: Math.round(tall * CARD_SHAPE), height: tall };
      try {
        const { path } = await module.openCropper({
          path: uri,
          mediaType: "photo",
          ...size,
          cropperToolbarTitle: t("photos.crop.title"),
          cropperChooseText: t("photos.crop.done"),
          cropperCancelText: t("photos.crop.cancel"),
          enableRotationGesture: true,
          compressImageQuality: 1,
        });
        return { kind: "cropped", asset: { uri: await takeOver(path), ...size } };
      } catch (error) {
        const { code } = error as { code?: unknown };
        return { kind: code === "E_PICKER_CANCELLED" ? "cancelled" : "failed" };
      } finally {
        clearLeftovers();
      }
    },
  };
}
