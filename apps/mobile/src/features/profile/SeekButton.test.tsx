import { act, fireEvent, screen } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { noProblems } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { SeekButton } from "./SeekButton";

// The way to What you seek from home and People (the maintainer, 01/01/2027):
// two sliders that say nothing by themselves, so the button is named for the
// screen it opens.

const { __router: router } = jest.requireMock("expo-router") as { __router: { push: jest.Mock } };

beforeEach(() => router.push.mockReset());
afterEach(() => (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]));

describe("the way to What you seek", () => {
  it.each([
    ["en-US", "What you seek"],
    ["fi-FI", "Mitä etsit"],
    ["sv-FI", "Vad du söker"],
  ])("is one button, named for the screen it opens in %s", async (languageTag, name) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
    await renderWithTheme(<SeekButton />);
    const button = screen.getByRole("button", { name });
    expect(screen.queryByText(name)).toBeNull();
    noProblems();
    await act(async () => {
      fireEvent.press(button);
    });
    expect(router.push.mock.calls).toEqual([["/profile/seek"]]);
  });
});
