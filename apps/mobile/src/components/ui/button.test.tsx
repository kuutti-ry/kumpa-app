import { fireEvent, render, screen } from "@testing-library/react-native";
import X from "lucide-react-native/icons/x";
import { useContext } from "react";
import { Text as RNText, StyleSheet } from "react-native";
import { renderWithTheme, underProviders } from "@/test/render";
import { Button } from "./button";
import { Icon } from "./icon";
import { Text, TextClassContext } from "./text";

// The ink a phone reads from the root view's token set; the test runner has no
// compiled stylesheet to read it from.
jest.mock("nativewind", () => ({
  ...jest.requireActual("nativewind"),
  useUnstableNativeVariable: (name: string) =>
    name === "--stroke" ? [222, "40%", "14%"] : undefined,
}));

// The button (#12, TD-9): a 44 pt target whatever its size, a role a screen
// reader announces, plain text that labels itself, and a disabled state that
// is said and not only drawn.

describe("Button", () => {
  it("wraps plain text so it labels itself, and presses", async () => {
    const pressed = jest.fn();
    await renderWithTheme(<Button onPress={pressed}>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });
    expect(StyleSheet.flatten(button.props.style)).toMatchObject({ minHeight: 44, minWidth: 44 });
    expect(button.props.accessibilityState).toEqual({ disabled: false });
    expect(screen.getByText("Save").props.className).toMatch(/text-primary-foreground/);
    await fireEvent.press(button);
    expect(pressed).toHaveBeenCalledTimes(1);
  });

  it("says it is disabled, looks it, and ignores presses", async () => {
    const pressed = jest.fn();
    await renderWithTheme(
      <Button disabled onPress={pressed}>
        Save
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Save" });
    expect(button.props.accessibilityState).toEqual({ disabled: true });
    await fireEvent.press(button);
    expect(pressed).not.toHaveBeenCalled();
  });

  // Drawn, not faded (#467): opacity took the label to about 3:1 in the
  // high-contrast sets. Every variant, disabled, is the same shape.
  it.each(["default", "destructive", "outline", "secondary", "ghost"] as const)(
    "draws the %s variant disabled as a dashed outline with a muted label, never faded",
    async (variant) => {
      await renderWithTheme(
        <Button variant={variant} disabled>
          Save
        </Button>,
      );
      const classes = screen.getByRole("button", { name: "Save" }).props.className as string;
      expect(classes).not.toMatch(/opacity-/);
      expect(classes).toMatch(/(^| )border-2( |$)/);
      expect(classes).toMatch(/\bborder-dashed\b/);
      expect(classes).not.toMatch(/\bborder-solid\b/);
      expect(classes).toMatch(/\bborder-input\b/);
      expect(classes).toMatch(/(^| )bg-transparent( |$)/);
      expect(classes).not.toMatch(/(^| )bg-(primary|destructive|secondary|card)( |$)/);
      // No pressed fill either, which the web also draws under a hover.
      expect(classes).toMatch(/\bactive:bg-transparent\b/);
      expect(classes).not.toMatch(
        /\bactive:bg-(primary|destructive|secondary|accent|foreground)\b/,
      );
      const label = screen.getByText("Save").props.className as string;
      expect(label).toMatch(/\btext-muted-foreground\b/);
      expect(label).not.toMatch(/\btext-(primary|destructive|secondary)-foreground\b/);
    },
  );

  // Android keeps a border's dash when its style goes away, so a button enabled
  // again has to say solid, on the same element (#548).
  it.each(["default", "destructive", "outline", "secondary", "ghost"] as const)(
    "says solid when the %s variant is enabled again, so Android drops the dash",
    async (variant) => {
      const { rerender } = await renderWithTheme(
        <Button variant={variant} disabled>
          Save
        </Button>,
      );
      await rerender(underProviders(<Button variant={variant}>Save</Button>));
      const classes = screen.getByRole("button", { name: "Save" }).props.className as string;
      expect(classes).toMatch(/\bborder-solid\b/);
      expect(classes).not.toMatch(/\bborder-dashed\b/);
    },
  );

  it("hands an icon of a disabled button the muted colour too, through the text class", async () => {
    // Icon takes its colour from TextClassContext, which jest cannot see on the
    // svg once NativeWind has turned it into style: read the context itself.
    function Probe() {
      return <RNText testID="probe">{useContext(TextClassContext)}</RNText>;
    }
    await renderWithTheme(
      <Button variant="outline" size="icon" accessibilityLabel="Fewer" disabled>
        <Icon as={X} />
        <Probe />
      </Button>,
    );
    expect(screen.getByTestId("probe").props.children).toMatch(/\btext-muted-foreground\b/);
    expect(screen.getByRole("button", { name: "Fewer" }).props.className).toMatch(
      /\bborder-dashed\b/,
    );
  });

  it("draws an enabled button solid and in its own colours", async () => {
    await renderWithTheme(<Button variant="outline">Cancel</Button>);
    const classes = screen.getByRole("button", { name: "Cancel" }).props.className as string;
    expect(classes).not.toMatch(/\bborder-dashed\b/);
    expect(classes).toMatch(/(^| )bg-card( |$)/);
    expect(screen.getByText("Cancel").props.className).toMatch(/(^| )text-foreground( |$)/);
  });

  it("takes a caller's role and state, keeping its own disabled flag", async () => {
    await renderWithTheme(
      <Button accessibilityRole="radio" accessibilityState={{ selected: true }}>
        Dark
      </Button>,
    );
    expect(screen.getByRole("radio", { name: "Dark" }).props.accessibilityState).toEqual({
      selected: true,
      disabled: false,
    });
  });

  it("labels an icon-only button with the label it was given, and keeps the child as it is", async () => {
    await renderWithTheme(
      <Button variant="outline" size="icon" accessibilityLabel="Close">
        <Icon as={X} />
      </Button>,
    );
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
  });

  it("draws a chosen choice (default) and an unchosen one (outline) the same size: both have a 2 px border (#239)", async () => {
    await renderWithTheme(
      <>
        <Button accessibilityState={{ selected: true }}>Gemini</Button>
        <Button variant="outline" accessibilityState={{ selected: false }}>
          Cancer
        </Button>
      </>,
    );
    const chosen = screen.getByRole("button", { name: "Gemini" }).props.className;
    const unchosen = screen.getByRole("button", { name: "Cancer" }).props.className;
    expect(chosen).toMatch(/(^| )border-2( |$)/);
    expect(unchosen).toMatch(/(^| )border-2( |$)/);
  });

  // Saiga Regular, as dark as the system font's Semibold, the weight a phone
  // gives a button's words (#408).
  it("draws its words in Saiga Regular on one line at body size", async () => {
    await renderWithTheme(<Button>Save</Button>);
    const words = String(screen.getByText("Save").props.className).split(" ");
    expect(words).toEqual(expect.arrayContaining(["font-sans", "text-control", "font-normal"]));
    expect(words).not.toContain("font-system");
    expect(words).not.toContain("font-semibold");
  });

  it.each([
    ["destructive", /text-destructive-foreground/],
    ["outline", /text-foreground/],
    ["secondary", /text-secondary-foreground/],
    ["ghost", /text-foreground/],
  ] as const)("hands the %s variant's text colour to its text", async (variant, pattern) => {
    await renderWithTheme(
      <Button variant={variant} accessibilityLabel="Label">
        <Text>Label</Text>
      </Button>,
    );
    expect(screen.getByText("Label").props.className).toMatch(pattern);
  });

  // A label wrapped at the largest text sat to the left of a centred button
  // (#250): a drawn button centres its lines as it centres its content.
  it.each(["default", "destructive", "outline", "secondary"] as const)(
    "centres the %s variant's words, plain or composed, enabled or disabled",
    async (variant) => {
      await renderWithTheme(
        <>
          <Button variant={variant}>Save</Button>
          <Button variant={variant} accessibilityLabel="Retry">
            <Icon as={X} />
            <Text>Retry</Text>
          </Button>
          <Button variant={variant} disabled>
            Wait
          </Button>
        </>,
      );
      for (const words of ["Save", "Retry", "Wait"]) {
        expect(String(screen.getByText(words).props.className).split(" ")).toContain("text-center");
      }
    },
  );

  // A ghost button is a row or a link, and reads from the start.
  it("leaves a ghost button's words where its row or link puts them", async () => {
    await renderWithTheme(<Button variant="ghost">Back</Button>);
    expect(screen.getByText("Back").props.className).not.toMatch(/\btext-(center|left)\b/);
  });

  // A drawn button laid out from the start, a row of a list, says so on its words.
  it("lets a caller's words read from the start inside a drawn button", async () => {
    await renderWithTheme(
      <Button variant="outline" className="justify-start" accessibilityLabel="00100 Helsinki">
        <Text className="flex-1 text-left">Helsinki</Text>
      </Button>,
    );
    const words = String(screen.getByText("Helsinki").props.className).split(" ");
    expect(words).toContain("text-left");
    expect(words).not.toContain("text-center");
  });
});

// Kumpa's button (the HS design, 20/11/2026): a pill in a 2 px stroke in the
// ink, on a hard shadow it moves into when pressed.
describe("Button's look", () => {
  const shown = async (ui: React.ReactElement, name: string) => {
    await renderWithTheme(ui);
    return () => screen.getByRole("button", { name });
  };

  it("is the same pill with no theme above it", async () => {
    await render(<Button>Send</Button>);
    const button = screen.getByRole("button", { name: "Send" });
    expect(String(button.props.className).split(" ")).toEqual(
      expect.arrayContaining(["rounded-full", "border-2", "border-stroke", "bg-primary"]),
    );
    expect(StyleSheet.flatten(button.props.style).boxShadow).toBe(
      "2px 2px 0px 0px hsl(222, 40%, 14%)",
    );
  });

  it.each([
    ["default", "border-stroke"],
    ["destructive", "border-stroke"],
    ["outline", "border-stroke"],
    ["secondary", "border-stroke"],
    ["ghost", "border-transparent"],
  ] as const)(
    "gives the %s variant the same 2 px border, here %s, so disabling it never resizes it (#239, #467)",
    async (variant, colour) => {
      const button = await shown(<Button variant={variant}>Block</Button>, "Block");
      const classes = String(button().props.className).split(" ");
      expect(classes).toEqual(expect.arrayContaining(["rounded-full", "border-2", colour]));
      expect(classes).not.toContain("border");
    },
  );

  it("lies on its hard shadow, and pressed moves down into it", async () => {
    const button = await shown(<Button>Send</Button>, "Send");
    expect(StyleSheet.flatten(button().props.style)).toMatchObject({
      boxShadow: "2px 2px 0px 0px hsl(222, 40%, 14%)",
      minHeight: 44,
    });
    await fireEvent(button(), "pressIn");
    const pressed = StyleSheet.flatten(button().props.style);
    expect(pressed.boxShadow).toBeUndefined();
    expect(pressed.transform).toEqual([{ translateX: 2 }, { translateY: 2 }]);
    await fireEvent(button(), "pressOut");
    expect(StyleSheet.flatten(button().props.style).boxShadow).toBe(
      "2px 2px 0px 0px hsl(222, 40%, 14%)",
    );
  });

  it("still tells a caller's own press handlers", async () => {
    const pressIn = jest.fn();
    const pressOut = jest.fn();
    const button = await shown(
      <Button onPressIn={pressIn} onPressOut={pressOut}>
        Send
      </Button>,
      "Send",
    );
    await fireEvent(button(), "pressIn");
    await fireEvent(button(), "pressOut");
    expect(pressIn).toHaveBeenCalledTimes(1);
    expect(pressOut).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a ghost button, a row or a link", { variant: "ghost" as const }],
    ["a disabled button, which lies flat", { disabled: true }],
  ])("draws no shadow on %s", async (_what, props) => {
    const button = await shown(<Button {...props}>Later</Button>, "Later");
    expect(StyleSheet.flatten(button().props.style).boxShadow).toBeUndefined();
    await fireEvent(button(), "pressIn");
    expect(StyleSheet.flatten(button().props.style).transform).toBeUndefined();
  });
});

/** The drawings inside a node, and those a screen reader would reach. */
const drawingsIn = (node: unknown, hidden = false): { all: number; spoken: number } => {
  if (Array.isArray(node)) {
    return node.reduce(
      (sum, each) => {
        const found = drawingsIn(each, hidden);
        return { all: sum.all + found.all, spoken: sum.spoken + found.spoken };
      },
      { all: 0, spoken: 0 },
    );
  }
  if (!node || typeof node !== "object") return { all: 0, spoken: 0 };
  const host = node as { type?: unknown; props?: Record<string, unknown>; children?: unknown };
  const props = host.props ?? {};
  const under =
    hidden ||
    props.accessibilityElementsHidden === true ||
    props.importantForAccessibility === "no-hide-descendants" ||
    props["aria-hidden"] === true;
  const here = host.type === "RNSVGSvgView" ? 1 : 0;
  const below = drawingsIn(host.children, under);
  return { all: here + below.all, spoken: (here && !under ? 1 : 0) + below.spoken };
};

// A step's Continue (onward) has an arrow at its end, never read.
describe("The way on, a step's Continue", () => {
  it("carries an arrow, unheard, the words still its name and centred", async () => {
    await renderWithTheme(<Button onward>Continue</Button>);
    const button = screen.getByRole("button", { name: "Continue" });
    expect(drawingsIn(screen.toJSON())).toEqual({ all: 1, spoken: 0 });
    // Room at both ends, so the words stay at the middle and clear of the arrow.
    expect(String(button.props.className).split(" ")).toContain("px-14");
    expect(String(screen.getByText("Continue").props.className).split(" ")).toContain(
      "text-center",
    );
  });

  it("draws no arrow on a button that is not the way on", async () => {
    await renderWithTheme(<Button>Later</Button>);
    expect(drawingsIn(screen.toJSON()).all).toBe(0);
    expect(
      String(screen.getByRole("button", { name: "Later" }).props.className).split(" "),
    ).not.toContain("px-14");
  });
});

// A pressed ghost or outline keeps its words' colour (text-foreground) and so
// needs a ground they are paired with: a tint of the ink, never the loud
// --accent or --secondary (looks.test.ts holds the words on the tint).
describe("A ghost or outline pressed", () => {
  const classes = (name: string) =>
    String(screen.getByRole("button", { name }).props.className).split(" ");

  it.each(["ghost", "outline"] as const)("tints with the ink, %s", async (variant) => {
    await renderWithTheme(<Button variant={variant}>Later</Button>);
    expect(classes("Later").filter((name) => name.startsWith("active:bg-"))).toEqual([
      "active:bg-foreground/10",
    ]);
  });
});
