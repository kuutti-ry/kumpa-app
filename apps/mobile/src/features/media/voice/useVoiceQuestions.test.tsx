import { VOICE_QUESTION_KEYS, type VoiceQuestionKey } from "@kuutti/schema";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import * as SecureStore from "expo-secure-store";
import { useState } from "react";
import { AccessibilityInfo } from "react-native";
import { readPreference, writePreference } from "@/lib/preferences";
import { noProblems } from "@/test/a11y";
import { deferred } from "@/test/deferred";
import { renderWithTheme } from "@/test/render";
import { useVoiceQuestions } from "./useVoiceQuestions";
import { VoiceRecorder } from "./VoiceRecorder";

// The questions offered to be answered aloud (ADR-086 §1): six at a time, so
// that the recorder under them is in sight (the maintainer, 01/01/2027), and
// the button that brings six others. How a deck is gone through is
// question-deck.test.ts's.

const OTHERS = "Show other questions";
const questions = () =>
  screen
    .queryAllByRole("radio")
    .map((node) => String(node.props.accessibilityLabel ?? "").replace(/^✓ /, ""));
const chosen = () =>
  screen.queryAllByRole("radio", { checked: true }).map((node) => node.props.accessibilityLabel);
const pick = (name: string) => fireEvent.press(screen.getByRole("radio", { name }));
const press = (name = OTHERS) => fireEvent.press(screen.getByRole("button", { name }));

/** What this test says aloud, the phone's words for what no line carries. */
const queued = () =>
  jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockClear();

/** The page's part: it holds the question, and draws the button in its corner. */
function Page({ taken = [], start = null }: { taken?: string[]; start?: VoiceQuestionKey | null }) {
  const [question, setQuestion] = useState<VoiceQuestionKey | null>(start);
  const { offered, others } = useVoiceQuestions(question, taken);
  return (
    <>
      {others}
      <VoiceRecorder
        questions={offered}
        question={question}
        recording={null}
        onQuestion={setQuestion}
        onRecording={jest.fn()}
        onBusy={jest.fn()}
      />
    </>
  );
}

const DRAWN = [
  "My ideal Sunday",
  "A good first date is",
  "The last thing that made me laugh",
  "Ask me about",
  "A word in my dialect",
  "The song stuck in my head",
  "My worst joke",
];
const SIX = DRAWN.slice(0, 6);
const ALL = VOICE_QUESTION_KEYS.length;
/** The deck in the list's own order: the seven drawn, then the hundred less four. */
const straight = (at = 0) =>
  JSON.stringify({ order: VOICE_QUESTION_KEYS.map((_, place) => place), at });
const open = async (page = <Page />) => {
  const view = await renderWithTheme(page);
  await waitFor(() => expect(questions()).not.toEqual([]));
  return view;
};

beforeEach(() => writePreference("voiceDeck", straight()));
afterEach(() => jest.restoreAllMocks());

it("are the first six the designers draw, on a phone that opens them for the first time, and the seventh comes next", async () => {
  await writePreference("voiceDeck", null);
  await open();
  expect(questions()).toEqual(SIX);
  noProblems();
  await press();
  expect(questions()).toHaveLength(6);
  expect(questions()[0]).toBe("My worst joke");
});

it("wait for the phone to say which they are, and the button with them", async () => {
  const reading = deferred<string | null>();
  (SecureStore.getItemAsync as jest.Mock).mockImplementation((key: string) =>
    key === "kuutti.preference.voiceDeck" ? reading.promise : Promise.resolve(null),
  );
  try {
    await renderWithTheme(<Page />);
    expect(questions()).toEqual([]);
    const button = () => screen.getByRole("button", { name: OTHERS });
    expect(button().props.accessibilityState?.disabled).toBe(true);
    await act(async () => reading.resolve(straight()));
    expect(questions()).toEqual(SIX);
    expect(button().props.accessibilityState?.disabled).toBe(false);
  } finally {
    const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;
    (SecureStore.getItemAsync as jest.Mock).mockImplementation(
      async (key: string) => store.get(key) ?? null,
    );
  }
});

it("are six others at each press, said aloud, none twice until every one was shown, and then the first again", async () => {
  const said = queued();
  await open();
  const seen = new Set(questions());
  const pages = Math.ceil(ALL / 6);
  for (let page = 2; page <= pages; page += 1) {
    await press();
    // The last page has what is left.
    expect(questions()).toHaveLength(page < pages ? 6 : ALL - 6 * (pages - 1));
    for (const question of questions()) {
      expect(seen).not.toContain(question);
      seen.add(question);
    }
  }
  expect(seen.size).toBe(ALL);
  expect(said.mock.calls).toEqual(Array(pages - 1).fill(["Other questions", { queue: true }]));
  await press();
  expect(questions()).toEqual(SIX);
});

it("go on where this phone left them", async () => {
  const view = await open();
  await press();
  const second = questions();
  await view.unmount();
  await waitFor(async () =>
    expect(JSON.parse((await readPreference("voiceDeck")) ?? "{}").at).toBe(6),
  );
  await open();
  expect(questions()).toEqual(second);
});

it("leave out those answered in writing, with six offered all the same", async () => {
  await open(<Page taken={["sunday", "ask_me"]} />);
  expect(questions()).toHaveLength(6);
  expect(questions().slice(0, 5)).toEqual(
    DRAWN.filter((name) => name !== "My ideal Sunday" && name !== "Ask me about"),
  );
});

it("keep the one picked in sight, first among five others, until another is picked", async () => {
  await open();
  await pick("Ask me about");
  // In its own place while it is one of the six.
  expect(questions()).toEqual(SIX);
  await press();
  expect(questions()).toHaveLength(6);
  expect(questions()[0]).toBe("Ask me about");
  expect(chosen()).toEqual(["✓ Ask me about"]);
  await press();
  expect(questions()[0]).toBe("Ask me about");
  // Another in its place: the first goes, and the page is six of its own again.
  const another = questions()[1] as string;
  await pick(another);
  expect(questions()).toHaveLength(6);
  expect(questions()).not.toContain("Ask me about");
  expect(questions()[0]).toBe(another);
  expect(chosen()).toEqual([`✓ ${another}`]);
});

it("offer the one picked before the page opened, though it is not among the six", async () => {
  await open(<Page start="worst_joke" />);
  expect(questions()).toEqual(["My worst joke", ...SIX.slice(0, 5)]);
  expect(chosen()).toEqual(["✓ My worst joke"]);
});

it.each([
  ["fi-FI", "Näytä muita kysymyksiä", "Muita kysymyksiä"],
  ["sv-FI", "Visa andra frågor", "Andra frågor"],
])("are brought and said in the words of a %s reader", async (tag, name, words) => {
  (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
  const said = queued();
  try {
    await open();
    const before = questions();
    await press(name);
    expect(said).toHaveBeenLastCalledWith(words, { queue: true });
    expect(questions().filter((question) => before.includes(question))).toEqual([]);
  } finally {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
  }
});
