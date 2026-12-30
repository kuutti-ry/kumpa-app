import { I18nProvider } from "@kuutti/i18n/react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../../i18n.ts";
import { NotifyMe } from "./NotifyMe.tsx";

// The button that lets the browser ask (#929): drawn while nobody has
// answered, its answer said where it stood, and nothing in a browser whose
// tabs show no notification.

const ON = "Notifications are on in this browser.";
const BLOCKED = "Notifications are blocked in this browser's settings.";

function show(permission: NotificationPermission, answer: NotificationPermission = permission) {
  const requestPermission = vi.fn(async () => answer);
  vi.stubGlobal("Notification", { permission, requestPermission });
  const view = render(
    <I18nProvider i18n={i18n}>
      <NotifyMe />
    </I18nProvider>,
  );
  return { ...view, requestPermission };
}
const button = () => screen.queryByRole("button", { name: "Notify me in this browser" });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Notify me in this browser", () => {
  it("lets the browser ask only when it is pressed", () => {
    const { requestPermission } = show("default");
    expect(button()).toBeEnabled();
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it.each([
    ["granted", ON],
    ["denied", BLOCKED],
  ] as const)(
    "answered %s, says so where the button was, with the focus on it",
    async (answer, words) => {
      const { requestPermission } = show("default", answer);
      await act(async () => fireEvent.click(button() as HTMLElement));
      expect(requestPermission).toHaveBeenCalledTimes(1);
      expect(button()).toBeNull();
      expect(screen.getByText(words)).toHaveFocus();
    },
  );

  it("stays when the question was closed without an answer", async () => {
    show("default");
    await act(async () => fireEvent.click(button() as HTMLElement));
    expect(button()).toBeInTheDocument();
    expect(screen.queryByText(BLOCKED)).toBeNull();
  });

  it("allowed before, draws nothing", () => {
    expect(show("granted").container).toBeEmptyDOMElement();
  });

  it("blocked before, says where to change it, asks no more and takes no focus", () => {
    show("denied");
    expect(button()).toBeNull();
    expect(screen.getByText(BLOCKED)).not.toHaveFocus();
  });

  it("draws nothing in a browser without notifications", () => {
    Reflect.deleteProperty(window, "Notification");
    const { container } = render(
      <I18nProvider i18n={i18n}>
        <NotifyMe />
      </I18nProvider>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("draws nothing on Android, whose browsers show none for a page alone", () => {
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/143.0 Mobile Safari/537.36",
    );
    expect(show("default").container).toBeEmptyDOMElement();
  });
});
