import { fireEvent, screen } from "@testing-library/react-native";
import { useState } from "react";
import { AccessibilityInfo } from "react-native";
import { noProblems } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { carriesContact, OwnWords } from "./OwnWords";

// A field of the person's own words (the maintainer, 28/12/2026): what the
// plain-text rule refuses is said under it while it is typed.

const REFUSED = /^Remove any e-mail addresses, links/;

function Field({ initial = "" }: { initial?: string }) {
  const [words, setWords] = useState(initial);
  return (
    <OwnWords
      accessibilityLabel="About you"
      accessibilityHint="Needed"
      className="rounded-[14px]"
      value={words}
      onChangeText={setWords}
    />
  );
}
const field = () => screen.getByLabelText("About you");
const type = (words: string) => fireEvent.changeText(field(), words);

describe("a field of the person's own words", () => {
  it.each(["", "I bake rye bread."])("says nothing of %j", async (words) => {
    await renderWithTheme(<Field initial={words} />);
    expect(screen.queryByText(REFUSED)).toBeNull();
    expect(field().props.accessibilityHint).toBe("Needed");
    expect(field().props.className).not.toMatch(/border-destructive/);
    noProblems();
  });

  it("says contact details as they are typed, aloud once, and stops once they are gone", async () => {
    const said = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockClear();
    await renderWithTheme(<Field />);
    await type("Write to me: aino@example");
    expect(screen.queryByText(REFUSED)).toBeNull();

    await type("Write to me: aino@example.org");
    const words = screen.getByText(REFUSED);
    // Read by Android and the web where it stands, said on an iPhone, and heard again with the field.
    expect(words.props.accessibilityLiveRegion).toBe("assertive");
    expect(said.mock.calls).toEqual([[words.props.children, { queue: true }]]);
    expect(field().props.accessibilityHint).toBe(words.props.children);
    expect(field().props.className).toMatch(/\bfocus:border-destructive\b/);
    expect(field().props.className).toMatch(/\brounded-\[14px\]/);
    // The next letters change nothing of it, and are not talked over.
    await type("Write to me: aino@example.org or");
    expect(screen.getAllByText(REFUSED)).toHaveLength(1);
    expect(said).toHaveBeenCalledTimes(1);
    noProblems();

    await type("Write to me");
    expect(screen.queryByText(REFUSED)).toBeNull();
    expect(field().props.accessibilityHint).toBe("Needed");
    expect(field().props.className).not.toMatch(/border-destructive/);
  });
});

// The maintainer, 01/01/2027: nobody's card is stretched by empty lines. Each
// way to write a break is packages/schema's plain-text.test.ts's.
describe("a line break in one's own words", () => {
  it.each([
    ["one pasted in", "I bake.\nI ski.", "I bake. I ski."],
    ["a blank line", "I bake.\r\n\r\nI ski.", "I bake. I ski."],
    ["the one a keyboard puts at the end", "I bake.\n", "I bake. "],
  ])("is a space at once: %s", async (_what, typed, kept) => {
    await renderWithTheme(<Field />);
    await type(typed);
    expect(field().props.value).toBe(kept);
  });

  it("leaves the spaces one types as they are", async () => {
    await renderWithTheme(<Field />);
    await type("I bake,  and ");
    expect(field().props.value).toBe("I bake,  and ");
  });

  it("is not what Return writes: it puts the keyboard away, in a field of several lines too", async () => {
    await renderWithTheme(<OwnWords accessibilityLabel="About you" multiline value="" />);
    expect(field().props).toMatchObject({
      multiline: true,
      submitBehavior: "blurAndSubmit",
      returnKeyType: "done",
    });
  });
});

describe("texts that carry a way to reach the person", () => {
  it.each<[boolean, (string | null | undefined)[]]>([
    [false, []],
    [false, [null, undefined, ""]],
    [false, ["I bake", "Chess"]],
    [true, [null, "I bake", "www.example.org"]],
    [true, ["040 123 4567", "Chess"]],
  ])("%s for %j", (carries, texts) => {
    expect(carriesContact(...texts)).toBe(carries);
  });
});
