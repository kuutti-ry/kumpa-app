import { fireEvent, screen } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { AccessibilityInfo } from "react-native";
import { noProblems } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { OtherQuestions } from "./OtherQuestions";

// The button that brings other questions, the same over those answered in
// writing and the one answered aloud (the maintainer, 01/01/2027): a picture,
// so what it does is its label, and what it did is said.

/** What came of the presses, in its order: others brought, and words said aloud. */
let came: string[] = [];
const bring = () => void came.push("brought");

beforeEach(() => {
  came = [];
  jest
    .spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions")
    .mockImplementation((words) => void came.push(words));
});
afterEach(() => {
  jest.restoreAllMocks();
  (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
});

describe("the button for other questions", () => {
  it.each([
    ["en-US", "Show other questions", "Other questions"],
    ["fi-FI", "Näytä muita kysymyksiä", "Muita kysymyksiä"],
    ["sv-FI", "Visa andra frågor", "Andra frågor"],
  ])(
    "says in %s what it does, and at each press that others are there",
    async (tag, name, said) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      await renderWithTheme(<OtherQuestions disabled={false} onOthers={bring} />);
      noProblems();
      await fireEvent.press(screen.getByRole("button", { name }));
      expect(came).toEqual(["brought", said]);
      await fireEvent.press(screen.getByRole("button", { name }));
      expect(came).toEqual(["brought", said, "brought", said]);
    },
  );

  it("brings and says nothing while the questions are still being read", async () => {
    await renderWithTheme(<OtherQuestions disabled onOthers={bring} />);
    const button = screen.getByRole("button", { name: "Show other questions" });
    expect(button).toBeDisabled();
    await fireEvent.press(button);
    expect(came).toEqual([]);
  });
});
