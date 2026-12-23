import * as WebBrowser from "expo-web-browser";
import { Linking, Platform } from "react-native";

/**
 * The browser for the web pages of signing in and registering: the bank
 * login's start and the full legal texts (#796, ADR-080).
 *
 * It opens inside the app, so a person signs in and registers without leaving
 * Kumpa (expo-web-browser's `openBrowserAsync`): on an iPhone Safari's own
 * sheet, SFSafariViewController, and on Android a Custom Tab of the phone's
 * browser. Both show the page's address and the connection's details: the
 * person can see whose page takes their bank credentials. Neither is a
 * WebView (RFC 8252 §8.12): the page runs in the browser's process, where the
 * app reads neither what is typed nor a cookie. The iPhone's sheet has a
 * cookie jar of its own, apart from Safari's; Android's tab shares the
 * browser's. The web preview opens the page as a browser opens any.
 *
 * Android's tab is opened in the app's own task (`createTask: false`). The
 * app's one activity is single-task, so the bank's return, a link to that
 * activity, takes the tab away by itself and nothing has to close it; in a
 * task of its own, the module's default, the tab would stay behind the app.
 * A phone with no browser that draws Custom Tabs gets the phone's own browser,
 * as every Android phone did before.
 *
 * Resolves once the page is up on Android, and on an iPhone once the sheet
 * has closed: by the person, or by `closeBrowser`. Fails when the page could
 * not be opened, so that the caller can say so or let it be.
 */
export async function openBrowser(
  url: string,
  closeButton: "cancel" | "done" = "done",
): Promise<void> {
  if (Platform.OS === "android") {
    try {
      await WebBrowser.openBrowserAsync(url, { createTask: false });
    } catch {
      await Linking.openURL(url);
    }
    return;
  }
  if (Platform.OS !== "ios") {
    await Linking.openURL(url);
    return;
  }
  // Nothing else is set: the address bar stays whole, with no collapsing and
  // no reader, since showing whose page this is is what the sheet is for.
  const { type } = await WebBrowser.openBrowserAsync(url, { dismissButtonStyle: closeButton });
  // The module's answer, at once, while another sheet is still rising: this
  // one never opened, which is a failure like any other and no closed sheet.
  if (type === WebBrowser.WebBrowserResultType.LOCKED) {
    throw new Error("Another sheet was still opening.");
  }
}

/**
 * Closes the iPhone's sheet once what it was opened for has come back to the
 * app as a link: Safari's sheet never closes by itself. Android's tab does
 * (above), and its module has nothing to close one with. It never fails: with
 * no sheet up, which is the usual case, the module refuses, and there is
 * nothing to do about that, least of all to stop the sign-in that has just
 * come back.
 */
export async function closeBrowser(): Promise<void> {
  if (Platform.OS !== "ios") return;
  try {
    await WebBrowser.dismissBrowser();
  } catch {
    // No sheet was up.
  }
}
