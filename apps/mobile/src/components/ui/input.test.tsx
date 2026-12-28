import { fireEvent, screen } from "@testing-library/react-native";
import { renderWithTheme, underProviders } from "@/test/render";
import { Input } from "./input";

// The text field (#12): its label is required (a placeholder is not one), it
// grows with the OS font size, and a read-only field looks it.

/** A field's size in the scale: a size alone, with no line height. */
const FIELD = [
  jest.requireActual<{ theme: { extend: { fontSize: Record<string, unknown> } } }>(
    "../../../tailwind.config.js",
  ).theme.extend.fontSize.field,
].flat();

describe("Input", () => {
  it("is found by its label, scales with the OS font up to twice, and reports what is typed", async () => {
    const typed = jest.fn();
    await renderWithTheme(<Input accessibilityLabel="Your name" onChangeText={typed} />);
    const input = screen.getByLabelText("Your name");
    expect(input.props.maxFontSizeMultiplier).toBe(2);
    // A least height above the touch target, never a height: it grows with the text.
    expect(input.props.className.split(" ")).toContain("min-h-[51px]");
    expect(input.props.className).not.toMatch(/(^| )h-/);
    expect(input.props.className).not.toMatch(/opacity-50/);
    expect(input.props.className).not.toMatch(/\bborder-dashed\b/);
    await fireEvent.changeText(input, "Aino");
    expect(typed).toHaveBeenCalledWith("Aino");
  });

  it("looks read-only when it cannot be edited", async () => {
    await renderWithTheme(<Input accessibilityLabel="Locked" editable={false} />);
    const input = screen.getByLabelText("Locked");
    expect(input.props.editable).toBe(false);
    // Drawn, not faded (#467): a dashed outline and the text muted.
    expect(input.props.className).not.toMatch(/opacity-/);
    expect(input.props.className).toMatch(/\bborder-dashed\b/);
    expect(input.props.className).not.toMatch(/\bborder-solid\b/);
    // Not the placeholder's own placeholder:text-muted-foreground.
    expect(input.props.className).toMatch(/(^| )text-muted-foreground( |$)/);
    expect(input.props.className).not.toMatch(/\btext-foreground\b/);
  });

  // Android keeps a border's dash when its style goes away (#548).
  it("says solid when it can be edited again, so Android drops the dash", async () => {
    const { rerender } = await renderWithTheme(
      <Input accessibilityLabel="Locked" editable={false} />,
    );
    await rerender(underProviders(<Input accessibilityLabel="Locked" editable />));
    const input = screen.getByLabelText("Locked");
    expect(input.props.className).toMatch(/\bborder-solid\b/);
    expect(input.props.className).not.toMatch(/\bborder-dashed\b/);
  });
});

// The wireframe's field (the maintainer, 27/12/2026): white in a pale line, in
// the ink's while it is typed into; a read-only one takes the dashed --input
// outline instead (#467).
describe("Input's look", () => {
  const classesOf = async (props: Partial<React.ComponentProps<typeof Input>> = {}) => {
    await renderWithTheme(<Input accessibilityLabel="Your name" {...props} />);
    return String(screen.getByLabelText("Your name").props.className).split(" ");
  };

  it("is a round white field in the pale line, in the ink's while it is typed into", async () => {
    expect(await classesOf()).toEqual(
      expect.arrayContaining([
        "rounded-[12px]",
        "border-2",
        "border-solid",
        "border-border",
        "focus:border-stroke",
        "bg-card",
      ]),
    );
  });

  it("keeps its shape and width read-only, its outline dashed", async () => {
    const classes = await classesOf({ editable: false });
    expect(classes).toEqual(
      expect.arrayContaining(["rounded-[12px]", "border-2", "border-dashed", "border-input"]),
    );
    expect(classes).not.toContain("border-border");
  });

  // The placeholder is drawn in its field's own font.
  it.each([
    ["semibold once something is typed", { value: "Aino" }, "font-semibold"],
    ["regular while only its placeholder shows", { value: "" }, "font-sans"],
    ["regular over several lines, as text is", { value: "Sauna.", multiline: true }, "font-sans"],
  ])("draws its words %s", async (_when, props, family) => {
    expect((await classesOf(props)).filter((name) => /^font-/.test(name))).toEqual([family]);
  });

  // The maintainer, 27/12/2026: a name stood low in its field, and a field
  // showed a scroll bar with nothing to scroll.
  it.each([
    ["one line", { multiline: false }, { scrollEnabled: true, textAlignVertical: "center" }],
    ["several lines", { multiline: true }, { scrollEnabled: false, textAlignVertical: "top" }],
  ])(
    "sets no line height on %s, and scrolls nothing inside a field that grows",
    async (_how, props, own) => {
      const classes = await classesOf(props);
      expect(classes).toContain("text-field");
      expect(classes.filter((name) => /^leading-|^text-(body|control|small)$/.test(name))).toEqual(
        [],
      );
      expect(FIELD).toEqual(["16px"]);
      expect(screen.getByLabelText("Your name").props).toMatchObject(own);
    },
  );

  it("lets the chat's composer, which stops growing, scroll", async () => {
    await classesOf({ multiline: true, scrollEnabled: true });
    expect(screen.getByLabelText("Your name").props.scrollEnabled).toBe(true);
  });
});
