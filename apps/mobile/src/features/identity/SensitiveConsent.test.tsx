import { CONSENT_VERSIONS } from "@kuutti/i18n";
import { fireEvent, screen } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { noProblems } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { SensitiveConsent } from "./SensitiveConsent";

// The consent for sensitive answers (ADR-019 §4, #863): one card, wherever it is asked.

const AGREE = "I agree to Kuutti ry processing these sensitive answers";
const { openBrowserAsync: sheet } = jest.requireMock("expo-web-browser") as {
  openBrowserAsync: jest.Mock;
};
afterEach(() => {
  (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
});

describe("SensitiveConsent", () => {
  it("says what the consent covers, links the full text, and is one switch", async () => {
    const onChange = jest.fn();
    await renderWithTheme(
      <SensitiveConsent checked={false} disabled={false} onChange={onChange} />,
    );
    expect(screen.getByText("Sensitive answers")).toBeTruthy();
    // All three kinds of answer it is the consent for.
    expect(
      screen.getByText(/Whom you seek, the political parties you could vote for and your religion/),
    ).toBeTruthy();
    const agree = screen.getByRole("switch", { name: AGREE });
    expect(agree.props.accessibilityState?.checked).toBe(false);
    noProblems();
    await fireEvent.press(agree);
    expect(onChange.mock.calls).toEqual([[true]]);
    const version = CONSENT_VERSIONS.special_category;
    sheet.mockClear();
    await fireEvent.press(
      screen.getByRole("link", { name: `Read the full text on the website (version ${version})` }),
    );
    expect(String(sheet.mock.calls[0]?.[0])).toMatch(
      new RegExp(`/legal/privacy#special_category-${version}$`),
    );
  });

  it("is turned off by the same switch", async () => {
    const onChange = jest.fn();
    await renderWithTheme(<SensitiveConsent checked disabled={false} onChange={onChange} />);
    const agree = screen.getByRole("switch", { name: AGREE });
    expect(agree.props.accessibilityState?.checked).toBe(true);
    await fireEvent.press(agree);
    expect(onChange.mock.calls).toEqual([[false]]);
  });

  it("does not move while it is saved", async () => {
    const onChange = jest.fn();
    await renderWithTheme(<SensitiveConsent checked={false} disabled onChange={onChange} />);
    const agree = screen.getByRole("switch", { name: AGREE });
    expect(agree.props.accessibilityState?.disabled).toBe(true);
    await fireEvent.press(agree);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("asks for an update where the wording is newer than this build's, with no switch", async () => {
    await renderWithTheme(
      <SensitiveConsent checked={false} disabled={false} outdated onChange={jest.fn()} />,
    );
    expect(
      screen.getByText(
        "This text has a newer version than the one built into this app. Update the app to continue.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
    // What the words ask for is a press away (#911).
    expect(screen.getByRole("button", { name: "Update the app" })).toBeTruthy();
    noProblems();
  });

  it.each([
    ["en-US", null],
    ["sv-FI", null],
    // Only the Finnish text is a translation of the one that binds.
    ["fi-FI", "Tämä on käännös. Englanninkielinen teksti on sitova."],
  ])("on a %s phone says which text binds: %s", async (languageTag, line) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
    await renderWithTheme(
      <SensitiveConsent checked={false} disabled={false} onChange={jest.fn()} />,
    );
    if (line) expect(screen.getByText(line)).toBeTruthy();
    else {
      expect(screen.queryByText(/käännös|översättning|translation/)).toBeNull();
      expect(screen.getByRole("switch")).toBeTruthy();
    }
  });
});
