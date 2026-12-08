import { Linking, Platform } from "react-native";
import { deferred } from "@/test/deferred";
import { closeBrowser, openBrowser } from "./browser";

// The browser of signing in and registering (#796, ADR-080): on an iPhone
// Safari's sheet inside the app, everywhere else the phone's own browser, and
// never a WebView. jest-expo runs as an iPhone unless a test says otherwise.

const { openBrowserAsync: sheet, dismissBrowser: closeSheet } = jest.requireMock(
  "expo-web-browser",
) as { openBrowserAsync: jest.Mock; dismissBrowser: jest.Mock };

const PAGE = "https://api.example.test/auth/start?platform=ios&locale=fi&code_challenge=abc";
/** Lets everything already queued run, a refusal that nobody caught included. */
const settle = () => new Promise<void>((done) => setImmediate(done));

let outside: jest.SpyInstance;
beforeEach(() => {
  sheet.mockReset().mockResolvedValue({ type: "cancel" });
  closeSheet.mockReset().mockResolvedValue({ type: "dismiss" });
  // React Native's own jest setup makes this a mock already, one that
  // restoreAllMocks leaves alone: it is reset here, calls and answer.
  outside = jest.spyOn(Linking, "openURL").mockReset().mockResolvedValue(true);
});
afterEach(() => jest.restoreAllMocks());

describe("openBrowser", () => {
  it.each([
    ["Done, when the page is one to read", undefined, "done"],
    ["Done, when asked for", "done", "done"],
    ["Cancel, when leaving gives something up", "cancel", "cancel"],
  ] as const)(
    "opens Safari's sheet on an iPhone with %s, and never the phone's browser",
    async (_what, asked, shown) => {
      await (asked === undefined ? openBrowser(PAGE) : openBrowser(PAGE, asked));
      // The address whole, and the button's word alone: no collapsing bar, no
      // reader, no colours, so the sheet shows whose page it is.
      expect(sheet.mock.calls).toEqual([[PAGE, { dismissButtonStyle: shown }]]);
      expect(outside).not.toHaveBeenCalled();
    },
  );

  it("is done on an iPhone only once the sheet has closed", async () => {
    const closed = deferred<{ type: string }>();
    sheet.mockReturnValue(closed.promise);
    let done = false;
    const opening = openBrowser(PAGE).then(() => {
      done = true;
    });
    await settle();
    expect(done).toBe(false);
    closed.resolve({ type: "cancel" });
    await opening;
    expect(done).toBe(true);
  });

  it.each(["cancel", "dismiss"])("says nothing of how the sheet ended: %s", async (type) => {
    sheet.mockResolvedValue({ type });
    await expect(openBrowser(PAGE)).resolves.toBeUndefined();
  });

  it("fails when the module answers locked, another sheet still rising: this one never opened", async () => {
    sheet.mockResolvedValue({ type: "locked" });
    await expect(openBrowser(PAGE)).rejects.toThrow("Another sheet was still opening.");
    expect(outside).not.toHaveBeenCalled();
  });

  it("fails when the sheet cannot be opened, so the caller can say so", async () => {
    sheet.mockRejectedValue(new Error("no sheet"));
    await expect(openBrowser(PAGE)).rejects.toThrow("no sheet");
    expect(outside).not.toHaveBeenCalled();
  });

  it.each(["android", "web"] as const)(
    "opens the phone's own browser on %s, and no sheet",
    async (os) => {
      jest.replaceProperty(Platform, "OS", os);
      await expect(openBrowser(PAGE, "cancel")).resolves.toBeUndefined();
      expect(outside.mock.calls).toEqual([[PAGE]]);
      expect(sheet).not.toHaveBeenCalled();
    },
  );

  it("fails on Android when the phone's browser cannot be opened", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    outside.mockRejectedValue(new Error("no browser"));
    await expect(openBrowser(PAGE)).rejects.toThrow("no browser");
    expect(sheet).not.toHaveBeenCalled();
  });
});

describe("closeBrowser", () => {
  it("closes the sheet on an iPhone", async () => {
    await expect(closeBrowser()).resolves.toBeUndefined();
    expect(closeSheet).toHaveBeenCalledTimes(1);
    expect(closeSheet).toHaveBeenCalledWith();
  });

  it("never fails when no sheet is up, which the module refuses", async () => {
    closeSheet.mockRejectedValue(new Error("WebBrowserNotOpenException"));
    await expect(closeBrowser()).resolves.toBeUndefined();
  });

  it("never fails when the module throws outright", async () => {
    closeSheet.mockImplementation(() => {
      throw new Error("no native module");
    });
    await expect(closeBrowser()).resolves.toBeUndefined();
  });

  it.each(["android", "web"] as const)(
    "closes nothing on %s, where there is no sheet",
    async (os) => {
      jest.replaceProperty(Platform, "OS", os);
      await expect(closeBrowser()).resolves.toBeUndefined();
      expect(closeSheet).not.toHaveBeenCalled();
    },
  );
});
