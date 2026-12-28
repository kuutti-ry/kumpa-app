import { render, renderHook, screen } from "@testing-library/react-native";
import { useFonts } from "expo-font";
import { Text } from "react-native";
import { FACES, useAppFonts } from "./fonts";

// The app's two typefaces (ADR-052 §4) load as it starts: nothing is drawn
// before them, and an app that cannot read them is drawn all the same.

const answers = jest.mocked(useFonts);

const Page = () => (useAppFonts() ? <Text>the first screen</Text> : null);

describe("The app's typefaces", () => {
  it("are the headings' one face and the four weights of everything else", async () => {
    await renderHook(() => useAppFonts());
    expect(answers).toHaveBeenCalledWith(FACES);
    expect(Object.keys(FACES)).toEqual([
      "BricolageGrotesque_700Bold",
      "DMSans_400Regular",
      "DMSans_500Medium",
      "DMSans_600SemiBold",
      "DMSans_700Bold",
    ]);
  });

  it.each([
    ["nothing while they load", [false, null], null],
    ["the app once they are in", [true, null], "the first screen"],
    [
      "the app in the phone's own font where they fail",
      [false, new Error("no file")],
      "the first screen",
    ],
  ] as const)("draw %s", async (_what, answer, shown) => {
    answers.mockReturnValueOnce([...answer]);
    await render(<Page />);
    if (shown) expect(screen.getByText(shown)).toBeTruthy();
    else expect(screen.toJSON()).toBeNull();
  });
});
