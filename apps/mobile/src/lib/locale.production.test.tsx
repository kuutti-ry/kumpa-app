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

  it("lets a person choose Stadi in Settings, with Finland's flag (#960)", async () => {
    const screen = await renderWithTheme(<LanguageChoices />);
    expect(screen.getByText("🇫🇮 Stadi")).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: "Stadi" }));
    expect(await screen.findByRole("radio", { name: "✓ Stadi", checked: true })).toBeTruthy();
    await waitFor(() => expect(store.get("kuutti.preference.locale")).toBe("fi-x-stadi"));
  });

  it("offers the real languages alone on the first screen (the maintainer, 01/01/2027)", async () => {
    const screen = await renderWithTheme(<LanguageChoices intro />);
    const names = screen
      .getAllByRole("radio")
      .map((radio) => String(radio.props.accessibilityLabel).replace("✓ ", ""));
    expect(names).toEqual(["English", "Suomi", "Svenska"]);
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
