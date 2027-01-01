import { CONSENT_VERSIONS } from "@kuutti/i18n";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { saveSession } from "@/lib/session";
import { noProblems } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { GiveSensitiveConsent } from "./GiveSensitiveConsent";

// The consent for sensitive answers given from the profile (#922), by somebody
// signed in: recorded as the switch is turned on, and never twice.

const AGREE = "I agree to Kuutti ry processing these sensitive answers";
const FAILED = "That didn’t work. Try again.";
const VERSION = String(CONSENT_VERSIONS.special_category);
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const recorded = () =>
  json({
    consents: [
      {
        kind: "special_category",
        version: VERSION,
        locale: "en",
        givenAt: "2026-12-29T10:00:00.000Z",
        withdrawnAt: null,
      },
    ],
    currentVersions: { terms: "t", privacy: "p", special_category: VERSION },
  });
const refused = () =>
  json({ error: { code: "internal_error", message: "x", requestId: "r" } }, 500);

/** What is sent, each answered by `answer` as it stands then. */
function serve(answer: { now: () => Response | Promise<Response> }) {
  const sent: unknown[] = [];
  globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    sent.push([request.method, new URL(request.url).pathname, await request.json()]);
    return answer.now();
  }) as unknown as typeof fetch;
  return sent;
}
const agree = () => screen.getByRole("switch", { name: AGREE });
const state = () => agree().props.accessibilityState;

beforeEach(() =>
  saveSession({
    sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
    accessToken: token("access"),
    accessExpiresAt: "2030-01-01T00:15:00.000Z",
    refreshToken: `${token("family")}.${token("refresh")}`,
    refreshExpiresAt: "2030-04-01T00:00:00.000Z",
  }),
);
afterEach(() => (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]));

describe("GiveSensitiveConsent", () => {
  it.each([
    ["en-US", "en"],
    ["fi-FI", "fi"],
    ["sv-FI", "sv"],
  ])("records the consent on a %s phone, in the wording it showed, once", async (tag, locale) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    let land: (response: Response) => void = () => undefined;
    const sent = serve({ now: () => new Promise<Response>((resolve) => (land = resolve)) });
    await renderWithTheme(<GiveSensitiveConsent inForce={VERSION} />);
    const toggle = screen.getByRole("switch");
    expect(toggle.props.accessibilityState).toMatchObject({ checked: false, disabled: false });
    noProblems();
    await fireEvent.press(toggle);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent).toEqual([
      ["POST", "/consents", { kind: "special_category", version: VERSION, locale }],
    ]);
    // On its way, and once it is in: on, and Settings is where it is taken back.
    expect(screen.getByRole("switch").props.accessibilityState).toMatchObject({
      checked: true,
      disabled: true,
    });
    await act(async () => land(recorded()));
    await fireEvent.press(screen.getByRole("switch"));
    expect(screen.getByRole("switch").props.accessibilityState).toMatchObject({
      checked: true,
      disabled: true,
    });
    expect(sent).toHaveLength(1);
  });

  it("turns itself off and says so when the consent was not saved, and takes the next try", async () => {
    const answer = { now: refused };
    const sent = serve(answer);
    await renderWithTheme(<GiveSensitiveConsent inForce={VERSION} />);
    await fireEvent.press(agree());
    await waitFor(() => expect(screen.getByText(FAILED)).toBeTruthy());
    expect(screen.getByText(FAILED).props.accessibilityLiveRegion).toBe("assertive");
    expect(state()).toMatchObject({ checked: false, disabled: false });
    answer.now = recorded;
    await fireEvent.press(agree());
    await waitFor(() => expect(screen.queryByText(FAILED)).toBeNull());
    expect(state()).toMatchObject({ checked: true, disabled: true });
    expect(sent).toHaveLength(2);
  });

  it("offers the app's update, and nothing to agree to, for a wording this build does not have", async () => {
    const sent = serve({ now: recorded });
    await renderWithTheme(<GiveSensitiveConsent inForce="2099-01-1" />);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByRole("button", { name: "Update the app" })).toBeTruthy();
    expect(sent).toEqual([]);
  });
});
