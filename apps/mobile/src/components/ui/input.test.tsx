import { fireEvent, screen } from "@testing-library/react-native";
import { renderWithTheme, underProviders } from "@/test/render";
import { Input } from "./input";

// The text field (#12): its label is required (a placeholder is not one), it
// grows with the OS font size, and a read-only field looks it.

describe("Input", () => {
  it("is found by its label, scales with the OS font up to twice, and reports what is typed", async () => {
    const typed = jest.fn();
    await renderWithTheme(<Input accessibilityLabel="Your name" onChangeText={typed} />);
    const input = screen.getByLabelText("Your name");
    expect(input.props.maxFontSizeMultiplier).toBe(2);
    expect(input.props.className).toMatch(/\bmin-h-touch\b/);
    // What people type is read: the phone's font at body size (#408).
    expect(input.props.className.split(" ")).toEqual(
      expect.arrayContaining(["font-system", "text-body"]),
    );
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

// Kumpa's field (the HS design): round, on the card's ground, in the ink's 2 px
// stroke; a read-only one takes the --input outline instead (#467).
describe("Input's look", () => {
  const classesOf = async (editable: boolean) => {
    await renderWithTheme(<Input accessibilityLabel="Your name" editable={editable} />);
    return String(screen.getByLabelText("Your name").props.className).split(" ");
  };

  it("is a round field outlined in the ink", async () => {
    expect(await classesOf(true)).toEqual(
      expect.arrayContaining([
        "rounded-2xl",
        "border-2",
        "border-solid",
        "border-stroke",
        "bg-card",
      ]),
    );
  });

  it("keeps its shape and width read-only, its outline no longer the ink's", async () => {
    const classes = await classesOf(false);
    expect(classes).toEqual(
      expect.arrayContaining(["rounded-2xl", "border-2", "border-dashed", "border-input"]),
    );
    expect(classes).not.toContain("border-stroke");
  });
});
