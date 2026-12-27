import { Directory, Paths } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { Platform } from "react-native";
import { setLocalCheck } from "./localCheck";
import { pickPhotos, pickPrepared, prepareForUpload, UPLOAD_LONG_EDGE } from "./pick";

const { ImageManipulator } = jest.requireMock("expo-image-manipulator") as {
  ImageManipulator: { manipulate: jest.Mock };
};
const launch = ImagePicker.launchImageLibraryAsync as jest.Mock;
const { __files: files } = jest.requireMock("expo-file-system") as {
  __files: Map<string, unknown>;
};

beforeEach(() => {
  launch.mockReset();
  ImageManipulator.manipulate.mockClear();
  files.clear();
});
afterEach(() => jest.restoreAllMocks());

describe("picking photos", () => {
  const asset = (name: string) => ({ uri: `file:///${name}.jpg`, width: 1200, height: 900 });

  it("asks for one still image without EXIF and reports a cancel as such", async () => {
    launch.mockResolvedValueOnce({ canceled: true, assets: null });
    expect(await pickPhotos()).toEqual({ kind: "cancelled" });
    expect(launch).toHaveBeenCalledWith(
      expect.objectContaining({
        mediaTypes: ["images"],
        allowsMultipleSelection: false,
        exif: false,
      }),
    );
    expect(launch.mock.calls[0]?.[0]).not.toHaveProperty("selectionLimit");
  });

  it("returns the picked asset's uri and size, and nothing else of it", async () => {
    launch.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: "file:///a.heic", width: 4032, height: 3024, exif: { GPS: 1 } }],
    });
    expect(await pickPhotos()).toEqual({
      kind: "picked",
      assets: [{ uri: "file:///a.heic", width: 4032, height: 3024 }],
    });
  });

  it("asks for as many as there is room for, in the order picked, and hands them back in that order (#681)", async () => {
    launch.mockResolvedValueOnce({ canceled: false, assets: [asset("b"), asset("a")] });
    expect(await pickPhotos(4)).toEqual({ kind: "picked", assets: [asset("b"), asset("a")] });
    expect(launch).toHaveBeenCalledWith(
      expect.objectContaining({
        allowsMultipleSelection: true,
        selectionLimit: 4,
        orderedSelection: true,
        allowsEditing: false,
      }),
    );
  });

  it("holds a picker that hands back more than the limit to it", async () => {
    launch.mockResolvedValueOnce({
      canceled: false,
      assets: [asset("a"), asset("b"), asset("c")],
    });
    expect(await pickPhotos(2)).toEqual({ kind: "picked", assets: [asset("a"), asset("b")] });
  });

  it.each([
    [1, "one"],
    [0, "no room"],
    [-3, "less than none"],
    [1.7, "a fraction"],
  ])("asks for one photo, never the system's most, given %p (%s)", async (limit) => {
    launch.mockResolvedValueOnce({ canceled: false, assets: [asset("a"), asset("b")] });
    expect(await pickPhotos(limit)).toEqual({ kind: "picked", assets: [asset("a")] });
    expect(launch).toHaveBeenCalledWith(
      expect.objectContaining({ allowsMultipleSelection: false }),
    );
    expect(launch.mock.calls[0]?.[0]).not.toHaveProperty("selectionLimit");
  });

  it("reads a finished pick that hands back no asset as a cancel", async () => {
    launch.mockResolvedValueOnce({ canceled: false, assets: [] });
    expect(await pickPhotos()).toEqual({ kind: "cancelled" });
    launch.mockResolvedValueOnce({ canceled: false, assets: null });
    expect(await pickPhotos(3)).toEqual({ kind: "cancelled" });
  });

  it("reads a picker that throws as a denied permission", async () => {
    launch.mockRejectedValueOnce(new Error("Missing permission"));
    expect(await pickPhotos()).toEqual({ kind: "denied" });
  });
});

describe("preparing for upload", () => {
  it("resizes a landscape picture to 1600 px wide and saves a JPEG", async () => {
    const prepared = await prepareForUpload({ uri: "file:///a.heic", width: 4032, height: 3024 });
    const context = ImageManipulator.manipulate.mock.results[0]?.value as {
      resize: jest.Mock;
    };
    expect(context.resize).toHaveBeenCalledWith({ width: UPLOAD_LONG_EDGE });
    expect(prepared).toEqual({
      uri: "file:///a.heic#resized",
      width: 1600,
      height: 1067,
      mimeType: "image/jpeg",
    });
  });

  it("resizes a portrait picture by its height", async () => {
    await prepareForUpload({ uri: "file:///p.jpg", width: 3000, height: 4000 });
    const context = ImageManipulator.manipulate.mock.results[0]?.value as {
      resize: jest.Mock;
    };
    expect(context.resize).toHaveBeenCalledWith({ height: UPLOAD_LONG_EDGE });
  });

  it("re-saves a small picture without resizing, so its EXIF goes all the same", async () => {
    const prepared = await prepareForUpload({ uri: "file:///s.jpg", width: 800, height: 600 });
    const context = ImageManipulator.manipulate.mock.results[0]?.value as {
      resize: jest.Mock;
    };
    expect(context.resize).not.toHaveBeenCalled();
    expect(prepared.uri).toBe("file:///s.jpg#resized");
    expect(prepared.mimeType).toBe("image/jpeg");
  });
});

describe("the chain before an upload (#48, #350)", () => {
  afterEach(() => setLocalCheck(null));

  it("picks, checks and resizes", async () => {
    launch.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: "file:///a.heic", width: 4032, height: 3024 }],
    });
    expect(await pickPrepared()).toEqual({
      kind: "picked",
      photo: { uri: "file:///a.heic#resized", width: 1600, height: 1067, mimeType: "image/jpeg" },
    });
  });

  it("hands back a cancel and a denied library as they came, preparing nothing", async () => {
    launch.mockResolvedValueOnce({ canceled: true, assets: null });
    expect(await pickPrepared()).toEqual({ kind: "cancelled" });
    launch.mockRejectedValueOnce(new Error("Missing permission"));
    expect(await pickPrepared()).toEqual({ kind: "denied" });
    expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
  });

  it("stops at the on-device check's refusal, before the resize", async () => {
    launch.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: "file:///nude.jpg", width: 1200, height: 900 }],
    });
    const checked: string[] = [];
    setLocalCheck(async (uri) => {
      checked.push(uri);
      return "refuse";
    });
    expect(await pickPrepared()).toEqual({ kind: "refused_local" });
    expect(checked).toEqual(["file:///nude.jpg"]);
    expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
  });
});

// The picker copies each picked photo into the app's cache, whole, and the
// resize writes a second file beside it: neither is the person's own picture.
describe("the phone's copies of a picked photo (#884)", () => {
  afterEach(() => setLocalCheck(null));
  const COPY = "file:///cache/ImagePicker/a.jpg";
  const picks = (...uris: string[]) => {
    for (const uri of uris) files.set(uri, "copy");
    launch.mockResolvedValueOnce({
      canceled: false,
      assets: uris.map((uri) => ({ uri, width: 3000, height: 2000 })),
    });
  };
  const left = () => [...files.keys()];

  it("leaves only the resized one, once it is made", async () => {
    picks(COPY);
    expect(await pickPrepared()).toMatchObject({ photo: { uri: `${COPY}#resized` } });
    expect(left()).toEqual([`${COPY}#resized`]);
  });

  it("keeps the picker's one until the resized one is made", async () => {
    picks(COPY);
    const during: string[][] = [];
    setLocalCheck(async () => {
      during.push(left());
      return "allow";
    });
    await pickPrepared();
    expect(during).toEqual([[COPY]]);
  });

  it("leaves none of a photo the on-device check refused", async () => {
    picks(COPY);
    setLocalCheck(async () => "refuse");
    expect(await pickPrepared()).toEqual({ kind: "refused_local" });
    expect(left()).toEqual([]);
  });

  it("leaves none of a photo the phone could not resize, and says so as before", async () => {
    picks(COPY);
    ImageManipulator.manipulate.mockImplementationOnce(() => {
      throw new Error("unreadable");
    });
    await expect(pickPrepared()).rejects.toThrow("unreadable");
    expect(left()).toEqual([]);
  });

  it("leaves none of what a picker handed back beyond the limit", async () => {
    picks(COPY, "file:///cache/ImagePicker/b.jpg", "file:///cache/ImagePicker/c.jpg");
    await pickPhotos(1);
    expect(left()).toEqual([COPY]);
  });

  // Both platforms copy the picked photos one after another and refuse the
  // whole pick when one fails, without a word of the copies made before it.
  it("leaves none of a pick that failed halfway, and those of an earlier pick alone", async () => {
    const earlier = "file:///cache/ImagePicker/earlier.jpg";
    const resized = "file:///cache/ImageManipulator/earlier.jpg";
    for (const uri of [earlier, resized]) files.set(uri, "on its way");
    launch.mockImplementationOnce(async () => {
      files.set(COPY, "copy");
      files.set("file:///cache/ImagePicker/b.jpg", "copy");
      throw new Error("the third is in iCloud, and there is no network");
    });
    expect(await pickPhotos(3)).toEqual({ kind: "denied" });
    expect(left()).toEqual([earlier, resized]);
  });

  // iOS copies after its sheet has closed, so another screen's pick can begin meanwhile.
  it.each([
    ["began after it", 0],
    ["began before it", 1],
  ])("leaves alone the copies of another pick that %s and is still open", async (_, failing) => {
    const ends: Array<{ resolve: (picked: unknown) => void; reject: (error: Error) => void }> = [];
    launch.mockImplementation(
      () => new Promise((resolve, reject) => ends.push({ resolve, reject })),
    );
    const picking = [pickPhotos(3), pickPhotos(3)];
    files.set(COPY, "the other's");
    ends[failing]?.reject(new Error("no network"));
    expect(await picking[failing]).toEqual({ kind: "denied" });
    expect(left()).toEqual([COPY]);
    ends[1 - failing]?.resolve({ canceled: true, assets: null });
    await picking[1 - failing];
    // Both over: the next one that fails cleans up after itself again.
    launch.mockImplementationOnce(async () => {
      files.set("file:///cache/ImagePicker/b.jpg", "copy");
      throw new Error("no network");
    });
    await pickPhotos(3);
    expect(left()).toEqual([COPY]);
  });

  it("deletes nothing after a failed pick when it could not tell what was there before", async () => {
    jest.spyOn(Directory.prototype, "list").mockImplementationOnce(() => {
      throw new Error("unreadable");
    });
    launch.mockImplementationOnce(async () => {
      files.set(COPY, "copy");
      throw new Error("no network");
    });
    expect(await pickPhotos(3)).toEqual({ kind: "denied" });
    expect(left()).toEqual([COPY]);
  });

  it("goes on when the cache itself cannot be reached", async () => {
    picks(COPY);
    jest.replaceProperty(Paths as unknown as { cache: unknown }, "cache", null);
    expect(await pickPrepared()).toMatchObject({ photo: { uri: `${COPY}#resized` } });
  });

  it.each(["file:///storage/DCIM/a.jpg", "content://media/external/images/1"])(
    "never deletes a picture outside the app's cache, %s",
    async (uri) => {
      picks(uri);
      expect(await pickPrepared()).toMatchObject({ kind: "picked" });
      expect(left()).toContain(uri);
    },
  );

  it("goes on when a copy cannot be deleted", async () => {
    picks(COPY);
    files.delete(COPY);
    expect(await pickPrepared()).toMatchObject({ photo: { uri: `${COPY}#resized` } });
  });

  it("deletes nothing on the web target, which has no such file", async () => {
    jest.replaceProperty(Platform, "OS", "web");
    picks(COPY);
    await pickPrepared();
    expect(left()).toContain(COPY);
  });
});
