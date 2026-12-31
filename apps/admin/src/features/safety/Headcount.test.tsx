import { I18nProvider } from "@kuutti/i18n/react";
import type { ModeratorRole } from "@kuutti/schema";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../../i18n.ts";
import { setTokenSource } from "../../lib/api.ts";
import { StaffRole } from "../../lib/role.ts";
import { Overview } from "./Overview.tsx";

// The headcount on the front page (#929, ADR-013 §22): an admin's card, asked
// for with the page and its refresh, the three counts of whom people seek or
// why there are none. Requests are answered by a fake fetch keyed on the path.

const noneFound = { here: 0, elsewhere: 0, other: 0 };
const OVERVIEW = {
  now: "2026-12-30T10:00:00.000Z",
  responseHours: 24,
  reviewHours: 168,
  queues: [],
  foundThem: { days: 30, recent: noneFound, allTime: noneFound },
};
const HEADCOUNT = {
  accounts: 412,
  finished: 318,
  k: 10,
  seeks: { women: 141, men: 122, everyone: 49, day: "2026-12-30" },
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** The front page as `role` reads it; `answer` is the headcount's, asked anew at each request. */
function show(role: ModeratorRole, answer: () => Response | Promise<Response>) {
  const asked: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: Request) => {
      const { pathname } = new URL(input.url);
      asked.push(pathname);
      return pathname === "/admin/headcount" ? answer() : json(OVERVIEW);
    }),
  );
  render(
    <I18nProvider i18n={i18n}>
      <StaffRole.Provider value={role}>
        <MemoryRouter>
          <Overview />
        </MemoryRouter>
      </StaffRole.Provider>
    </I18nProvider>,
  );
  return { times: () => asked.filter((path) => path === "/admin/headcount").length };
}

/** A table's rows as "label: count", in their order. */
const rowsOf = (name: string) =>
  within(screen.getByRole("table", { name }))
    .getAllByRole("row")
    .map((row) => {
      const cell = within(row).getByRole("cell").textContent;
      return `${within(row).getByRole("rowheader").textContent}: ${cell}`;
    });

beforeEach(() => setTokenSource(() => "t".repeat(43)));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the headcount", () => {
  it("says the accounts, the finished profiles and whom they seek, with the day of the count", async () => {
    show("admin", () => json(HEADCOUNT));
    await screen.findByRole("table", { name: "People on Kumpa" });
    expect(rowsOf("People on Kumpa")).toEqual(["Accounts: 412", "Finished profiles: 318"]);
    expect(rowsOf("Whom the finished profiles seek")).toEqual([
      "Women: 141",
      "Men: 122",
      "Everyone: 49",
    ]);
    expect(screen.getByText("Last counted: 30.12.2026")).toBeTruthy();
  });

  it("says why whom they seek is missing, and the totals from nobody up", async () => {
    show("admin", () => json({ accounts: 1, finished: 0, k: 12, seeks: null }));
    expect(
      await screen.findByText("Too few to show yet: each group needs at least 12 people."),
    ).toBeTruthy();
    expect(rowsOf("People on Kumpa")).toEqual(["Accounts: 1", "Finished profiles: 0"]);
    expect(screen.getAllByRole("table")).toHaveLength(2);
    expect(screen.queryByText(/Last counted/)).toBeNull();
  });

  it("is neither drawn for a moderator nor asked for", async () => {
    const { times } = show("moderator", () => json(HEADCOUNT));
    await screen.findByText("Told Kumpa they found someone");
    expect(screen.queryByText("People on Kumpa")).toBeNull();
    expect(times()).toBe(0);
  });

  it.each([
    ["the API's error", () => json({ error: { code: "internal" } }, 500)],
    ["an answer that is not the contract", () => json({ ...HEADCOUNT, k: 9 })],
    ["no network", () => Promise.reject(new TypeError("offline"))],
  ])("says that it could not be loaded, and the queues stand: %s", async (_, answer) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    show("admin", answer);
    expect((await screen.findByRole("alert")).textContent).toBe("Could not be loaded.");
    expect(screen.getByText("Told Kumpa they found someone")).toBeTruthy();
    expect(screen.queryByText("Accounts")).toBeNull();
  });

  it("goes without a word when the role is gone, which the shell says", async () => {
    show("admin", () => json({ error: { code: "admin_forbidden" } }, 403));
    await screen.findByText("Told Kumpa they found someone");
    await waitFor(() => expect(screen.queryByText("People on Kumpa")).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is counted again by the page's refresh", async () => {
    let accounts = 412;
    const { times } = show("admin", () => json({ ...HEADCOUNT, accounts: accounts++ }));
    await screen.findByText("412");
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("413")).toBeTruthy();
    expect(times()).toBe(2);
  });
});
