import * as WebBrowser from "expo-web-browser";
import { Linking, Platform } from "react-native";

/**
 * The browser for the web pages of signing in and registering: the bank
 * login's start and the full legal texts (#796, ADR-080).
 *
 * On an iPhone it is Safari's own sheet inside the app, SFSafariViewController
 * (expo-web-browser's `openBrowserAsync`), so a person signs in and registers
 * without leaving Kumpa. The sheet shows the page's address, and its menu the
 * connection's details: the person can see whose page takes their bank
 * credentials. It is no WebView (RFC 8252 §8.12): the page runs in Safari's
 * process, where the app reads neither what is typed nor a cookie, and the
 * sheet's cookies are a jar of its own, apart from Safari's. Everywhere else
 * it is the phone's own browser, as it always was.
 *
 * Resolves once the phone's browser has the page or, on an iPhone, once the
 * sheet has closed: by the person, or by `closeBrowser`. Fails when the page
 * could not be opened, so that the caller can say so or let it be.
 */
export async function openBrowser(
  url: string,
  closeButton: "cancel" | "done" = "done",
): Promise<void> {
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
 * app as a link: Safari's sheet never closes by itself. It never fails: with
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
