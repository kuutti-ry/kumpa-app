import { formatDateTime } from "@kuutti/i18n";
import { I18nProvider } from "@kuutti/i18n/react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../../i18n.ts";
import { setTokenSource } from "../../lib/api.ts";
import { StaffList } from "./StaffList.tsx";

// The staff list (#310, #929): nickname, role and account for every reader;
// for an admin also when and by whom the role was granted, and the last
// sign-in to the panel, "Never" for one who has not signed in; and the step
// that sets a nickname where the API says the reader may. Requests are
// answered by a fake fetch keyed on method and path.

const ADMIN = "3c9d0f5e-1a2b-4c3d-8e9f-0a1b2c3d4e5f";
const MODERATOR = "7a2d2d5f-0b9f-4b1c-8d4b-1d9e2f3a4b5c";
const SECOND_ADMIN = "9e8d7c6b-5a49-4382-9716-05f4e3d2c1b0";

const ADMIN_ACCOUNT = "11111111-1a2b-4c3d-8e9f-0a1b2c3d4e5f";
const MODERATOR_ACCOUNT = "22222222-0b9f-4b1c-8d4b-1d9e2f3a4b5c";

const record = (identityId: string, extra: Record<string, unknown> = {}) => ({
  identityId,
  grantedAt: "2026-09-25T10:00:00.000Z",
  grantedBy: "maintainer",
  lastSignInAt: null,
  ...extra,
});
const member = (accountId: string | null, extra: Record<string, unknown> = {}) => ({
  accountId,
  role: "moderator",
  nickname: null,
  self: false,
  nameable: true,
  record: null,
  ...extra,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const failure = (code: string, status: number) =>
  json({ error: { code, message: "x", requestId: "r" } }, status);

type Handler = (req: Request) => Promise<Response> | Response | null;
function fetchMock(handlers: Handler[]) {
  const calls: Request[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: Request | string, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(input, init);
      calls.push(req);
      for (const handler of handlers) {
        const res = await handler(req);
        if (res) return res;
      }
      throw new Error(`unexpected ${req.method} ${req.url}`);
    }),
  );
  return calls;
}
const path = (req: Request) => new URL(req.url).pathname;
const isStaff = (req: Request) => req.method === "GET" && path(req) === "/admin/staff";
const answer =
  (respond: () => Response): Handler =>
  (req) =>
    isStaff(req) ? respond() : null;
const staffOf = (...items: unknown[]) => answer(() => json({ items }));
/** The nickname's route for one account, answered; every other request is another handler's. */
const nicknameOf =
  (accountId: string, respond: () => Promise<Response> | Response): Handler =>
  (req) =>
    req.method === "POST" && path(req) === `/admin/staff/${accountId}/nickname` ? respond() : null;

function show() {
  render(
    <I18nProvider i18n={i18n}>
      <MemoryRouter>
        <StaffList />
      </MemoryRouter>
    </I18nProvider>,
  );
}

const cells = (table: HTMLElement) =>
  within(table)
    .getAllByRole("row")
    .slice(1)
    .map((tr) =>
      within(tr)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    );

beforeEach(() => setTokenSource(() => "t".repeat(43)));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the staff list", () => {
  it("is busy while it loads, then is a table named by the screen's heading, which counts nobody (#581)", async () => {
    fetchMock([staffOf()]);
    show();
    expect(screen.getByText("Loading…")).toHaveAttribute("aria-busy", "true");
    const table = await screen.findByRole("table", { name: "Staff" });
    expect(screen.queryByText("Loading…")).toBeNull();
    expect(cells(table)).toEqual([]);
    // The whole screen: its heading, Refresh and the table's columns.
    expect(table.closest("section")?.textContent).toBe("StaffRefreshNicknameRoleAccount id");
  });

  it("tells an admin the nickname, role, account, last sign-in, grant, granter and identity, Never for one who has not signed in", async () => {
    const calls = fetchMock([
      staffOf(
        member(ADMIN_ACCOUNT, {
          role: "admin",
          nickname: "Aino",
          self: true,
          record: record(ADMIN, {
            grantedAt: "2026-09-01T08:00:00.000Z",
            lastSignInAt: "2026-10-15T07:30:00.000Z",
          }),
        }),
        member(MODERATOR_ACCOUNT, { record: record(MODERATOR, { grantedBy: ADMIN }) }),
        member(null, { role: "admin", nameable: false, record: record(SECOND_ADMIN) }),
      ),
    ]);
    show();
    const table = await screen.findByRole("table", { name: "Staff" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Nickname", "Role", "Account id", "Last sign-in", "Granted", "By", "Identity"]);
    const granted = formatDateTime("en", new Date("2026-09-25T10:00:00.000Z"));
    expect(cells(table)).toEqual([
      [
        "AinoYouEdit",
        "admin",
        ADMIN_ACCOUNT,
        formatDateTime("en", new Date("2026-10-15T07:30:00.000Z")),
        formatDateTime("en", new Date("2026-09-01T08:00:00.000Z")),
        "maintainer",
        ADMIN,
      ],
      ["Edit", "moderator", MODERATOR_ACCOUNT, "Never", granted, ADMIN, MODERATOR],
      ["", "admin", "–", "Never", granted, "maintainer", SECOND_ADMIN],
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.headers.get("authorization")).toBe(`Bearer ${"t".repeat(43)}`);
  });

  it("tells a moderator the nickname, role and account alone, with Edit only where the API allows it (#929)", async () => {
    fetchMock([
      staffOf(
        member(ADMIN_ACCOUNT, { role: "admin", nickname: "Aino", nameable: false }),
        member(MODERATOR_ACCOUNT, { self: true }),
      ),
    ]);
    show();
    const table = await screen.findByRole("table", { name: "Staff" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Nickname", "Role", "Account id"]);
    expect(cells(table)).toEqual([
      ["Aino", "admin", ADMIN_ACCOUNT],
      ["YouEdit", "moderator", MODERATOR_ACCOUNT],
    ]);
    expect(within(table).getByRole("link", { name: ADMIN_ACCOUNT })).toHaveAttribute(
      "href",
      `/accounts/${ADMIN_ACCOUNT}`,
    );
    // Without a nickname the button says whose by the start of the account id.
    expect(
      within(table)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Edit nickname: 22222222"]);
  });

  it("asks again on refresh and shows what is true now", async () => {
    let asked = 0;
    const calls = fetchMock([
      answer(() =>
        json({
          items:
            asked++ === 0
              ? [member(MODERATOR_ACCOUNT, { record: record(MODERATOR) })]
              : [
                  member(MODERATOR_ACCOUNT, {
                    record: record(MODERATOR, { lastSignInAt: "2026-10-16T09:00:00.000Z" }),
                  }),
                ],
        }),
      ),
    ]);
    show();
    expect(await screen.findByText("Never")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(
      await screen.findByText(formatDateTime("en", new Date("2026-10-16T09:00:00.000Z"))),
    ).toBeInTheDocument();
    expect(screen.queryByText("Never")).toBeNull();
    expect(calls.filter(isStaff)).toHaveLength(2);
  });

  it("says the staff could not be loaded when the API fails, cannot be reached, or answers outside the contract", async () => {
    const cases: [() => Response, boolean][] = [
      [() => failure("internal_error", 500), false],
      [
        () => {
          throw new TypeError("Failed to fetch");
        },
        true,
      ],
      [() => json({ items: [member(ADMIN_ACCOUNT, { role: "owner" })] }), true],
      [() => json({ items: [member("not-a-uuid")] }), true],
    ];
    for (const [respond, logs] of cases) {
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      fetchMock([answer(respond)]);
      show();
      expect(await screen.findByRole("alert")).toHaveTextContent(/^Could not be loaded\.$/);
      expect(screen.queryByText("Loading…")).toBeNull();
      expect(screen.queryByRole("table")).toBeNull();
      if (logs) expect(logged).toHaveBeenCalledWith("staff load failed", expect.anything());
      else expect(logged).not.toHaveBeenCalled();
      cleanup();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });

  it("leaves a refused list to the shell: no table and no failure of its own (#302)", async () => {
    const calls = fetchMock([answer(() => failure("admin_forbidden", 403))]);
    show();
    await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull());
    expect(screen.getByRole("heading", { level: 2, name: "Staff" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(calls.filter(isStaff)).toHaveLength(1);
  });
});

describe("a nickname in the staff list (#929)", () => {
  const list = staffOf(
    member(ADMIN_ACCOUNT, { role: "admin", nickname: "Aino" }),
    member(MODERATOR_ACCOUNT),
  );
  const open = async (name: string) => {
    const button = await screen.findByRole("button", { name });
    button.focus();
    fireEvent.click(button);
    return screen.getByRole("dialog", { name });
  };
  const type = (value: string) =>
    fireEvent.change(screen.getByLabelText("Nickname"), { target: { value } });
  const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));

  it("is typed in a step of its own, sent without the spaces around it, and shown as the API kept it", async () => {
    const calls = fetchMock([
      list,
      nicknameOf(MODERATOR_ACCOUNT, () => json({ nickname: "Bertta" })),
    ]);
    show();
    await open("Edit nickname: 22222222");
    const field = screen.getByLabelText("Nickname");
    expect(field).toHaveValue("");
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute("maxlength", "40");
    type("  Bertta ");
    save();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const sent = calls.filter((req) => req.method === "POST");
    expect(sent).toHaveLength(1);
    expect(await sent[0]?.json()).toEqual({ nickname: "Bertta" });
    const table = screen.getByRole("table", { name: "Staff" });
    expect(cells(table).map(([nickname]) => nickname)).toEqual(["AinoEdit", "BerttaEdit"]);
    // The button that opened the step has the focus again, and says the new name.
    expect(screen.getByRole("button", { name: "Edit nickname: Bertta" })).toHaveFocus();
    // The list was not asked for again.
    expect(calls.filter(isStaff)).toHaveLength(1);
  });

  it("is cleared by emptying the field", async () => {
    const calls = fetchMock([list, nicknameOf(ADMIN_ACCOUNT, () => json({ nickname: null }))]);
    show();
    await open("Edit nickname: Aino");
    expect(screen.getByLabelText("Nickname")).toHaveValue("Aino");
    type("  ");
    save();
    expect(await screen.findByRole("button", { name: "Edit nickname: 11111111" })).toHaveFocus();
    expect(await calls.find((req) => req.method === "POST")?.json()).toEqual({ nickname: null });
    expect(screen.queryByText("Aino")).toBeNull();
  });

  it("stays as it was when the step is cancelled or closed by Escape, and nothing is sent", async () => {
    const calls = fetchMock([list]);
    show();
    await open("Edit nickname: Aino");
    type("Bertta");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await open("Edit nickname: Aino");
    // What was typed and not saved is not kept for the next time.
    expect(screen.getByLabelText("Nickname")).toHaveValue("Aino");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls.map((req) => req.method)).toEqual(["GET"]);
  });

  it.each([
    [
      "the person left the staff meanwhile",
      () => failure("not_found", 404),
      "This person is no longer on staff, or has no account.",
    ],
    ["the API fails", () => failure("internal_error", 500), "Could not be saved. Try again."],
    [
      "the API cannot be reached",
      () => Promise.reject(new TypeError("Failed to fetch")),
      "Could not be saved. Try again.",
    ],
  ])("says in the step when %s, keeping what was typed", async (_, respond, said) => {
    fetchMock([list, nicknameOf(ADMIN_ACCOUNT, respond)]);
    show();
    const step = await open("Edit nickname: Aino");
    type("Bertta");
    save();
    expect(await within(step).findByRole("alert")).toHaveTextContent(said);
    expect(screen.getByLabelText("Nickname")).toHaveValue("Bertta");
    expect(screen.getByText("Aino")).toBeInTheDocument();
  });

  it("leaves a role's refusal to the shell: the step closes and the nickname stands (#302)", async () => {
    fetchMock([list, nicknameOf(ADMIN_ACCOUNT, () => failure("admin_forbidden", 403))]);
    show();
    await open("Edit nickname: Aino");
    type("Bertta");
    save();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Aino")).toBeInTheDocument();
  });
});
