import { act, fireEvent, screen, within } from "@testing-library/react-native";
import { createRef } from "react";
import {
  DeviceEventEmitter,
  Dimensions,
  Keyboard,
  Platform,
  type ScrollView,
  StyleSheet,
  Text,
  TextInput,
} from "react-native";
import { a11yProblems, type HostNode, pressables } from "@/test/a11y";
import { renderWithTheme, underProviders } from "@/test/render";
import { StepDots, StepFoot, StepFrame, StepProgress } from "./step-frame";

// A page of the way in as the designers' wireframe draws every one (#863): the
// way back and where the walk stands in a line, the question, the answers, and
// the way on at the foot, which is the only way past a question too (the
// maintainer, 01/01/2027).

const QUESTION = "Who are you looking for?";
const press = () => jest.fn();
const noProblems = () =>
  expect(pressables(screen.toJSON() as HostNode).flatMap(a11yProblems)).toEqual([]);

/** The phone's text size, as many times the usual one, and its width; jest's own phone reads at twice it. */
const textSize = (fontScale: number, width = 390) =>
  jest.spyOn(Dimensions, "get").mockReturnValue({ width, height: 844, scale: 3, fontScale });

const classesOf = (node: { props: Record<string, unknown> } | null) =>
  String(node?.props.className ?? "").split(" ");

/** The page's list, which the question stands in. */
const pageOf = () => {
  let node = screen.getByText(QUESTION).parent;
  while (node && node.props.alwaysBounceVertical === undefined) node = node.parent;
  if (!node) throw new Error("the question stands in no list");
  return node;
};

/** The dots under the words: which are filled, which one is drawn long, and whether any is read. */
const dots = () => {
  const found = { filled: [] as boolean[], long: [] as number[], spoken: 0 };
  const go = (node: unknown, hidden: boolean): void => {
    if (Array.isArray(node)) {
      for (const each of node) go(each, hidden);
      return;
    }
    if (!node || typeof node !== "object") return;
    const host = node as { props?: Record<string, unknown>; children?: unknown };
    const under =
      hidden ||
      (host.props?.accessibilityElementsHidden === true &&
        host.props.importantForAccessibility === "no-hide-descendants");
    const className = String(host.props?.className ?? "");
    if (className.includes("h-[7px]")) {
      if (className.includes("w-[18px]")) found.long.push(found.filled.length + 1);
      found.filled.push(className.includes("bg-primary"));
      if (!under) found.spoken += 1;
    }
    go(host.children, under);
  };
  go(screen.toJSON(), false);
  return found;
};

beforeEach(() => {
  textSize(1);
});

afterEach(() => jest.restoreAllMocks());

describe("Where the walk stands", () => {
  it.each([
    ["about", "About you 3 of 8"],
    ["seek", "Looking for 3 of 8"],
    ["more", "Extra questions 3 of 8"],
    ["words", "Photos and words 3 of 8"],
  ] as const)("says it where it changes, counted as %s", async (kind, words) => {
    await renderWithTheme(<StepProgress step={3} total={8} kind={kind} />);
    expect(screen.getByText(words).props.accessibilityLiveRegion).toBe("polite");
  });

  it.each([
    ["the first", 1, [true, false, false, false]],
    ["one in the middle", 3, [true, true, true, false]],
    ["the last", 4, [true, true, true, true]],
  ])(
    "fills a dot for each step so far and draws this one long, unread, at %s",
    async (_which, step, filled) => {
      await renderWithTheme(<StepProgress step={step} total={4} kind="about" />);
      expect(dots()).toEqual({ filled, long: [step], spoken: 0 });
    },
  );

  it("fills the dots of what is done and of what is open, in whatever order they were answered", async () => {
    await renderWithTheme(<StepDots current={2} done={[true, false, false, false, true]} />);
    expect(dots()).toEqual({ filled: [true, false, true, false, true], long: [3], spoken: 0 });
  });
});

describe("A step's page", () => {
  it("asks its question as the one heading, with its line of explanation and the answers under it", async () => {
    await renderWithTheme(
      <StepFrame title={QUESTION} explain="You choose what appears on your card.">
        <Text>the answers</Text>
      </StepFrame>,
    );
    expect(screen.getAllByRole("heading").map((each) => each.props.children)).toEqual([QUESTION]);
    expect(screen.getByText("You choose what appears on your card.")).toBeTruthy();
    expect(screen.getByText("the answers")).toBeTruthy();
    expect(pressables(screen.toJSON() as HostNode)).toEqual([]);
  });

  it("draws no heading where the step draws its own", async () => {
    await renderWithTheme(<StepFrame progress={{ step: 2, total: 8, kind: "about" }} />);
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("has the way back, where the walk stands and what the page puts in the corner in one line", async () => {
    const back = press();
    await renderWithTheme(
      <StepFrame
        back={{ label: "Back", onPress: back }}
        progress={{ step: 6, total: 8, kind: "more" }}
        corner={<Text>the corner</Text>}
        title="Height"
      />,
    );
    const row = screen.getByRole("button", { name: "Back" }).parent;
    if (!row) throw new Error("the way back stands in no line");
    expect(within(row).getByText("Extra questions 6 of 8")).toBeTruthy();
    expect(within(row).getByText("the corner")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(back).toHaveBeenCalledTimes(1);
    noProblems();
  });

  it("puts where the walk stands under that line once the text is large", async () => {
    textSize(2);
    await renderWithTheme(
      <StepFrame
        back={{ label: "Back", onPress: press() }}
        progress={{ step: 6, total: 8, kind: "more" }}
        corner={<Text>the corner</Text>}
      />,
    );
    const row = screen.getByRole("button", { name: "Back" }).parent;
    if (!row) throw new Error("the way back stands in no line");
    expect(within(row).queryByText("Extra questions 6 of 8")).toBeNull();
    expect(within(row).getByText("the corner")).toBeTruthy();
    expect(screen.getAllByText("Extra questions 6 of 8")).toHaveLength(1);
  });

  // The screens after the bank are twelve (#958), and their dots take 150 points.
  it.each([
    ["twelve steps on a small phone", 12, 320, 1, false],
    ["twelve on the smallest the line has room for", 12, 302, 1, false],
    ["twelve a point narrower", 12, 301, 1, true],
    ["twelve on a usual phone", 12, 390, 1, false],
    ["twelve with the largest text the line takes", 12, 320, 1.35, false],
    ["twelve with a little larger text", 12, 320, 1.36, true],
    ["sixteen on a small phone", 16, 320, 1, true],
    ["sixteen on a usual phone", 16, 390, 1, false],
    ["twelve with the largest text", 12, 320, 3.1, true],
    ["twelve with the largest text on a wide phone", 12, 430, 3.1, true],
  ])("keeps the dots inside the page: %s", async (_which, total, width, size, under) => {
    textSize(size, width);
    await renderWithTheme(
      <StepFrame
        back={{ label: "Back", onPress: press() }}
        progress={{ step: 2, total, kind: "more" }}
      />,
    );
    const words = `Extra questions 2 of ${total}`;
    const row = screen.getByRole("button", { name: "Back" }).parent;
    if (!row) throw new Error("the way back stands in no line");
    expect(within(row).queryByText(words) === null).toBe(under);
    expect(screen.getAllByText(words)).toHaveLength(1);
    expect(dots().filled).toHaveLength(total);
    noProblems();
  });

  it("lets nobody back while the step is busy", async () => {
    await renderWithTheme(<StepFrame back={{ label: "Back", disabled: true, onPress: press() }} />);
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
  });

  it("shows what stands in the corner where there is no way back and nothing is counted", async () => {
    await renderWithTheme(<StepFrame corner={<Text>the lock</Text>} />);
    expect(screen.getByText("the lock")).toBeTruthy();
  });

  it("says at once why a press did not go through", async () => {
    await renderWithTheme(<StepFrame title={QUESTION} refusal="Couldn’t save. Try again." />);
    expect(screen.getByText("Couldn’t save. Try again.").props.accessibilityLiveRegion).toBe(
      "assertive",
    );
  });

  // The maintainer, 27/12/2026: a page whose content fits does not move.
  it("says what the way on does beside going on over it, where no list however long hides it", async () => {
    await renderWithTheme(
      <StepFrame
        title={QUESTION}
        note={<Text>Show on my card</Text>}
        foot={<StepFoot onward={{ label: "Continue", onPress: press() }} />}
      >
        <Text>Women</Text>
      </StepFrame>,
    );
    const list = within(pageOf());
    expect(list.getByText("Women")).toBeTruthy();
    expect(list.queryByText("Show on my card")).toBeNull();
    expect(list.queryByRole("button", { name: "Continue" })).toBeNull();
    const drawn = JSON.stringify(screen.toJSON());
    expect(drawn.indexOf("Women")).toBeLessThan(drawn.indexOf("Show on my card"));
    expect(drawn.indexOf("Show on my card")).toBeLessThan(drawn.indexOf('"Continue"'));
  });

  it("does not bounce under a finger, and holds still while something on it is dragged", async () => {
    const { rerender } = await renderWithTheme(<StepFrame title={QUESTION} />);
    expect(pageOf().props).toMatchObject({
      alwaysBounceVertical: false,
      scrollEnabled: true,
      // A field of several lines has no key of its own that puts the keyboard down.
      keyboardDismissMode: "on-drag",
    });
    await rerender(<StepFrame title={QUESTION} scrollEnabled={false} />);
    expect(pageOf().props.scrollEnabled).toBe(false);
  });

  it.each([
    ["ios", "keyboardWillShow", "keyboardWillHide"],
    ["android", "keyboardDidShow", "keyboardDidHide"],
  ] as const)(
    "gives the keyboard its room on %s, the way on standing over it, and takes it back",
    async (os, up, down) => {
      jest.replaceProperty(Platform, "OS", os);
      await renderWithTheme(
        <StepFrame
          title={QUESTION}
          foot={<StepFoot onward={{ label: "Continue", onPress: press() }} />}
        />,
      );
      const page = () => {
        let node = screen.getByText(QUESTION).parent;
        while (node && StyleSheet.flatten(node.props.style)?.paddingBottom === undefined) {
          node = node.parent;
        }
        if (!node) throw new Error("nothing gives way to the keyboard");
        return node;
      };
      const room = () => StyleSheet.flatten(page().props.style).paddingBottom;
      expect(within(page()).getByRole("button", { name: "Continue" })).toBeTruthy();
      expect(room()).toBe(0);
      // The page fills the phone, and the keyboard's top stands at 508 of its 844 points.
      await act(async () => {
        page().props.onLayout({
          persist: () => undefined,
          nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } },
        });
      });
      const keyboard = (event: string, screenY: number) =>
        act(async () => {
          DeviceEventEmitter.emit(event, {
            endCoordinates: { screenX: 0, screenY, width: 390, height: 336 },
          });
        });
      await keyboard(up, 508);
      expect(room()).toBe(336);
      await keyboard(down, 844);
      expect(room()).toBe(0);
    },
  );
});

describe("A step's foot", () => {
  const onward = { label: "Continue", onPress: press() };

  // The maintainer, 28/12/2026: "always screen width button".
  it.each([
    ["alone", 1, undefined],
    ["under what is answered so far", 1, { answered: 2, total: 3 }],
    ["with large text", 1.4, { answered: 2, total: 3 }],
  ])("has the way on over the whole width: %s", async (_how, size, answered) => {
    textSize(size);
    await renderWithTheme(<StepFoot onward={onward} answered={answered} />);
    const around = screen.getByRole("button", { name: "Continue" }).parent;
    expect(classesOf(around)).not.toContain("flex-row");
    expect(classesOf(around).filter((each) => /^(items|self|justify)-/.test(each))).toEqual([]);
    const count = screen.queryByText("2 of 3 answered");
    expect(count?.props.accessibilityLiveRegion).toBe(answered && "polite");
    if (answered) {
      const drawn = JSON.stringify(screen.toJSON());
      expect(drawn.indexOf("answered")).toBeLessThan(drawn.indexOf('"Continue"'));
    }
    noProblems();
  });

  it("says that several questions are asked of nobody who minds, and nothing of the kind where they are needed", async () => {
    await renderWithTheme(<StepFoot onward={onward} answered={{ answered: 0, total: 3 }} />);
    expect(screen.getByText("All optional")).toBeTruthy();
    await renderWithTheme(
      <StepFoot onward={onward} answered={{ answered: 0, total: 3, needed: true }} />,
    );
    expect(screen.getByText("0 of 3 answered")).toBeTruthy();
    expect(screen.queryByText("All optional")).toBeNull();
  });

  it("is white where it goes on without an answer, and in the colour of a way on once there is one", async () => {
    const past = { label: "Skip", past: true, onPress: press() };
    const { rerender } = await renderWithTheme(<StepFoot onward={past} />);
    expect(classesOf(screen.getByRole("button", { name: "Skip" }))).toContain("bg-card");
    noProblems();
    await fireEvent.press(screen.getByRole("button", { name: "Skip" }));
    expect(past.onPress).toHaveBeenCalledTimes(1);
    await rerender(underProviders(<StepFoot onward={onward} />));
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
    expect(classesOf(screen.getByRole("button", { name: "Continue" }))).toContain("bg-primary");
  });

  it("has the other ways as links under the way on", async () => {
    const other = press();
    await renderWithTheme(
      <StepFoot
        onward={{ label: "Finish my profile", onPress: press() }}
        others={[{ label: "Not now", spoken: "Finish it later", onPress: other }]}
      />,
    );
    expect(
      classesOf(screen.getByRole("button", { name: "Finish my profile" }).parent),
    ).not.toContain("flex-row");
    await fireEvent.press(screen.getByRole("button", { name: "Finish it later" }));
    expect(other).toHaveBeenCalledTimes(1);
    noProblems();
  });

  it("is not pressed before its answer is there, and says where it leads", async () => {
    await renderWithTheme(
      <StepFoot onward={{ ...onward, spoken: "Continue to the ages", disabled: true }} />,
    );
    expect(screen.getByRole("button", { name: "Continue to the ages" })).toBeDisabled();
  });
});

describe("The field typed into, on an iPhone", () => {
  /** Where the page's room begins, and how high it is once the keyboard has taken its own. */
  const ROOM = { top: 100, height: 300 };
  /** How long the keyboard takes to come up. */
  const DURATION = 250;

  /**
   * A page with a field at `top`, `height` high, and the keyboard coming up;
   * what it scrolls to. `heights` are the room's, one for each time it is
   * asked, the last for every time after.
   */
  const typedAt = async (
    field: { top: number; height: number } | null,
    {
      scrolled = 0,
      heights = [ROOM.height],
      meanwhile = async () => undefined,
    }: { scrolled?: number; heights?: number[]; meanwhile?: () => Promise<void> } = {},
  ) => {
    const shown: ((event: unknown) => void)[] = [];
    jest.spyOn(Keyboard, "addListener").mockImplementation((event, done) => {
      if (event === "keyboardDidShow") shown.push(done as (event: unknown) => void);
      return { remove: () => undefined } as never;
    });
    const scroll = createRef<ScrollView>();
    await renderWithTheme(<StepFrame title={QUESTION} scroll={scroll} />);
    if (scrolled) {
      await fireEvent.scroll(pageOf(), {
        nativeEvent: { contentOffset: { x: 0, y: scrolled } },
      });
    }
    const scrollTo = jest.fn();
    scroll.current = {
      scrollTo,
      getNativeScrollRef: () => ({
        measureInWindow: (done: (...box: number[]) => void) =>
          done(0, ROOM.top, 390, (heights.length > 1 ? heights.shift() : heights[0]) ?? 0),
      }),
    } as unknown as ScrollView;
    jest.spyOn(TextInput.State, "currentlyFocusedInput").mockReturnValue(
      (field && {
        measureInWindow: (done: (...box: number[]) => void) =>
          done(20, field.top, 350, field.height),
      }) as never,
    );
    await act(async () => {
      for (const each of shown) {
        each({ duration: DURATION, endCoordinates: { screenY: 400, height: 444 } });
      }
    });
    await meanwhile();
    return scrollTo.mock.calls.map(([to]) => to);
  };

  it("is brought above the keyboard, with a little room under it", async () => {
    expect(await typedAt({ top: 380, height: 50 })).toEqual([{ y: 46, animated: false }]);
  });

  it("is counted from where the page already stood", async () => {
    expect(await typedAt({ top: 380, height: 50 }, { scrolled: 120 })).toEqual([
      { y: 166, animated: false },
    ]);
  });

  it("keeps its own top in sight where it is taller than the room", async () => {
    expect(await typedAt({ top: 200, height: 400 })).toEqual([{ y: 84, animated: false }]);
  });

  it.each([
    ["it is in sight already", { top: 200, height: 50 }],
    ["nothing is typed into", null],
  ])("stays where it is when %s", async (_when, field) => {
    expect(await typedAt(field)).toEqual([]);
  });

  // A walk by script, 27/12/2026: the keyboard was up before the page had
  // shrunk, so nothing seemed hidden, and the field stayed under the foot.
  it("is looked at again once the room has surely shrunk, which on a busy phone comes later", async () => {
    jest.useFakeTimers();
    const later = () => act(async () => void jest.advanceTimersByTime(2 * DURATION));
    try {
      const field = { top: 380, height: 50 };
      const heights = () => [600, ROOM.height];
      expect(await typedAt(field, { heights: heights() })).toEqual([]);
      expect(await typedAt(field, { heights: heights(), meanwhile: later })).toEqual([
        { y: 46, animated: false },
      ]);
    } finally {
      jest.useRealTimers();
    }
  });

  it("is left to the phone on Android, whose scroll view does it", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    expect(await typedAt({ top: 380, height: 50 })).toEqual([]);
  });
});
