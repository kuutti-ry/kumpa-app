import { screen } from "@testing-library/react-native";
import { renderWithTheme } from "@/test/render";
import { TextBubble } from "./Bubble";
import { timeOf } from "./time";

// A message's bubble: read as who, when and what, in the ink's outline, its
// tail the corner nearest the speaker, in the colours of the one who speaks.

const AT = "2026-11-17T10:04:00.000Z";
const classesOf = (node: { props: { className?: unknown } }) =>
  String(node.props.className).split(" ");

it.each([
  [
    "mine",
    true,
    "You",
    ["bg-primary", "rounded-br-[4px]"],
    "rounded-bl-[4px]",
    "text-primary-foreground",
  ],
  [
    "the other's",
    false,
    "Iida",
    ["bg-secondary", "rounded-bl-[4px]"],
    "rounded-br-[4px]",
    "text-secondary-foreground",
  ],
] as const)(
  "%s is read as who, when and what, and drawn with its tail towards the speaker",
  async (_whose, mine, who, drawn, otherTail, ink) => {
    await renderWithTheme(<TextBubble mine={mine} who={who} body="Moi!" at={AT} note={null} />);
    const box = classesOf(screen.getByLabelText(`${who}, ${timeOf("en", AT)}, Moi!`));
    expect(box).toEqual(
      expect.arrayContaining([
        "rounded-[16px]",
        "border-2",
        "border-solid",
        "border-stroke",
        ...drawn,
      ]),
    );
    expect(box).not.toContain(otherTail);
    expect(classesOf(screen.getByText("Moi!"))).toContain(ink);
  },
);
