import { act, renderHook, waitFor } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import type * as React from "react";
import { AccessibilityInfo } from "react-native";
import { LocaleProvider } from "./locale";
import { PhotoDescriptionsProvider, usePhotoDescriptionSettings } from "./photo-descriptions";
import { usePlainButtons } from "./plain-buttons";

// Whether a number is asked with a minus and a plus rather than on a slider
// (#861): where the photo descriptions are shown, or a screen reader runs.

const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;
const KEY = "kuutti.preference.photoDescriptions";
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <LocaleProvider>
    <PhotoDescriptionsProvider>{children}</PhotoDescriptionsProvider>
  </LocaleProvider>
);
const enabled = AccessibilityInfo.isScreenReaderEnabled as jest.Mock;
const listen = AccessibilityInfo.addEventListener as jest.Mock;
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 10)));

/** What the hook listens with, and the subscription it was given. */
let changed: ((on: boolean) => void) | undefined;
let remove: jest.Mock;

beforeEach(() => {
  store.clear();
  changed = undefined;
  remove = jest.fn();
  enabled.mockReset().mockResolvedValue(false);
  listen.mockReset().mockImplementation((_event: string, handler: (on: boolean) => void) => {
    changed = handler;
    return { remove };
  });
});
afterAll(() => {
  enabled.mockResolvedValue(false);
  listen.mockImplementation(() => ({ remove: jest.fn() }));
});

const read = async () => {
  const view = await renderHook(() => usePlainButtons(), { wrapper });
  await settle();
  return view;
};

describe("usePlainButtons", () => {
  it.each([
    ["neither", undefined, false, false],
    ["the descriptions shown alone", { shown: true }, false, true],
    ["a screen reader alone", { shown: false }, true, true],
    ["both", { shown: true }, true, true],
    ["the descriptions' parts told but not shown", { people: true, face: true }, false, false],
  ])("with %s", async (_what, stored, reader, plain) => {
    if (stored) store.set(KEY, JSON.stringify(stored));
    enabled.mockResolvedValue(reader);
    const { result } = await read();
    expect(result.current).toBe(plain);
  });

  it("follows a screen reader turned on and off while the screen is open", async () => {
    const { result } = await read();
    expect(listen).toHaveBeenCalledWith("screenReaderChanged", expect.any(Function));
    await act(async () => changed?.(true));
    expect(result.current).toBe(true);
    await act(async () => changed?.(false));
    expect(result.current).toBe(false);
  });

  it("follows the setting as it is changed", async () => {
    const { result } = await renderHook(
      () => ({ plain: usePlainButtons(), set: usePhotoDescriptionSettings().set }),
      { wrapper },
    );
    await settle();
    expect(result.current.plain).toBe(false);
    await act(async () => result.current.set({ shown: true }));
    expect(result.current.plain).toBe(true);
    await act(async () => result.current.set({ shown: false }));
    await waitFor(() => expect(result.current.plain).toBe(false));
  });

  it("stops listening when its screen goes", async () => {
    const { unmount } = await read();
    expect(remove).not.toHaveBeenCalled();
    await unmount();
    expect(remove).toHaveBeenCalledTimes(1);
  });
});
