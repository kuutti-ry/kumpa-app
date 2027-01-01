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
  it("links the full text, which has the version, and is one switch", async () => {
    const onChange = jest.fn();
    await renderWithTheme(
      <SensitiveConsent checked={false} disabled={false} onChange={onChange} />,
    );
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

  // The app's own explanation, short (the maintainer, 01/01/2027), and never the
  // legal text, which the link opens: what the answers are, the three of them, what
  // is done with them besides showing (GDPR art. 13), and how the consent is withdrawn.
  it.each([
    [
      "en-US",
      [
        "Sensitive answers",
        /^These answers are special categories of personal data\. .*Kuutti ry/,
        "Who you are looking for",
        "Never shown on your profile",
        "Parties you could vote for",
        "You choose if they’re shown",
        "Religion",
        "You choose if it’s shown",
        /for matching and for statistics .* even if you hide them: other users can filter by them/,
        /withdraw your consent in the app at any time\. This erases these answers and your filters by party and religion\./,
        /^Read the full text on the website/,
        AGREE,
      ],
    ],
    [
      "fi-FI",
      [
        "Arkaluonteiset vastaukset",
        /^Nämä vastaukset kuuluvat erityisiin henkilötietoryhmiin\. .*Kuutti ry/,
        "Kenen seuraa etsit",
        "Ei koskaan näy profiilissasi",
        "Puolueet, joita voisit äänestää",
        "Sinä päätät, näkyvätkö ne",
        "Uskonto",
        "Sinä päätät, näkyykö se",
        /yhdistämiseen ja tilastoihin.* vaikka piilottaisit ne: muut käyttäjät voivat rajata hakuaan/,
        /perua suostumuksen sovelluksessa milloin tahansa\. Peruminen poistaa nämä vastaukset sekä puolueita ja uskontoa koskevat rajauksesi\./,
        // The English binds (ADR-010 §9), and the other two are translations of it.
        "Tämä on käännös. Englanninkielinen teksti on sitova.",
        /^Lue koko teksti verkkosivuilta/,
        "Annan Kuutti ry:lle luvan käsitellä näitä arkaluonteisia tietoja",
      ],
    ],
    [
      "sv-FI",
      [
        "Känsliga svar",
        /^De här svaren hör till särskilda kategorier av personuppgifter\. .*Kuutti ry/,
        "Vem du söker",
        "Visas aldrig på din profil",
        "Partier du kan tänka dig att rösta på",
        "Du väljer om de visas",
        "Religion",
        "Du väljer om den visas",
        /för matchning och för statistik .* även om du döljer dem: andra användare kan filtrera på dem/,
        /när som helst ta tillbaka ditt samtycke i appen\. Då raderas de här svaren och dina filter för partier och religion\./,
        "Det här är en översättning. Det är den engelska texten som gäller.",
        /^Läs hela texten på webbplatsen/,
        "Jag samtycker till att Kuutti ry behandlar de här känsliga uppgifterna",
      ],
    ],
  ] as const)(
    "explains the consent on a %s phone in the app's own words, and nothing else",
    async (languageTag, lines) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
      await renderWithTheme(
        <SensitiveConsent checked={false} disabled={false} onChange={jest.fn()} />,
      );
      const said = screen.getAllByText(/./).map((node) => String(node.props.children));
      expect(said).toEqual(
        lines.map((line) => (typeof line === "string" ? line : expect.stringMatching(line))),
      );
      expect(screen.getByRole("switch", { name: lines.at(-1) as string })).toBeTruthy();
      expect(
        screen.getByRole("link", { name: new RegExp(String(CONSENT_VERSIONS.special_category)) }),
      ).toBeTruthy();
    },
  );

  // The maintainer's words of 31/12/2026, in the designer's list (#960).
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
    [
      "sv-FI",
      [
        ["Vem du söker", "Visas aldrig på din profil", EyeOff],
        ["Partier du kan tänka dig att rösta på", "Du väljer om de visas", Eye],
        ["Religion", "Du väljer om den visas", Eye],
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
});
