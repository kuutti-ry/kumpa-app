import { CONSENT_VERSIONS } from "@kuutti/i18n";
import { fireEvent, screen } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { Linking, Platform } from "react-native";
import { apiBaseUrl } from "@/lib/api-url";
import { a11yProblems, type HostNode, pressables } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { LegalTextLink } from "./LegalTextLink";

// The line under a legal summary (#208, ADR-010 §4): the version this app
// carries, as a link to the full text at that version's anchor, through the
// API's page, which sends the browser on to the website. On an iPhone, as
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
  it.each([
    ["terms", "/legal/terms#terms-"],
    ["privacy", "/legal/privacy#privacy-"],
    ["special_category", "/legal/privacy#special_category-"],
  ] as const)(
    "opens the full text of %s at the anchor of the version it names",
    async (kind, page) => {
      const version = CONSENT_VERSIONS[kind];
      await renderWithTheme(<LegalTextLink kind={kind} />);
      const link = screen.getByRole("link", {
        name: `Read the full text on the website (version ${version})`,
      });
      expect(pressables(screen.toJSON() as HostNode).flatMap((n) => a11yProblems(n))).toEqual([]);
      await fireEvent.press(link);
      // In the sheet, which Done closes, and never in the phone's browser.
      expect(sheet.mock.calls).toEqual([
        [`${apiBaseUrl()}${page}${version}`, { dismissButtonStyle: "done" }],
      ]);
      expect(Linking.openURL).not.toHaveBeenCalled();
    },
  );

  it("opens the full text in a tab inside the app on Android, and never the phone's browser", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    const outside = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    sheet.mockResolvedValue({ type: "opened" });
    await renderWithTheme(<LegalTextLink kind="terms" />);
    await fireEvent.press(screen.getByRole("link"));
    expect(sheet.mock.calls).toEqual([
      [`${apiBaseUrl()}/legal/terms#terms-${CONSENT_VERSIONS.terms}`, { createTask: false }],
    ]);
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
    ["fi-FI", "Lue koko teksti verkkosivuilta (versio "],
    ["sv-FI", "Läs hela texten på webbplatsen (version "],
  ])("says where it leads in the phone's language, %s", async (languageTag, text) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
    await renderWithTheme(<LegalTextLink kind="privacy" />);
    expect(await screen.findByText(`${text}${CONSENT_VERSIONS.privacy})`)).toBeTruthy();
  });
});
