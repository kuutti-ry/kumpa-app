import { act, screen, waitFor } from "@testing-library/react-native";
import { Text } from "react-native";
import { clearSession, saveSession } from "@/lib/session";
import { renderWithTheme } from "@/test/render";
import { afterAt, endAfter, markAfter } from "../after/mark";
import { letIn } from "./let-in";
import { saveHeldAnswers } from "./save-held";
import { useOnboardingGate } from "./useOnboardingGate";

// The home screen's gate reads the status when the screen is shown and again
// whenever it regains the focus: a consent withdrawn in Settings reopens a
// step, and coming back to home is when the person is sent to it.

const { __router: router, __focus: focus } = jest.requireMock("expo-router") as {
  __router: { replace: jest.Mock };
  __focus: () => void;
};
const { __store: store } = jest.requireMock("expo-secure-store") as {
  __store: Map<string, string>;
};
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 10));
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);

const VERSION = "2026-09-draft-1";
const status = (missing: string[]) => ({
  state,
  age: 56,
  gender: "man",
  home: null,
  preferences: {
    seeks: missing.includes("seeks") ? null : ["woman"],
    ageWindow: { min: 51, max: 61 },
  },
  consents: {
    terms: VERSION,
    privacy: VERSION,
    specialCategory: missing.includes("seeks") ? null : "2026-10-draft-2",
  },
  currentVersions: {
    terms: VERSION,
    privacy: VERSION,
    special_category: "2026-10-draft-2",
  },
  nextChange: { gender: null },
  missing,
  complete: missing.length === 0,
});

let missing: string[] = [];
let reads = 0;

let retry: (() => void) | undefined;
let landed = 0;
/** The state the API gives the account. */
let state = "active";
let sessions = 0;
function Probe() {
  const gate = useOnboardingGate();
  retry = gate.retry;
  landed = gate.landed;
  return <Text>{gate.status}</Text>;
}

beforeEach(async () => {
  router.replace.mockReset();
  missing = [];
  state = "active";
  reads = 0;
  sessions += 1;
  await saveSession({
    sessionId: `6f1c1c4e-9a8e-4a0b-9c3a-${String(sessions).padStart(12, "0")}`,
    accessToken: token("access"),
    accessExpiresAt: "2030-01-01T00:15:00.000Z",
    refreshToken: `${token("family")}.${token("refresh")}`,
    refreshExpiresAt: "2030-04-01T00:00:00.000Z",
  });
  globalThis.fetch = jest.fn(async (input: Request | string) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname === "/onboarding") {
      reads += 1;
      return json(status(missing));
    }
    return json({ error: { code: "not_found", message: "no", requestId: "r" } }, 404);
  }) as unknown as typeof fetch;
});

describe("the home screen's onboarding gate", () => {
  it("reads the status again when the screen regains the focus, and sends a reopened step to onboarding", async () => {
    await act(async () => {
      renderWithTheme(<Probe />);
      await settle();
    });
    await waitFor(() => expect(screen.getByText("complete")).toBeTruthy());
    expect(reads).toBe(1);
    expect(router.replace).not.toHaveBeenCalled();

    // The special-category consent is withdrawn in Settings; the seek answer went with it.
    missing = ["seeks"];
    await act(async () => {
      focus();
      await settle();
    });
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/onboarding"));
    expect(reads).toBe(2);
  });

  describe("for a new account among the screens after the bank (#958)", () => {
    const AFTER = "kuutti.preference.afterBank";
    const shown = () =>
      act(async () => {
        renderWithTheme(<Probe />);
        await settle();
      });

    it.each([
      ["with nothing missing", []],
      ["with something missing", ["photos"]],
    ])("goes back to them, %s", async (_, lacks) => {
      missing = lacks;
      await markAfter("politics");
      await shown();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/onboarding"));
      expect(screen.getByText("incomplete")).toBeTruthy();
    });

    it("goes back to them though home was let open with an answer missing", async () => {
      missing = ["photos"];
      await letIn();
      await markAfter("politics");
      await shown();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/onboarding"));
    });

    it("opens home once they are through", async () => {
      await markAfter("bio");
      await endAfter();
      await shown();
      await waitFor(() => expect(screen.getByText("complete")).toBeTruthy());
      expect(router.replace).not.toHaveBeenCalled();
    });

    it("forgets where they stood when the person signs out", async () => {
      await markAfter("politics");
      await shown();
      expect(store.has(AFTER)).toBe(true);
      await act(async () => {
        await clearSession();
        await settle();
      });
      await waitFor(() => expect(screen.getByText("signed-out")).toBeTruthy());
      expect(store.has(AFTER)).toBe(false);
      expect(await afterAt()).toBeNull();
    });
  });

  describe("for somebody who came through with an answer missing (#922)", () => {
    const shown = () =>
      act(async () => {
        renderWithTheme(<Probe />);
        await settle();
      });
    const refocused = () =>
      act(async () => {
        focus();
        await settle();
      });

    it.each([
      ["an account not active yet", "registered", ["seeks", "home"]],
      ["an active one", "active", ["photos"]],
    ])("opens home for %s", async (_, stands, lacks) => {
      state = stands;
      missing = lacks;
      await letIn();
      await shown();
      await waitFor(() => expect(screen.getByText("let-in")).toBeTruthy());
      expect(router.replace).not.toHaveBeenCalled();
      // And keeps it open while it reads again.
      await act(async () => {
        focus();
      });
      expect(screen.getByText("let-in")).toBeTruthy();
    });

    it("Home does not open before the terms and the privacy notice are the account's", async () => {
      await letIn();
      missing = ["terms", "photos"];
      await shown();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/onboarding"));
      expect(screen.getByText("incomplete")).toBeTruthy();
      router.replace.mockClear();
      missing = ["privacy", "photos"];
      await refocused();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/onboarding"));
      expect(screen.getByText("incomplete")).toBeTruthy();
    });

    it("sends whoever was not let through to onboarding", async () => {
      missing = ["photos"];
      await shown();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/onboarding"));
    });

    it("forgets it once nothing is missing, so that a step reopened later is asked", async () => {
      missing = ["photos"];
      await letIn();
      await shown();
      await waitFor(() => expect(screen.getByText("let-in")).toBeTruthy());
      missing = [];
      await refocused();
      await waitFor(() => expect(screen.getByText("complete")).toBeTruthy());
      missing = ["seeks"];
      await refocused();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/onboarding"));
    });

    it("reads again, and counts it for home, when an answer that waited on the phone is saved", async () => {
      missing = ["photos"];
      await letIn();
      await shown();
      await waitFor(() => expect(screen.getByText("let-in")).toBeTruthy());
      const before = landed;
      missing = [];
      // A sign-in's answers handed over tell the same screens that a landed one does.
      await act(async () => {
        await saveHeldAnswers(null);
        await settle();
      });
      await waitFor(() => expect(screen.getByText("complete")).toBeTruthy());
      expect(landed).toBe(before + 1);
    });
  });

  it("keeps what it knew on screen while a re-read is in flight", async () => {
    await act(async () => {
      renderWithTheme(<Probe />);
      await settle();
    });
    await waitFor(() => expect(screen.getByText("complete")).toBeTruthy());
    await act(async () => {
      focus();
    });
    // No "checking" flash between two complete readings.
    expect(screen.getByText("complete")).toBeTruthy();
    await act(async () => {
      await settle();
    });
    expect(screen.getByText("complete")).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("keeps the gate closed when the status cannot be read, and opens it on a retry that can", async () => {
    let failing = true;
    globalThis.fetch = jest.fn(async () => {
      reads += 1;
      return failing
        ? json({ error: { code: "internal_error", message: "x", requestId: "r" } }, 500)
        : json(status([]));
    }) as unknown as typeof fetch;
    await act(async () => {
      renderWithTheme(<Probe />);
      await settle();
    });
    await waitFor(() => expect(screen.getByText("unknown")).toBeTruthy());
    failing = false;
    await act(async () => {
      retry?.();
      await settle();
    });
    await waitFor(() => expect(screen.getByText("complete")).toBeTruthy());
    expect(reads).toBe(2);
  });

  it("reads nothing for a signed-out device", async () => {
    await clearSession();
    await act(async () => {
      renderWithTheme(<Probe />);
      await settle();
    });
    expect(screen.getByText("signed-out")).toBeTruthy();
    expect(reads).toBe(0);
  });

  it("does not send a person to onboarding from a screen they already left", async () => {
    missing = ["seeks"];
    let answer: ((response: Response) => void) | undefined;
    globalThis.fetch = jest.fn(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    ) as unknown as typeof fetch;
    const view = await renderWithTheme(<Probe />);
    await waitFor(() => expect(answer).toBeDefined());
    await view.unmount();
    await act(async () => {
      answer?.(json(status(missing)));
      await settle();
    });
    expect(router.replace).not.toHaveBeenCalled();
  });
});
