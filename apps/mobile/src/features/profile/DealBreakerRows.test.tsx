import {
  DealBreakerField,
  type DealBreakersResponse,
  type ProfileFields,
  type StoredDealBreaker,
} from "@kuutti/schema";
import { act, fireEvent, screen, within } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import type { LucideIcon } from "lucide-react-native";
import Ban from "lucide-react-native/icons/ban";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import CirclePause from "lucide-react-native/icons/circle-pause";
import HandsFolded from "lucide-react-native/icons/hands-folded";
import Plus from "lucide-react-native/icons/plus";
import { View } from "react-native";
import { Icon } from "@/components/ui/icon";
import { a11yProblems, type HostNode, pressables } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { DealBreakerRows, isOpenToFilter, ownAnswerPath } from "./DealBreakerRows";
import { FIELD_ICONS } from "./fieldIcons";

// The deal-breakers' rows (#551), on What you seek (seek/SeekScreen.test.tsx has
// them read and read again): those in use, each saying what it holds, then those
// one can add (the maintainer, 01/01/2027); each opens its own screen, or, where
// it says Share yours first, the question itself (#581).

const { __router: router } = jest.requireMock("expo-router") as {
  __router: { push: jest.Mock };
};
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 10));
const press = (element: ReturnType<typeof screen.getByRole>) =>
  act(async () => {
    fireEvent.press(element);
    await settle();
  });

const filter = (field: string, accept: string[], paused = false) =>
  ({ field, accept, includeUnknown: true, paused }) as StoredDealBreaker;
const MAX = 7;
const held = (...dealBreakers: StoredDealBreaker[]): DealBreakersResponse => ({
  dealBreakers,
  max: MAX,
  distanceKm: { nearby: 5, close: 15, around: 50 },
});

const ANSWERED = {
  monogamy: "monogamous",
  hasKids: "no",
  wantsKids: "want",
  smoking: "never",
  languages: ["fi"],
  drugsAttitude: "not_for_me",
  height: 170,
  politics: ["none_of_them"],
  religion: "agnostic",
} as ProfileFields;

const TITLES = [
  "Relationship structure",
  "Kids",
  "Kids in the future",
  "Smoking",
  "Languages",
  "Views on drug use",
  "Height",
  "Parties",
  "Religion",
  "Distance",
];

const show = (response: DealBreakersResponse | null, own: ProfileFields = ANSWERED) =>
  renderWithTheme(<DealBreakerRows response={response} own={own} />);
const row = (title: string) => screen.getByRole("button", { name: title });
/** The answer drawn under the row's title and heard once, as the value: no hint repeats it. */
function expectValue(title: string, words: string) {
  expect(within(row(title)).getByText(words)).toBeTruthy();
  expect(row(title).props.accessibilityValue).toEqual({ text: words });
  expect(row(title).props.accessibilityHint).toBeUndefined();
}

/** A row with nothing under its title, and nothing more to hear. */
function expectBare(title: string) {
  expect(within(row(title)).getAllByText(/./)).toHaveLength(1);
  expect(row(title).props.accessibilityValue?.text).toBeUndefined();
  expect(row(title).props.accessibilityHint).toBeUndefined();
}

const ADD = "You can add";
const NONE = "None yet";
/** The list down the screen: each row by its title, and every line that stands outside a row. */
const list = () => {
  const walk = (node: HostNode | string): string[] => {
    if (typeof node === "string") return [node];
    if (node.props.accessibilityRole === "button") return [String(node.props.accessibilityLabel)];
    return (node.children ?? []).flatMap(walk);
  };
  return walk(screen.toJSON() as HostNode);
};

beforeEach(() => router.push.mockClear());

describe("DealBreakerRows", () => {
  describe("the two groups (the maintainer, 01/01/2027)", () => {
    it("have those in use first, a paused one among them, and the rest under a heading, each in the fields' order with the distance last", async () => {
      await show(
        held(
          filter("distance", ["nearby"]),
          filter("smoking", ["never"], true),
          filter("hasKids", ["no"]),
        ),
      );
      const used = ["Kids", "Smoking", "Distance"];
      const free = TITLES.filter((title) => !used.includes(title));
      expect(list()).toEqual([...used, ADD, ...free]);
      const heading = screen.getByRole("heading", { name: ADD });
      expect(heading.props["aria-level"]).toBe("2");
      // Nothing else to press, and no switch to put one on.
      const found = pressables(screen.toJSON() as HostNode);
      expect(found).toHaveLength(TITLES.length);
      expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
      expect(screen.queryByRole("switch")).toBeNull();
    });

    it("say so where none is in use, in place of the first", async () => {
      await show(held());
      expect(list()).toEqual([NONE, ADD, ...TITLES]);
    });

    it("have no heading over nothing once every one is in use", async () => {
      const all = DealBreakerField.options.map((field) => filter(field, []));
      await show({ ...held(...all), max: all.length + 1 });
      expect(list()).toEqual(TITLES);
      expect(screen.queryByRole("heading")).toBeNull();
    });

    it.each([
      ["one below it", 3, false],
      ["at it", 2, true],
      ["past it, the number lowered meanwhile", 1, true],
    ])("say over the second that no more can be added: %s", async (_what, max, said) => {
      await show({ ...held(filter("hasKids", ["no"]), filter("smoking", ["never"])), max });
      expect(list().slice(0, 4)).toEqual([
        "Kids",
        "Smoking",
        ADD,
        said ? `You’ve reached your limit of ${max}.` : "Relationship structure",
      ]);
      expect(list()).toHaveLength(TITLES.length + (said ? 2 : 1));
    });

    it("are one, and say nothing of either, where the deal-breakers could not be read", async () => {
      await show(null);
      expect(list()).toEqual(TITLES);
      expect(screen.queryByRole("heading")).toBeNull();
    });

    it.each([
      ["en-US", NONE, ADD, "You’ve reached your limit of 1."],
      ["fi-FI", "Ei vielä yhtään", "Voit lisätä", "Rajoja voi olla enintään 1."],
      ["sv-FI", "Inga än", "Du kan lägga till", "Du har nått gränsen på 1."],
    ])("are named for a %s reader", async (tag, none, add, limit) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        await show(held());
        expect(list().slice(0, 2)).toEqual([none, add]);
        await show({ ...held(filter("monogamy", ["open"])), max: 1 });
        expect(list().slice(1, 3)).toEqual([add, limit]);
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });
  });

  describe("the signs on a row, none of them heard", () => {
    /** What is drawn of icons in a node, by the shapes alone. */
    const shapes = (node: typeof screen.container) =>
      node
        .queryAll((one) => /^RNSVG(Path|Circle|Rect|Line)$/.test(String(one.type)))
        .map(({ props }) => props.d ?? [props.cx, props.cy, props.r]);
    const drawnAs = async (...icons: LucideIcon[]) => {
      const view = await renderWithTheme(
        <View>
          {icons.map((icon) => (
            <Icon key={icon.displayName} as={icon} />
          ))}
        </View>,
      );
      const drawn = shapes(view.container);
      await view.unmount();
      return drawn;
    };

    it("are a bar on one in use and a pause on a paused one, with the chevron, and the question's own icon with a plus on one to add", async () => {
      const inUse = await drawnAs(Ban, ChevronRight);
      const paused = await drawnAs(CirclePause, ChevronRight);
      const toAdd = await drawnAs(FIELD_ICONS.languages as LucideIcon, Plus);
      await show(held(filter("hasKids", ["no"]), filter("smoking", ["never"], true)));
      expect(shapes(row("Kids"))).toEqual(inUse);
      expect(shapes(row("Smoking"))).toEqual(paused);
      expect(shapes(row("Languages"))).toEqual(toAdd);
      // The label stays the title alone, and the signs are hidden from a screen reader.
      expect(pressables(screen.toJSON() as HostNode)).toHaveLength(TITLES.length);
      expect(screen.container.queryAll((one) => one.type === "RNSVGSvgView")).toHaveLength(
        2 * TITLES.length,
      );
      for (const svg of screen.container.queryAll((one) => one.type === "RNSVGSvgView")) {
        expect(svg.props.accessibilityElementsHidden).toBe(true);
      }
    });

    it("are folded hands on the religion, which has none on a card", async () => {
      const hands = await drawnAs(HandsFolded, Plus);
      await show(held());
      expect(shapes(row("Religion"))).toEqual(hands);
      // So every row has one, and none keeps an empty place for it.
      expect(screen.queryByTestId("no-picture")).toBeNull();
    });

    it("say nothing of adding while nothing is read: a chevron on every row", async () => {
      const unread = await drawnAs(FIELD_ICONS.smoking as LucideIcon, ChevronRight);
      await show(null);
      expect(shapes(row("Smoking"))).toEqual(unread);
    });
  });

  describe("what a row says", () => {
    it("says nothing under one that can be added as it is: its place says it", async () => {
      await show(held());
      for (const title of TITLES) expectBare(title);
    });

    it("asks for the own answer first where it is missing, but never of the distance", async () => {
      await show(held(), {});
      for (const title of TITLES.slice(0, -1)) expectValue(title, "Share yours first");
      expectBare("Distance");
    });

    it.each([
      ["one answer, as a filter says it", "smoking", ["never"], "Smoking", "Never"],
      [
        "the answers in the registry's order, whatever order they were stored in",
        "smoking",
        ["quitting", "never"],
        "Smoking",
        "Never, Quitting",
      ],
      ["kids as somebody else's", "hasKids", ["yes_with_me"], "Kids", "Kids at home"],
      [
        "wanting kids as somebody else's",
        "wantsKids",
        ["want"],
        "Kids in the future",
        "Wants kids",
      ],
      ["the parties", "politics", ["vihr", "none_of_them"], "Parties", "Greens, None of them"],
      [
        "the views on drug use as somebody else's, from no to yes",
        "drugsAttitude",
        ["fine_with_it", "not_ok", "not_for_me"],
        "Views on drug use",
        "Not OK with it, Not into it but doesn't mind, Fine with it",
      ],
      ["two beliefs", "religion", ["atheist", "agnostic"], "Religion", "Agnostic, Atheist"],
      ["a relation in its button's words", "height", ["taller"], "Height", "Taller than me"],
      ["a band alone", "distance", ["nearby"], "Distance", "Near you"],
      ["the bands by the farthest", "distance", ["nearby", "close"], "Distance", "Close to you"],
      [
        "three answers in full",
        "languages",
        ["fi", "sv", "en"],
        "Languages",
        "Finnish, Swedish, English",
      ],
      [
        "four as three and how many more",
        "languages",
        ["fi", "sv", "en", "de"],
        "Languages",
        "Finnish, Swedish, English and 1 more",
      ],
    ])("says %s", async (_what, field, accept, title, words) => {
      await show(held(filter(field, accept)));
      expectValue(title, words);
    });

    it("keeps a row short however many a filter takes: sixty is the contract's", async () => {
      const accept = ["fi", "sv", "en", "de", "fr", "es", "it", "ru", "et", "so"];
      await show(held(filter("languages", accept)));
      expectValue("Languages", "Finnish, Swedish, English and 7 more");
    });

    it("says a filter is paused in words, naming no answer, and leaves the others as they are", async () => {
      await show(held(filter("smoking", ["never"], true), filter("hasKids", ["no"])), {
        hasKids: "no",
      } as ProfileFields);
      expectValue("Smoking", "Paused until you answer it yourself.");
      expectValue("Kids", "No kids");
      expect(screen.queryByText("Never")).toBeNull();
    });

    it("asks for the own answer of somebody who would not say: a refusal is none (#958)", async () => {
      await show(held(), {
        ...ANSWERED,
        hasKids: "prefer_not_to_say",
        smoking: "prefer_not_to_say",
      } as ProfileFields);
      expectValue("Kids", "Share yours first");
      expectValue("Smoking", "Share yours first");
      expectBare("Kids in the future");
    });

    it("says nothing when the deal-breakers could not be read: a row's screen says why", async () => {
      await show(null);
      for (const title of TITLES) expectBare(title);
    });
  });

  describe("where a row goes", () => {
    const pressed = async () => {
      for (const title of TITLES) await press(row(title));
      return router.push.mock.calls.map(([path]) => path);
    };
    const later = (field: string) => ({
      pathname: "/profile/later/[field]",
      params: { field, once: "1" },
    });

    it("opens each one's own screen where the own answer is given", async () => {
      await show(held());
      expect(await pressed()).toEqual([
        "/profile/deal-breakers/monogamy",
        "/profile/deal-breakers/hasKids",
        "/profile/deal-breakers/wantsKids",
        "/profile/deal-breakers/smoking",
        "/profile/deal-breakers/languages",
        "/profile/deal-breakers/drugsAttitude",
        "/profile/deal-breakers/height",
        "/profile/deal-breakers/politics",
        "/profile/deal-breakers/religion",
        "/profile/deal-breakers/distance",
      ]);
    });

    it("opens the question itself where the row says Share yours first, and the distance asks none (#581)", async () => {
      await show(held(), {});
      expect(await pressed()).toEqual([
        { pathname: "/profile/section/[id]", params: { id: "monogamy", once: "1" } },
        later("hasKids"),
        later("wantsKids"),
        later("smoking"),
        later("languages"),
        later("drugsAttitude"),
        later("height"),
        later("politics"),
        later("religion"),
        "/profile/deal-breakers/distance",
      ]);
    });

    it("keeps a paused filter's screen, which says why it is paused and takes it off", async () => {
      await show(held(filter("smoking", ["never"], true)), {});
      await press(row("Smoking"));
      expect(router.push.mock.calls).toEqual([["/profile/deal-breakers/smoking"]]);
    });

    it("opens the screen of a filter whose own answer is gone before the API says it is paused", async () => {
      // A filter there is, so a screen to come to: the question would leave it unseen.
      await show(held(filter("hasKids", ["no"])), {});
      await press(row("Kids"));
      expect(router.push.mock.calls).toEqual([["/profile/deal-breakers/hasKids"]]);
    });

    it("opens the screen with nothing read, which says what failed: nothing says Share yours first", async () => {
      await show(null, {});
      await press(row("Smoking"));
      await press(row("Distance"));
      expect(router.push.mock.calls).toEqual([
        ["/profile/deal-breakers/smoking"],
        ["/profile/deal-breakers/distance"],
      ]);
    });
  });

  it.each([
    [
      "fi-FI",
      [
        ["Tupakointi", "Ei koskaan"],
        ["Lapset tulevaisuudessa", "Vastaa ensin itse"],
        ["Kielet", "Suomi, Ruotsi, Englanti ja 1 muu"],
        ["Suhtautuminen huumeisiin", "Ei hyväksy, Ei itselle mutta muille ok"],
        ["Pituus", "Raja ei ole käytössä, ennen kuin vastaat itse."],
        ["Etäisyys", "Melko lähellä sinua"],
      ],
    ],
    [
      "sv-FI",
      [
        ["Rökning", "Aldrig"],
        ["Barn i framtiden", "Svara själv först"],
        ["Språk", "Finska, Svenska, Engelska och 1 till"],
        [
          "Inställning till droger",
          "Tycker inte att det är okej, Inte intresserad själv men har inget emot det",
        ],
        ["Längd", "Pausad tills du själv svarar på frågan."],
        ["Avstånd", "Ganska nära dig"],
      ],
    ],
  ])("speaks %s", async (tag, rows) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    try {
      await show(
        held(
          filter("smoking", ["never"]),
          filter("languages", ["fi", "sv", "en", "de"]),
          filter("drugsAttitude", ["not_ok", "not_for_me"]),
          filter("height", ["taller"], true),
          filter("distance", ["nearby", "close"]),
        ),
        { hasKids: "no", smoking: "never", languages: ["fi"] } as ProfileFields,
      );
      for (const [title, value] of rows) expectValue(title as string, value as string);
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
  });
});

describe("ownAnswerPath", () => {
  it("opens a field of the later screens for one answer, and the rest in the section that holds it", () => {
    expect(ownAnswerPath("smoking")).toEqual({
      pathname: "/profile/later/[field]",
      params: { field: "smoking", once: "1" },
    });
    expect(ownAnswerPath("height")).toEqual({
      pathname: "/profile/later/[field]",
      params: { field: "height", once: "1" },
    });
    expect(ownAnswerPath("monogamy")).toEqual({
      pathname: "/profile/section/[id]",
      params: { id: "monogamy", once: "1" },
    });
  });
});

describe("isOpenToFilter", () => {
  it("asks for the own answer of a field, and none of the distance", () => {
    expect(isOpenToFilter("smoking", {})).toBe(false);
    expect(isOpenToFilter("smoking", { smoking: "never" })).toBe(true);
    expect(isOpenToFilter("distance", {})).toBe(true);
  });

  it("takes no refusal to say for an answer (#958)", () => {
    expect(isOpenToFilter("smoking", { smoking: "prefer_not_to_say" })).toBe(false);
    expect(isOpenToFilter("hasKids", { hasKids: "prefer_not_to_say" })).toBe(false);
  });
});
