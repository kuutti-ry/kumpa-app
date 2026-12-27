import { act, screen } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import { useSession } from "@/features/identity";
import { clearSession, currentSession, saveSession } from "@/lib/session";
import { deferred } from "@/test/deferred";
import { FAILED_TO_LOAD } from "@/test/failed";
import { renderWithTheme, underProviders } from "@/test/render";
import { HomeRoute } from "./HomeRoute";

// The first screen while a log-out is still on its way to the phone's
// keychain (#865). The delete is a native call that waits its turn: on an iPhone
// every Expo module's calls share one queue, and on 26/12/2026 a simulator's
// answer about the notification permission held that queue for 13 seconds and
// more. Home came to the front meanwhile, read /onboarding with no session,
// and drew the API's 401 as a failed load with Try again. The gate is the real
// one here, and the API answers as the API does: 401 to a request with no
// token, and to a token of a session that was logged out.

const { __focus: focus } = jest.requireMock("expo-router") as { __focus: () => void };
const { __store: store } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
};
const KEY = "kuutti.session";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const tokens = {
  sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
  accessToken: token("access"),
  accessExpiresAt: "2030-01-01T00:15:00.000Z",
  refreshToken: `${token("family")}.${token("refresh")}`,
  refreshExpiresAt: "2030-04-01T00:00:00.000Z",
};
const VERSION = "2026-09-draft-1";
/** GET /onboarding for an account that has finished it. */
const finished = {
  state: "active",
  age: 56,
  gender: "man",
  home: null,
  preferences: { seeks: ["woman"], ageWindow: { min: 51, max: 61 } },
  consents: { terms: VERSION, privacy: VERSION, specialCategory: "2026-10-draft-2" },
  currentVersions: { terms: VERSION, privacy: VERSION, special_category: "2026-10-draft-2" },
  nextChange: { gender: null },
  missing: [],
  complete: true,
};

/** Whether the API still knows the session, and what reached it with no token of one. */
let live: boolean;
let refused: string[];
let signOut: () => Promise<void>;
function LogOut() {
  signOut = useSession().signOut;
  return null;
}

const deleteItem = SecureStore.deleteItemAsync as jest.Mock;
const plainDelete = deleteItem.getMockImplementation() as (key: string) => Promise<void>;
const getItem = SecureStore.getItemAsync as jest.Mock;
const plainGet = getItem.getMockImplementation() as (key: string) => Promise<string | null>;
/** The keychain's answer to the session's delete, held until a test lets it go. */
let release = deferred<void>();

beforeEach(async () => {
  live = true;
  refused = [];
  globalThis.fetch = jest.fn(async (input: Request | string) => {
    const request = input instanceof Request ? input : new Request(input);
    const path = new URL(request.url).pathname;
    const known = live && request.headers.get("authorization") === `Bearer ${tokens.accessToken}`;
    if (!known) {
      refused.push(`${request.method} ${path}`);
      return json({ error: { code: "unauthenticated", message: "x", requestId: "r" } }, 401);
    }
    if (path === "/auth/logout") {
      live = false;
      return new Response(null, { status: 204 });
    }
    if (path === "/onboarding") return json(finished);
    if (path === "/gate") return json({ state: "closed" });
    if (path === "/ponds/counter") {
      return json({ k: 10, day: "2026-10-05", finished: 150, seeks: null });
    }
    return json({ error: { code: "not_found", message: "x", requestId: "r" } }, 404);
  }) as unknown as typeof fetch;
  await clearSession();
});
afterEach(() => {
  // A test that stopped half-way leaves no write waiting under the next one.
  release.resolve();
  deleteItem.mockImplementation(plainDelete);
  getItem.mockImplementation(plainGet);
});

describe("the first screen while a log-out waits for the phone's keychain", () => {
  it.each([
    ["comes to the front again", "front"],
    ["is opened anew", "anew"],
  ] as const)("is the signed-out one when home %s, and asks the API nothing", async (_, how) => {
    await saveSession(tokens);
    const view = await renderWithTheme(
      <>
        <LogOut />
        <HomeRoute key="first" />
      </>,
    );
    // Home as a signed-in person with a finished account has it, nothing failed.
    expect(await screen.findByRole("button", { name: "Your profile" })).toBeTruthy();
    expect(screen.queryByText(FAILED_TO_LOAD)).toBeNull();
    expect(refused).toEqual([]);

    // The keychain does not answer the session's delete until the test says so.
    const entered = deferred<void>();
    release = deferred<void>();
    deleteItem.mockImplementation(async (key: string) => {
      if (key === KEY) {
        entered.resolve();
        await release.promise;
      }
      return plainDelete(key);
    });
    // Every read asked for after it waits behind it (#867).
    getItem.mockImplementation(async (key: string) => {
      await release.promise;
      return plainGet(key);
    });
    let signingOut!: Promise<void>;
    await act(async () => {
      signingOut = signOut();
      await entered.promise;
    });
    // The API has ended the session and the phone holds no token; the keychain still has its item.
    expect(live).toBe(false);
    expect(currentSession()).toBeNull();
    expect(store.has(KEY)).toBe(true);

    // What the link to the app's root did: home in front again, or a second copy of it.
    await act(async () => {
      if (how === "front") focus();
      else {
        await view.rerender(
          underProviders(
            <>
              <LogOut />
              <HomeRoute key="second" />
            </>,
          ),
        );
      }
    });

    expect(refused).toEqual([]);
    expect(screen.queryByText(FAILED_TO_LOAD)).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(await screen.findByRole("button", { name: "I already have an account" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Kumpa" })).toBeNull();

    // The keychain answers at last: nothing changes on the screen, and the item is gone.
    await act(async () => {
      release.resolve();
      await signingOut;
    });
    expect(store.has(KEY)).toBe(false);
    expect(screen.getByRole("button", { name: "I already have an account" })).toBeTruthy();
    expect(screen.queryByText(FAILED_TO_LOAD)).toBeNull();
    expect(refused).toEqual([]);
  });
});
