import type { Gender, ProfileFields } from "@kuutti/schema";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { useState } from "react";
import { Text } from "@/components/ui/text";
import { RevealProvider } from "@/lib/reveal";
import { optionName } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { asksDetail, GenderEditor } from "./GenderEditor";

// The gender, and under Non-binary on the same page the words that say it in
// more detail (the maintainer, 01/01/2027): onboarding's, before and after the
// bank, and the profile's. What is saved of them is GenderScreen's test's.

const WORDS = "Would you like to describe your gender in more detail?";
const HOW = "Pick any that fit, or none.";
const LINE = "What an answer does.";

let fields: ProfileFields;
const reveal = jest.fn();

/** The draft as a screen holds it; `unread` where the words could not be read. */
function Editor({ stored, unread = false }: { stored: Gender | null; unread?: boolean }) {
  const [gender, setGender] = useState(stored);
  const [draft, setDraft] = useState<{ fields: ProfileFields }>({ fields: {} });
  fields = draft.fields;
  const words = {
    draft,
    update: (patch: object) => setDraft((previous) => ({ ...previous, ...patch })),
  };
  return (
    <RevealProvider value={reveal}>
      <GenderEditor chosen={gender} onChoose={setGender} words={unread ? null : words}>
        <Text>{LINE}</Text>
      </GenderEditor>
    </RevealProvider>
  );
}

const option = (name: string) => screen.getByRole(/^(radio|checkbox)$/, { name: optionName(name) });
const choose = (name: string) => fireEvent.press(option(name));
/** How many parts the page was asked to bring into sight since the last look, once the frame has gone by. */
const brought = async () => {
  await act(async () => {
    await new Promise((done) => requestAnimationFrame(done));
  });
  return reveal.mock.calls.splice(0).length;
};

beforeEach(() => reveal.mockReset());

describe("asksDetail", () => {
  it.each([
    ["non_binary", true],
    ["woman", false],
    ["man", false],
    [null, false],
  ] as const)("asks for more words after %s: %s", (gender, asked) => {
    expect(asksDetail(gender)).toBe(asked);
  });
});

describe("GenderEditor", () => {
  it("has the words come under Non-binary, brought into sight, and go with another gender", async () => {
    await renderWithTheme(<Editor stored={null} />);
    expect(screen.queryByText(WORDS)).toBeNull();
    await choose("Woman");
    expect(screen.queryByText(WORDS)).toBeNull();
    expect(await brought()).toBe(0);
    await choose("Non-binary");
    expect(screen.getByRole("heading", { name: WORDS })).toBeTruthy();
    expect(await brought()).toBe(1);
    await choose("Man");
    expect(screen.queryByText(WORDS)).toBeNull();
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
    expect(await brought()).toBe(0);
    await choose("Non-binary");
    expect(await brought()).toBe(1);
  });

  it("opens with them for somebody already non-binary, and moves no page", async () => {
    await renderWithTheme(<Editor stored="non_binary" />);
    expect(screen.getByText(WORDS)).toBeTruthy();
    expect(await brought()).toBe(0);
    await choose("Agender");
    await choose("Questioning");
    expect(fields).toEqual({ identityLabel: ["agender", "questioning"] });
    expect(await brought()).toBe(0);
  });

  it("says what an answer does between the genders and the words", async () => {
    await renderWithTheme(<Editor stored="non_binary" />);
    const texts = screen.getAllByText(/./).map((node) => String(node.props.children));
    expect(texts.slice(0, 6)).toEqual(["Woman", "Man", "Non-binary", LINE, WORDS, HOW]);
  });

  it("asks for no words where they could not be read, and brings nothing", async () => {
    await renderWithTheme(<Editor stored={null} unread />);
    await choose("Non-binary");
    expect(option("Non-binary").props.accessibilityState?.checked).toBe(true);
    expect(screen.queryByText(WORDS)).toBeNull();
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
    expect(await brought()).toBe(0);
  });

  it.each([
    [
      "fi-FI",
      "Muunsukupuolinen",
      "Haluatko kuvailla sukupuoltasi tarkemmin?",
      "Valitse sopivat tai ei mitään.",
    ],
    [
      "sv-FI",
      "Icke-binär",
      "Vill du beskriva din könsidentitet närmare?",
      "Välj det som passar, eller inget.",
    ],
  ])("asks in %s", async (tag, nonBinary, title, how) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    try {
      await renderWithTheme(<Editor stored={null} />);
      await choose(nonBinary);
      expect(screen.getByRole("heading", { name: title })).toBeTruthy();
      expect(screen.getByText(how)).toBeTruthy();
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
  });
});
