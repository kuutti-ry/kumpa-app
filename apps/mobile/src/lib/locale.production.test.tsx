import { fireEvent, render, waitFor } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import { Text } from "react-native";

// A production build (#55, TD-17): the update channel says so, and the phone
// asks for Swedish first.
jest.mock("expo-updates", () => ({ channel: "production" }));
jest.mock("expo-localization", () => ({
  useLocales: jest.fn(() => [{ languageTag: "sv-FI" }, { languageTag: "fi-FI" }]),
}));

import { LanguageChoices } from "@/components/LanguageChoices";
import { renderWithTheme } from "@/test/render";
import { LocaleProvider, OFFERED_LOCALES, useLocaleSettings } from "./locale";

const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;

beforeEach(() => store.clear());

function Device() {
  return <Text testID="device">{useLocaleSettings().deviceLocale}</Text>;
}

describe("a production build", () => {
  it("offers every language, Stadi too, and no test language", () => {
    expect(OFFERED_LOCALES).toEqual(["en", "fi", "sv", "fi-x-stadi"]);
  });

  it.each([
    ["Settings, with Finland's flag", false, "🇫🇮 Stadi"],
    ["the first screen", true, "Stadi"],
  ])("lets a person choose Stadi in %s (#960)", async (_where, intro, drawn) => {
    const screen = await renderWithTheme(<LanguageChoices intro={intro} />);
    expect(screen.getByText(drawn)).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: "Stadi" }));
    expect(await screen.findByRole("radio", { name: "✓ Stadi", checked: true })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Suomi" })).toBeTruthy();
    await waitFor(() => expect(store.get("kuutti.preference.locale")).toBe("fi-x-stadi"));
  });

  it("uses Swedish when the phone prefers it", async () => {
    const screen = await render(
      <LocaleProvider>
        <Device />
      </LocaleProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("device").props.children).toBe("sv"));
  });
});
