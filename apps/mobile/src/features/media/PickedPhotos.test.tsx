import type { PhotoCaption } from "@kuutti/schema";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { ImageManipulator } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { useLocales } from "expo-localization";
import { useState } from "react";
import { AccessibilityInfo, Dimensions } from "react-native";
import { sayAloud } from "@/components/Notice";
import { type HostNode, noProblems } from "@/test/a11y";
import { CROP_CANCELLED, installCropper, openCropper, removeCropper } from "@/test/cropper";
import { fingerprintOf, installFingerprints, removeFingerprints } from "@/test/fingerprints";
import { hasCutText } from "@/test/layout";
import { renderWithTheme } from "@/test/render";
import { FakeXhr } from "@/test/xhr";
import { setLocalCheck } from "./localCheck";
import { PickedPhotos } from "./PickedPhotos";
import type { PickedPhoto } from "./pick";

// The photos picked before there is an account (#863): the library's picker,
// the on-device check and the resize, as before an upload, and then nothing is
// sent, unless the API checks photos before the bank (ADR-090). Their order is
// the card's: a photo held is dragged to another place, and its actions do the
// same. What can be done with one stands on it as icons (the maintainer,
// 31/12/2026).

jest.mock("@/components/Notice", () => ({
  ...jest.requireActual("@/components/Notice"),
  sayAloud: jest.fn(),
}));

const launch = ImagePicker.launchImageLibraryAsync as jest.Mock;
const asset = (name: string) => ({ uri: `file:///${name}.jpg`, width: 1200, height: 900 });
const picked = (...names: string[]) => ({ canceled: false, assets: names.map(asset) });
type Kept = PickedPhoto & { caption?: PhotoCaption };
const photo = (name: string, caption?: PhotoCaption): Kept => ({
  uri: `file:///${name}.jpg`,
  width: 1200,
  height: 1600,
  mimeType: "image/jpeg",
  ...(caption ? { caption } : {}),
});

const ADD = "Add a photo";
const DENIED =
  "Kumpa could not open your photos. Allow access in the phone's settings and try again.";
const button = (name: string) => screen.getByRole("button", { name });
const off = (name: string) => button(name).props.accessibilityState?.disabled === true;
/** The photos drawn, in order, by what each is called. */
const images = () =>
  screen
    .queryAllByLabelText(/^Photo \d+ of \d+$/)
    .map((image) => `${image.props.accessibilityRole}: ${image.props.accessibilityLabel}`);
const press = (name: string) =>
  act(async () => {
    fireEvent.press(button(name));
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  });

type HostElement = ReturnType<typeof screen.getByRole>;
const image = (position: number) => screen.getByLabelText(new RegExp(`^Photo ${position} of `));
const slot = (position: number) => screen.getByTestId(`photo-tile-${position}`);
/** The places still empty, of which a screen reader meets the first alone. */
const places = () =>
  screen
    .queryAllByTestId("photo-place", { includeHiddenElements: true })
    .map((place) => place as HostElement);
const disabled = (node: HostElement) => node.props.accessibilityState?.disabled === true;
/** A screen reader's choice of one of a photo's actions. */
const move = (position: number, actionName: string) =>
  fireEvent(image(position), "accessibilityAction", { nativeEvent: { actionName } });
/** Whether the place would take the touch from the photo now: true only while the photo is lifted. */
const lifted = (position: number): boolean =>
  slot(position).props.onMoveShouldSetResponderCapture() === true;

const onAdd = jest.fn();
const onRemove = jest.fn();
const onOrder = jest.fn();
const onCaption = jest.fn();
const onDragging = jest.fn();
const onTrouble = jest.fn();
const onReplace = jest.fn();
const onWorking = jest.fn();
/** The photos in a caller's hands, which keeps what it is handed. */
function Held({ initial, max }: { initial: Kept[]; max: number }) {
  const [photos, setPhotos] = useState(initial);
  return (
    <PickedPhotos
      photos={photos}
      max={max}
      busy={false}
      onAdd={async (more) => {
        const kept = more.slice(0, onAdd(more) ?? more.length);
        setPhotos([...photos, ...kept]);
        return kept.length;
      }}
      onRemove={onRemove}
      onOrder={(next) => {
        onOrder(next.map((one) => one.uri));
        setPhotos(next);
      }}
      onCaption={(index, caption) => {
        onCaption(index, caption);
        setPhotos(
          photos.map((one, at) => (at === index ? { ...one, caption: caption ?? undefined } : one)),
        );
      }}
      onReplace={async (photo, next) => {
        const kept = onReplace(photo, next) ?? true;
        if (kept) {
          setPhotos(
            photos.map((one) => (one.uri === photo.uri ? { ...next, caption: one.caption } : one)),
          );
        }
        return kept;
      }}
      onDragging={onDragging}
      onTrouble={onTrouble}
      onWorking={onWorking}
    />
  );
}
const show = (initial: Kept[] = [], max = 6) =>
  renderWithTheme(<Held initial={initial} max={max} />);

/** The API says whether it checks photos here; a build of before or an API without the check says no. */
const checks = (on: boolean) => {
  globalThis.fetch = jest.fn(
    async () =>
      new Response(JSON.stringify({ on }), { headers: { "content-type": "application/json" } }),
  ) as unknown as typeof fetch;
};
/** What the check answers, a photo at a time; the last one repeats. */
const verdicts = (...reasons: Array<string | null>) => {
  FakeXhr.answers = reasons.map((refused) => ({ status: 200, body: JSON.stringify({ refused }) }));
};

beforeEach(() => {
  for (const mock of [launch, onAdd, onRemove, onOrder, onCaption, onDragging, onTrouble])
    mock.mockReset();
  onReplace.mockReset();
  onWorking.mockReset();
  (sayAloud as jest.Mock).mockReset();
  FakeXhr.install();
  checks(false);
});
afterEach(() => {
  setLocalCheck(null);
  removeCropper();
  // Whether photos are checked is all this screen ever asks, and once.
  const asked = (globalThis.fetch as jest.Mock).mock.calls.map(([request]) =>
    [request.method, new URL(request.url).pathname].join(" "),
  );
  expect(new Set(asked)).toEqual(new Set(["GET /photo-check"]));
});

describe("PickedPhotos: what is drawn", () => {
  it("starts with a place for each photo there is room for, the first of them the one way to add for a screen reader, and no words (the maintainer, 01/01/2027)", async () => {
    await show();
    expect(images()).toEqual([]);
    expect(places()).toHaveLength(6);
    expect(screen.getAllByRole("button")).toEqual([places()[0]]);
    expect(off(ADD)).toBe(false);
    for (const place of places().slice(1)) expect(place.props.accessible).toBe(false);
    // Nothing is said of a check that is not there, nothing explained, and no button stands under the places.
    expect(screen.queryAllByText(/./)).toEqual([]);
    noProblems();
  });

  it("draws the photos in their order, each as every other, and a place for each still to come", async () => {
    await show([photo("a"), photo("b"), photo("c")]);
    expect(images()).toEqual(["image: Photo 1 of 3", "image: Photo 2 of 3", "image: Photo 3 of 3"]);
    expect(places()).toHaveLength(3);
    expect(screen.queryByText(/main photo/i)).toBeNull();
    noProblems();
  });

  it("opens the library from any empty place, the one a screen reader meets or another", async () => {
    launch.mockResolvedValueOnce(picked("b"));
    await show([photo("a")], 3);
    expect(screen.getAllByRole("button", { name: ADD })).toEqual([places()[0]]);
    await act(async () => {
      fireEvent.press(places()[1] as HostElement);
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    });
    expect(launch).toHaveBeenCalledWith(expect.objectContaining({ selectionLimit: 2 }));
    expect(images()).toHaveLength(2);
    // The place that is left is the one to add by now.
    expect(screen.getAllByRole("button", { name: ADD })).toEqual(places());
    expect(places()).toHaveLength(1);
  });

  it("takes one off by its button, the first too, asking nothing", async () => {
    await show([photo("a"), photo("b")]);
    await press("Remove photo 2");
    await press("Remove photo 1");
    expect(onRemove.mock.calls).toEqual([[1], [0]]);
    expect(onOrder).not.toHaveBeenCalled();
  });

  it("offers no more once there is no room", async () => {
    await show([photo("a")], 1);
    expect(screen.queryByRole("button", { name: ADD })).toBeNull();
    expect(places()).toEqual([]);
  });

  it("says how many there are now at each change, and nothing at the start (#581)", async () => {
    await show([photo("a")]);
    expect(sayAloud).not.toHaveBeenCalled();
    launch.mockResolvedValueOnce(picked("b", "c"));
    await press(ADD);
    expect((sayAloud as jest.Mock).mock.calls).toEqual([["3 photos, at most 6"]]);
    await move(2, "moveEarlier");
    expect(sayAloud).toHaveBeenCalledTimes(1);
  });

  it("holds every button and every move while the caller is busy", async () => {
    installCropper();
    await renderWithTheme(
      <PickedPhotos
        photos={[photo("a"), photo("b")]}
        max={6}
        busy
        onAdd={onAdd}
        onRemove={onRemove}
        onOrder={onOrder}
        onCaption={onCaption}
        onReplace={onReplace}
        onDragging={onDragging}
        onTrouble={onTrouble}
        onWorking={onWorking}
      />,
    );
    for (const name of [
      "Remove photo 1",
      "Remove photo 2",
      "Crop photo 1",
      "Crop photo 2",
      "Caption of photo 1",
      "Caption of photo 2",
      ADD,
    ])
      expect(off(name)).toBe(true);
    for (const place of places()) expect(disabled(place)).toBe(true);
    await move(2, "moveEarlier");
    await fireEvent(image(2), "longPress");
    expect(lifted(2)).toBe(false);
    expect(onOrder).not.toHaveBeenCalled();
  });

  it.each([
    ["fi-FI", "Kuva 2 / 2", "Siirrä aiemmaksi", "Poista kuva 1", "Rajaa kuva 1", "Lisää kuva"],
    [
      "sv-FI",
      "Foto 2 av 2",
      "Flytta framåt",
      "Ta bort foto 1",
      "Beskär foto 1",
      "Lägg till ett foto",
    ],
  ])("names them for a %s reader", async (tag, name, earlier, remove, crop, add) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    installCropper();
    try {
      await show([photo("a"), photo("b")]);
      expect(screen.getByLabelText(name).props.accessibilityActions[0]).toEqual({
        name: "moveEarlier",
        label: earlier,
      });
      expect(button(remove)).toBeTruthy();
      expect(button(crop)).toBeTruthy();
      expect(button(add)).toBe(places()[0]);
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
  });
});

describe("PickedPhotos: a pick", () => {
  it("asks for as many as there is room for, and hands on each one resized, in the order picked", async () => {
    launch.mockResolvedValueOnce(picked("b", "c"));
    await show([photo("a")], 4);
    await press(ADD);
    expect(launch).toHaveBeenCalledWith(expect.objectContaining({ selectionLimit: 3 }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd.mock.calls[0]?.[0].map((one: PickedPhoto) => one.uri)).toEqual([
      "file:///b.jpg#resized",
      "file:///c.jpg#resized",
    ]);
    expect(images()).toHaveLength(3);
    expect(screen.queryByText(/cannot be used/)).toBeNull();
    // With no check at the API, none is sent.
    expect(FakeXhr.sent).toEqual([]);
  });

  it("says nothing and adds nothing when the library is closed without a pick", async () => {
    launch.mockResolvedValueOnce({ canceled: true, assets: null });
    await show();
    await press(ADD);
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.queryAllByText(/./)).toEqual([]);
    expect(off(ADD)).toBe(false);
  });

  it("says at once when the library is denied, and takes it away on the next try", async () => {
    launch.mockRejectedValueOnce(new Error("Missing permission"));
    await show();
    await press(ADD);
    expect(screen.getByText(DENIED).props.accessibilityLiveRegion).toBe("assertive");
    expect(onAdd).not.toHaveBeenCalled();
    expect(onTrouble).toHaveBeenCalledTimes(1);
    launch.mockResolvedValueOnce(picked("a"));
    await press(ADD);
    expect(screen.queryByText(DENIED)).toBeNull();
    expect(onAdd).toHaveBeenCalledTimes(1);
    // A pick that went well is no trouble.
    expect(onTrouble).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the only one", ["bad"], "This photo cannot be used.", 0],
    ["one of three", ["a", "bad", "c"], "One of the photos cannot be used.", 2],
    ["two of three", ["bad", "bad2", "c"], "2 of the photos cannot be used.", 1],
    ["both of two", ["bad", "bad2"], "2 of the photos cannot be used.", 0],
  ])(
    "says when the phone's check refuses %s, and keeps the rest",
    async (_what, names, words, kept) => {
      setLocalCheck(async (uri) => (uri.includes("bad") ? "refuse" : "allow"));
      launch.mockResolvedValueOnce(picked(...names));
      await show();
      await press(ADD);
      expect(screen.getByText(words).props.accessibilityLiveRegion).toBe("assertive");
      // Nothing usable, nothing handed on.
      expect(onAdd).toHaveBeenCalledTimes(kept > 0 ? 1 : 0);
      expect(images()).toHaveLength(kept);
      expect(onTrouble).toHaveBeenCalledTimes(1);
    },
  );

  it("holds every button while the pick is on its way, and frees them after it", async () => {
    let finish: (result: unknown) => void = () => undefined;
    launch.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await show([photo("a"), photo("b")]);
    await press(ADD);
    const names = ["Remove photo 1", "Caption of photo 1", ADD];
    for (const name of names) expect(off(name)).toBe(true);
    await act(async () => finish({ canceled: true, assets: null }));
    await waitFor(() => expect(off(ADD)).toBe(false));
    for (const name of names) expect(off(name)).toBe(false);
  });

  it("removes the picker's own copy of each picture from the app's cache, used or not, and touches no file elsewhere", async () => {
    const { __files: files } = jest.requireMock("expo-file-system") as {
      __files: Map<string, string>;
    };
    files.clear();
    // The picker leaves a full-size copy in the app's cache; a library's own file lies elsewhere.
    const copy = (name: string) => `file:///cache/ImagePicker/${name}.jpg`;
    for (const name of ["b", "refused", "broken"]) files.set(copy(name), "full size");
    files.set("file:///library/c.jpg", "the person's own");
    setLocalCheck(async (uri) => (uri.includes("refused") ? "refuse" : "allow"));
    const manipulate = ImageManipulator.manipulate as jest.Mock;
    const resize = manipulate.getMockImplementation();
    manipulate.mockImplementation((uri: string) => {
      if (uri.includes("broken")) throw new Error("unreadable");
      return resize?.(uri);
    });
    try {
      launch.mockResolvedValueOnce({
        canceled: false,
        assets: [
          { uri: copy("b"), width: 1200, height: 900 },
          { uri: copy("refused"), width: 1200, height: 900 },
          { uri: copy("broken"), width: 1200, height: 900 },
          { uri: "file:///library/c.jpg", width: 1200, height: 900 },
          // Gone already: nothing to remove, and no error.
          { uri: copy("gone"), width: 1200, height: 900 },
        ],
      });
      await show();
      await press(ADD);
    } finally {
      manipulate.mockImplementation(resize);
    }
    expect(onAdd.mock.calls[0]?.[0]).toHaveLength(3);
    // Beside the library's own file, only the resized ones, which are the caller's now.
    expect([...files.keys()].sort()).toEqual([
      `${copy("b")}#resized`,
      `${copy("gone")}#resized`,
      "file:///library/c.jpg",
      "file:///library/c.jpg#resized",
    ]);
    files.clear();
  });

  it("keeps the others when the phone cannot resize one of a pick, and says how many cannot be used", async () => {
    const manipulate = ImageManipulator.manipulate as jest.Mock;
    const resize = manipulate.getMockImplementation();
    manipulate.mockImplementation((uri: string) => {
      if (uri.includes("broken")) throw new Error("unreadable");
      return resize?.(uri);
    });
    try {
      launch.mockResolvedValueOnce(picked("b", "broken", "c"));
      await show([photo("a")]);
      await press(ADD);
    } finally {
      manipulate.mockImplementation(resize);
    }
    expect(onAdd.mock.calls[0]?.[0].map((one: PickedPhoto) => one.uri)).toEqual([
      "file:///b.jpg#resized",
      "file:///c.jpg#resized",
    ]);
    expect(screen.getByText("One of the photos cannot be used.")).toBeTruthy();
    expect(off(ADD)).toBe(false);
  });

  it.each([
    [["b"], "This photo cannot be used."],
    [["b", "c"], "2 of the photos cannot be used."],
  ])(
    "says so when the caller could not keep what was picked (%j), and frees the buttons",
    async (names, said) => {
      launch.mockResolvedValueOnce(picked(...names));
      onAdd.mockImplementationOnce(() => {
        throw new Error("no room on the phone");
      });
      await show([photo("a")]);
      await press(ADD);
      expect(screen.getByText(said)).toBeTruthy();
      expect(images()).toHaveLength(1);
      expect(off(ADD)).toBe(false);
      expect(onTrouble).toHaveBeenCalledTimes(1);
    },
  );

  it("counts the one of a pick the caller could not keep, and says it (#922)", async () => {
    launch.mockResolvedValueOnce(picked("b", "c"));
    onAdd.mockReturnValueOnce(1);
    await show([photo("a")]);
    await press(ADD);
    expect(images()).toHaveLength(2);
    expect(screen.getByText("One of the photos cannot be used.")).toBeTruthy();
    expect(onTrouble).toHaveBeenCalledTimes(1);
  });
});

// A picture is added once, by mistake or not (the maintainer, 01/01/2027).
describe("PickedPhotos: a picture that is on the list already", () => {
  const ONE = "You’ve already added this photo.";
  const { __files: files } = jest.requireMock("expo-file-system") as {
    __files: Map<string, string>;
  };
  const copy = (name: string) => `file:///cache/ImagePicker/${name}.jpg`;
  /** The picker's copies of these pictures, each told by what is in it. */
  const picks = (...names: string[]) => {
    for (const name of names) files.set(copy(name), name);
    launch.mockResolvedValueOnce({
      canceled: false,
      assets: names.map((name) => ({ uri: copy(name), width: 1200, height: 900 })),
    });
  };
  const from = (name: string): Kept => ({ ...photo(name), source: fingerprintOf(name) });
  const added = () =>
    onAdd.mock.calls.flatMap(([more]) => more.map((one: PickedPhoto) => one.source));
  beforeEach(() => {
    files.clear();
    installFingerprints();
  });
  afterEach(() => {
    removeFingerprints();
    expect([...files.keys()].filter((uri) => uri === copy("lake"))).toEqual([]);
  });

  it("is not added again, which is said at once and is no trouble", async () => {
    await show([from("lake")]);
    picks("lake");
    await press(ADD);
    expect(onAdd).not.toHaveBeenCalled();
    expect(images()).toHaveLength(1);
    expect(screen.getByText(ONE).props.accessibilityLiveRegion).toBe("assertive");
    expect(onTrouble).not.toHaveBeenCalled();
    // The next pick takes the line away.
    picks("sauna");
    await press(ADD);
    expect(screen.queryByText(ONE)).toBeNull();
    expect(added()).toEqual([fingerprintOf("sauna")]);
  });

  it.each([
    ["en-US", ADD, ONE, "You’ve already added 2 of these photos."],
    ["fi-FI", "Lisää kuva", "Olet jo lisännyt tämän kuvan.", "Olet jo lisännyt näistä kuvista 2."],
    [
      "sv-FI",
      "Lägg till ett foto",
      "Du har redan lagt till det här fotot.",
      "Du har redan lagt till 2 av de här fotona.",
    ],
  ])("is counted for a %s reader, and the rest of the pick goes on", async (tag, add, one, two) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    try {
      await show([from("lake"), from("forest")]);
      picks("sauna", "lake");
      await press(add);
      expect(screen.getByText(one)).toBeTruthy();
      picks("lake", "forest", "dog");
      await press(add);
      expect(screen.getByText(two)).toBeTruthy();
      expect(added()).toEqual([fingerprintOf("sauna"), fingerprintOf("dog")]);
      expect(screen.getAllByRole("image")).toHaveLength(4);
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
  });

  it("gives way to one that cannot be used: one thing is said at a time", async () => {
    setLocalCheck(async (uri) => (uri.includes("bad") ? "refuse" : "allow"));
    await show([from("lake")]);
    picks("lake", "bad");
    await press(ADD);
    expect(screen.getByText("This photo cannot be used.")).toBeTruthy();
    expect(screen.queryByText(/already/)).toBeNull();
  });

  it("is the same picture still after a crop (#959)", async () => {
    const CUT = "file:///cache/react-native-image-crop-picker/cut.jpg";
    installCropper();
    files.set(CUT, "what was cut");
    openCropper.mockResolvedValue({ path: CUT });
    await show([from("lake")]);
    await press("Crop photo 1");
    expect(onReplace).toHaveBeenCalledTimes(1);
    picks("lake");
    await press(ADD);
    expect(screen.getByText(ONE)).toBeTruthy();
    expect(images()).toHaveLength(1);
  });

  it("is not shown to the check a second time while it stands refused, and can be once it is taken away (ADR-090)", async () => {
    checks(true);
    await show();
    await waitFor(() => expect(screen.getByText(/is sent to us/)).toBeTruthy());
    verdicts("no_person");
    picks("lake");
    await press(ADD);
    const refused = () => screen.queryAllByTestId(/^photo-refused-\d+$/);
    await waitFor(() => expect(refused()).toHaveLength(1));
    picks("lake");
    await press(ADD);
    expect(screen.getByText(ONE)).toBeTruthy();
    expect(FakeXhr.sent).toHaveLength(1);
    await press("Remove refused photo 1");
    picks("lake");
    await press(ADD);
    await waitFor(() => expect(FakeXhr.sent).toHaveLength(2));
    expect(screen.queryByText(ONE)).toBeNull();
  });
});

describe("PickedPhotos: the captions (#296)", () => {
  /** What each photo's plus says to a screen reader. For the eye it is the plus of an empty place, smaller, and a tick once there is a line. */
  const captions = () =>
    screen
      .getAllByRole("button", { name: /^Caption of photo \d+$/ })
      .map((one) => one.props.accessibilityValue?.text);
  const NONE = "No caption";
  const line = (name: string) => screen.getByRole("radio", { name });

  it("has its plus on each photo and on no empty place, and no words on the picture", async () => {
    await show([photo("a"), photo("b", "summer_day")]);
    expect(captions()).toEqual([NONE, "A summer day"]);
    expect(screen.queryByText("A summer day")).toBeNull();
    expect(places()).toHaveLength(4);
    expect(screen.queryByText("A caption for photo 1")).toBeNull();
    noProblems();
  });

  it("opens the list on the photo's button, marks the line as it stands, and hands on the one chosen", async () => {
    await show([photo("a"), photo("b")]);
    await press("Caption of photo 2");
    expect(screen.getByText("A caption for photo 2")).toBeTruthy();
    // No caption, then every line of the closed list; none is chosen yet.
    expect(screen.getAllByRole("radio")).toHaveLength(17);
    expect(line("✓ No caption").props.accessibilityState?.checked).toBe(true);
    noProblems();
    await fireEvent.press(line("Travelling"));
    expect(onCaption.mock.calls).toEqual([[1, "travelling"]]);
    expect(screen.queryByText("A caption for photo 2")).toBeNull();
    expect(captions()).toEqual([NONE, "Travelling"]);

    // Another line in its place, then none.
    await press("Caption of photo 2");
    expect(line("✓ Travelling").props.accessibilityState?.checked).toBe(true);
    await fireEvent.press(line("My hobby"));
    await press("Caption of photo 2");
    await fireEvent.press(line("No caption"));
    expect(onCaption.mock.calls.slice(1)).toEqual([
      [1, "my_hobby"],
      [1, null],
    ]);
    expect(captions()).toEqual([NONE, NONE]);
    expect(onOrder).not.toHaveBeenCalled();
    expect(onRemove).not.toHaveBeenCalled();
  });

  it("shuts the list on its close control, choosing nothing", async () => {
    await show([photo("a", "at_work")]);
    await press("Caption of photo 1");
    await press("Close");
    expect(screen.queryByText("A caption for photo 1")).toBeNull();
    expect(onCaption).not.toHaveBeenCalled();
    expect(captions()).toEqual(["At work"]);
  });

  it("goes with its photo to another place", async () => {
    await show([photo("a"), photo("b", "four_legged")]);
    await move(2, "moveEarlier");
    expect(captions()).toEqual(["With a four-legged friend", NONE]);
    await press("Caption of photo 2");
    expect(line("✓ No caption")).toBeTruthy();
  });

  it.each([
    ["fi-FI", "Kuvan 1 kuvateksti", "Ei kuvatekstiä", "Matkoilla"],
    ["sv-FI", "Bildtext för foto 1", "Ingen bildtext", "På resa"],
  ])("is asked for and said in the words of a %s reader", async (tag, name, none, line) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    try {
      await show([photo("a")]);
      expect(button(name).props.accessibilityValue).toEqual({ text: none });
      await press(name);
      await fireEvent.press(screen.getByRole("radio", { name: line }));
      expect(button(name).props.accessibilityValue).toEqual({ text: line });
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
  });

  it.each([1, 2])(
    "keeps three to a row at a text size of %s, with nothing cut",
    async (fontScale) => {
      const window = jest
        .spyOn(Dimensions, "get")
        .mockReturnValue({ width: 393, height: 852, scale: 3, fontScale });
      try {
        await show([photo("a", "someone_else_took")]);
        expect(slot(1).props.className).toBe("w-[31%]");
        for (const place of places()) expect(place.parent?.props.className).toBe("w-[31%]");
        // The picture in the shape the card draws it.
        expect(screen.getByRole("image").props.className).toMatch(/aspect-\[3\/4\]/);
        expect(hasCutText(screen.toJSON() as HostNode)).toBe(false);
      } finally {
        window.mockRestore();
      }
    },
  );
});

describe("PickedPhotos: the check before the bank (ADR-090)", () => {
  const SENT = "Each photo you add is sent to us to be checked. We don’t keep it.";
  const SEVERAL = "Not accepted. Only you should appear in your profile photos.";
  const NO_PERSON = "Not accepted. A profile photo has to show you.";
  const refused = () => screen.queryAllByTestId(/^photo-refused-\d+$/);
  const { __files: files } = jest.requireMock("expo-file-system") as {
    __files: Map<string, string>;
  };
  const showChecked = async (initial: Kept[] = [], max = 6) => {
    checks(true);
    const view = await show(initial, max);
    await waitFor(() => expect(screen.getByText(SENT)).toBeTruthy());
    return view;
  };

  it("says that photos are sent before any is, and sends each once made ready", async () => {
    await showChecked();
    expect(FakeXhr.sent).toEqual([]);
    verdicts(null);
    launch.mockResolvedValueOnce(picked("a", "b"));
    await press(ADD);
    await waitFor(() => expect(images()).toHaveLength(2));
    expect(FakeXhr.sent).toHaveLength(2);
    expect(refused()).toEqual([]);
    expect(onTrouble).not.toHaveBeenCalled();
    noProblems();
  });

  it("keeps those let through, and stands the others over the grid with why, on no list", async () => {
    await showChecked();
    verdicts("several_people", null, "no_person");
    launch.mockResolvedValueOnce(picked("a", "b", "c"));
    await press(ADD);
    await waitFor(() => expect(refused()).toHaveLength(2));
    expect(onAdd.mock.calls.map(([more]) => more.map((one: PickedPhoto) => one.uri))).toEqual([
      ["file:///b.jpg#resized"],
    ]);
    expect(images()).toEqual(["image: Photo 1 of 1"]);
    expect(screen.getByText(SEVERAL).props.accessibilityLiveRegion).toBe("assertive");
    expect(screen.getByText(NO_PERSON)).toBeTruthy();
    // A refusal is no failure of the phone: it opens no way past the photos, and none asks a person (the maintainer, 31/12/2026).
    expect(onTrouble).not.toHaveBeenCalled();
    expect(screen.queryByText(/cannot be used/)).toBeNull();
    expect(screen.queryByText(/review/i)).toBeNull();
    noProblems();
  });

  it("hands nothing on when every photo is refused", async () => {
    await showChecked();
    verdicts("nudity");
    launch.mockResolvedValueOnce(picked("a"));
    await press(ADD);
    await waitFor(() => expect(refused()).toHaveLength(1));
    expect(onAdd).not.toHaveBeenCalled();
    expect(images()).toEqual([]);
  });

  it("holds every button and says so while it looks, and has the way on wait", async () => {
    await showChecked([photo("z")]);
    expect(onWorking).toHaveBeenLastCalledWith(false);
    let answer: () => void = () => undefined;
    class Slow extends FakeXhr {
      override send(): void {
        answer = () => {
          this.status = 200;
          this.responseText = JSON.stringify({ refused: null });
          this.onload?.();
        };
      }
    }
    (globalThis as { XMLHttpRequest: unknown }).XMLHttpRequest = Slow;
    launch.mockResolvedValueOnce(picked("a"));
    await press(ADD);
    expect(screen.getByText("Checking the photo…").props.accessibilityLiveRegion).toBe("polite");
    for (const name of [ADD, "Remove photo 1", "Caption of photo 1"]) expect(off(name)).toBe(true);
    expect(onWorking).toHaveBeenLastCalledWith(true);
    await act(async () => answer());
    await waitFor(() => expect(images()).toHaveLength(2));
    expect(screen.queryByText(/^Checking/)).toBeNull();
    expect(off(ADD)).toBe(false);
    expect(onWorking).toHaveBeenLastCalledWith(false);
  });

  it("takes a refused photo away, its file too, and leaves the other", async () => {
    files.clear();
    await showChecked();
    verdicts("no_person", "several_people");
    launch.mockResolvedValueOnce({
      canceled: false,
      assets: ["a", "b"].map((name) => ({
        uri: `file:///cache/ImagePicker/${name}.jpg`,
        width: 1200,
        height: 900,
      })),
    });
    await press(ADD);
    await waitFor(() => expect(refused()).toHaveLength(2));
    await press("Remove refused photo 1");
    expect(refused()).toHaveLength(1);
    expect(screen.queryByText(NO_PERSON)).toBeNull();
    expect([...files.keys()]).toEqual(["file:///cache/ImagePicker/b.jpg#resized"]);
  });

  it("leaves no file of a refused photo when the screen goes, nor of one refused after that", async () => {
    files.clear();
    const view = await showChecked();
    verdicts("no_person");
    const inCache = {
      canceled: false,
      assets: [{ uri: "file:///cache/ImagePicker/a.jpg", width: 1200, height: 900 }],
    };
    launch.mockResolvedValueOnce(inCache);
    await press(ADD);
    await waitFor(() => expect(refused()).toHaveLength(1));
    let finish: (result: unknown) => void = () => undefined;
    launch.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await press(ADD);
    await view.unmount();
    expect([...files.keys()]).toEqual([]);
    await act(async () => {
      finish(inCache);
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
    });
    expect([...files.keys()]).toEqual([]);
  });

  it.each([
    ["fi-FI", "Rajaa hylätty kuva 1", "Poista hylätty kuva 1"],
    ["sv-FI", "Beskär ej godkänt foto 1", "Ta bort ej godkänt foto 1"],
  ])("names a refused photo's icons for a %s reader", async (tag, crop, remove) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    installCropper();
    checks(true);
    try {
      await show();
      await act(async () => undefined);
      verdicts("no_person");
      launch.mockResolvedValueOnce(picked("a"));
      await press(tag === "fi-FI" ? "Lisää kuva" : "Lägg till ett foto");
      await waitFor(() => expect(refused()).toHaveLength(1));
      expect(button(crop)).toBeTruthy();
      expect(button(remove)).toBeTruthy();
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
  });

  describe("and a crop of one", () => {
    const CUT = "file:///cache/react-native-image-crop-picker/cut.jpg";
    const CROP = "Crop refused photo 1";
    beforeEach(() => {
      installCropper();
      files.clear();
      files.set(CUT, "cut");
      openCropper.mockResolvedValue({ path: CUT });
    });
    const refuseOne = async (initial: Kept[] = [], max = 6) => {
      await showChecked(initial, max);
      verdicts("several_people");
      launch.mockResolvedValueOnce(picked("a"));
      await press(ADD);
      await waitFor(() => expect(refused()).toHaveLength(1));
    };

    it("puts it on the list once the check lets it through", async () => {
      await refuseOne();
      verdicts(null);
      await press(CROP);
      await waitFor(() => expect(images()).toHaveLength(1));
      expect(refused()).toEqual([]);
      expect(onAdd).toHaveBeenCalledTimes(1);
      expect(openCropper).toHaveBeenCalledWith(
        expect.objectContaining({ path: "file:///a.jpg#resized" }),
      );
    });

    it("stands there again with the new reason when it is refused again", async () => {
      await refuseOne();
      verdicts("no_person");
      await press(CROP);
      await waitFor(() => expect(screen.getByText(NO_PERSON)).toBeTruthy());
      expect(refused()).toHaveLength(1);
      expect(screen.queryByText(SEVERAL)).toBeNull();
      expect(onAdd).not.toHaveBeenCalled();
    });

    it("changes nothing when the cropper is closed", async () => {
      await refuseOne();
      openCropper.mockRejectedValueOnce(CROP_CANCELLED);
      await press(CROP);
      expect(refused()).toHaveLength(1);
      expect(FakeXhr.sent).toHaveLength(1);
      expect(screen.queryByText("That didn’t work. Try again.")).toBeNull();
    });

    it("says so when the caller cannot keep it", async () => {
      await refuseOne();
      verdicts(null);
      onAdd.mockReturnValueOnce(0);
      await press(CROP);
      await waitFor(() => expect(screen.getByText("This photo cannot be used.")).toBeTruthy());
      expect(onTrouble).toHaveBeenCalledTimes(1);
      expect(off(ADD)).toBe(false);
    });

    it("is not offered once there is no room for it", async () => {
      await showChecked([], 1);
      verdicts("several_people", null);
      launch.mockResolvedValueOnce(picked("a"));
      await press(ADD);
      await waitFor(() => expect(refused()).toHaveLength(1));
      expect(button(CROP)).toBeTruthy();
      launch.mockResolvedValueOnce(picked("b"));
      await press(ADD);
      await waitFor(() => expect(images()).toHaveLength(1));
      expect(screen.queryByRole("button", { name: CROP })).toBeNull();
      expect(button("Remove refused photo 1")).toBeTruthy();
    });
  });
});

describe("PickedPhotos: cropping one on the list (#959)", () => {
  const CUT = "file:///cache/react-native-image-crop-picker/cut.jpg";
  const FAILED = "That didn’t work. Try again.";
  const { __files: files } = jest.requireMock("expo-file-system") as {
    __files: Map<string, string>;
  };
  beforeEach(() => {
    installCropper();
    files.clear();
    files.set(CUT, "cut");
    openCropper.mockResolvedValue({ path: CUT });
  });

  it("offers none in a build without a cropper", async () => {
    removeCropper();
    await show([photo("a")]);
    expect(screen.queryByRole("button", { name: "Crop photo 1" })).toBeNull();
    expect(button("Caption of photo 1")).toBeTruthy();
  });

  it("opens the cropper on that photo, and puts what was cut in its place with its caption", async () => {
    await show([photo("a"), photo("b", "at_work")]);
    await press("Crop photo 2");
    expect(openCropper).toHaveBeenCalledWith(expect.objectContaining({ path: "file:///b.jpg" }));
    expect(onReplace).toHaveBeenCalledTimes(1);
    const [cutFrom, next] = onReplace.mock.calls[0] ?? [];
    expect(cutFrom).toEqual(photo("b", "at_work"));
    expect(next.uri).toMatch(/^file:\/\/\/cache\/crop-.*#resized$/);
    // The resized cut is the caller's; the cut itself and the library's file are gone.
    expect([...files.keys()]).toEqual([next.uri]);
    expect(images()).toHaveLength(2);
    expect(button("Caption of photo 2").props.accessibilityValue).toEqual({ text: "At work" });
    expect(FakeXhr.sent).toEqual([]);
    expect(onOrder).not.toHaveBeenCalled();
  });

  it("changes nothing when the cropper is closed", async () => {
    await show([photo("a")]);
    openCropper.mockRejectedValueOnce(CROP_CANCELLED);
    await press("Crop photo 1");
    expect(onReplace).not.toHaveBeenCalled();
    expect(screen.queryByText(FAILED)).toBeNull();
    expect(off("Crop photo 1")).toBe(false);
  });

  it.each([
    [
      "the cropper cannot open it",
      () => void openCropper.mockRejectedValueOnce(new Error("unreadable")),
      0,
    ],
    ["the phone's check refuses what was cut", () => setLocalCheck(async () => "refuse"), 0],
    [
      "the phone cannot resize what was cut",
      () =>
        void (ImageManipulator.manipulate as jest.Mock).mockImplementationOnce(() => {
          throw new Error("unreadable");
        }),
      0,
    ],
    ["the caller cannot keep it", () => void onReplace.mockReturnValueOnce(false), 1],
    [
      "the caller fails",
      () =>
        void onReplace.mockImplementationOnce(() => {
          throw new Error("no room");
        }),
      1,
    ],
  ])("leaves the photo as it was and says so when %s", async (_what, fail, replaced) => {
    await show([photo("a")]);
    fail();
    await press("Crop photo 1");
    expect(screen.getByText(FAILED).props.accessibilityLiveRegion).toBe("assertive");
    expect(onReplace).toHaveBeenCalledTimes(replaced);
    expect(images()).toHaveLength(1);
    expect(onTrouble).not.toHaveBeenCalled();
    // The next try takes the line away.
    openCropper.mockRejectedValueOnce(CROP_CANCELLED);
    await press("Crop photo 1");
    expect(screen.queryByText(FAILED)).toBeNull();
  });

  it("has the API look at what was cut, and leaves the photo as it was when that is refused", async () => {
    checks(true);
    await show([photo("a")]);
    await waitFor(() => expect(screen.getByText(/is sent to us/)).toBeTruthy());
    verdicts("no_person");
    await press("Crop photo 1");
    await waitFor(() =>
      expect(screen.getByText("Not accepted. A profile photo has to show you.")).toBeTruthy(),
    );
    expect(onReplace).not.toHaveBeenCalled();
    expect(screen.queryAllByTestId(/^photo-refused/)).toEqual([]);
    expect([...files.keys()]).toEqual([]);

    files.set(CUT, "cut");
    verdicts(null);
    await press("Crop photo 1");
    await waitFor(() => expect(onReplace).toHaveBeenCalledTimes(1));
    expect(FakeXhr.sent).toHaveLength(2);
    expect(screen.queryByText(/^Not accepted/)).toBeNull();
  });
});

describe("PickedPhotos: the order", () => {
  const uris = (...names: string[]) => names.map((name) => `file:///${name}.jpg`);

  it("moves a photo by its actions, one place at a time, and nowhere past either end", async () => {
    await show([photo("a"), photo("b"), photo("c")]);
    await move(3, "moveEarlier");
    expect(onOrder.mock.calls).toEqual([[uris("a", "c", "b")]]);
    await move(1, "moveLater");
    expect(onOrder).toHaveBeenLastCalledWith(uris("c", "a", "b"));
    await move(1, "moveEarlier");
    await move(3, "moveLater");
    expect(onOrder).toHaveBeenCalledTimes(2);
    // The places keep their names; the photos in them have changed.
    expect(images()).toEqual(["image: Photo 1 of 3", "image: Photo 2 of 3", "image: Photo 3 of 3"]);
  });

  describe("by dragging", () => {
    const touch = (x: number, y: number) => ({ nativeEvent: { pageX: x, pageY: y } });
    /** Three to a row: places of 100 by 133 points, 12 apart. */
    const layOut = async (count: number) => {
      for (let index = 0; index < count; index += 1) {
        await fireEvent(slot(index + 1), "layout", {
          nativeEvent: {
            layout: {
              x: (index % 3) * 112,
              y: Math.floor(index / 3) * 145,
              width: 100,
              height: 133,
            },
          },
        });
      }
    };
    let motion: jest.SpyInstance;
    let ownAnswer: ReturnType<jest.SpyInstance["getMockImplementation"]>;
    // A phone with motion off: a drop settles at once.
    beforeEach(() => {
      motion = jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled");
      ownAnswer = motion.getMockImplementation();
      motion.mockResolvedValue(true);
    });
    afterEach(() => motion.mockImplementation(ownAnswer));

    it("puts the photo where it is dropped, and has the page hold still meanwhile", async () => {
      await show([photo("a"), photo("b"), photo("c"), photo("d")]);
      await act(async () => undefined);
      await layOut(4);
      expect(onDragging.mock.calls).toEqual([[false]]);
      await fireEvent(image(4), "longPress");
      expect(lifted(4)).toBe(true);
      expect(onDragging).toHaveBeenLastCalledWith(true);
      // Up a row, over the first place.
      expect(await fireEvent(slot(4), "responderGrant", touch(50, 200))).toBe(true);
      await fireEvent(slot(4), "responderMove", touch(50, 60));
      await fireEvent(slot(4), "responderRelease", touch(50, 60));
      await waitFor(() => expect(onOrder.mock.calls).toEqual([[uris("d", "a", "b", "c")]]));
      expect(onDragging).toHaveBeenLastCalledWith(false);
      expect(lifted(1)).toBe(false);
    });

    it("changes nothing when it is dropped where it was, or put down at once", async () => {
      await show([photo("a"), photo("b")]);
      await act(async () => undefined);
      await layOut(2);
      await fireEvent(image(1), "longPress");
      await fireEvent(slot(1), "responderGrant", touch(50, 60));
      await fireEvent(slot(1), "responderMove", touch(60, 70));
      await fireEvent(slot(1), "responderRelease", touch(60, 70));
      await waitFor(() => expect(lifted(1)).toBe(false));
      await fireEvent(image(1), "longPress");
      await fireEvent(image(1), "pressOut");
      await waitFor(() => expect(lifted(1)).toBe(false));
      expect(onOrder).not.toHaveBeenCalled();
      expect(onDragging).toHaveBeenLastCalledWith(false);
    });
  });
});
