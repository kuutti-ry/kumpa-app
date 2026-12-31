import { TurboModuleRegistry } from "react-native";

/**
 * A stand-in for the phone's cropper (#959), which is native: what it answers,
 * or fails with, is the test's to say. `removeCropper` is a build without one,
 * as every test starts and the web target is.
 */
export const openCropper = jest.fn();

let registry: jest.SpyInstance | null = null;

export function installCropper(): void {
  openCropper.mockReset();
  const real = TurboModuleRegistry.get;
  registry ??= jest
    .spyOn(TurboModuleRegistry, "get")
    .mockImplementation(((name: string) =>
      name === "RNCImageCropPicker" ? { openCropper } : real(name)) as typeof real);
}

export function removeCropper(): void {
  registry?.mockRestore();
  registry = null;
}

/** What the library fails with when the person closes the cropper. */
export const CROP_CANCELLED = Object.assign(new Error("User cancelled image selection"), {
  code: "E_PICKER_CANCELLED",
});
