import { LATER_FIELD_ORDER } from "@kuutti/schema";
import { act, cleanup, fireEvent, screen } from "@testing-library/react-native";
import * as Notifications from "expo-notifications";
import { type Href, router, Stack } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import { Text } from "react-native";
import { SignedOutToStart } from "@/features/identity";
import { PushNotifications } from "@/features/notifications";
import { clearSession, markLoginStarted, saveSession } from "@/lib/session";
import { underProviders } from "@/test/render";
import EmailRoute from "../app/account/email";
import LockOfferRoute from "../app/account/lock";
import AuthReturnRoute from "../app/auth";
// biome-ignore lint/style/noRestrictedImports: a route file, not a slice internal
import LaterFieldRoute from "../app/profile/later/[field]";

// What is left under home after the screens one walks through once (the maintainer,
// 01/01/2027): nothing, so that Android's back leaves the app and never walks through them
// again. On expo-router's own stack, with the screens' own route files: jest.setup.js mocks
// the router for every other test, and a mock cannot show what stays under a screen.
jest.unmock("expo-router");

const { __store: store } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
};
const phone = jest.requireMock("expo-notifications") as { __respond: (response: unknown) => void };

const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const SESSION = {
  sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
  accessToken: token("access"),
  accessExpiresAt: "2030-01-01T00:15:00.000Z",
  refreshToken: `${token("family")}.${token("refresh")}`,
  refreshExpiresAt: "2030-04-01T00:00:00.000Z",
};
const VERIFIER = "5a1e".repeat(16);
const LOCK_OFFERED = "kuutti.preference.lockOffered";

/** Every later question answered but two: how often one exercises, and the last, the pets. */
const ANSWERED = {
  height: 170,
  education: "kandi",
  languages: ["fi"],
  hasKids: "no",
  wantsKids: "want",
  smoking: "never",
  nicotine: ["none"],
  hobbies: ["yoga"],
  religion: "atheist",
  status: ["at_work"],
  field: ["tech"],
  drinking: "never",
  drugsAttitude: "not_for_me",
  politics: ["kok"],
  zodiac: "aries",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** The API: a profile to read and write, no e-mail, and the exchange after the bank. */
function api(outcome = "created") {
  let profile: Record<string, unknown> = {
    displayName: "Aino",
    bio: null,
    fields: ANSWERED,
    prompts: [],
  };
  globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const path = new URL(request.url).pathname;
    if (path === "/auth/exchange") return json({ ...SESSION, outcome });
    if (path === "/account/email") {
      return json({ email: null, confirmed: false, pendingUntil: null, codeExpiresAt: null });
    }
    if (path === "/profile") {
      if (request.method === "PUT") profile = (await request.json()) as Record<string, unknown>;
      return json({
        profile: {
          ...profile,
          specialCategoryConsent: null,
          updatedAt: "2026-10-08T10:00:00.000Z",
        },
        completeness: { complete: true, missing: [] },
        home: null,
      });
    }
    return json({ error: { code: "not_found", message: "no", requestId: "r" } }, 404);
  }) as unknown as typeof fetch;
}

const ROUTES = {
  _layout: () =>
    underProviders(
      <>
        <SignedOutToStart>
          <Stack screenOptions={{ headerShown: false, animation: "none" }} />
        </SignedOutToStart>
        <PushNotifications />
      </>,
    ),
  index: () => <Text>Home</Text>,
  auth: AuthReturnRoute,
  "account/email": EmailRoute,
  "account/lock": LockOfferRoute,
  "chats/index": () => <Text>Conversations</Text>,
  "profile/index": () => <Text>Profile</Text>,
  "profile/later/[field]": LaterFieldRoute,
};

/** Home, then each of `paths` pushed on it, as a tap or the bank's link would. */
async function opened(...paths: string[]) {
  // RNTL 14 renders asynchronously; renderRouter's getters sit on its promise.
  const view = renderRouter(ROUTES, { initialUrl: "/" });
  await view;
  await screen.findByText("Home");
  // This stack uses the fixture routes above, not generated production route types.
  for (const path of paths) await act(async () => router.push(path as Href));
  return {
    /** The app's stack, under expo-router's own __root: its screens, bottom first, by their route files. */
    stack: () => {
      const root = view.getRouterState()?.routes[0] as
        | { name: string; state?: { routes: { name: string }[] } }
        | undefined;
      expect(root?.name).toBe("__root");
      return root?.state?.routes.map((route) => route.name);
    },
  };
}

const press = async (name: string) =>
  act(async () => fireEvent.press(await screen.findByRole("button", { name })));
/** Home alone: its words in front, and nothing for Android's back to return to. */
const expectHomeAlone = async (app: Awaited<ReturnType<typeof opened>>) => {
  expect(await screen.findByText("Home")).toBeTruthy();
  expect(app.stack()).toEqual(["index"]);
  expect(router.canGoBack()).toBe(false);
};

beforeEach(async () => {
  await clearSession();
  store.delete(LOCK_OFFERED);
});
afterEach(async () => {
  await cleanup();
  // renderRouter fakes the timers.
  jest.useRealTimers();
});

describe("When you have a moment, walked to its end", () => {
  const walkTheQuestions = async () => {
    await saveSession(SESSION);
    api();
    const app = await opened("/profile", "/profile/later/exercise");
    // One answered and saved, and the last passed over.
    expect(LATER_FIELD_ORDER.at(-1)).toBe("pets");
    await act(async () => fireEvent.press(await screen.findByRole("radio", { name: "Never" })));
    await press("Continue");
    await screen.findByText("Dog");
    await press("Skip");
    expect(await screen.findByRole("button", { name: "Done" })).toBeTruthy();
    expect(app.stack()).toEqual([
      "index",
      "profile/index",
      "profile/later/[field]",
      "profile/later/[field]",
      "account/email",
    ]);
    return app;
  };

  it("leaves nothing of it under home after the lock's offer, which comes once", async () => {
    const app = await walkTheQuestions();
    await press("Done");
    expect(await screen.findByText("Lock Kumpa on this phone?")).toBeTruthy();
    await press("Not now");
    await expectHomeAlone(app);
  });

  it("leaves nothing of it under home after the e-mail, where the lock was offered before", async () => {
    store.set(LOCK_OFFERED, "true");
    const app = await walkTheQuestions();
    await press("Done");
    await expectHomeAlone(app);
  });
});

describe("the bank's return", () => {
  it("leads down to the home the bank was left from, and not to another one over it", async () => {
    await markLoginStarted(VERIFIER);
    api();
    const app = await opened(`/auth?code=${"c".repeat(43)}`);
    await expectHomeAlone(app);
  });
});

describe("a push tapped", () => {
  it("opens the conversations over home, and no second list over the one on screen", async () => {
    await saveSession(SESSION);
    api();
    const app = await opened();
    const tapped = () =>
      act(async () =>
        phone.__respond({
          actionIdentifier: Notifications.DEFAULT_ACTION_IDENTIFIER,
          notification: { request: { content: { data: { kind: "message" } } } },
        }),
      );
    await tapped();
    expect(app.stack()).toEqual(["index", "chats/index"]);
    await tapped();
    expect(app.stack()).toEqual(["index", "chats/index"]);
    await act(async () => router.back());
    await expectHomeAlone(app);
  });
});
