import { I18nProvider } from "@kuutti/i18n/react";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../../i18n.ts";
import { Overview } from "./Overview.tsx";
import { LOOK_MS, QueueWatch } from "./queue-watch.tsx";

// The panel's own look at what waits (#929, ADR-089 §8): every two minutes on
// whatever screen, from where the last one left off by the API's clock; a
// notification of what is new, where the browser allows it; one between two
// tabs; and the front page following along. The API is a fake one that keeps
// items by when they joined, so what a look answers is what it was asked.

type Name = "reports" | "automatic_bans" | "photos" | "voices" | "feedback";
const NAMES: Name[] = ["reports", "automatic_bans", "photos", "voices", "feedback"];
const START = Date.parse("2031-03-09T12:00:00.000Z");

let clock: number;
let items: { queue: Name; joined: number }[];
let asked: (string | null)[];
let answer: () => Promise<Response | null>;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function overview(since: string | null) {
  const none = { here: 0, elsewhere: 0, other: 0 };
  return {
    now: new Date(clock).toISOString(),
    responseHours: 24,
    reviewHours: 48,
    queues: NAMES.map((queue) => {
      const waiting = items.filter((item) => item.queue === queue);
      const oldest = waiting[0];
      return {
        queue,
        waiting: waiting.length,
        added: 0,
        ...(since
          ? { fresh: waiting.filter((item) => item.joined > Date.parse(since)).length }
          : {}),
        oldestSince: oldest ? new Date(oldest.joined).toISOString() : null,
      };
    }),
    foundThem: { days: 30, recent: none, allTime: none },
  };
}

class FakeNotification {
  static permission: NotificationPermission = "granted";
  static shown: FakeNotification[] = [];
  onclick: (() => void) | null = null;
  close = vi.fn();
  constructor(
    readonly title: string,
    readonly options: { body: string; tag: string },
  ) {
    FakeNotification.shown.push(this);
  }
}
const told = () => FakeNotification.shown.map((n) => n.options.body);

function Where() {
  return <output aria-label="path">{useLocation().pathname}</output>;
}

/** One tab of the panel, on a screen of its own or on the front page. */
function tab(front = false) {
  return render(
    <I18nProvider i18n={i18n}>
      <MemoryRouter initialEntries={[front ? "/" : "/staff"]}>
        <QueueWatch>
          <Where />
          <Routes>
            <Route path="/" element={front ? <Overview /> : <p>the front page</p>} />
            <Route path="*" element={<p>another screen</p>} />
          </Routes>
        </QueueWatch>
      </MemoryRouter>
    </I18nProvider>,
  );
}

/** Time passes for the API's clock and the panel's timers alike; the tabs' words to each other arrive. */
async function pass(ms: number) {
  await act(async () => {
    clock += ms;
    await vi.advanceTimersByTimeAsync(ms);
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
  });
}
/** Holds back the API's answer to what is asked from now on; what it returns lets it go. */
function held(late: Response | null = null) {
  const waiting: (() => void)[] = [];
  answer = () => new Promise((resolve) => waiting.push(() => resolve(late)));
  return () => {
    for (const go of waiting) go();
  };
}
/** The first look has its answer, and a moment has gone since. */
async function landed() {
  await pass(0);
  await pass(1);
}
const comes = (queue: Name) => items.push({ queue, joined: clock });

beforeEach(() => {
  clock = START;
  items = [];
  asked = [];
  answer = async () => null;
  FakeNotification.permission = "granted";
  FakeNotification.shown = [];
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("Notification", FakeNotification);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (request: Request) => {
      const since = new URL(request.url).searchParams.get("since");
      asked.push(since);
      return (await answer()) ?? json(overview(since));
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the panel's look at what waits (#929)", () => {
  it("asks every two minutes, each time from the API's last clock, and not before", async () => {
    tab();
    await pass(0);
    expect(asked).toEqual([null]);
    await pass(LOOK_MS - 1);
    expect(asked).toHaveLength(1);
    await pass(1);
    await pass(LOOK_MS);
    expect(asked).toEqual([null, "2031-03-09T12:00:00.000Z", "2031-03-09T12:02:00.000Z"]);
  });

  it("tells of what came since the last look in one notification, in counts alone", async () => {
    comes("photos");
    tab();
    await pass(0);
    await pass(60_000);
    comes("reports");
    comes("photos");
    comes("photos");
    comes("voices");
    comes("automatic_bans");
    comes("feedback");
    // What waited when the panel was opened is not news.
    expect(told()).toEqual([]);
    await pass(60_000);
    expect(told()).toEqual([
      [
        "1 new report",
        "1 new automatic shadow ban",
        "2 new photos to review",
        "1 new recording to listen to",
        "1 new feedback message",
      ].join("\n"),
    ]);
    expect(FakeNotification.shown[0]?.title).toBe("Kumpa admin");
    // Told once: nothing more until something comes.
    await pass(2 * LOOK_MS);
    expect(told()).toHaveLength(1);
  });

  it("still tells when one was handled and another came, though as many wait", async () => {
    comes("reports");
    tab();
    await pass(0);
    items = [];
    await pass(60_000);
    comes("reports");
    await pass(60_000);
    expect(told()).toEqual(["1 new report"]);
  });

  it.each([
    ["one queue opens its screen", ["automatic_bans"], "/automatic-bans"],
    ["several open the front page", ["reports", "voices"], "/"],
  ] as const)("pressed, comes to the front and moves the panel: %s", async (_, queues, path) => {
    const focus = vi.spyOn(window, "focus").mockImplementation(() => undefined);
    tab();
    await landed();
    for (const queue of queues) comes(queue);
    await pass(LOOK_MS);
    const [notification] = FakeNotification.shown;
    expect(screen.getByLabelText("path")).toHaveTextContent("/staff");
    act(() => notification?.onclick?.());
    expect(screen.getByLabelText("path")).toHaveTextContent(new RegExp(`^${path}$`));
    expect(focus).toHaveBeenCalledTimes(1);
    expect(notification?.close).toHaveBeenCalledTimes(1);
  });

  it.each(["default", "denied"] as const)(
    "shows none where the browser answered %s, and asks the API all the same",
    async (permission) => {
      FakeNotification.permission = permission;
      tab();
      await landed();
      comes("reports");
      await pass(LOOK_MS);
      expect(told()).toEqual([]);
      expect(asked).toHaveLength(2);
      // Allowed since: from the next look on.
      FakeNotification.permission = "granted";
      await pass(1);
      comes("photos");
      await pass(LOOK_MS);
      expect(told()).toEqual(["1 new photo to review"]);
    },
  );

  it("asks and shows none in a browser without notifications of its own", async () => {
    vi.stubGlobal("Notification", undefined);
    Reflect.deleteProperty(window, "Notification");
    const failed = vi.spyOn(console, "error").mockImplementation(() => undefined);
    tab();
    await landed();
    comes("reports");
    await pass(LOOK_MS);
    expect(asked).toHaveLength(2);
    expect(failed).not.toHaveBeenCalled();
  });

  it("two tabs show one between them, whichever looks first", async () => {
    tab();
    await pass(50_000);
    tab();
    await pass(10_000);
    comes("reports");
    // The first tab's look at two minutes tells; the second's, fifty seconds later, has nothing left.
    await pass(LOOK_MS);
    expect(told()).toEqual(["1 new report"]);
    // Now the second looks before the first does.
    await pass(55_000);
    comes("photos");
    await pass(LOOK_MS);
    expect(told()).toEqual(["1 new report", "1 new photo to review"]);
    // And were both shown at once, the second would take the first's place.
    expect(new Set(FakeNotification.shown.map((n) => n.options.tag)).size).toBe(1);
  });

  it("leaves it to the other tab when that one told of the same while the answer was on its way", async () => {
    tab();
    await landed();
    comes("reports");
    const land = held();
    await pass(LOOK_MS);
    const other = new BroadcastChannel("kumpa-admin-queues");
    other.postMessage(new Date(clock).toISOString());
    await pass(0);
    answer = async () => null;
    land();
    await pass(1_000);
    expect(told()).toEqual([]);
    comes("photos");
    await pass(LOOK_MS);
    // From where the other left off: the report is not told of again, the photo is.
    expect(told()).toEqual(["1 new photo to review"]);
    other.close();
  });

  it.each([
    ["no network", async () => Promise.reject(new TypeError("Failed to fetch")), 1],
    ["an answer that is no overview", async () => json({ queues: "none" }), 1],
    ["an error of the API's", async () => json({ error: { code: "x" } }, 500), 0],
    ["a refusal", async () => json({ error: { code: "admin_forbidden" } }, 403), 0],
  ] as const)(
    "after %s it looks again, and tells of all that came meanwhile",
    async (_, fail, lines) => {
      const failed = vi.spyOn(console, "error").mockImplementation(() => undefined);
      tab();
      await landed();
      comes("reports");
      answer = fail;
      await pass(LOOK_MS);
      expect(told()).toEqual([]);
      expect(failed).toHaveBeenCalledTimes(lines);
      comes("reports");
      answer = async () => null;
      await pass(LOOK_MS);
      expect(told()).toEqual(["2 new reports"]);
    },
  );

  it.each([
    ["answered", null],
    ["refused", json({ error: { code: "session_revoked" } }, 401)],
    ["answered with no overview", json({})],
  ])("stops with the session, a look on its way that is then %s included", async (_, late) => {
    const failed = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const panel = tab();
    await landed();
    comes("reports");
    const land = held(late);
    await pass(LOOK_MS);
    panel.unmount();
    land();
    await pass(3 * LOOK_MS);
    expect(told()).toEqual([]);
    expect(asked).toHaveLength(2);
    expect(failed).not.toHaveBeenCalled();
  });

  it("stops with the session when the look on its way then fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const panel = tab();
    await landed();
    let fail: () => void = () => undefined;
    answer = () =>
      new Promise((_, reject) => {
        fail = () => reject(new TypeError("Failed to fetch"));
      });
    await pass(LOOK_MS);
    panel.unmount();
    fail();
    await pass(3 * LOOK_MS);
    expect(asked).toHaveLength(2);
  });
});

describe("the front page beside it", () => {
  const line = () => screen.getByRole("link", { name: "Photos" }).closest("li") as HTMLElement;

  it("keeps up without a press, without notifications too, and without the loading state", async () => {
    FakeNotification.permission = "denied";
    tab(true);
    await pass(0);
    expect(within(line()).getByText("nothing waits.")).toBeInTheDocument();
    comes("photos");
    await pass(LOOK_MS);
    expect(within(line()).getByText("1 waits. Oldest: less than an hour")).toBeInTheDocument();
  });

  it("a look takes the place of a load that failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    answer = async () => Promise.reject(new TypeError("Failed to fetch"));
    tab(true);
    await pass(0);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    answer = async () => null;
    await pass(LOOK_MS);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("link", { name: "Reports" })).toBeInTheDocument();
  });

  it("an older look does not undo a newer answer", async () => {
    tab(true);
    await pass(0);
    const land = held(json(overview(null)));
    await pass(LOOK_MS);
    answer = async () => null;
    comes("photos");
    act(() => screen.getByRole("button", { name: "Refresh" }).click());
    await pass(1);
    expect(within(line()).getByText(/^1 waits/)).toBeInTheDocument();
    land();
    await pass(1);
    expect(within(line()).getByText(/^1 waits/)).toBeInTheDocument();
  });
});
