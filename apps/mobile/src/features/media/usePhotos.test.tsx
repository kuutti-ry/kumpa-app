import { act, renderHook, waitFor } from "@testing-library/react-native";
import * as ImagePicker from "expo-image-picker";
import { saveSession } from "@/lib/session";
import { CROP_CANCELLED, installCropper, openCropper, removeCropper } from "@/test/cropper";
import { installFingerprints, removeFingerprints } from "@/test/fingerprints";
import { FakeXhr, partsOf } from "@/test/xhr";
import { setLocalCheck } from "./localCheck";
import { usePhotos } from "./usePhotos";

// The photos hook (#48) on its own: the list, the chain that adds a photo,
// removal, the optimistic reorder that the API may refuse, and the notices
// each outcome leaves for the screen.

const launch = ImagePicker.launchImageLibraryAsync as jest.Mock;
const { __files: files } = jest.requireMock("expo-file-system") as {
  __files: Map<string, unknown>;
};
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const photo = (n: number) => ({
  id: `0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a${n.toString(16).padStart(2, "0")}`,
  blurhash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
  width: 1600,
  height: 1200,
  state: "approved",
  rejectionReason: null,
  appealable: false,
  caption: null,
  description: null,
  position: n - 1,
  hidden: false,
  createdAt: "2026-09-25T12:00:00.000Z",
});
const list = (...ns: number[]) => ({
  photos: ns.map(photo),
  maxPhotos: 6,
  tips: [],
  fishSpecies: null,
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const refusal = (code: string, status: number) =>
  json({ error: { code, message: "x", requestId: "r" } }, status);

type Route = (request: Request) => Response | Promise<Response> | null;
/** Answers by method and path; records every request. */
function serve(...routes: Route[]) {
  const seen: Request[] = [];
  globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    seen.push(request);
    for (const route of routes) {
      const answer = await route(request);
      if (answer) return answer;
    }
    throw new TypeError("Network request failed");
  }) as unknown as typeof fetch;
  return seen;
}
const isList = (r: Request) => r.method === "GET" && new URL(r.url).pathname === "/photos";
const listing = (...answers: Array<() => Response>) => {
  let n = 0;
  return (r: Request) => {
    if (!isList(r)) return null;
    const answer = answers[Math.min(n, answers.length - 1)];
    n += 1;
    return answer ? answer() : null;
  };
};
const writes = (seen: Request[]) => seen.filter((r) => r.method !== "GET");
const ids = (state: { list: { photos: Array<{ id: string; position: number }> } | null }) =>
  state.list?.photos.map((p) => [p.id, p.position]);

/** An upload the test answers itself, so each step can be seen on the way. */
class SteppedXhr extends FakeXhr {
  static current: SteppedXhr | null = null;
  override send(body: FormData | null): void {
    FakeXhr.sent.push({ method: "POST", url: "", headers: {}, body });
    SteppedXhr.current = this;
  }
  answer(status: number, body: string): void {
    this.status = status;
    this.responseText = body;
    this.onload?.();
  }
}

async function ready() {
  const view = await renderHook(() => usePhotos());
  await waitFor(() => expect(view.result.current.status).not.toBe("loading"));
  return view;
}

const signedIn = (sessionId: string, seed: string) => ({
  sessionId,
  accessToken: token(seed),
  accessExpiresAt: "2030-01-01T00:15:00.000Z",
  refreshToken: `${token("family")}.${token("refresh")}`,
  refreshExpiresAt: "2030-04-01T00:00:00.000Z",
});
const FIRST = "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b";

beforeEach(async () => {
  FakeXhr.install();
  launch.mockReset();
  launch.mockResolvedValue({ canceled: true, assets: null });
  setLocalCheck(null);
  await saveSession(signedIn(FIRST, "access"));
});

describe("usePhotos: the list", () => {
  it("loads the list, idle and without a notice", async () => {
    serve(listing(() => json(list(1, 2))));
    const { result } = await ready();
    expect(result.current.status).toBe("ready");
    expect(result.current.list).toEqual(list(1, 2));
    expect(result.current.busy).toEqual({ kind: "idle" });
    expect(result.current.notice).toBeNull();
  });

  it("is an error with the API's code when the list is refused", async () => {
    serve(listing(() => refusal("internal_error", 500)));
    const { result } = await ready();
    expect(result.current.status).toBe("error");
    expect(result.current.list).toBeNull();
    expect(result.current.notice).toEqual({ kind: "error", code: "internal_error" });
  });

  it("is an error without a code when the network fails", async () => {
    serve();
    const { result } = await ready();
    expect(result.current.status).toBe("error");
    expect(result.current.notice).toEqual({ kind: "error", code: undefined });
  });

  it("reports a refused photo URL as a notice, and lets the person dismiss it", async () => {
    serve(listing(() => json(list(1))));
    const { result } = await ready();
    await act(async () => result.current.reportRefusal("photo_budget_exceeded"));
    expect(result.current.notice).toEqual({ kind: "error", code: "photo_budget_exceeded" });
    await act(async () => result.current.dismissNotice());
    expect(result.current.notice).toBeNull();
  });
});

describe("usePhotos: adding", () => {
  it("says the photo library is not allowed when the picker cannot open", async () => {
    serve(listing(() => json(list(1))));
    launch.mockRejectedValueOnce(new Error("permission denied"));
    const { result } = await ready();
    await act(async () => result.current.add());
    expect(result.current.notice).toEqual({ kind: "permission" });
    expect(result.current.busy).toEqual({ kind: "idle" });
    expect(FakeXhr.sent).toHaveLength(0);
  });

  it("goes back to idle without a notice when the picker is cancelled", async () => {
    serve(listing(() => json(list(1))));
    const { result } = await ready();
    await act(async () => result.current.add());
    expect(result.current.busy).toEqual({ kind: "idle" });
    expect(result.current.notice).toBeNull();
  });

  it("stays picking through the picker and the on-device check, with no step of its own before the upload (#581)", async () => {
    serve(listing(() => json(list(1))));
    launch.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: "file:///a.jpg", width: 1200, height: 900 }],
    });
    let allow: (verdict: "allow") => void = () => undefined;
    setLocalCheck(
      () =>
        new Promise((resolve) => {
          allow = resolve;
        }),
    );
    (globalThis as { XMLHttpRequest: unknown }).XMLHttpRequest = SteppedXhr;
    const { result } = await ready();
    let adding: Promise<void> | undefined;
    await act(async () => {
      adding = result.current.add();
    });
    // The picture is chosen, and being checked: the same held state as the picker's.
    expect(result.current.busy).toEqual({ kind: "picking" });
    await act(async () => allow("allow"));
    await waitFor(() => expect(result.current.busy).toEqual({ kind: "uploading", percent: 0 }));
    await act(async () => {
      SteppedXhr.current?.answer(201, JSON.stringify(photo(2)));
      await adding;
    });
    expect(result.current.busy).toEqual({ kind: "idle" });
  });

  it("reports the upload's progress in whole percent, appends the new photo, then reads the list again for its tips (#287)", async () => {
    const seen = serve(
      listing(
        () => json(list(1)),
        () => json({ ...list(1, 2), tips: ["fish"], fishSpecies: "pike" }),
      ),
    );
    launch.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: "file:///a.jpg", width: 1200, height: 900 }],
    });
    (globalThis as { XMLHttpRequest: unknown }).XMLHttpRequest = SteppedXhr;
    const { result } = await ready();
    let adding: Promise<void> | undefined;
    await act(async () => {
      adding = result.current.add();
    });
    await waitFor(() => expect(result.current.busy).toEqual({ kind: "uploading", percent: 0 }));
    await act(async () =>
      SteppedXhr.current?.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 3 }),
    );
    expect(result.current.busy).toEqual({ kind: "uploading", percent: 33 });
    await act(async () => {
      SteppedXhr.current?.answer(201, JSON.stringify(photo(2)));
      await adding;
    });
    expect(result.current.busy).toEqual({ kind: "idle" });
    expect(ids(result.current)).toEqual([
      [photo(1).id, 0],
      [photo(2).id, 1],
    ]);
    expect(seen.filter(isList)).toHaveLength(2);
    expect(result.current.list?.tips).toEqual(["fish"]);
    expect(result.current.list?.fishSpecies).toBe("pike");
  });

  it("uploads but leaves the list alone when there was none to add to", async () => {
    serve(listing(() => refusal("internal_error", 500)));
    launch.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: "file:///a.jpg", width: 1200, height: 900 }],
    });
    FakeXhr.answers = [{ status: 201, body: JSON.stringify(photo(2)) }];
    const { result } = await ready();
    await act(async () => result.current.dismissNotice());
    await act(async () => result.current.add());
    expect(FakeXhr.sent).toHaveLength(1);
    expect(result.current.list).toBeNull();
    expect(result.current.busy).toEqual({ kind: "idle" });
    expect(result.current.notice).toBeNull();
  });

  it("refuses a photo the on-device check could not look at, sending nothing", async () => {
    serve(listing(() => json(list(1))));
    launch.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: "file:///a.jpg", width: 1200, height: 900 }],
    });
    setLocalCheck(async () => {
      throw new Error("model missing");
    });
    const { result } = await ready();
    await act(async () => result.current.add());
    expect(result.current.notice).toEqual({ kind: "refused_local" });
    expect(FakeXhr.sent).toHaveLength(0);
  });
});

describe("usePhotos: the cropper over a photo picked alone (#959)", () => {
  const CUT = "file:///cache/react-native-image-crop-picker/cut.jpg";
  const copy = (name: string) => ({
    uri: `file:///cache/ImagePicker/${name}.jpg`,
    width: 1200,
    height: 900,
  });
  const picks = (...names: string[]) => {
    for (const name of names) files.set(copy(name).uri, "full size");
    launch.mockResolvedValueOnce({ canceled: false, assets: names.map(copy) });
  };
  const sentFiles = () => FakeXhr.sent.map((request) => partsOf(request)[0]?.uri);
  beforeEach(() => {
    installCropper();
    files.clear();
    files.set(CUT, "cut");
    openCropper.mockResolvedValue({ path: CUT });
    serve(
      listing(
        () => json(list(1)),
        () => json(list(1, 2)),
      ),
    );
    FakeXhr.answers = [{ status: 201, body: JSON.stringify(photo(2)) }];
  });
  afterEach(() => {
    removeCropper();
    // However it ended, the app keeps no copy of the picture.
    expect([...files.keys()].filter((uri) => uri !== CUT)).toEqual([]);
  });

  it("sends what was cut, not what was picked", async () => {
    picks("a");
    const { result } = await ready();
    await act(async () => result.current.add());
    expect(openCropper).toHaveBeenCalledWith(expect.objectContaining({ path: copy("a").uri }));
    expect(sentFiles()).toEqual([expect.stringMatching(/^file:\/\/\/cache\/crop-.*#resized$/)]);
    expect(result.current.list?.photos).toHaveLength(2);
    expect(result.current.notice).toBeNull();
  });

  it("adds nothing when the cropper is closed", async () => {
    picks("a");
    openCropper.mockRejectedValueOnce(CROP_CANCELLED);
    const { result } = await ready();
    await act(async () => result.current.add());
    expect(FakeXhr.sent).toEqual([]);
    expect(result.current.busy).toEqual({ kind: "idle" });
    expect(result.current.notice).toBeNull();
    expect(result.current.list?.photos).toHaveLength(1);
  });

  it("sends the photo as it was picked when the cropper cannot open it", async () => {
    picks("a");
    openCropper.mockRejectedValueOnce(new Error("unreadable"));
    const { result } = await ready();
    await act(async () => result.current.add());
    expect(sentFiles()).toEqual([`${copy("a").uri}#resized`]);
    expect(result.current.notice).toBeNull();
  });

  it("does not open for several picked together", async () => {
    picks("a", "b");
    const { result } = await ready();
    await act(async () => result.current.add());
    expect(openCropper).not.toHaveBeenCalled();
    expect(sentFiles()).toEqual([`${copy("a").uri}#resized`, `${copy("b").uri}#resized`]);
  });
});

describe("usePhotos: adding several at once (#681)", () => {
  const asset = (name: string) => ({ uri: `file:///${name}.jpg`, width: 1200, height: 900 });
  const picks = (...names: string[]) =>
    launch.mockResolvedValueOnce({ canceled: false, assets: names.map(asset) });
  const sentFiles = () =>
    FakeXhr.sent.map(
      (request) =>
        (request.body as unknown as { getParts(): Array<{ uri: string }> }).getParts()[0]?.uri,
    );

  it.each([
    ["two of six", [1, 2], 4],
    ["five of six", [1, 2, 3, 4, 5], 1],
  ])("asks the picker for as many as there is room for, %s held", async (_, held, room) => {
    serve(listing(() => json(list(...held))));
    const { result } = await ready();
    await act(async () => result.current.add());
    expect(launch).toHaveBeenCalledWith(
      expect.objectContaining(
        room > 1
          ? { allowsMultipleSelection: true, selectionLimit: room }
          : { allowsMultipleSelection: false },
      ),
    );
  });

  it("asks for one while the list is not known", async () => {
    serve(listing(() => refusal("internal_error", 500)));
    const { result } = await ready();
    await act(async () => result.current.add());
    expect(launch).toHaveBeenCalledWith(
      expect.objectContaining({ allowsMultipleSelection: false }),
    );
  });

  it("uploads them one after another in the order picked, saying which of how many, and reads the list once at the end", async () => {
    // The list read at the end is the server's word, and holds both.
    const seen = serve(
      listing(
        () => json(list(1)),
        () => json(list(1, 2, 3)),
      ),
    );
    picks("b", "a");
    (globalThis as { XMLHttpRequest: unknown }).XMLHttpRequest = SteppedXhr;
    // The check takes a moment, as on a phone, and every state the screen
    // renders is kept, so a flash of idle between the two would show.
    setLocalCheck(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return "allow";
    });
    const kinds: string[] = [];
    const { result } = await renderHook(() => {
      const photos = usePhotos();
      kinds.push(photos.busy.kind);
      return photos;
    });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    let adding: Promise<void> | undefined;
    await act(async () => {
      adding = result.current.add();
    });
    await waitFor(() =>
      expect(result.current.busy).toEqual({ kind: "uploading", percent: 0, index: 1, count: 2 }),
    );
    await act(async () =>
      SteppedXhr.current?.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 2 }),
    );
    expect(result.current.busy).toEqual({ kind: "uploading", percent: 50, index: 1, count: 2 });
    await act(async () => SteppedXhr.current?.answer(201, JSON.stringify(photo(2))));
    // The first is on the list while the second goes: never idle in between.
    await waitFor(() =>
      expect(result.current.busy).toEqual({ kind: "uploading", percent: 0, index: 2, count: 2 }),
    );
    expect(ids(result.current)).toEqual([
      [photo(1).id, 0],
      [photo(2).id, 1],
    ]);
    await act(async () => {
      SteppedXhr.current?.answer(201, JSON.stringify(photo(3)));
      await adding;
    });
    expect(result.current.busy).toEqual({ kind: "idle" });
    expect(result.current.notice).toBeNull();
    expect(ids(result.current)?.map(([id]) => id)).toEqual([photo(1).id, photo(2).id, photo(3).id]);
    expect(sentFiles()).toEqual(["file:///b.jpg#resized", "file:///a.jpg#resized"]);
    expect(seen.filter(isList)).toHaveLength(2);
    // The add button stays away from the first photo's end to the last's.
    expect(kinds.join(" ")).toMatch(/uploading.*idle/);
    expect(kinds.join(" ")).not.toMatch(/uploading( idle)+ uploading/);
  });

  it("skips a photo the check refuses, sends the rest, and says how many were refused once, at the end", async () => {
    serve(
      listing(
        () => json(list(1)),
        () => json(list(1, 2, 3)),
      ),
    );
    picks("a", "nude", "c");
    setLocalCheck(async (uri) => (uri.includes("nude") ? "refuse" : "allow"));
    FakeXhr.answers = [
      { status: 201, body: JSON.stringify(photo(2)) },
      { status: 201, body: JSON.stringify(photo(3)) },
    ];
    const { result } = await ready();
    await act(async () => result.current.add());
    expect(sentFiles()).toEqual(["file:///a.jpg#resized", "file:///c.jpg#resized"]);
    expect(result.current.notice).toEqual({ kind: "refused_local", refused: 1 });
    expect(result.current.busy).toEqual({ kind: "idle" });
    expect(result.current.list?.photos).toHaveLength(3);
  });

  it("says every refusal when the check refuses them all, and sends nothing", async () => {
    const seen = serve(listing(() => json(list(1))));
    picks("x", "y");
    setLocalCheck(async () => "refuse");
    const { result } = await ready();
    await act(async () => result.current.add());
    expect(FakeXhr.sent).toHaveLength(0);
    expect(result.current.notice).toEqual({ kind: "refused_local", refused: 2 });
    expect(seen.filter(isList)).toHaveLength(1);
  });

  it("stops at an upload the API refuses, keeps what went before it, and reads the list for that", async () => {
    const seen = serve(
      listing(
        () => json(list(1)),
        () => json(list(1, 2)),
      ),
    );
    picks("a", "b", "c");
    FakeXhr.answers = [
      { status: 201, body: JSON.stringify(photo(2)) },
      {
        status: 409,
        body: JSON.stringify({ error: { code: "photo_limit", message: "x", requestId: "r" } }),
      },
    ];
    const { result } = await ready();
    await act(async () => result.current.add());
    // The third is never sent.
    expect(FakeXhr.sent).toHaveLength(2);
    expect(result.current.notice).toEqual({ kind: "error", code: "photo_limit" });
    expect(result.current.busy).toEqual({ kind: "idle" });
    expect(ids(result.current)?.map(([id]) => id)).toEqual([photo(1).id, photo(2).id]);
    expect(seen.filter(isList)).toHaveLength(2);
  });

  it("reads nothing again when the first upload fails", async () => {
    const seen = serve(listing(() => json(list(1))));
    picks("a", "b");
    FakeXhr.answers = [
      {
        status: 500,
        body: JSON.stringify({ error: { code: "internal_error", message: "x", requestId: "r" } }),
      },
    ];
    const { result } = await ready();
    await act(async () => result.current.add());
    expect(FakeXhr.sent).toHaveLength(1);
    expect(result.current.notice).toEqual({ kind: "error", code: "internal_error" });
    expect(seen.filter(isList)).toHaveLength(1);
  });

  // Each upload takes the session of the moment it starts, so the photos still
  // to go would be put on the account of whoever has signed in since (#882).
  describe("sends no more of them once the session they were picked in has given way", () => {
    /** Runs `then` during the named step of adding a.jpg, b.jpg and c.jpg. */
    const during = (step: string, then: () => Promise<void>) => {
      const assets = ["a", "b", "c"].map(asset);
      launch.mockImplementationOnce(async () => {
        if (step === "the picker") await then();
        return { canceled: false, assets };
      });
      setLocalCheck(async (uri) => {
        if (step === `the check of ${uri.slice(8, 9)}`) await then();
        return "allow";
      });
      class Xhr extends FakeXhr {
        override send(body: FormData | null): void {
          const name = "abc"[FakeXhr.sent.length];
          if (step === `the upload of ${name}`) void then().then(() => super.send(body));
          else super.send(body);
        }
      }
      (globalThis as { XMLHttpRequest: unknown }).XMLHttpRequest = Xhr;
      FakeXhr.answers = [2, 3, 4].map((n) => ({ status: 201, body: JSON.stringify(photo(n)) }));
    };
    const bearers = () => FakeXhr.sent.map((request) => request.headers.authorization);

    it.each([
      ["the picker", []],
      ["the check of a", []],
      ["the upload of a", ["file:///a.jpg#resized"]],
      ["the check of b", ["file:///a.jpg#resized"]],
      ["the check of c", ["file:///a.jpg#resized", "file:///b.jpg#resized"]],
      [
        "the upload of c",
        ["file:///a.jpg#resized", "file:///b.jpg#resized", "file:///c.jpg#resized"],
      ],
    ])("somebody else signed in during %s", async (step, sent) => {
      const seen = serve(listing(() => json(list(1))));
      during(step, () => saveSession(signedIn("7a2d1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b", "next")));
      const { result } = await ready();
      await act(async () => result.current.add());
      expect(sentFiles()).toEqual(sent);
      expect(bearers()).toEqual(sent.map(() => `Bearer ${token("access")}`));
      // Nor is the next person's list read for a screen that was the first one's.
      expect(seen.filter(isList)).toHaveLength(1);
    });

    it("but goes on when only the token was renewed", async () => {
      serve(listing(() => json(list(1))));
      during("the upload of a", () => saveSession(signedIn(FIRST, "renewed")));
      const { result } = await ready();
      await act(async () => result.current.add());
      expect(sentFiles()).toHaveLength(3);
      expect(bearers().slice(1)).toEqual(Array(2).fill(`Bearer ${token("renewed")}`));
      expect(result.current.notice).toBeNull();
    });
  });
});

// By the library's picture, whatever was cut from it, and by the API's own word
// (the maintainer, 01/01/2027).
describe("usePhotos: a picture that is among the photos already", () => {
  const copy = (name: string) => `file:///cache/ImagePicker/${name}.jpg`;
  const picks = (...names: string[]) =>
    launch.mockImplementationOnce(async () => {
      for (const name of names) files.set(copy(name), name);
      return {
        canceled: false,
        assets: names.map((name) => ({ uri: copy(name), width: 1200, height: 900 })),
      };
    });
  const taken = (n: number, state = "approved") => ({
    status: 201,
    body: JSON.stringify({ ...photo(n), state }),
  });
  const sent = () => FakeXhr.sent.map((request) => partsOf(request)[0]?.uri);
  /** The list with photo 1 on it, and then with what the lake's picture became, photo 2. */
  const withTheLake = async (state = "approved") => {
    const both = {
      ...list(1, 2),
      photos: [photo(1), { ...photo(2), state, hidden: false }],
    };
    const seen = serve(
      listing(
        () => json(list(1)),
        () => json(both),
      ),
    );
    const { result } = await ready();
    picks("lake");
    FakeXhr.answers = [taken(2, state)];
    await act(async () => result.current.add());
    expect(result.current.list?.photos).toHaveLength(2);
    FakeXhr.sent = [];
    return { result, reads: () => seen.filter(isList).length };
  };
  beforeEach(() => {
    files.clear();
    installFingerprints();
  });
  afterEach(() => {
    removeFingerprints();
    removeCropper();
    // However it ended, the app keeps no copy of the picture.
    expect([...files.keys()].filter((uri) => uri.includes("ImagePicker"))).toEqual([]);
  });

  it("is not sent again, and that is said", async () => {
    const { result, reads } = await withTheLake();
    const before = reads();
    picks("lake");
    await act(async () => result.current.add());
    expect(sent()).toEqual([]);
    expect(result.current.notice).toEqual({ kind: "already", already: 1 });
    expect(result.current.busy).toEqual({ kind: "idle" });
    expect(result.current.list?.photos).toHaveLength(2);
    expect(reads()).toBe(before);
  });

  it("is known by what was cut from it too, and the cropper does not open over it again (#959)", async () => {
    const CUT = "file:///cache/react-native-image-crop-picker/cut.jpg";
    installCropper();
    files.set(CUT, "what was cut");
    openCropper.mockResolvedValue({ path: CUT });
    const { result } = await withTheLake();
    expect(openCropper).toHaveBeenCalledTimes(1);
    picks("lake");
    await act(async () => result.current.add());
    expect(openCropper).toHaveBeenCalledTimes(1);
    expect(sent()).toEqual([]);
    expect(result.current.notice).toEqual({ kind: "already", already: 1 });
  });

  it("is left out of a pick, whose others go, with no cropper for the one that is left: it was not picked alone (#959)", async () => {
    installCropper();
    openCropper.mockRejectedValue(new Error("no cropper over this one"));
    const { result } = await withTheLake();
    openCropper.mockClear();
    picks("sauna", "lake");
    FakeXhr.answers = [taken(3)];
    await act(async () => result.current.add());
    expect(openCropper).not.toHaveBeenCalled();
    expect(sent()).toEqual([`${copy("sauna")}#resized`]);
    expect(result.current.notice).toEqual({ kind: "already", already: 1 });
  });

  it("gives way to what the phone's check refused: one thing is said at a time", async () => {
    const { result } = await withTheLake();
    setLocalCheck(async (uri) => (uri.includes("nude") ? "refuse" : "allow"));
    picks("lake", "nude");
    await act(async () => result.current.add());
    expect(sent()).toEqual([]);
    expect(result.current.notice).toEqual({ kind: "refused_local" });
  });

  it("can be added again once the check has rejected it", async () => {
    const { result } = await withTheLake("rejected");
    picks("lake");
    FakeXhr.answers = [taken(3)];
    await act(async () => result.current.add());
    expect(sent()).toEqual([`${copy("lake")}#resized`]);
    expect(result.current.notice).toBeNull();
  });

  it("can be added again once its photo is removed", async () => {
    const { result } = await withTheLake();
    serve(
      (request) => (request.method === "DELETE" ? new Response(null, { status: 204 }) : null),
      listing(() => json(list(1))),
    );
    await act(async () => result.current.remove(photo(2).id));
    picks("lake");
    FakeXhr.answers = [taken(3)];
    await act(async () => result.current.add());
    expect(sent()).toEqual([`${copy("lake")}#resized`]);
    expect(result.current.notice).toBeNull();
  });

  it("is the photo that is there where the API says so: on the list once, and said", async () => {
    // The list cannot be read again after the uploads, so what shows is what they made of it.
    serve(
      listing(
        () => json(list(1, 2)),
        () => refusal("internal_error", 500),
      ),
    );
    const { result } = await ready();
    // This phone does not know the picture; the API has it, from an upload whose answer was lost.
    picks("lake", "sauna");
    FakeXhr.answers = [taken(2), taken(3)];
    await act(async () => result.current.add());
    expect(sent()).toHaveLength(2);
    expect(result.current.list?.photos.map(({ id }) => id)).toEqual(
      [1, 2, 3].map((n) => photo(n).id),
    );
    expect(result.current.notice).toEqual({ kind: "already", already: 1 });
  });
});

describe("usePhotos: appealing (#253)", () => {
  it("puts the photo back as the API answers it, queued, in its place", async () => {
    const queued = { ...photo(2), state: "queued" };
    const seen = serve(
      listing(
        () => json(list(1, 2)),
        () => json({ ...list(1, 2), photos: [photo(1), queued] }),
      ),
      (r) => (r.method === "POST" && r.url.endsWith("/appeal") ? json(queued) : null),
    );
    const { result } = await ready();
    await act(async () => result.current.appeal(photo(2).id));
    expect(writes(seen).map((r) => new URL(r.url).pathname)).toEqual([
      `/photos/${photo(2).id}/appeal`,
    ]);
    expect(result.current.list?.photos.map((p) => p.state)).toEqual([photo(1).state, "queued"]);
    expect(result.current.busy).toEqual({ kind: "idle" });
    // Read again, for the tips a photo in review changes (#287).
    expect(seen.filter(isList)).toHaveLength(2);
  });

  it("keeps the photo and says why when the ask is refused", async () => {
    serve(
      listing(() => json(list(1, 2))),
      (r) => (r.method === "POST" ? refusal("photo_not_appealable", 409) : null),
    );
    const { result } = await ready();
    await act(async () => result.current.appeal(photo(2).id));
    expect(result.current.notice).toEqual({ kind: "error", code: "photo_not_appealable" });
    expect(result.current.list).toEqual(list(1, 2));
  });

  it("appeals with no list to update when the list never loaded", async () => {
    serve(
      listing(() => refusal("internal_error", 500)),
      (r) => (r.method === "POST" ? json({ ...photo(1), state: "queued" }) : null),
    );
    const { result } = await ready();
    await act(async () => result.current.appeal(photo(1).id));
    expect(result.current.list).toBeNull();
    expect(result.current.busy).toEqual({ kind: "idle" });
  });
});

describe("usePhotos: removing", () => {
  it("removes a photo and renumbers the rest", async () => {
    const after = {
      ...list(2, 3),
      photos: [
        { ...photo(2), position: 0 },
        { ...photo(3), position: 1 },
      ],
    };
    const seen = serve(
      listing(
        () => json({ ...list(1, 2, 3), tips: ["fish"] }),
        () => json(after),
      ),
      (r) => (r.method === "DELETE" ? new Response(null, { status: 204 }) : null),
    );
    const { result } = await ready();
    expect(result.current.list?.tips).toEqual(["fish"]);
    await act(async () => result.current.remove(photo(1).id));
    expect(writes(seen).map((r) => new URL(r.url).pathname)).toEqual([`/photos/${photo(1).id}`]);
    expect(ids(result.current)).toEqual([
      [photo(2).id, 0],
      [photo(3).id, 1],
    ]);
    expect(result.current.busy).toEqual({ kind: "idle" });
    // The fish went with its photo: the list read again says so (#287).
    expect(seen.filter(isList)).toHaveLength(2);
    expect(result.current.list?.tips).toEqual([]);
  });

  it("keeps a newer order when the read after a removal answers last (#287)", async () => {
    // The read after the removal is held; meanwhile a photo is moved and the
    // move is answered. The held read, answering last, must not put the old order back.
    let reads = 0;
    let answerStale: (response: Response) => void = () => undefined;
    const stale = new Promise<Response>((resolve) => {
      answerStale = resolve;
    });
    serve(
      (r) => {
        if (!isList(r)) return null;
        reads += 1;
        return reads === 1 ? json(list(1, 2, 3)) : stale;
      },
      (r) => (r.method === "DELETE" ? new Response(null, { status: 204 }) : null),
      (r) =>
        r.method === "PUT"
          ? r.json().then((body: { order: string[] }) =>
              json({
                ...list(),
                photos: body.order.map((id, position) => ({ ...photo(1), id, position })),
              }),
            )
          : null,
    );
    const { result } = await ready();
    let removing: Promise<void> | undefined;
    await act(async () => {
      removing = result.current.remove(photo(1).id);
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    });
    expect(reads).toBe(2);
    await act(async () => result.current.moveTo(1, 0));
    expect(ids(result.current)).toEqual([
      [photo(3).id, 0],
      [photo(2).id, 1],
    ]);
    await act(async () => {
      answerStale(json(list(2, 3)));
      await removing;
    });
    expect(ids(result.current)).toEqual([
      [photo(3).id, 0],
      [photo(2).id, 1],
    ]);
  });

  it.each([
    ["a cancelled picker", "cancelled"],
    ["a refused removal", "refused"],
  ] as const)(
    "applies the read after a removal when %s ends meanwhile (#287)",
    async (_what, how) => {
      // The read after the removal is held; meanwhile another change starts and
      // ends without touching the list. The held read must still land: it is
      // the one that takes the fish tip away with its photo.
      let reads = 0;
      let answerHeld: (response: Response) => void = () => undefined;
      const held = new Promise<Response>((resolve) => {
        answerHeld = resolve;
      });
      serve(
        (r) => {
          if (!isList(r)) return null;
          reads += 1;
          return reads === 1 ? json({ ...list(1, 2, 3), tips: ["fish"] }) : held;
        },
        (r) => {
          if (r.method !== "DELETE") return null;
          // The first removal goes through; the second, of photo 2, is refused.
          return r.url.endsWith(photo(1).id)
            ? new Response(null, { status: 204 })
            : refusal("media_unavailable", 503);
        },
      );
      const { result } = await ready();
      let removing: Promise<void> | undefined;
      await act(async () => {
        removing = result.current.remove(photo(1).id);
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
      });
      expect(reads).toBe(2);
      await act(async () =>
        how === "cancelled" ? result.current.add() : result.current.remove(photo(2).id),
      );
      await act(async () => {
        answerHeld(
          json({
            ...list(2, 3),
            photos: [
              { ...photo(2), position: 0 },
              { ...photo(3), position: 1 },
            ],
            tips: [],
          }),
        );
        await removing;
      });
      expect(result.current.list?.tips).toEqual([]);
      expect(ids(result.current)).toEqual([
        [photo(2).id, 0],
        [photo(3).id, 1],
      ]);
    },
  );

  it("keeps the list as it is when the read after a removal fails", async () => {
    serve(
      listing(
        () => json(list(1, 2)),
        () => refusal("internal_error", 500),
      ),
      (r) => (r.method === "DELETE" ? new Response(null, { status: 204 }) : null),
    );
    const { result } = await ready();
    await act(async () => result.current.remove(photo(1).id));
    expect(ids(result.current)).toEqual([[photo(2).id, 0]]);
    expect(result.current.status).toBe("ready");
    expect(result.current.notice).toBeNull();
  });

  it("keeps the photo and says why when the removal is refused", async () => {
    serve(
      listing(() => json(list(1, 2))),
      (r) => (r.method === "DELETE" ? refusal("media_unavailable", 503) : null),
    );
    const { result } = await ready();
    await act(async () => result.current.remove(photo(2).id));
    expect(result.current.notice).toEqual({ kind: "error", code: "media_unavailable" });
    expect(result.current.list).toEqual(list(1, 2));
  });

  it("removes with no list to update when the list never loaded", async () => {
    serve(
      listing(() => refusal("internal_error", 500)),
      (r) => (r.method === "DELETE" ? new Response(null, { status: 204 }) : null),
    );
    const { result } = await ready();
    await act(async () => result.current.remove(photo(1).id));
    expect(result.current.list).toBeNull();
    expect(result.current.busy).toEqual({ kind: "idle" });
  });
});

describe("usePhotos: the order", () => {
  const ordered = (r: Request) =>
    r.method === "PUT"
      ? r.json().then((body: { order: string[] }) =>
          json({
            photos: body.order.map((id, position) => ({ ...photo(1), id, position })),
            maxPhotos: 6,
            tips: [],
          }),
        )
      : null;

  it("moves a photo one step either way", async () => {
    const seen = serve(
      listing(() => json(list(1, 2, 3))),
      ordered,
    );
    const { result } = await ready();
    await act(async () => result.current.move(photo(3).id, -1));
    expect(ids(result.current)?.map(([id]) => id)).toEqual([photo(1).id, photo(3).id, photo(2).id]);
    await act(async () => result.current.move(photo(1).id, 1));
    expect(ids(result.current)?.map(([id]) => id)).toEqual([photo(3).id, photo(1).id, photo(2).id]);
    expect(writes(seen)).toHaveLength(2);
  });

  it("does nothing for a step past either end or a photo it does not have", async () => {
    const seen = serve(
      listing(() => json(list(1, 2))),
      ordered,
    );
    const { result } = await ready();
    await act(async () => result.current.move(photo(1).id, -1));
    await act(async () => result.current.move(photo(2).id, 1));
    await act(async () => result.current.move(photo(9).id, 1));
    expect(writes(seen)).toHaveLength(0);
    expect(result.current.list).toEqual(list(1, 2));
  });

  it("places a photo at a position; nothing for a position past either end, a photo it does not have, or its own place", async () => {
    const seen = serve(
      listing(() => json(list(1, 2, 3))),
      ordered,
    );
    const { result } = await ready();
    await act(async () => result.current.moveTo(0, 2));
    expect(ids(result.current)?.map(([id]) => id)).toEqual([photo(2).id, photo(3).id, photo(1).id]);
    await act(async () => result.current.moveTo(1, 1));
    await act(async () => result.current.moveTo(3, 0));
    await act(async () => result.current.moveTo(0, 3));
    await act(async () => result.current.moveTo(0, -1));
    expect(writes(seen)).toHaveLength(1);
  });

  it("takes the order back from the API when it refuses the new one, and says why", async () => {
    const seen = serve(
      listing(() => json(list(1, 2))),
      (r) => (r.method === "PUT" ? refusal("photo_order_invalid", 422) : null),
    );
    const { result } = await ready();
    await act(async () => result.current.moveTo(1, 0));
    expect(result.current.notice).toEqual({ kind: "error", code: "photo_order_invalid" });
    expect(result.current.list).toEqual(list(1, 2));
    expect(seen.filter(isList)).toHaveLength(2);
    expect(result.current.busy).toEqual({ kind: "idle" });
  });

  it("does nothing to the order while there is no list", async () => {
    const seen = serve(
      listing(() => refusal("internal_error", 500)),
      ordered,
    );
    const { result } = await ready();
    await act(async () => result.current.move(photo(1).id, 1));
    await act(async () => result.current.moveTo(1, 0));
    expect(writes(seen)).toHaveLength(0);
  });
});

// The maintainer, 28/12/2026: a person can hide a photo they are unsure of,
// while two stay in sight. The API holds the two; its answer is the list.
describe("usePhotos: a photo out of others' sight and back", () => {
  const PATH = `/photos/${photo(2).id}/hidden`;
  const hiding = (answer: (hidden: boolean) => Response | Promise<Response>) => (r: Request) =>
    r.method === "PUT" && new URL(r.url).pathname === PATH
      ? r.json().then((body: { hidden: boolean }) => answer(body.hidden))
      : null;
  /** Three photos, the second as given, and the tips the API has for what others see. */
  const three = (hidden: boolean, tips: string[] = []) => ({
    ...list(1, 2, 3),
    photos: [photo(1), { ...photo(2), hidden }, photo(3)],
    tips,
  });

  it("takes the API's list as it answers it, the tips with it, and asks for no other", async () => {
    const seen = serve(
      listing(() => json(three(false))),
      hiding((hidden) => json(three(hidden, hidden ? ["sunglasses"] : []))),
    );
    const { result } = await ready();
    await act(async () => result.current.hide(photo(2).id, true));
    expect(result.current.list).toMatchObject(three(true, ["sunglasses"]));
    expect(result.current.busy).toEqual({ kind: "idle" });
    expect(result.current.notice).toBeNull();
    await act(async () => result.current.hide(photo(2).id, false));
    expect(result.current.list).toMatchObject(three(false));
    expect(seen.filter(isList)).toHaveLength(1);
  });

  it("is busy with that photo meanwhile", async () => {
    let answer: (response: Response) => void = () => undefined;
    serve(
      listing(() => json(three(false))),
      hiding(() => new Promise((resolve) => (answer = resolve))),
    );
    const { result } = await ready();
    let done: Promise<void> = Promise.resolve();
    await act(async () => {
      done = result.current.hide(photo(2).id, true);
    });
    await waitFor(() => expect(result.current.busy).toEqual({ kind: "hiding", id: photo(2).id }));
    await act(async () => {
      answer(json(three(true)));
      await done;
    });
    expect(result.current.busy).toEqual({ kind: "idle" });
  });

  it.each([
    ["two have to stay", "photo_not_hideable", 409, { kind: "not_hideable", id: photo(2).id }],
    ["it is gone", "not_found", 404, { kind: "error", code: "not_found" }],
    ["the API failed", "internal_error", 500, { kind: "error", code: "internal_error" }],
  ])("leaves the list as it was when %s, and says so", async (_why, code, status, notice) => {
    serve(
      listing(() => json(three(false))),
      hiding(() => refusal(code, status)),
    );
    const { result } = await ready();
    await act(async () => result.current.hide(photo(2).id, true));
    expect(result.current.list).toMatchObject(three(false));
    expect(result.current.notice).toEqual(notice);
    expect(result.current.busy).toEqual({ kind: "idle" });
  });

  it("does not let a read under way bring the photo back into sight", async () => {
    let slow: (response: Response) => void = () => undefined;
    let reads = 0;
    serve(
      (r) => {
        if (!isList(r)) return null;
        reads += 1;
        return reads === 1
          ? json(three(false))
          : new Promise<Response>((resolve) => (slow = resolve));
      },
      (r) => (r.method === "DELETE" ? new Response(null, { status: 204 }) : null),
      hiding((hidden) => json(three(hidden))),
    );
    const { result } = await ready();
    // A photo removed: the list is being read again as the next is hidden.
    let removed: Promise<void> = Promise.resolve();
    await act(async () => {
      removed = result.current.remove(photo(1).id);
    });
    await waitFor(() => expect(reads).toBe(2));
    await act(async () => result.current.hide(photo(2).id, true));
    await act(async () => {
      slow(json(three(false)));
      await removed;
    });
    expect(result.current.list).toMatchObject(three(true));
  });
});

// Two files of each picked photo lie in the app's cache: the picker's and the
// resized one. What becomes of the photo does not matter: neither stays.
describe("usePhotos: the phone's copies of the photos added (#884)", () => {
  const COPIES = ["a", "b", "c"].map((name) => `file:///cache/ImagePicker/${name}.jpg`);
  const left = () => [...files.keys()];
  /** Adds a, b and c; `answers` are the API's to the uploads. */
  const addThree = async (answers: typeof FakeXhr.answers) => {
    files.clear();
    launch.mockImplementationOnce(async () => {
      for (const uri of COPIES) files.set(uri, "copy");
      return {
        canceled: false,
        assets: COPIES.map((uri) => ({ uri, width: 1200, height: 900 })),
      };
    });
    FakeXhr.answers = answers;
    serve(listing(() => json(list(1))));
    const { result } = await ready();
    await act(async () => result.current.add());
    return result.current;
  };
  const taken = (n: number) => ({ status: 201, body: JSON.stringify(photo(n)) });
  const REFUSED = {
    status: 400,
    body: JSON.stringify({
      error: { code: "photo_rejected_nudity", message: "x", requestId: "r" },
    }),
  };

  it("all go once all are sent, and each is there while it goes", async () => {
    const during: string[][] = [];
    class Xhr extends FakeXhr {
      override send(body: FormData | null): void {
        during.push(left());
        super.send(body);
      }
    }
    (globalThis as { XMLHttpRequest: unknown }).XMLHttpRequest = Xhr;
    const { notice } = await addThree([taken(2), taken(3), taken(4)]);
    const [a, b, c] = COPIES as [string, string, string];
    expect(during).toEqual([[b, c, `${a}#resized`], [c, `${b}#resized`], [`${c}#resized`]]);
    expect(left()).toEqual([]);
    expect(notice).toBeNull();
  });

  it("all go when the API refuses one, those never sent too", async () => {
    const { notice } = await addThree([taken(2), REFUSED]);
    expect(FakeXhr.sent).toHaveLength(2);
    expect(notice).toEqual({ kind: "error", code: "photo_rejected_nudity" });
    expect(left()).toEqual([]);
  });

  it("all go when the on-device check refuses one", async () => {
    setLocalCheck(async (uri) => (uri === COPIES[1] ? "refuse" : "allow"));
    const { notice } = await addThree([taken(2), taken(3)]);
    expect(notice).toEqual({ kind: "refused_local", refused: 1 });
    expect(left()).toEqual([]);
  });

  it("all go when somebody else signs in before all are sent", async () => {
    setLocalCheck(async (uri) => {
      if (uri === COPIES[1]) {
        await saveSession(signedIn("7a2d1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b", "next"));
      }
      return "allow";
    });
    await addThree([taken(2)]);
    expect(FakeXhr.sent).toHaveLength(1);
    expect(left()).toEqual([]);
  });
});
