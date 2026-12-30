import type { PhotoCaption } from "@kuutti/schema";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { ImageManipulator } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { useLocales } from "expo-localization";
import { useState } from "react";
import { AccessibilityInfo, Dimensions } from "react-native";
import { type HostNode, noProblems } from "@/test/a11y";
import { hasCutText } from "@/test/layout";
import { renderWithTheme } from "@/test/render";
import { setLocalCheck } from "./localCheck";
import { PickedPhotos } from "./PickedPhotos";
import type { PickedPhoto } from "./pick";

// The photos picked before there is an account (#863): the library's picker,
// the on-device check and the resize, as before an upload, and then nothing is
// sent. Their order is the card's: a photo held is dragged to another place,
// and its actions do the same; the line under each is picked here too (the
// maintainer, 28/12/2026).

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
/** The places still empty, which a screen reader does not meet. */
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
      onDragging={onDragging}
      onTrouble={onTrouble}
    />
  );
}
const show = (initial: Kept[] = [], max = 6) =>
  renderWithTheme(<Held initial={initial} max={max} />);

beforeEach(() => {
  launch.mockReset();
  onAdd.mockReset();
  onRemove.mockReset();
  onOrder.mockReset();
  onCaption.mockReset();
  onDragging.mockReset();
  onTrouble.mockReset();
  globalThis.fetch = jest.fn(async () => {
    throw new Error("nothing is sent");
  }) as unknown as typeof fetch;
});
afterEach(() => {
  setLocalCheck(null);
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

describe("PickedPhotos: what is drawn", () => {
  it("starts with a place for each photo there is room for, the way to add one and the count", async () => {
    await show();
    expect(images()).toEqual([]);
    expect(places()).toHaveLength(6);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(off(ADD)).toBe(false);
    expect(screen.getByText("0 photos, at most 6").props.accessibilityLiveRegion).toBe("polite");
    noProblems();
  });

  it("draws the photos in their order, each as every other, and a place for each still to come", async () => {
    await show([photo("a"), photo("b"), photo("c")]);
    expect(images()).toEqual(["image: Photo 1 of 3", "image: Photo 2 of 3", "image: Photo 3 of 3"]);
    expect(places()).toHaveLength(3);
    expect(screen.queryByText(/main photo/i)).toBeNull();
    expect(screen.getByText("3 photos, at most 6")).toBeTruthy();
    noProblems();
  });

  it("opens the library from an empty place too, which a screen reader leaves to the button", async () => {
    launch.mockResolvedValueOnce(picked("b"));
    await show([photo("a")], 3);
    expect(screen.getAllByRole("button", { name: ADD })).toHaveLength(1);
    await act(async () => {
      fireEvent.press(places()[1] as HostElement);
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    });
    expect(launch).toHaveBeenCalledWith(expect.objectContaining({ selectionLimit: 2 }));
    expect(images()).toHaveLength(2);
    expect(places()).toHaveLength(1);
  });

  it("takes one off by its button, the first too, asking nothing", async () => {
    await show([photo("a"), photo("b")]);
    await press("Remove photo 2");
    await press("Remove photo 1");
    expect(onRemove.mock.calls).toEqual([[1], [0]]);
    expect(onOrder).not.toHaveBeenCalled();
  });

  it("offers no more once there is no room, and says one photo as one", async () => {
    await show([photo("a")], 1);
    expect(screen.queryByRole("button", { name: ADD })).toBeNull();
    expect(places()).toEqual([]);
    expect(screen.getByText("1 photo, at most 1")).toBeTruthy();
  });

  it("holds every button and every move while the caller is busy", async () => {
    await renderWithTheme(
      <PickedPhotos
        photos={[photo("a"), photo("b")]}
        max={6}
        busy
        onAdd={onAdd}
        onRemove={onRemove}
        onOrder={onOrder}
        onCaption={onCaption}
        onDragging={onDragging}
        onTrouble={onTrouble}
      />,
    );
    for (const name of [
      "Remove photo 1",
      "Remove photo 2",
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
    ["fi-FI", "Kuva 2 / 2", "Siirrä aiemmaksi", "Poista kuva 1", "2 kuvaa, enintään 6"],
    ["sv-FI", "Foto 2 av 2", "Flytta framåt", "Ta bort foto 1", "2 foton, högst 6"],
  ])("names them for a %s reader", async (tag, name, earlier, remove, count) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    try {
      await show([photo("a"), photo("b")]);
      expect(screen.getByLabelText(name).props.accessibilityActions[0]).toEqual({
        name: "moveEarlier",
        label: earlier,
      });
      expect(button(remove)).toBeTruthy();
      expect(screen.getByText(count)).toBeTruthy();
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
    expect(screen.getByText("3 photos, at most 4")).toBeTruthy();
    expect(screen.queryByText(/cannot be used/)).toBeNull();
  });

  it("says nothing and adds nothing when the library is closed without a pick", async () => {
    launch.mockResolvedValueOnce({ canceled: true, assets: null });
    await show();
    await press(ADD);
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getAllByText(/./).map((node) => node.props.children)).toEqual([
      "Hold a photo and drag it to change the order. A new photo is checked before anyone else sees it.",
      ADD,
      "0 photos, at most 6",
    ]);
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

describe("PickedPhotos: the captions (#296)", () => {
  /** What each photo's button reads: its words for the eye, and its value for a screen reader. */
  const captions = () =>
    screen.getAllByRole("button", { name: /^Caption of photo \d+$/ }).map((one) => [
      within(one)
        .getAllByText(/./)
        .map((text) => text.props.children)
        .join(" "),
      one.props.accessibilityValue?.text,
    ]);
  const NONE = ["Add a caption", "No caption"];
  const line = (name: string) => screen.getByRole("radio", { name });

  it("asks for one under each photo, and on no empty place", async () => {
    await show([photo("a"), photo("b", "summer_day")]);
    expect(captions()).toEqual([NONE, ["A summer day", "A summer day"]]);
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
    expect(captions()).toEqual([NONE, ["Travelling", "Travelling"]]);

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
    expect(captions()).toEqual([["At work", "At work"]]);
  });

  it("goes with its photo to another place", async () => {
    await show([photo("a"), photo("b", "four_legged")]);
    await move(2, "moveEarlier");
    expect(captions()).toEqual([["With a four-legged friend", "With a four-legged friend"], NONE]);
    await press("Caption of photo 2");
    expect(line("✓ No caption")).toBeTruthy();
  });

  it.each([
    ["fi-FI", "Kuvan 1 kuvateksti", "Lisää kuvateksti", "Ei kuvatekstiä", "Matkoilla"],
    ["sv-FI", "Bildtext för foto 1", "Lägg till en bildtext", "Ingen bildtext", "På resa"],
  ])("is asked for and shown in the words of a %s reader", async (tag, name, add, none, line) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    try {
      await show([photo("a")]);
      expect(within(button(name)).getByText(add)).toBeTruthy();
      expect(button(name).props.accessibilityValue).toEqual({ text: none });
      await press(name);
      await fireEvent.press(screen.getByRole("radio", { name: line }));
      expect(within(button(name)).getByText(line)).toBeTruthy();
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
  });

  it.each([
    ["the default size", 1, "w-[31%]"],
    ["just under the line", 1.29, "w-[31%]"],
    ["the line", 1.3, "w-[48%]"],
    ["the largest", 2, "w-[48%]"],
  ])("has the room for its words at %s, the empty places as wide", async (_, fontScale, width) => {
    const window = jest
      .spyOn(Dimensions, "get")
      .mockReturnValue({ width: 393, height: 852, scale: 3, fontScale });
    try {
      await show([photo("a", "someone_else_took")]);
      expect(slot(1).props.className).toBe(width);
      for (const place of places()) expect(place.parent?.props.className).toBe(width);
      // The picture keeps its shape however many lines the caption takes: the frame has none to share.
      const picture = screen.getByRole("image");
      expect(picture.props.className).toMatch(/\baspect-square\b/);
      expect(picture.parent?.props.className).not.toMatch(/\baspect-/);
      expect(hasCutText(screen.toJSON() as HostNode)).toBe(false);
    } finally {
      window.mockRestore();
    }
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
