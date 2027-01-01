import { CONSENT_VERSIONS } from "@kuutti/i18n";
import { fireEvent, screen, within } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import Eye from "lucide-react-native/icons/eye";
import EyeOff from "lucide-react-native/icons/eye-off";
import { Icon } from "@/components/ui/icon";
import { noProblems } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { SensitiveConsent } from "./SensitiveConsent";

// The consent for sensitive answers (ADR-019 §4, #863): one card, wherever it is asked.

const AGREE = "I agree to Kuutti ry processing these sensitive answers";
const { openBrowserAsync: sheet } = jest.requireMock("expo-web-browser") as {
  openBrowserAsync: jest.Mock;
};
/** What is drawn of icons under a node, by the shapes alone. */
const shapes = (node: typeof screen.container) =>
  node
    .queryAll((one) => /^RNSVG(Path|Circle|Line)$/.test(String(one.type)))
    .map(({ props }) => props.d ?? [props.cx, props.cy, props.r]);
afterEach(() => {
  (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
});

describe("SensitiveConsent", () => {
  it("says what the consent covers, links the full text, and is one switch", async () => {
    const onChange = jest.fn();
    await renderWithTheme(
      <SensitiveConsent checked={false} disabled={false} onChange={onChange} />,
    );
    expect(screen.getByText("Sensitive answers")).toBeTruthy();
    expect(
      screen.getByText(/^These answers are special categories of personal data\./),
    ).toBeTruthy();
    // What else is done with an answer than showing it (GDPR art. 13): matching, and what one may infer.
    expect(screen.getByText(/other users can filter by them, and so can you/)).toBeTruthy();
    expect(
      screen.getByText(/withdrawal erases the answers and your filters by party and religion/),
    ).toBeTruthy();
    const agree = screen.getByRole("switch", { name: AGREE });
    expect(agree.props.accessibilityState?.checked).toBe(false);
    noProblems();
    await fireEvent.press(agree);
    expect(onChange.mock.calls).toEqual([[true]]);
    const version = CONSENT_VERSIONS.special_category;
    sheet.mockClear();
    await fireEvent.press(
      screen.getByRole("link", { name: `Read the full text on the website (version ${version})` }),
    );
    expect(String(sheet.mock.calls[0]?.[0])).toMatch(
      new RegExp(`/legal/privacy#special_category-${version}$`),
    );
  });

  // The maintainer's words of 31/12/2026, in the designer's list (#960): the
  // order of the eyes is the component's, the order of the lines the text's.
  it.each([
    [
      "en-US",
      [
        ["Who you are looking for", "Never shown on your profile", EyeOff],
        ["Parties you could vote for", "You choose if they’re shown", Eye],
        ["Religion", "You choose if it’s shown", Eye],
      ],
    ],
    [
      "fi-FI",
      [
        ["Kenen seuraa etsit", "Ei koskaan näy profiilissasi", EyeOff],
        ["Puolueet, joita voisit äänestää", "Sinä päätät, näkyvätkö ne", Eye],
        ["Uskonto", "Sinä päätät, näkyykö se", Eye],
      ],
    ],
  ] as const)(
    "on a %s phone lists each sensitive answer with what the profile shows of it, heard as one line",
    async (languageTag, answers) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
      const eyes = async (icon: typeof Eye) => {
        await renderWithTheme(<Icon as={icon} size={16} />);
        return shapes(screen.container);
      };
      const drawings = new Map([
        [Eye, await eyes(Eye)],
        [EyeOff, await eyes(EyeOff)],
      ]);
      expect(drawings.get(Eye)).not.toEqual(drawings.get(EyeOff));
      await renderWithTheme(
        <SensitiveConsent checked={false} disabled={false} onChange={jest.fn()} />,
      );
      for (const [name, shown, eye] of answers) {
        const line = screen.getByLabelText(`${name}: ${shown}`);
        expect(line.props.accessible).toBe(true);
        expect(within(line).getByText(name)).toBeTruthy();
        expect(within(line).getByText(shown)).toBeTruthy();
        expect(shapes(line)).toEqual(drawings.get(eye));
      }
      // The list's own marks are the text's, for the website: none is drawn.
      expect(screen.queryByText(/^- |\n/)).toBeNull();
    },
  );

  it("is turned off by the same switch", async () => {
    const onChange = jest.fn();
    await renderWithTheme(<SensitiveConsent checked disabled={false} onChange={onChange} />);
    const agree = screen.getByRole("switch", { name: AGREE });
    expect(agree.props.accessibilityState?.checked).toBe(true);
    await fireEvent.press(agree);
    expect(onChange.mock.calls).toEqual([[false]]);
  });

  it("does not move while it is saved", async () => {
    const onChange = jest.fn();
    await renderWithTheme(<SensitiveConsent checked={false} disabled onChange={onChange} />);
    const agree = screen.getByRole("switch", { name: AGREE });
    expect(agree.props.accessibilityState?.disabled).toBe(true);
    await fireEvent.press(agree);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("asks for an update where the wording is newer than this build's, with no switch", async () => {
    await renderWithTheme(
      <SensitiveConsent checked={false} disabled={false} outdated onChange={jest.fn()} />,
    );
    expect(
      screen.getByText(
        "This text has a newer version than the one built into this app. Update the app to continue.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
    // What the words ask for is a press away (#911).
    expect(screen.getByRole("button", { name: "Update the app" })).toBeTruthy();
    noProblems();
  });

  it.each([
    ["en-US", null],
    ["sv-FI", null],
    // Only the Finnish text is a translation of the one that binds.
    ["fi-FI", "Tämä on käännös. Englanninkielinen teksti on sitova."],
  ])("on a %s phone says which text binds: %s", async (languageTag, line) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
    await renderWithTheme(
      <SensitiveConsent checked={false} disabled={false} onChange={jest.fn()} />,
    );
    if (line) expect(screen.getByText(line)).toBeTruthy();
    else {
      expect(screen.queryByText(/käännös|översättning|translation/)).toBeNull();
      expect(screen.getByRole("switch")).toBeTruthy();
    }
  });
});
