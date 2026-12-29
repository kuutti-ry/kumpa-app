// A test's presses follow each other in milliseconds, which `single` takes for double taps: its own test has the real one.
jest.mock("@/lib/double-tap", () => ({ single: (go) => () => go() }));

// Reanimated 4 and its worklets runtime are native; in jest they run as the
// mocks the two packages ship (#12).
jest.mock("react-native-worklets", () => require("react-native-worklets/lib/module/mock"));
require("react-native-reanimated").setUpTests();

// The device's languages and the preference store are native; tests set them
// through these mocks (src/features/smoke/language.test.tsx) and start from an English phone
// with nothing stored.
jest.mock("expo-localization", () => ({
  useLocales: jest.fn(() => [{ languageTag: "en-US" }]),
}));
jest.mock("expo-secure-store", () => {
  const store = new Map();
  return {
    __store: store,
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: "WHEN_UNLOCKED_THIS_DEVICE_ONLY",
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: "AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY",
    getItemAsync: jest.fn(async (key) => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key, value) => void store.set(key, value)),
    deleteItemAsync: jest.fn(async (key) => void store.delete(key)),
    // The read that does not wait, for what a module asks as it loads: whether
    // the phone was turned to the test environment (lib/api-url.ts, ADR-081).
    getItem: jest.fn((key) => store.get(key) ?? null),
  };
});
// The system's random bytes, the clipboard and Play's install referrer are
// native (#184): node's generator, a clipboard that takes what it is given,
// and an install that came with no code, as Play says of one nobody referred,
// unless a test says otherwise through these mocks.
jest.mock("expo-crypto", () => ({
  getRandomValues: jest.fn((array) => require("node:crypto").webcrypto.getRandomValues(array)),
}));
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock("expo-application", () => ({
  getInstallReferrerAsync: jest.fn(async () => "utm_source=google-play&utm_medium=organic"),
}));
// Safari's sheet inside the app, an iPhone's browser for the bank login and
// the legal texts (#796, ADR-080), is native: one the person closes at once,
// and one closed from the app, unless a test says otherwise through these mocks.
jest.mock("expo-web-browser", () => ({
  openBrowserAsync: jest.fn(async () => ({ type: "cancel" })),
  dismissBrowser: jest.fn(async () => ({ type: "dismiss" })),
  // The module's own words for how a sheet ended, or that it never opened.
  WebBrowserResultType: {
    CANCEL: "cancel",
    DISMISS: "dismiss",
    OPENED: "opened",
    LOCKED: "locked",
  },
}));
// The phone's face and fingerprint (#418) are native: a phone with neither
// enrolled, unless a test says otherwise through these mocks.
jest.mock("expo-local-authentication", () => ({
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2, IRIS: 3 },
  hasHardwareAsync: jest.fn(async () => true),
  isEnrolledAsync: jest.fn(async () => false),
  supportedAuthenticationTypesAsync: jest.fn(async () => []),
  authenticateAsync: jest.fn(async () => ({ success: false, error: "not_available" })),
}));

// The phone's notifications (#102) are native: a phone that has not been
// asked yet and says no when it is, with a token Expo hands out, unless a
// test says otherwise through these mocks. The enums carry the module's own
// values. `__respond(response)` is a tap on a push, which the hook returns
// until the last response is cleared, as the module's own hook does;
// `__newToken(token)` is the phone giving a new device token. The phone's
// list of pushes is cleared, and its device token dropped, without fail
// unless a test says otherwise.
jest.mock("expo-notifications", () => {
  const { useEffect, useState } = require("react");
  let lastResponse = null;
  const responseListeners = new Set();
  const tokenListeners = new Set();
  const announce = () => {
    for (const listener of responseListeners) listener(lastResponse);
  };
  return {
    IosAuthorizationStatus: {
      NOT_DETERMINED: 0,
      DENIED: 1,
      AUTHORIZED: 2,
      PROVISIONAL: 3,
      EPHEMERAL: 4,
    },
    AndroidImportance: { DEFAULT: 5 },
    DEFAULT_ACTION_IDENTIFIER: "expo.modules.notifications.actions.DEFAULT",
    getPermissionsAsync: jest.fn(async () => ({
      status: "undetermined",
      granted: false,
      canAskAgain: true,
      expires: "never",
      ios: { status: 0 },
    })),
    requestPermissionsAsync: jest.fn(async () => ({
      status: "denied",
      granted: false,
      canAskAgain: false,
      expires: "never",
      ios: { status: 1 },
    })),
    setNotificationChannelAsync: jest.fn(async () => null),
    getExpoPushTokenAsync: jest.fn(async () => ({
      type: "expo",
      data: "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]",
    })),
    addPushTokenListener: jest.fn((listener) => {
      tokenListeners.add(listener);
      return { remove: () => tokenListeners.delete(listener) };
    }),
    setNotificationHandler: jest.fn(),
    dismissAllNotificationsAsync: jest.fn(async () => undefined),
    unregisterForNotificationsAsync: jest.fn(async () => undefined),
    useLastNotificationResponse: () => {
      const [response, setResponse] = useState(lastResponse);
      useEffect(() => {
        responseListeners.add(setResponse);
        return () => responseListeners.delete(setResponse);
      }, []);
      return response;
    },
    clearLastNotificationResponse: jest.fn(() => {
      lastResponse = null;
      announce();
    }),
    __respond: (response) => {
      lastResponse = response;
      announce();
    },
    __newToken: (token) => {
      for (const listener of tokenListeners) listener(token);
    },
  };
});

// The typefaces load through a native module (ADR-052 §4): in once, as after
// the app's first frame, unless a test says otherwise (src/theme/fonts.test.tsx).
jest.mock("expo-font", () => ({
  ...jest.requireActual("expo-font"),
  useFonts: jest.fn(() => [true, null]),
}));

// The Sentry SDK is native and ships ESM; tests get a stand-in and can assert
// on what was reported (never the stored value, only the error).
jest.mock("@sentry/react-native", () => ({
  init: jest.fn(),
  wrap: (component) => component,
  captureException: jest.fn(),
}));

// Expo Router's navigation is native-backed; tests see one router object they
// can assert on (src/features/identity/SignInScreen.test.tsx) and no params.
// A screen in a test has the focus from the start, and `__focus()` gives it
// the focus again, as coming back to it does (src/features/pond/GateCard.test.tsx);
// `__blur()` takes it away, as another screen opening over it does
// (src/features/chat/ConversationScreen.test.tsx).
// The navigation object a screen listens on; `__navigation.emit("beforeRemove", event)`
// is a test leaving the screen (the profile section saves on it, #238), and
// `setOptions` records what a screen sets on its route (the swipe, off while unsaved).
// Several screens may listen at once (one under another, ConfirmLeave.test.tsx),
// each removing only its own listener.
const mockNavigationListeners = new Map();
const mockNavigation = {
  addListener: jest.fn((name, listener) => {
    if (!mockNavigationListeners.has(name)) mockNavigationListeners.set(name, new Set());
    mockNavigationListeners.get(name).add(listener);
    return () => mockNavigationListeners.get(name)?.delete(listener);
  }),
  dispatch: jest.fn(),
  setOptions: jest.fn(),
  emit: (name, event) => {
    for (const listener of mockNavigationListeners.get(name) ?? []) listener(event);
  },
};
jest.mock("expo-router", () => {
  const { useEffect } = require("react");
  const router = {
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    dismissTo: jest.fn(),
    setParams: jest.fn(),
  };
  // Each focus effect with the cleanup of its latest run.
  const focused = new Map();
  return {
    __router: router,
    __navigation: mockNavigation,
    __navigationListeners: mockNavigationListeners,
    useNavigation: () => mockNavigation,
    __focus: () => {
      for (const effect of focused.keys()) focused.set(effect, effect());
    },
    __blur: () => {
      for (const [effect, cleanup] of focused) {
        if (typeof cleanup === "function") cleanup();
        focused.set(effect, undefined);
      }
    },
    useRouter: () => router,
    useRootNavigationState: () => undefined,
    useLocalSearchParams: () => ({}),
    useFocusEffect: (effect) =>
      useEffect(() => {
        focused.set(effect, effect());
        return () => {
          const cleanup = focused.get(effect);
          focused.delete(effect);
          if (typeof cleanup === "function") cleanup();
        };
      }, [effect]),
  };
});

// The export's hand-over (#237) and the photos held before the bank (#863):
// files written to a fake cache, folders made and removed with what lies in
// them, a picker a test can resolve or cancel. What a test needs to see is on
// __files. As on both phones, a folder's uri ends with a slash and a file's
// never does, a removal of what is not there throws, and nothing is copied
// into a folder nobody made. The source of a copy is not asked for: a test
// may hand on a picture that it never put there.
jest.mock("expo-file-system", () => {
  const files = new Map();
  const folders = new Set(["file:///cache/", "content://picked/"]);
  const join = (parts) =>
    parts
      .map((part) => (typeof part === "string" ? part : part.uri))
      .map((part, at) => (at < parts.length - 1 ? part.replace(/\/$/, "") : part))
      .join("/");
  const folderOf = (uri) => uri.slice(0, uri.lastIndexOf("/") + 1);
  class File {
    constructor(...parts) {
      this.uri = join(parts).replace(/\/$/, "");
    }
    get exists() {
      return files.has(this.uri);
    }
    get name() {
      return this.uri.split("/").pop();
    }
    write(content) {
      files.set(this.uri, content);
    }
    async copy(to) {
      if (!folders.has(folderOf(to.uri))) throw new Error("the folder does not exist");
      if (files.has(to.uri)) throw new Error("the file is there already");
      files.set(to.uri, files.get(this.uri) ?? `copy of ${this.uri}`);
    }
    delete() {
      if (!files.delete(this.uri)) throw new Error("the file does not exist");
    }
  }
  class Directory {
    constructor(...parts) {
      this.uri = `${join(parts).replace(/\/$/, "")}/`;
    }
    get exists() {
      // A file a test puts there stands for its folder too, as the picker's copies do.
      return folders.has(this.uri) || this.list().length > 0;
    }
    list() {
      return [...files.keys()]
        .filter((uri) => uri.startsWith(this.uri))
        .map((uri) => new File(uri));
    }
    create({ idempotent = false } = {}) {
      if (this.exists && !idempotent) throw new Error("the folder is there already");
      folders.add(this.uri);
    }
    createFile(name) {
      return new File(this, name);
    }
    delete() {
      if (!folders.delete(this.uri)) throw new Error("the folder does not exist");
      for (const uri of [...files.keys()]) if (uri.startsWith(this.uri)) files.delete(uri);
    }
  }
  Directory.pickDirectoryAsync = jest.fn(async () => new Directory("content://picked"));
  return { Directory, File, Paths: { cache: new Directory("file:///cache") }, __files: files };
});
// The microphone and the players of the voice answer (ADR-086) are native. The
// phone lets the app record, and the microphone gives nothing by itself: a test
// says what it hears with `__audio.hear(samples)`, a piece at a time, and moves
// a player with `__audio.last().tell({ currentTime })`, as the module's events
// do. `mic.stream` is null where a platform has none, as the web target. A call
// to a player or a stream that its screen has released throws, as in the
// module.
jest.mock("expo-audio", () => {
  const { useEffect, useMemo, useState } = require("react");
  // `opening` holds a start back, `refused` is the error the next one fails with.
  const mic = {
    stream: undefined,
    on: false,
    onBuffer: null,
    rate: 16000,
    opening: null,
    refused: null,
  };
  const players = [];
  const released = () => {
    throw new Error("the shared object was already released");
  };
  // As the library's: a stop before the start has finished does nothing, and
  // neither does the release, after which every call throws.
  class AudioStream {
    constructor() {
      mic.stream = this;
    }
    addListener = (_event, onBuffer) => {
      mic.onBuffer = onBuffer;
      return { remove: () => undefined };
    };
    start = jest.fn(async () => {
      await mic.opening;
      const { refused } = mic;
      mic.refused = null;
      if (refused) throw refused;
      mic.on = true;
    });
    stop = jest.fn(() => {
      mic.on = false;
    });
    release = jest.fn(() => {
      this.stop.mockImplementation(released);
    });
  }
  const newPlayer = () => {
    const listeners = new Set();
    const player = {
      status: {
        currentTime: 0,
        playing: false,
        isBuffering: false,
        didJustFinish: false,
        error: null,
      },
      replace: jest.fn(),
      play: jest.fn(() => player.tell({ playing: true })),
      pause: jest.fn(() => player.tell({ playing: false })),
      seekTo: jest.fn(async (seconds) =>
        player.tell({ currentTime: seconds, didJustFinish: false }),
      ),
      tell: (patch) => {
        player.status = { ...player.status, ...patch };
        for (const listener of listeners) listener(player.status);
      },
      listeners,
      release: () => {
        for (const name of ["replace", "play", "pause", "seekTo"]) {
          player[name].mockImplementation(released);
        }
      },
    };
    players.push(player);
    return player;
  };
  const audio = {
    mic,
    players,
    last: () => players.at(-1),
    hear: (samples, sampleRate = mic.rate, channels = 1) =>
      mic.on &&
      mic.onBuffer?.({ data: Int16Array.from(samples).buffer, sampleRate, channels, timestamp: 0 }),
    reset: () => {
      mic.stream = undefined;
      mic.on = false;
      mic.rate = 16000;
      mic.opening = null;
      mic.refused = null;
      players.length = 0;
    },
  };
  return {
    __audio: audio,
    requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: true })),
    setAudioModeAsync: jest.fn(async () => undefined),
    AudioModule: {
      get AudioStream() {
        return mic.stream === null ? undefined : AudioStream;
      },
    },
    useAudioPlayer: () => {
      const player = useMemo(newPlayer, []);
      useEffect(() => player.release, [player]);
      return player;
    },
    useAudioPlayerStatus: (player) => {
      const [status, setStatus] = useState(player.status);
      useEffect(() => {
        player.listeners.add(setStatus);
        return () => void player.listeners.delete(setStatus);
      }, [player]);
      return status;
    },
  };
});
// The phone's photo picker and the image manipulator are native (#48). The
// picker cancels unless a test says otherwise; the manipulator "resizes" by
// returning the requested size and a new uri, so a test can see the picture
// went through the pre-resize before the upload.
jest.mock("expo-image-picker", () => ({
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true, assets: null })),
}));
jest.mock("expo-image-manipulator", () => {
  const manipulate = jest.fn((uri) => {
    let size = { width: 3000, height: 2000 };
    const context = {
      resize: jest.fn((wanted) => {
        const ratio = size.width / size.height;
        size = wanted.width
          ? { width: wanted.width, height: Math.round(wanted.width / ratio) }
          : { width: Math.round(wanted.height * ratio), height: wanted.height };
        return context;
      }),
      renderAsync: jest.fn(async () => ({
        ...size,
        saveAsync: jest.fn(async () => {
          // A file of its own in the app's cache, as the manipulator writes it (#884).
          jest.requireMock("expo-file-system").__files.set(`${uri}#resized`, "resized");
          return { uri: `${uri}#resized`, ...size };
        }),
      })),
    };
    return context;
  });
  return {
    ImageManipulator: { manipulate },
    SaveFormat: { JPEG: "jpeg", PNG: "png", WEBP: "webp" },
  };
});
