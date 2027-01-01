import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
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

const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;

/** The class of a button's box, and of the words in it. */
const boxOf = (name: string) =>
  String(screen.getByRole("button", { name }).props.className).split(" ");
const wordsOf = (words: string) => String(screen.getByText(words).props.className).split(" ");
const styleOf = (name: string) =>
  StyleSheet.flatten(screen.getByRole("button", { name }).props.style);

describe("Button", () => {
  it("wraps plain text so it labels itself, and presses", async () => {
    const pressed = jest.fn();
    await renderWithTheme(<Button onPress={pressed}>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });
    expect(StyleSheet.flatten(button.props.style)).toMatchObject({ minHeight: 48, minWidth: 44 });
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
  // high-contrast sets. What stands on a shadow lies flat in the wireframe's
  // beige, its outline and its words still the ink's.
  it.each(["default", "destructive", "outline", "secondary"] as const)(
    "draws the %s variant disabled flat and beige, in the ink, never faded",
    async (variant) => {
      await renderWithTheme(
        <Button variant={variant} disabled>
          Save
        </Button>,
      );
      const box = boxOf("Save");
      expect(box).toEqual(
        expect.arrayContaining(["border-2", "border-solid", "border-stroke", "bg-chip-3"]),
      );
      expect(
        box.filter((name) => /^(opacity-|bg-(primary|destructive|secondary|card)$)/.test(name)),
      ).toEqual([]);
      // No pressed fill either, which the web also draws under a hover.
      expect(box.filter((name) => name.startsWith("active:"))).toEqual(["active:bg-chip-3"]);
      expect(styleOf("Save").boxShadow).toBeUndefined();
      expect(wordsOf("Save")).toContain("text-foreground");
    },
  );

  // The high-contrast sets have no beige to tell it by.
  it("dashes the outline of a disabled button in high contrast", async () => {
    store.set("kuutti.preference.highContrast", "true");
    await renderWithTheme(<Button disabled>Save</Button>);
    await waitFor(() => expect(boxOf("Save")).toContain("border-dashed"));
    expect(boxOf("Save")).not.toContain("border-solid");
    expect(boxOf("Save")).toContain("border-stroke");
    store.delete("kuutti.preference.highContrast");
  });

  it.each(["ghost", "option", "chosen"] as const)(
    "draws the %s variant, flat already, disabled as a dashed outline with a muted label",
    async (variant) => {
      await renderWithTheme(
        <Button variant={variant} disabled>
          Save
        </Button>,
      );
      expect(boxOf("Save")).toEqual(
        expect.arrayContaining(["border-2", "border-dashed", "border-input", "bg-muted"]),
      );
      expect(boxOf("Save")).not.toContain("border-solid");
      expect(boxOf("Save").filter((name) => name.startsWith("active:"))).toEqual([
        "active:bg-muted",
      ]);
      expect(wordsOf("Save")).toContain("text-muted-foreground");
    },
  );

  it("takes the line from under a disabled link, and its fill when pressed", async () => {
    await renderWithTheme(
      <Button variant="link" disabled>
        Not now
      </Button>,
    );
    expect(wordsOf("Not now")).toEqual(
      expect.arrayContaining(["text-muted-foreground", "no-underline"]),
    );
    expect(wordsOf("Not now")).not.toContain("underline");
    expect(boxOf("Not now")).toEqual(
      expect.arrayContaining(["border-transparent", "active:bg-transparent"]),
    );
  });

  // Android keeps a border's dash when its style goes away, so a button enabled
  // again has to say solid, on the same element (#548).
  it.each(["default", "destructive", "outline", "secondary", "ghost", "option", "chosen"] as const)(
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
      <Button variant="ghost" size="icon" accessibilityLabel="Fewer" disabled>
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

  it.each(["pill", "row"] as const)(
    "draws a chosen option and one not chosen the same size, a %s, their words from the start (#239)",
    async (size) => {
      await renderWithTheme(
        <>
          <Button variant="chosen" size={size} accessibilityState={{ selected: true }}>
            Gemini
          </Button>
          <Button variant="option" size={size} accessibilityState={{ selected: false }}>
            Cancer
          </Button>
        </>,
      );
      const shape = (name: string) =>
        boxOf(name).filter((each) => !/^(active:|bg-|border-(stroke|border)$)/.test(each));
      expect(shape("Gemini")).toEqual(shape("Cancer"));
      expect(shape("Gemini")).toEqual(expect.arrayContaining(["border-2", "justify-start"]));
      expect(shape("Gemini")).not.toContain("justify-center");
      expect(styleOf("Gemini").minHeight).toBe(styleOf("Cancer").minHeight);
      // Chosen: the peach and the ink's outline, beside the mark its caller draws.
      expect(boxOf("Gemini")).toEqual(expect.arrayContaining(["bg-chosen", "border-stroke"]));
      expect(boxOf("Cancer")).toEqual(expect.arrayContaining(["bg-card", "border-border"]));
      expect(styleOf("Gemini").boxShadow).toBeUndefined();
    },
  );

  // Each weight is a family of its own (ADR-052 §4): a class names the family, never a weight.
  it.each([
    ["default", ["font-bold", "text-control"]],
    ["outline", ["font-bold", "text-control"]],
    ["ghost", ["font-semibold", "text-control"]],
    ["link", ["font-semibold", "text-option", "underline"]],
    ["option", ["font-semibold", "text-option"]],
    ["chosen", ["font-semibold", "text-option"]],
  ] as const)("draws the %s variant's words as the wireframe does", async (variant, classes) => {
    await renderWithTheme(<Button variant={variant}>Save</Button>);
    expect(wordsOf("Save")).toEqual(expect.arrayContaining([...classes]));
    expect(wordsOf("Save").filter((name) => /^font-/.test(name))).toHaveLength(1);
  });

  it.each([
    ["destructive", /text-destructive-foreground/],
    ["outline", /text-foreground/],
    ["secondary", /text-secondary-foreground/],
    ["ghost", /text-foreground/],
    ["link", /text-foreground/],
    ["option", /text-foreground/],
    ["chosen", /text-chosen-foreground/],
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

// The wireframe's button (the maintainer, 27/12/2026): a block in a 2 px
// outline in the ink, on a hard shadow it moves into when pressed.
describe("Button's look", () => {
  const shown = async (ui: React.ReactElement, name: string) => {
    await renderWithTheme(ui);
    return () => screen.getByRole("button", { name });
  };

  it.each([
    ["default", "border-stroke"],
    ["destructive", "border-stroke"],
    ["outline", "border-stroke"],
    ["secondary", "border-stroke"],
    ["ghost", "border-transparent"],
    ["link", "border-transparent"],
    ["option", "border-border"],
    ["chosen", "border-stroke"],
  ] as const)(
    "gives the %s variant the same 2 px border, here %s, so disabling it never resizes it (#239, #467)",
    async (variant, colour) => {
      await renderWithTheme(<Button variant={variant}>Block</Button>);
      expect(boxOf("Block")).toEqual(expect.arrayContaining(["border-2", colour]));
      expect(
        boxOf("Block").filter((name) => /^border-(stroke|transparent|border)$/.test(name)),
      ).toEqual([colour]);
    },
  );

  // The wireframe's sizes in points, and never under the touch target.
  it.each([
    ["default", 48, "rounded-[16px]"],
    ["lg", 54, "rounded-[16px]"],
    ["icon", 44, "rounded-[12px]"],
    ["pill", 44, "rounded-full"],
    ["row", 52, "rounded-[12px]"],
  ] as const)(
    "is at least as high as the wireframe draws it at size %s, %s points",
    async (size, least, corner) => {
      await renderWithTheme(<Button size={size}>Block</Button>);
      expect(styleOf("Block")).toMatchObject({ minHeight: least, minWidth: 44 });
      expect(styleOf("Block").height).toBeUndefined();
      expect(boxOf("Block")).toContain(corner);
    },
  );

  // A shrink-0 pill in a wrapping row was as wide as its words, and a long
  // answer ran out of its card: "Upper secondary or vocational school" (#958).
  it("keeps a pill within its row, whose words then wrap inside it", async () => {
    await renderWithTheme(
      <Button size="pill" variant="option">
        Upper secondary or vocational school
      </Button>,
    );
    expect(boxOf("Upper secondary or vocational school")).toContain("max-w-full");
  });

  it("lies on its hard shadow, and pressed moves down into it", async () => {
    const button = await shown(<Button>Send</Button>, "Send");
    expect(StyleSheet.flatten(button().props.style)).toMatchObject({
      boxShadow: "3px 4px 0px 0px hsl(222, 40%, 14%)",
      minHeight: 48,
    });
    await fireEvent(button(), "pressIn");
    const pressed = StyleSheet.flatten(button().props.style);
    expect(pressed.boxShadow).toBeUndefined();
    expect(pressed.transform).toEqual([{ translateX: 3 }, { translateY: 4 }]);
    await fireEvent(button(), "pressOut");
    expect(StyleSheet.flatten(button().props.style).boxShadow).toBe(
      "3px 4px 0px 0px hsl(222, 40%, 14%)",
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
    ["a ghost button", { variant: "ghost" as const }],
    ["a link", { variant: "link" as const }],
    ["an option", { variant: "option" as const }],
    ["an option chosen", { variant: "chosen" as const }],
    ["a disabled button, which lies flat", { disabled: true }],
  ])("draws no shadow on %s", async (_what, props) => {
    const button = await shown(<Button {...props}>Later</Button>, "Later");
    expect(StyleSheet.flatten(button().props.style).boxShadow).toBeUndefined();
    await fireEvent(button(), "pressIn");
    expect(StyleSheet.flatten(button().props.style).transform).toBeUndefined();
  });
});

// A pressed ghost or outline keeps its words' colour (text-foreground) and so
// needs a ground they are paired with: a tint of the ink, never the loud
// --accent or --secondary (looks.test.ts holds the words on the tint).
describe("A button that keeps its words' colour when pressed", () => {
  it.each(["ghost", "outline", "link", "option"] as const)(
    "tints with the ink, %s",
    async (variant) => {
      await renderWithTheme(<Button variant={variant}>Later</Button>);
      expect(boxOf("Later").filter((name) => name.startsWith("active:bg-"))).toEqual([
        "active:bg-foreground/10",
      ]);
    },
  );
});
