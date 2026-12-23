import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { Platform } from "react-native";
import { apiBaseUrl, ownApiUrl, REVIEW_MARK, reviewApiUrl } from "./api-url";

// Where the app sends its requests (rules/mobile.md Auth and network): the
// build's EXPO_PUBLIC_API_URL first, then the Metro host in local dev, and a
// release build that names nothing, or plain http, refuses to start talking.
// A phone the reviewers' password turned to the test environment sends them
// to EXPO_PUBLIC_REVIEW_API_URL instead (#560, ADR-081).

const mockConstants: { expoConfig: { hostUri?: string } | null } = { expoConfig: null };
jest.mock("expo-constants", () => ({
  __esModule: true,
  get default() {
    return mockConstants;
  },
}));

const { __store: store, getItem } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
  getItem: jest.Mock;
};

const globals = globalThis as unknown as { __DEV__: boolean };
const original = {
  dev: globals.__DEV__,
  url: process.env.EXPO_PUBLIC_API_URL,
  review: process.env.EXPO_PUBLIC_REVIEW_API_URL,
};
const set = (name: string, value: string | undefined) => {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
};

function build({
  dev,
  url,
  review,
  hostUri,
}: {
  dev: boolean;
  url?: string;
  review?: string;
  hostUri?: string;
}) {
  globals.__DEV__ = dev;
  set("EXPO_PUBLIC_API_URL", url);
  set("EXPO_PUBLIC_REVIEW_API_URL", review);
  mockConstants.expoConfig = hostUri === undefined ? null : { hostUri };
}

afterEach(() => {
  globals.__DEV__ = original.dev;
  set("EXPO_PUBLIC_API_URL", original.url);
  set("EXPO_PUBLIC_REVIEW_API_URL", original.review);
  mockConstants.expoConfig = null;
  store.delete(REVIEW_MARK);
  jest.restoreAllMocks();
});

const OWN = "https://api.example.test";
const REVIEW = "https://api.staging.example.test";

/**
 * The module as a start of the app loads it: whether the phone is turned is
 * read once and then held for the life of the JavaScript, so each start is a
 * copy of its own.
 */
function started(): typeof import("./api-url") {
  let loaded: typeof import("./api-url") | undefined;
  jest.isolateModules(() => {
    loaded = require("./api-url") as typeof import("./api-url");
  });
  return loaded as typeof import("./api-url");
}

describe("apiBaseUrl", () => {
  it("is the build's own address on a phone that was never turned", () => {
    build({ dev: false, url: OWN, review: REVIEW });
    expect(apiBaseUrl()).toBe(OWN);
    expect(ownApiUrl()).toBe(OWN);
  });

  it("takes the build's address, without a trailing slash, over the Metro host", () => {
    build({ dev: true, url: "https://api.example.test/", hostUri: "192.168.1.20:8081" });
    expect(apiBaseUrl()).toBe("https://api.example.test");
  });

  it("lets a dev build talk plain http to the address it was given", () => {
    build({ dev: true, url: "http://10.0.2.2:3000" });
    expect(apiBaseUrl()).toBe("http://10.0.2.2:3000");
  });

  it("takes an https address in a release build", () => {
    build({ dev: false, url: "https://api.example.test" });
    expect(apiBaseUrl()).toBe("https://api.example.test");
  });

  it("refuses plain http in a release build: tokens travel in the header", () => {
    build({ dev: false, url: "http://api.example.test" });
    expect(() => apiBaseUrl()).toThrow("EXPO_PUBLIC_API_URL must be https in a release build");
  });

  it("derives the API on port 3000 of the Metro host in local dev", () => {
    build({ dev: true, hostUri: "192.168.1.20:8081" });
    expect(apiBaseUrl()).toBe("http://192.168.1.20:3000");
  });

  it("falls back to localhost in a dev build that knows no host", () => {
    build({ dev: true });
    expect(apiBaseUrl()).toBe("http://localhost:3000");
    build({ dev: true, hostUri: "" });
    expect(apiBaseUrl()).toBe("http://localhost:3000");
  });

  it("refuses a release build that names no address rather than talk to nothing", () => {
    build({ dev: false });
    expect(() => apiBaseUrl()).toThrow("EXPO_PUBLIC_API_URL is not set for this build");
  });
});

describe("reviewApiUrl", () => {
  it("is the test environment's address a release build names, without a trailing slash", () => {
    build({ dev: false, url: OWN, review: `${REVIEW}/` });
    expect(reviewApiUrl()).toBe(REVIEW);
  });

  it.each([
    ["names none", undefined],
    ["names an empty one", ""],
    ["names plain http, which no token may travel on", "http://api.staging.example.test"],
    ["names no address at all", "staging"],
  ])("is none in a release build that %s: no lock, and the app as it was", (_what, review) => {
    build({ dev: false, url: OWN, review });
    expect(reviewApiUrl()).toBeNull();
    // A slip in the build's settings costs the lock, never the app.
    expect(started().apiBaseUrl()).toBe(OWN);
  });

  it("is a development build's own API when it names none, so the path can be walked", () => {
    build({ dev: true, hostUri: "192.168.1.20:8081" });
    expect(reviewApiUrl()).toBe("http://192.168.1.20:3000");
    build({ dev: true, url: "http://10.0.2.2:3000" });
    expect(reviewApiUrl()).toBe("http://10.0.2.2:3000");
  });

  it("lets a development build name another, plain http included", () => {
    build({ dev: true, url: "http://10.0.2.2:3000", review: "http://10.0.2.2:3001/" });
    expect(reviewApiUrl()).toBe("http://10.0.2.2:3001");
  });
});

describe("inReview", () => {
  it("is false on a phone that holds no mark, and everything goes to the build's own API", () => {
    build({ dev: false, url: OWN, review: REVIEW });
    const app = started();
    expect(app.inReview()).toBe(false);
    expect(app.apiBaseUrl()).toBe(OWN);
  });

  it("is true on a marked phone whose build names a test environment, and everything goes there", () => {
    build({ dev: false, url: OWN, review: REVIEW });
    store.set(REVIEW_MARK, "1");
    const app = started();
    expect(app.inReview()).toBe(true);
    expect(app.apiBaseUrl()).toBe(REVIEW);
    // The build's own address is still its own: the lock's check goes there.
    expect(app.ownApiUrl()).toBe(OWN);
  });

  it.each([
    ["names none", undefined],
    ["names plain http", "http://api.staging.example.test"],
  ])("ignores the mark in a release build that %s", (_what, review) => {
    build({ dev: false, url: OWN, review });
    store.set(REVIEW_MARK, "1");
    const app = started();
    expect(app.inReview()).toBe(false);
    expect(app.apiBaseUrl()).toBe(OWN);
  });

  it("takes any value for the mark: it is there or it is not", () => {
    build({ dev: false, url: OWN, review: REVIEW });
    store.set(REVIEW_MARK, "");
    expect(started().inReview()).toBe(true);
  });

  it("reads the mark once: removing it turns nothing until the app starts again", () => {
    build({ dev: false, url: OWN, review: REVIEW });
    store.set(REVIEW_MARK, "1");
    getItem.mockClear();
    const app = started();
    expect(app.inReview()).toBe(true);
    store.delete(REVIEW_MARK);
    expect(app.inReview()).toBe(true);
    expect(app.apiBaseUrl()).toBe(REVIEW);
    expect(getItem.mock.calls.filter(([key]) => key === REVIEW_MARK)).toHaveLength(1);
    // The next start reads it again.
    expect(started().inReview()).toBe(false);
  });

  it("reads the mark once: writing it turns nothing until the app starts again", () => {
    build({ dev: false, url: OWN, review: REVIEW });
    const app = started();
    expect(app.inReview()).toBe(false);
    store.set(REVIEW_MARK, "1");
    expect(app.inReview()).toBe(false);
    expect(app.apiBaseUrl()).toBe(OWN);
    expect(started().apiBaseUrl()).toBe(REVIEW);
  });

  it("takes a mark that cannot be read for none: the build's own API", () => {
    build({ dev: false, url: OWN, review: REVIEW });
    store.set(REVIEW_MARK, "1");
    getItem.mockImplementationOnce(() => {
      throw new Error("the keychain is locked");
    });
    const app = started();
    expect(app.inReview()).toBe(false);
    expect(app.apiBaseUrl()).toBe(OWN);
  });

  it("asks the phone for nothing in a build that names no test environment", () => {
    build({ dev: false, url: OWN });
    getItem.mockClear();
    expect(started().inReview()).toBe(false);
    expect(getItem).not.toHaveBeenCalled();
  });

  describe("on the web preview, which keeps the mark in localStorage", () => {
    const storage = new Map<string, string>();
    const globalsWithStorage = globalThis as unknown as { localStorage?: unknown };
    beforeEach(() => {
      jest.replaceProperty(Platform, "OS", "web");
      storage.clear();
      globalsWithStorage.localStorage = {
        getItem: (key: string) => storage.get(key) ?? null,
      };
    });
    afterEach(() => {
      delete globalsWithStorage.localStorage;
    });

    it("is true with the mark there, and false without", () => {
      build({ dev: true, url: "http://localhost:3000", review: "http://localhost:3001" });
      getItem.mockClear();
      expect(started().inReview()).toBe(false);
      storage.set(REVIEW_MARK, "1");
      const app = started();
      expect(app.inReview()).toBe(true);
      expect(app.apiBaseUrl()).toBe("http://localhost:3001");
      // The phone's keychain is no part of it.
      expect(getItem.mock.calls.filter(([key]) => key === REVIEW_MARK)).toHaveLength(0);
    });

    it("is false in a browser that keeps nothing", () => {
      build({ dev: true, url: "http://localhost:3000", review: "http://localhost:3001" });
      delete globalsWithStorage.localStorage;
      expect(started().inReview()).toBe(false);
    });

    it("is false in a browser whose storage refuses to be read", () => {
      build({ dev: true, url: "http://localhost:3000", review: "http://localhost:3001" });
      globalsWithStorage.localStorage = {
        getItem: () => {
          throw new Error("SecurityError");
        },
      };
      expect(started().inReview()).toBe(false);
    });
  });
});

describe("the app's code", () => {
  // A request built from the build's own address would go on reaching Kumpa
  // itself from a phone turned to the test environment (#560, ADR-081 §4):
  // every address is asked of `apiBaseUrl`, and nothing else reads the two
  // variables or the build's own address.
  it("asks this module alone for an address", () => {
    const root = join(__dirname, "..", "..");
    const files = ["src", "app"].flatMap((top) =>
      readdirSync(join(root, top), { recursive: true, encoding: "utf8" })
        .filter(
          (file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && !file.includes("test/"),
        )
        .map((file) => join(root, top, file)),
    );
    expect(files.length).toBeGreaterThan(100);
    const readers = files
      .filter((file) => relative(root, file) !== join("src", "lib", "api-url.ts"))
      .flatMap((file) =>
        readFileSync(file, "utf8")
          .split("\n")
          .flatMap((line, index) =>
            /EXPO_PUBLIC_(REVIEW_)?API_URL|\bownApiUrl\b/.test(line)
              ? [`${relative(root, file)}:${index + 1}`]
              : [],
          ),
      );
    expect(readers).toEqual([]);
  });
});
