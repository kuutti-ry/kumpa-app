import { act, fireEvent, screen } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import * as Notifications from "expo-notifications";
import { clearSession, saveSession } from "@/lib/session";
import { noProblems } from "@/test/a11y";
import { deferred } from "@/test/deferred";
import { FAILED_TO_LOAD } from "@/test/failed";
import { renderWithTheme } from "@/test/render";
import { InactivityMailChoice } from "./InactivityMailChoice";
import { NotificationChoices } from "./NotificationChoices";

// What a person may be notified of (#176, ADR-032): what this phone's answer
// leaves to do first (#102), then what a notification says, then the switches
// in the API's order, a line only under the one that does less than it seems
// to (#581); a press saved at once and the switch waiting meanwhile, a failure
// said in words with the switch as it was, a load that failed with Try again,
// and every switch labelled.

const INTRO =
  "Notifications tell you about new messages, matches and announcements. They never show names or message text.";
const KINDS = ["Messages", "Matches", "Moderators' decisions"];
const HINT = "Kumpa doesn’t send phone notifications for these yet.";
/** Kuutti's announcements (#573, ADR-068 §6): off stops the push and the email, never the notice. */
const ANNOUNCEMENTS = "Announcements from Kumpa";
const ANNOUNCEMENTS_HINT =
  "If you turn this off, you’ll still see announcements in the app. You won’t get notifications or e-mails about them.";
/** Every text on the screen, in order. */
const drawn = () => screen.queryAllByText(/./).map((node) => node.props.children);
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const choices = (off: string[] = []) => ({
  choices: ["message", "match", "moderation", "announcement"].map((kind) => ({
    kind,
    enabled: !off.includes(kind),
  })),
});
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

type Sent = { method: string; path: string; body: unknown };
function api(answer: (sent: Sent) => Response | Promise<Response>): Sent[] {
  const seen: Sent[] = [];
  globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const text = request.method === "GET" ? "" : await request.text();
    const sent = {
      method: request.method,
      path: new URL(request.url).pathname,
      body: text ? JSON.parse(text) : null,
    };
    seen.push(sent);
    return answer(sent);
  }) as unknown as typeof fetch;
  return seen;
}
const checked = (name: string) =>
  screen.getByRole("switch", { name }).props.accessibilityState?.checked === true;

beforeEach(async () => {
  (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
  await clearSession();
  await saveSession({
    sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
    accessToken: token("access"),
    accessExpiresAt: "2030-01-01T00:15:00.000Z",
    refreshToken: `${token("family")}.${token("refresh")}`,
    refreshExpiresAt: "2030-04-01T00:00:00.000Z",
  });
});

describe("InactivityMailChoice", () => {
  const label = "E-mail reminder";
  const control = () => screen.getByRole("switch", { name: label });

  it.each([
    [
      "fi-FI",
      "Yksi muistutus",
      "Jos et käytä Kumpa-sovellusta 120 päivään, lähetämme muistutuksen vahvistamaasi osoitteeseen. Saat vain yhden muistutuksen tiliä kohden.",
    ],
    [
      "sv-FI",
      "Påminnelse via e-post",
      "Om du inte har använt Kumpa på 120 dagar skickar vi en påminnelse till din bekräftade e-postadress. Du får bara en påminnelse per konto.",
    ],
  ])(
    "shows the current interval and the address requirement in %s",
    async (languageTag, name, hint) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
      api(() => json({ enabled: true, days: 120 }));
      await renderWithTheme(<InactivityMailChoice />);
      expect(await screen.findByRole("switch", { name })).toBeChecked();
      expect(screen.getByText(hint)).toBeTruthy();
      noProblems();
    },
  );

  it("waits for the server to accept an opt-in and lets the person turn it off again", async () => {
    const read = deferred<Response>();
    const save = deferred<Response>();
    const seen = api(({ method, body }) => {
      if (method === "GET") return read.promise;
      if ((body as { enabled: boolean }).enabled) return save.promise;
      return json({ enabled: false, days: 90 });
    });
    await renderWithTheme(<InactivityMailChoice />);
    expect(screen.getByText("Loading…")).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
    await act(async () => read.resolve(json({ enabled: false, days: 90 })));
    expect(control()).not.toBeChecked();
    await fireEvent.press(screen.getByText(label));
    expect(control()).toBeDisabled();
    expect(control()).not.toBeChecked();
    await fireEvent.press(screen.getByText(label));
    await act(async () => save.resolve(json({ enabled: true, days: 90 })));
    expect(control()).toBeChecked();
    await fireEvent.press(control());
    expect(control()).not.toBeChecked();
    expect(seen.map((request) => request.body)).toEqual([
      null,
      { enabled: true },
      { enabled: false },
    ]);
    noProblems();
  });

  it("offers a retry on a failed read and keeps the last saved choice after a failed change", async () => {
    let first = true;
    api(({ method }) => {
      if (first || method === "PUT") {
        first = false;
        return json({}, 500);
      }
      return json({ enabled: true, days: 90 });
    });
    await renderWithTheme(<InactivityMailChoice />);
    expect(await screen.findByText(FAILED_TO_LOAD)).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("switch", { name: label })).toBeChecked();
    await fireEvent.press(control());
    expect(await screen.findByText("That didn’t work. Try again.")).toBeTruthy();
    expect(control()).toBeChecked();
    expect(control()).toBeEnabled();
    noProblems();
  });
});

describe("NotificationChoices", () => {
  it("shows each kind as the API holds it, and saves a press at once", async () => {
    const seen = api((sent) =>
      sent.method === "GET" ? json(choices(["match"])) : json(choices(["match", "message"])),
    );
    await renderWithTheme(<NotificationChoices />);
    expect(await screen.findByRole("switch", { name: "Messages" })).toBeTruthy();
    for (const name of ["Messages", "Moderators' decisions", ANNOUNCEMENTS]) {
      expect(checked(name)).toBe(true);
    }
    expect(checked("Matches")).toBe(false);
    // The queue's push went with the daily set (ADR-062 §12), and its switch with it.
    expect(screen.getAllByRole("switch")).toHaveLength(4);
    expect(screen.queryByRole("switch", { name: "A new queue" })).toBeNull();
    noProblems();
    await act(async () =>
      fireEvent(screen.getByRole("switch", { name: "Messages" }), "onCheckedChange", false),
    );
    await settle();
    expect(seen.at(-1)).toEqual({
      method: "PUT",
      path: "/account/notifications/message",
      body: { enabled: false },
    });
    expect(checked("Messages")).toBe(false);
  });

  it.each<[string, object | null, string[]]>([
    ["never asked", null, ["Allow notifications"]],
    [
      "refusing them",
      { granted: false, canAskAgain: false, ios: { status: 1 } },
      ["Open the phone's settings"],
    ],
    ["allowing them", { granted: true, canAskAgain: true, ios: { status: 2 } }, []],
  ])(
    "draws what a phone %s leaves to do first, then what a notification says, then the kinds, a line under Moderators' decisions and Announcements alone (#581, #573)",
    async (_phone, answer, phonePart) => {
      if (answer)
        jest.mocked(Notifications).getPermissionsAsync.mockResolvedValueOnce(answer as never);
      api(() => json(choices()));
      await renderWithTheme(<NotificationChoices />);
      await screen.findByRole("switch", { name: "Messages" });
      await settle();
      expect(drawn()).toEqual([
        ...phonePart,
        INTRO,
        ...KINDS,
        HINT,
        ANNOUNCEMENTS,
        ANNOUNCEMENTS_HINT,
      ]);
      noProblems();
    },
  );

  it.each([
    [
      "fi-FI",
      "Ilmoituksesta näet, että olet saanut viestin, mätsin tai tiedotteen. Sisältö ja lähettäjä eivät näy siinä.",
      "Viestit",
      "Näistä päätöksistä ei vielä lähetetä ilmoituksia puhelimeen.",
      "Kumpa-tiedotteet",
      "Vaikka poistat ilmoitukset käytöstä, näet tiedotteet sovelluksessa. Niistä ei silloin tule ilmoitusta puhelimeen eikä sähköpostia.",
    ],
    [
      "sv-FI",
      "Aviseringen visar bara om du har fått ett nytt meddelande, en ny matchning eller ett meddelande från Kumpa. Innehållet och avsändaren syns aldrig.",
      "Meddelanden",
      "Kumpa skickar ännu inga aviseringar om sådana beslut till dina telefoner.",
      "Meddelanden från Kumpa",
      "Om du stänger av det här ser du fortfarande meddelandena i appen, men du får varken aviseringar eller e-post om dem.",
    ],
  ])(
    "says what a notification says, and the lines of Moderators' decisions and Announcements, in %s",
    async (languageTag, intro, messages, hint, announcements, announcementsHint) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
      api(() => json(choices()));
      await renderWithTheme(<NotificationChoices />);
      expect(await screen.findByRole("switch", { name: messages })).toBeTruthy();
      expect(screen.getByText(intro)).toBeTruthy();
      expect(screen.getByText(hint)).toBeTruthy();
      expect(screen.getByRole("switch", { name: announcements })).toBeTruthy();
      expect(screen.getByText(announcementsHint)).toBeTruthy();
    },
  );

  it("says a change that failed and keeps the switch as it was", async () => {
    api((sent) =>
      sent.method === "GET"
        ? json(choices())
        : json({ error: { code: "internal_error", message: "x", requestId: "r" } }, 500),
    );
    await renderWithTheme(<NotificationChoices />);
    await screen.findByRole("switch", { name: "Matches" });
    await act(async () =>
      fireEvent(screen.getByRole("switch", { name: "Matches" }), "onCheckedChange", false),
    );
    await settle();
    expect(screen.getByText("That didn’t work. Try again.")).toBeTruthy();
    expect(checked("Matches")).toBe(true);
  });

  it("says a load that failed, and reads again on Try again", async () => {
    let first = true;
    api(() => {
      if (first) {
        first = false;
        return json({ error: { code: "internal_error", message: "x", requestId: "r" } }, 500);
      }
      return json(choices());
    });
    await renderWithTheme(<NotificationChoices />);
    expect(await screen.findByText(FAILED_TO_LOAD)).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByRole("button", { name: "Try again" })));
    expect(await screen.findByRole("switch", { name: "Messages" })).toBeTruthy();
  });
});
