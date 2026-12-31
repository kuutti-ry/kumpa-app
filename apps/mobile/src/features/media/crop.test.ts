import { renderHook } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { Platform } from "react-native";
import { LocaleProvider } from "@/lib/locale";
import { CROP_CANCELLED, installCropper, openCropper, removeCropper } from "@/test/cropper";
import { useCropper } from "./crop";

// The phone's own cropper (#959): a frame of the card's shape, the app's words,
// and the library's files moved to where the app removes its copies.

const { __files: files, Directory } = jest.requireMock("expo-file-system") as {
  __files: Map<string, unknown>;
  Directory: new (uri: string) => { exists: boolean; create: (how: object) => void };
};
const asset = { uri: "file:///cache/ImagePicker/a.jpg", width: 3000, height: 4000 };
/** Where the library leaves a file on each platform; an iPhone answers with a bare path. */
const ANDROID = "file:///cache/react-native-image-crop-picker/cut.jpg";
const IPHONE = "/private/tmp/react-native-image-crop-picker/cut.jpg";

const cropper = async () =>
  (await renderHook(() => useCropper(), { wrapper: LocaleProvider })).result.current;

beforeEach(() => {
  files.clear();
  installCropper();
});
afterEach(removeCropper);

it("is there only where the build has a cropper, and fails without one", async () => {
  expect((await cropper()).can).toBe(true);
  removeCropper();
  const without = await cropper();
  expect(without.can).toBe(false);
  expect(await without.crop(asset)).toEqual({ kind: "failed" });
  expect(openCropper).not.toHaveBeenCalled();
});

it("is not asked for on the web target, whatever its registry holds", async () => {
  const platform = jest.replaceProperty(Platform, "OS", "web");
  try {
    expect((await cropper()).can).toBe(false);
  } finally {
    platform.restore();
  }
});

it.each([
  ["a large picture", { width: 3000, height: 4000 }, { width: 1200, height: 1600 }],
  ["one lying down", { width: 4000, height: 3000 }, { width: 1200, height: 1600 }],
  ["one just at the size", { width: 1200, height: 1600 }, { width: 1200, height: 1600 }],
  ["a small one, never made larger", { width: 300, height: 400 }, { width: 300, height: 400 }],
  ["a size that divides unevenly", { width: 100, height: 601 }, { width: 451, height: 601 }],
])("cuts %s to the card's shape", async (_what, size, wanted) => {
  files.set(ANDROID, "cut");
  openCropper.mockResolvedValueOnce({ path: ANDROID });
  const result = await (await cropper()).crop({ uri: asset.uri, ...size });
  expect(openCropper).toHaveBeenCalledWith(
    expect.objectContaining({ path: asset.uri, mediaType: "photo", ...wanted }),
  );
  expect(result).toMatchObject({ kind: "cropped", asset: wanted });
});

it.each([
  ["en-US", "Crop and rotate", "Done", "Cancel"],
  ["fi-FI", "Rajaa ja käännä", "Valmis", "Peruuta"],
  ["sv-FI", "Beskär och vrid", "Klar", "Avbryt"],
])("speaks to a %s reader in the app's words", async (tag, title, done, cancel) => {
  (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
  try {
    openCropper.mockRejectedValueOnce(CROP_CANCELLED);
    await (await cropper()).crop(asset);
    expect(openCropper).toHaveBeenCalledWith(
      expect.objectContaining({
        cropperToolbarTitle: title,
        cropperChooseText: done,
        cropperCancelText: cancel,
      }),
    );
  } finally {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
  }
});

it.each([
  // Android keeps the cropper's first file beside the one it answers with.
  ["Android's", ANDROID, ANDROID, ["file:///cache/react-native-image-crop-picker/first.jpg"]],
  ["an iPhone's", IPHONE, `file://${IPHONE}`, []],
])(
  "moves %s file to the app's cache and leaves none of the library's",
  async (_what, path, at, beside) => {
    const folder = new Directory("file:///cache/react-native-image-crop-picker");
    if (beside.length > 0) folder.create({ idempotent: true });
    for (const uri of [at, ...beside]) files.set(uri, "cut");
    openCropper.mockResolvedValueOnce({ path });
    const result = await (await cropper()).crop(asset);
    if (result.kind !== "cropped") throw new Error("not cropped");
    expect(result.asset.uri).toMatch(/^file:\/\/\/cache\/crop-\d+-\d+\.jpg$/);
    expect([...files]).toEqual([[result.asset.uri, "cut"]]);
    expect(folder.exists).toBe(false);
  },
);

it("gives two crops of one moment two files", async () => {
  const now = jest.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
  try {
    files.set(ANDROID, "one");
    openCropper.mockResolvedValue({ path: ANDROID });
    const { crop } = await cropper();
    const first = await crop(asset);
    files.set(ANDROID, "two");
    const second = await crop(asset);
    expect([...files.values()]).toEqual(["one", "two"]);
    expect(first).not.toEqual(second);
  } finally {
    now.mockRestore();
  }
});

it("keeps what was cut when the library's own file cannot be removed", async () => {
  // Nothing at the path: the mock's removal throws, as the phone's does.
  openCropper.mockResolvedValueOnce({ path: ANDROID });
  expect(await (await cropper()).crop(asset)).toMatchObject({ kind: "cropped" });
});

it.each([
  ["closed", CROP_CANCELLED, "cancelled"],
  [
    "a picture it cannot open",
    Object.assign(new Error("x"), { code: "E_NO_IMAGE_DATA_FOUND" }),
    "failed",
  ],
  ["an error without a code", new Error("x"), "failed"],
])("answers a cropper that ended with %s", async (_what, error, kind) => {
  // Android's cropper may have written its first file before it failed.
  const folder = new Directory("file:///cache/react-native-image-crop-picker");
  folder.create({ idempotent: true });
  files.set("file:///cache/react-native-image-crop-picker/first.jpg", "cut");
  openCropper.mockRejectedValueOnce(error);
  expect(await (await cropper()).crop(asset)).toEqual({ kind });
  expect(files.size).toBe(0);
  expect(folder.exists).toBe(false);
});

it("fails when what was cut cannot be kept, and leaves no file of it", async () => {
  const { File } = jest.requireMock("expo-file-system") as {
    File: { prototype: { copy: () => Promise<void> } };
  };
  const copy = jest.spyOn(File.prototype, "copy").mockRejectedValueOnce(new Error("no room"));
  files.set(ANDROID, "cut");
  openCropper.mockResolvedValueOnce({ path: ANDROID });
  try {
    expect(await (await cropper()).crop(asset)).toEqual({ kind: "failed" });
    expect(files.size).toBe(0);
  } finally {
    copy.mockRestore();
  }
});
