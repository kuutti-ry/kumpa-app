import { reloadAppAsync } from "expo";
import { Platform } from "react-native";
import { REVIEW_MARK } from "./api-url";
import { leaveReview, turnToReview } from "./review";

// Turning a phone to the test environment and back (#560, ADR-081): the mark
// and a restart of the JavaScript, always together and in that order, since
// everything that asks for the API's address took it as it loaded.

jest.mock("expo", () => ({ reloadAppAsync: jest.fn() }));
const restart = reloadAppAsync as jest.Mock;

const secureStore = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
  setItemAsync: jest.Mock;
  deleteItemAsync: jest.Mock;
};
const store = secureStore.__store;

/** What happened, in order: the phone's store and the restart. */
let order: string[];
beforeEach(() => {
  order = [];
  store.delete(REVIEW_MARK);
  restart.mockReset().mockImplementation(async () => void order.push("restart"));
  secureStore.setItemAsync.mockClear();
  secureStore.deleteItemAsync.mockClear();
});
afterEach(() => jest.restoreAllMocks());

describe("turnToReview", () => {
  it("marks the phone, for this device alone, and then restarts", async () => {
    restart.mockImplementation(async () => {
      // The mark is there by the time the app starts again.
      order.push(store.has(REVIEW_MARK) ? "restart with the mark" : "restart without");
    });
    await expect(turnToReview()).resolves.toBe(true);
    expect(order).toEqual(["restart with the mark"]);
    // Never in a backup or a transfer: another phone would start turned, with
    // nobody having typed anything on it.
    expect(secureStore.setItemAsync.mock.calls).toEqual([
      [REVIEW_MARK, "1", { keychainAccessible: "AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY" }],
    ]);
    expect(restart.mock.calls).toEqual([["review"]]);
  });

  it("holds nothing of the password: the mark is one character, whatever was typed", async () => {
    await turnToReview();
    expect(store.get(REVIEW_MARK)).toBe("1");
    expect(turnToReview).toHaveLength(0);
  });

  it("answers false when the phone would not restart: the mark is kept for the next start", async () => {
    restart.mockRejectedValue(new Error("no bridge"));
    await expect(turnToReview()).resolves.toBe(false);
    expect(store.get(REVIEW_MARK)).toBe("1");
  });

  it("fails, and restarts nothing, when the mark cannot be written", async () => {
    secureStore.setItemAsync.mockRejectedValueOnce(new Error("the keychain is locked"));
    await expect(turnToReview()).rejects.toThrow("the keychain is locked");
    expect(restart).not.toHaveBeenCalled();
    expect(store.has(REVIEW_MARK)).toBe(false);
  });
});

describe("leaveReview", () => {
  it("removes the mark and then restarts", async () => {
    store.set(REVIEW_MARK, "1");
    restart.mockImplementation(async () => {
      order.push(store.has(REVIEW_MARK) ? "restart with the mark" : "restart without");
    });
    await expect(leaveReview()).resolves.toBe(true);
    expect(order).toEqual(["restart without"]);
    expect(secureStore.deleteItemAsync.mock.calls).toEqual([[REVIEW_MARK]]);
    expect(restart.mock.calls).toEqual([["review"]]);
  });

  it("is the same on a phone that holds no mark", async () => {
    await expect(leaveReview()).resolves.toBe(true);
    expect(store.has(REVIEW_MARK)).toBe(false);
  });

  it("answers false when the phone would not restart: the mark is gone for the next start", async () => {
    store.set(REVIEW_MARK, "1");
    restart.mockRejectedValue(new Error("no bridge"));
    await expect(leaveReview()).resolves.toBe(false);
    expect(store.has(REVIEW_MARK)).toBe(false);
  });

  it("fails, and restarts nothing, when the mark cannot be removed", async () => {
    store.set(REVIEW_MARK, "1");
    secureStore.deleteItemAsync.mockRejectedValueOnce(new Error("the keychain is locked"));
    await expect(leaveReview()).rejects.toThrow("the keychain is locked");
    expect(restart).not.toHaveBeenCalled();
    expect(store.get(REVIEW_MARK)).toBe("1");
  });
});

describe("on the web preview", () => {
  const storage = new Map<string, string>();
  const globals = globalThis as unknown as { localStorage?: unknown };
  beforeEach(() => {
    jest.replaceProperty(Platform, "OS", "web");
    storage.clear();
    globals.localStorage = {
      setItem: (key: string, value: string) => void storage.set(key, value),
      removeItem: (key: string) => void storage.delete(key),
    };
  });
  afterEach(() => {
    delete globals.localStorage;
  });

  it("keeps the mark in localStorage, and restarts the same way", async () => {
    await expect(turnToReview()).resolves.toBe(true);
    expect(storage.get(REVIEW_MARK)).toBe("1");
    await expect(leaveReview()).resolves.toBe(true);
    expect(storage.has(REVIEW_MARK)).toBe(false);
    expect(restart).toHaveBeenCalledTimes(2);
    // The phone's keychain is no part of it.
    expect(secureStore.setItemAsync).not.toHaveBeenCalled();
    expect(secureStore.deleteItemAsync).not.toHaveBeenCalled();
  });

  it("restarts all the same in a browser that keeps nothing", async () => {
    delete globals.localStorage;
    await expect(turnToReview()).resolves.toBe(true);
    await expect(leaveReview()).resolves.toBe(true);
  });
});
