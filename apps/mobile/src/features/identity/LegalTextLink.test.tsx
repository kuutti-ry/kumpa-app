import { CONSENT_VERSIONS } from "@kuutti/i18n";
import { fireEvent, screen } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { Linking, Platform } from "react-native";
import { apiBaseUrl } from "@/lib/api-url";
import { a11yProblems, type HostNode, pressables } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { LegalTextLink } from "./LegalTextLink";

// A legal text as a link (#208, #911, ADR-010 §4, §26): the newest terms and
// privacy notice, and the sensitive answers' consent at the anchor of the
// version this app carries, through the API's page, which sends the browser on
// to the website. On an iPhone, as
// these tests run unless one says Android, the browser is Safari's sheet
// inside the app, since the texts are read while registering (ADR-080).

const { openBrowserAsync: sheet } = jest.requireMock("expo-web-browser") as {
  openBrowserAsync: jest.Mock;
};

beforeEach(() => {
  sheet.mockReset().mockResolvedValue({ type: "cancel" });
  jest.spyOn(Linking, "openURL").mockClear();
});
afterEach(() => {
  jest.restoreAllMocks();
  (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
});

describe("LegalTextLink", () => {
  const SENSITIVE = CONSENT_VERSIONS.special_category;
  it.each([
    ["terms", "Read the Terms of Use", "/legal/terms#en"],
    ["privacy", "Read the Privacy Notice", "/legal/privacy#en"],
    [
      "special_category",
      `Read the full text on the website (version ${SENSITIVE})`,
      `/legal/privacy#special_category-${SENSITIVE}`,
    ],
  ] as const)("opens the text of %s: %s", async (kind, name, path) => {
    await renderWithTheme(<LegalTextLink kind={kind} />);
    const link = screen.getByRole("link", { name });
    expect(pressables(screen.toJSON() as HostNode).flatMap((n) => a11yProblems(n))).toEqual([]);
    await fireEvent.press(link);
    // In the sheet, which Done closes, and never in the phone's browser.
    expect(sheet.mock.calls).toEqual([[`${apiBaseUrl()}${path}`, { dismissButtonStyle: "done" }]]);
    expect(Linking.openURL).not.toHaveBeenCalled();
  });

  it("opens the full text in a tab inside the app on Android, and never the phone's browser", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    const outside = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    sheet.mockResolvedValue({ type: "opened" });
    await renderWithTheme(<LegalTextLink kind="terms" />);
    await fireEvent.press(screen.getByRole("link"));
    expect(sheet.mock.calls).toEqual([[`${apiBaseUrl()}/legal/terms#en`, { createTask: false }]]);
    expect(outside).not.toHaveBeenCalled();
  });

  it.each([
    [
      "an iPhone's sheet cannot be opened",
      "ios",
      () => sheet.mockRejectedValue(new Error("no sheet")),
    ],
    [
      "an iPhone's sheet never opened behind another",
      "ios",
      () => sheet.mockResolvedValue({ type: "locked" }),
    ],
    [
      "neither Android's tab nor the phone's browser can be opened",
      "android",
      () => {
        sheet.mockRejectedValue(new Error("no tab"));
        jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("no browser"));
      },
    ],
  ] as const)("says nothing when %s, and leaves no failure behind", async (_what, os, fail) => {
    jest.replaceProperty(Platform, "OS", os);
    fail();
    await renderWithTheme(<LegalTextLink kind="terms" />);
    const before = JSON.stringify(screen.toJSON());
    await fireEvent.press(screen.getByRole("link"));
    // A failure that nobody caught is heard once what is queued has run, and
    // ends the test it happens in.
    await new Promise<void>((done) => setImmediate(done));
    expect(JSON.stringify(screen.toJSON())).toEqual(before);
  });

  it.each([
    ["fi-FI", "terms", "Lue käyttöehdot", "/legal/terms#fi"],
    ["fi-FI", "privacy", "Lue tietosuojaseloste", "/legal/privacy#fi"],
    ["sv-FI", "privacy", "Läs dataskyddsmeddelandet", "/legal/privacy#sv"],
    ["de-DE", "privacy", "Read the Privacy Notice", "/legal/privacy#en"],
    [
      "fi-FI",
      "special_category",
      `Lue koko teksti verkkosivuilta (versio ${SENSITIVE})`,
      `/legal/privacy#special_category-${SENSITIVE}`,
    ],
    [
      "sv-FI",
      "special_category",
      `Läs hela texten på webbplatsen (version ${SENSITIVE})`,
      `/legal/privacy#special_category-${SENSITIVE}`,
    ],
  ] as const)(
    "says where it leads in the phone's language, and opens the text in it: %s, %s",
    async (languageTag, kind, text, path) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
      await renderWithTheme(<LegalTextLink kind={kind} />);
      await fireEvent.press(await screen.findByText(text));
      expect(sheet.mock.calls.map(([url]) => url)).toEqual([`${apiBaseUrl()}${path}`]);
    },
  );
});
