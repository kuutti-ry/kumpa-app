import {
  GUILD_OPTIONS,
  type HiddenField,
  PARTY_OPTIONS,
  type ProfileFieldKey,
  type ProfileFields,
  ProfileUpdate,
  UNIVERSITIES,
} from "@kuutti/schema";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import fc from "fast-check";
import { useState } from "react";
import { AccessibilityInfo, StyleSheet } from "react-native";
import { Ink } from "@/components/ui/ink";
import { a11yProblems, type HostNode, optionName, pressables } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import {
  FieldEditor,
  OptionSearch,
  optionTextKey,
  toggled,
  visibleOptions,
  withoutStrayGuilds,
} from "./FieldEditor";
import { optionGlyph } from "./glyphs";

// The drawing itself, watched for the colour it is given: a class leaves no
// trace on what jest draws.
jest.mock("@/components/ui/ink", () => {
  const actual = jest.requireActual("@/components/ui/ink");
  return { ...actual, Ink: jest.fn(actual.Ink) };
});

// One field of the registry as the person answers it (#47, #148, ADR-019):
// a setting as a switch, choices as radios or checkboxes, a pill each or a row
// over the whole width, a short text, a number on a slider or between two
// buttons, and a search over a long list.

/** The names of the radio groups on the screen, each a plain view that a role query would leave out. */
const radioGroups = () =>
  screen.container
    .queryAll(
      (node) => typeof node.type === "string" && node.props.accessibilityRole === "radiogroup",
    )
    .map((node) => String(node.props.accessibilityLabel));

/** The draft the editor works on, as the screens hold it; `fields` is what it holds now, `patches` every update it asked for. */
let fields: ProfileFields = {};
let hiddenFields: readonly HiddenField[] | undefined;
let patches: unknown[] = [];
function Harness({
  field,
  initial,
  hidden,
}: {
  field: ProfileFieldKey;
  initial: ProfileFields;
  hidden?: HiddenField[];
}) {
  const [draft, setDraft] = useState<{ fields: ProfileFields; hiddenFields?: HiddenField[] }>({
    fields: initial,
    hiddenFields: hidden,
  });
  fields = draft.fields;
  hiddenFields = draft.hiddenFields;
  return (
    <FieldEditor
      field={field}
      draft={draft}
      update={(patch) => {
        patches.push(patch);
        setDraft((previous) => ({ ...previous, ...patch }));
      }}
    />
  );
}
const show = (field: ProfileFieldKey, initial: ProfileFields = {}, hidden?: HiddenField[]) =>
  renderWithTheme(<Harness field={field} initial={initial} hidden={hidden} />);
/** What an option is to a screen reader: a radio where one answer stands, a checkbox where several do. */
const OPTION = /^(radio|checkbox)$/;
const option = (words: string) => screen.getByRole(OPTION, { name: optionName(words) });
const noOption = (words: string) =>
  screen.queryByRole(OPTION, { name: optionName(words) }) === null;
/** The options on the screen: every radio and checkbox but the card's own, "Show on my card: …" (#863). */
const options = () =>
  screen
    .queryAllByRole(OPTION)
    .filter((node) => !String(node.props.accessibilityLabel).startsWith("Show on my card:"));
/** The shapes drawn on an option before its glyph and words: its mark. */
const marks = (name: string) =>
  option(name)
    .queryAll((node) => /^RNSVG(Circle|Rect|Path)$/.test(String(node.type)))
    .map((node) => [node.type, node.props.d ?? node.props.r ?? node.props.width]);
/** A screen reader running: a number is a minus and a plus, not a slider (`usePlainButtons`, #861). */
const reader = (on: boolean) =>
  (AccessibilityInfo.isScreenReaderEnabled as jest.Mock).mockResolvedValue(on);
const chosen = (name: string) => option(name).props.accessibilityState?.checked;

beforeEach(() => {
  reader(false);
  fields = {};
  hiddenFields = undefined;
  patches = [];
});

describe("FieldEditor: a setting", () => {
  it("is a labelled switch that sets the flag, and takes it away again when turned off", async () => {
    await show("hideFromField");
    const toggle = screen.getByRole("switch", { name: "Hide me from people in my field" });
    expect(toggle.props.accessibilityState).toMatchObject({ checked: false });
    await fireEvent.press(toggle);
    expect(fields).toEqual({ hideFromField: true });
    await fireEvent.press(screen.getByRole("switch", { name: "Hide me from people in my field" }));
    expect(fields).toEqual({});
  });
});

describe("FieldEditor: what the card shows (#515, #863)", () => {
  const SMOKING = "Show on my card: Smoking";
  const USED = "Hidden from your card. Still used for matching.";
  const NOT_USED = "Hidden from your card.";
  const NEVER = "Never on your card. Only used for matching.";
  const WORDS = "Show on my card";
  const box = (name: string) => screen.getByRole("checkbox", { name });
  const ticked = (name: string) => box(name).props.accessibilityState?.checked;

  afterEach(() => jest.restoreAllMocks());

  it("offers a ticked box on an unanswered field: an answer would show", async () => {
    await show("smoking");
    expect(ticked(SMOKING)).toBe(true);
    expect(screen.getByText(WORDS)).toBeTruthy();
    expect(screen.queryByText(USED)).toBeNull();
  });

  it("keeps the box ticked once there is an answer, with no line under it and no Hide button", async () => {
    await show("smoking");
    await fireEvent.press(option("Never"));
    expect(ticked(SMOKING)).toBe(true);
    expect(screen.queryByText(USED)).toBeNull();
    expect(screen.queryByText("Hide")).toBeNull();
    expect(screen.queryByRole("button", { name: /your card/ })).toBeNull();
  });

  it("hides the answer and keeps it, and says what that means, with the box unticked", async () => {
    const said = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
    await show("smoking", { smoking: "never" });
    await fireEvent.press(box(SMOKING));
    expect(hiddenFields).toEqual(["smoking"]);
    expect(fields).toEqual({ smoking: "never" });
    expect(ticked(SMOKING)).toBe(false);
    expect(screen.getByText(USED)).toBeTruthy();
    expect(screen.getByText(WORDS)).toBeTruthy();
    expect(chosen("Never")).toBe(true);
    expect(said).toHaveBeenCalledWith(USED);
  });

  it("shows a hidden answer again, the rest of the set as it was", async () => {
    const said = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
    await show("smoking", { smoking: "never" }, ["height", "smoking"]);
    expect(ticked(SMOKING)).toBe(false);
    await fireEvent.press(box(SMOKING));
    expect(hiddenFields).toEqual(["height"]);
    expect(ticked(SMOKING)).toBe(true);
    expect(screen.queryByText(USED)).toBeNull();
    expect(said).toHaveBeenCalledWith("Back on your card.");
  });

  it("can be unticked before there is an answer, with nothing said to be hidden until there is", async () => {
    await show("smoking");
    await fireEvent.press(box(SMOKING));
    expect(hiddenFields).toEqual(["smoking"]);
    expect(ticked(SMOKING)).toBe(false);
    expect(screen.queryByText(USED)).toBeNull();
    await fireEvent.press(option("Never"));
    expect(screen.getByText(USED)).toBeTruthy();
  });

  it.each([
    ["intent", { intent: "casual" }, USED],
    ["languages", { languages: ["fi"] }, USED],
    ["monogamy", { monogamy: "monogamous" }, USED],
    ["hobbies", { hobbies: ["sauna"] }, NOT_USED],
    ["height", { height: 171 }, USED],
    ["politics", { politics: ["vas"] }, NOT_USED],
    ["religion", { religion: "atheist" }, NOT_USED],
    ["occupationTitle", { occupationTitle: "Nurse" }, NOT_USED],
    ["university", { university: ["aalto"] }, NOT_USED],
    ["guild", { university: ["aalto"], guild: ["aalto_fyysikkokilta"] }, NOT_USED],
  ] satisfies [ProfileFieldKey, ProfileFields, string][])(
    "says matching still reads a hidden %s only where it does",
    async (field, initial, line) => {
      await show(field, initial, [field]);
      expect(screen.getByText(line)).toBeTruthy();
      expect(screen.queryByText(line === USED ? NOT_USED : USED)).toBeNull();
    },
  );

  it.each([
    ["education", { education: "kandi" }],
    ["drinking", {}],
    ["drugsAttitude", { drugsAttitude: "not_my_thing" }],
  ] as const)(
    "says %s is never on a card, answered or not, with no box to tick",
    async (field, initial) => {
      await show(field, initial);
      expect(screen.getByText(NEVER)).toBeTruthy();
      expect(screen.queryByRole("checkbox")).toBeNull();
      expect(screen.queryByText(WORDS)).toBeNull();
    },
  );

  it("leaves a setting as it was: no box and no line", async () => {
    await show("hideFromField", { hideFromField: true });
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByText(NEVER)).toBeNull();
  });

  it("says a field of study is hidden under the setting, with nothing to tick", async () => {
    await show("field", { field: ["tech"], hideFromField: true });
    expect(screen.getByText(NOT_USED)).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /^Show on my card/ })).toBeNull();
  });

  it("offers the box on a field of study again without the setting", async () => {
    await show("field", { field: ["tech"] });
    expect(screen.getAllByRole("checkbox", { name: /^Show on my card/ })).toHaveLength(1);
    expect(screen.getByText(WORDS)).toBeTruthy();
    expect(screen.queryByText(NOT_USED)).toBeNull();
  });

  it("keeps a cleared answer's place in the set: answered again, it is hidden again, and says so", async () => {
    await show("smoking", { smoking: "never" }, ["smoking"]);
    await fireEvent.press(option("Never"));
    expect(fields).toEqual({});
    expect(hiddenFields).toEqual(["smoking"]);
    expect(screen.queryByText(USED)).toBeNull();
    expect(ticked(SMOKING)).toBe(false);
    await fireEvent.press(option("Sometimes"));
    expect(screen.getByText(USED)).toBeTruthy();
    expect(ticked(SMOKING)).toBe(false);
  });

  it("starts the hidden set from nothing on a draft that has none", async () => {
    await show("height", { height: 171 });
    expect(hiddenFields).toBeUndefined();
    await fireEvent.press(box("Show on my card: Height"));
    expect(hiddenFields).toEqual(["height"]);
  });

  it("offers it on a short text too", async () => {
    await show("occupationTitle", { occupationTitle: "Nurse" });
    expect(ticked("Show on my card: Job title")).toBe(true);
  });

  it("is a labelled checkbox with a 44 pt target, in both states", async () => {
    await show("smoking", { smoking: "never" });
    expect(pressables(screen.toJSON() as HostNode).flatMap((n) => a11yProblems(n))).toEqual([]);
    await fireEvent.press(box(SMOKING));
    expect(pressables(screen.toJSON() as HostNode).flatMap((n) => a11yProblems(n))).toEqual([]);
  });

  it.each([
    ["fi-FI", "Tupakointi"],
    ["sv-FI", "Rökning"],
  ])("names the box by its field in %s, with no English left", async (tag, field) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    try {
      await show("smoking", { smoking: "never" }, ["smoking"]);
      const name = screen.getByRole("checkbox").props.accessibilityLabel;
      expect(name).toContain(field);
      expect(name).not.toMatch(/Show on/);
      expect(screen.queryByText(WORDS)).toBeNull();
      expect(screen.queryByText(USED)).toBeNull();
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
  });
});

describe("FieldEditor: what is drawn round a field (#863)", () => {
  it("has its name over it, and leaves it out where the screen's title asks it", async () => {
    await show("smoking");
    expect(screen.getByText("Smoking")).toBeTruthy();
    await renderWithTheme(
      <FieldEditor field="smoking" draft={{ fields: {} }} update={jest.fn()} untitled />,
    );
    expect(screen.queryByText("Smoking")).toBeNull();
    expect(option("Never")).toBeTruthy();
  });

  it("shows an example in the job title's empty box", async () => {
    await show("occupationTitle");
    expect(screen.getByLabelText("Job title").props.placeholder).toBe("For example nurse");
  });

  it("draws a mark on every option, a circle for one answer and a box for several", async () => {
    await show("smoking", { smoking: "never" });
    const one = marks("Never");
    const other = marks("Sometimes");
    await show("pets", { pets: ["dog"] });
    const box = marks("Dog");
    const empty = marks("Cat");
    // Four different drawings: the kind of question and whether it is chosen.
    expect(new Set([one, other, box, empty].map((mark) => JSON.stringify(mark))).size).toBe(4);
    for (const mark of [one, other, box, empty]) expect(mark).not.toEqual([]);
  });
});

describe("FieldEditor: on a screen that says over its button what a card shows (#863)", () => {
  const alone = (field: ProfileFieldKey) =>
    renderWithTheme(
      <FieldEditor field={field} draft={{ fields: {} }} update={jest.fn()} lineApart />,
    );
  /** The white cards drawn round the options. */
  const cards = () =>
    screen.container.queryAll(
      (node) =>
        typeof node.type === "string" &&
        String(node.props.className ?? "")
          .split(" ")
          .includes("bg-card"),
    ).length;

  it.each(["intent", "politics", "height", "hobbies"] as const)(
    "leaves the box to it: %s",
    async (field) => {
      await alone(field);
      expect(screen.queryByText("Show on my card")).toBeNull();
    },
  );

  it("draws no empty card after the hobbies when the search leaves out the last of them", async () => {
    await alone("hobbies");
    await fireEvent.changeText(screen.getByLabelText("Search"), "yoga");
    expect(screen.getByRole("checkbox", { name: "Yoga" })).toBeTruthy();
    const found = cards();
    await screen.unmount();
    await show("hobbies");
    await fireEvent.changeText(screen.getByLabelText("Search"), "yoga");
    // The box's own card is the one more.
    expect(cards()).toBe(found + 1);
  });
});

describe("FieldEditor: one choice", () => {
  it("chooses an option, changes it, and clears it when the chosen one is pressed again", async () => {
    await show("smoking");
    expect(screen.getByText("Smoking")).toBeTruthy();
    await fireEvent.press(option("Never"));
    expect(fields).toEqual({ smoking: "never" });
    expect(chosen("Never")).toBe(true);
    await fireEvent.press(option("Sometimes"));
    expect(fields).toEqual({ smoking: "sometimes" });
    expect(chosen("Never")).toBe(false);
    await fireEvent.press(option("Sometimes"));
    expect(fields).toEqual({});
    expect(pressables(screen.toJSON() as HostNode).flatMap((n) => a11yProblems(n))).toEqual([]);
  });

  it.each([
    ["an info answer", "monogamy", { monogamy: "monogamous" }, "Monogamous"],
    ["a soft answer", "drinking", { drinking: "rarely" }, "Rarely"],
  ] satisfies [string, ProfileFieldKey, ProfileFields, string][])(
    "still clears %s when the chosen one is pressed again",
    async (_what, field, initial, name) => {
      await show(field, initial);
      expect(chosen(name)).toBe(true);
      await fireEvent.press(option(name));
      expect(fields).toEqual({});
      expect(chosen(name)).toBe(false);
    },
  );
});

describe("FieldEditor: the shape of its options", () => {
  const least = (words: string) =>
    (StyleSheet.flatten(option(words).props.style) as { minHeight?: number }).minHeight;

  it("draws one answer as radios, in a group the field names", async () => {
    await show("smoking", { smoking: "never" });
    expect(screen.getByLabelText("Smoking").props.accessibilityRole).toBe("radiogroup");
    expect(screen.getAllByRole("radio").map((row) => row.props.accessibilityLabel)).toEqual([
      "✓ Never",
      "Sometimes",
      "While drinking",
      "Regularly",
      "Quitting",
      "Vaping",
    ]);
    // The tick is in the name alone; what is drawn is the filled circle and the word (#863).
    expect(screen.getByText("Never")).toBeTruthy();
    expect(screen.queryByText("✓ Never")).toBeNull();
    // What the card shows is a box of its own, outside the group.
    expect(screen.getByRole("checkbox", { name: "Show on my card: Smoking" })).toBeTruthy();
    expect(pressables(screen.toJSON() as HostNode).flatMap((n) => a11yProblems(n))).toEqual([]);
  });

  it("draws several answers as checkboxes, with no group that says one goes", async () => {
    await show("pets");
    expect(screen.queryByRole("radio")).toBeNull();
    expect(radioGroups()).toEqual([]);
    expect(options()).toHaveLength(5);
    expect(pressables(screen.toJSON() as HostNode).flatMap((n) => a11yProblems(n))).toEqual([]);
  });

  it.each([
    ["what one is here for", "intent", "Looking for", "Something casual", 4],
    ["the word for one's gender", "identityLabel", "Identity", "Genderqueer", 7],
  ] as const)(
    "draws %s as radios over the whole width",
    async (_what, field, question, word, count) => {
      await show(field);
      expect(radioGroups()).toEqual([question]);
      expect(screen.getAllByRole("radio")).toHaveLength(count);
      expect(least(word)).toBe(52);
      expect(pressables(screen.toJSON() as HostNode).flatMap((n) => a11yProblems(n))).toEqual([]);
    },
  );

  it.each([
    ["the parties", "politics", "Greens", "checkbox"],
    ["the stances", "religion", "Agnostic", "radio"],
    ["the star signs", "zodiac", "Corgi", "radio"],
    ["the fields", "field", "Something else", "checkbox"],
    ["the languages", "languages", "Finnish", "checkbox"],
    ["the hobbies", "hobbies", "Yoga", "checkbox"],
  ] as const)("draws %s as pills, each what its mark shows", async (_what, field, word, role) => {
    await show(field);
    expect(option(word).props.accessibilityRole).toBe(role);
    expect(least(word)).toBe(44);
    expect(screen.queryByRole("button", { name: word })).toBeNull();
  });

  it("reads more children once there are kids", async () => {
    await show("wantsKids", { hasKids: "yes_with_me" } as ProfileFields);
    expect(option("Want more")).toBeTruthy();
    expect(noOption("Want kids")).toBe(true);
  });

  it("leaves a number, a short text and a setting as they are", async () => {
    await show("height", { height: 170 } as ProfileFields);
    expect(screen.getByRole("adjustable", { name: "Height" })).toBeTruthy();
    await show("occupationTitle");
    expect(screen.getByLabelText("Job title")).toBeTruthy();
    await show("hideFromField");
    expect(screen.getByRole("switch", { name: "Hide me from people in my field" })).toBeTruthy();
    expect(options()).toEqual([]);
  });

  it.each([
    ["fi-FI", "Tupakointi", "En koskaan"],
    ["sv-FI", "Rökning", "Aldrig"],
  ])("names the group and its options in %s", async (tag, title, never) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    try {
      await show("smoking");
      expect(screen.getByLabelText(title).props.accessibilityRole).toBe("radiogroup");
      expect(option(never)).toBeTruthy();
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
  });
});

describe("FieldEditor: one hard choice (#542)", () => {
  const CASUAL = "Something casual";
  const LONG_TERM = "Something long-term";

  it("stays chosen when pressed again, asking for no update: without it the person is back in onboarding", async () => {
    await show("intent", { intent: "casual" });
    await fireEvent.press(option(CASUAL));
    expect(chosen(CASUAL)).toBe(true);
    expect(fields).toEqual({ intent: "casual" });
    expect(patches).toEqual([]);
  });

  it("changes to another option, and that one stays in its turn", async () => {
    await show("intent", { intent: "casual" });
    await fireEvent.press(option(LONG_TERM));
    expect(fields).toEqual({ intent: "long_term" });
    expect(chosen(LONG_TERM)).toBe(true);
    expect(chosen(CASUAL)).toBe(false);
    await fireEvent.press(option(LONG_TERM));
    expect(fields).toEqual({ intent: "long_term" });
    expect(patches).toEqual([{ fields: { intent: "long_term" } }]);
  });

  it("takes a first answer as any choice does", async () => {
    await show("intent");
    await fireEvent.press(option(CASUAL));
    expect(fields).toEqual({ intent: "casual" });
    expect(chosen(CASUAL)).toBe(true);
  });

  it("still hides and shows, and a hidden answer stays chosen when pressed again", async () => {
    const box = () => screen.getByRole("checkbox", { name: "Show on my card: Looking for" });
    await show("intent", { intent: "casual" });
    await fireEvent.press(box());
    expect(hiddenFields).toEqual(["intent"]);
    await fireEvent.press(option(CASUAL));
    expect(fields).toEqual({ intent: "casual" });
    expect(hiddenFields).toEqual(["intent"]);
    await fireEvent.press(box());
    expect(hiddenFields).toEqual([]);
    expect(fields).toEqual({ intent: "casual" });
  });
});

describe("FieldEditor: several choices", () => {
  it("adds and removes options, and drops the field when the last one goes", async () => {
    await show("pets");
    await fireEvent.press(option("Dog"));
    await fireEvent.press(option("Cat"));
    expect(fields).toEqual({ pets: ["dog", "cat"] });
    await fireEvent.press(option("Dog"));
    expect(fields).toEqual({ pets: ["cat"] });
    await fireEvent.press(option("Cat"));
    expect(fields).toEqual({});
  });

  it("takes as many as one likes: a sixth language and a fourth line of work join (#239)", async () => {
    const five = ["fi", "sv", "en", "es", "de"];
    await show("languages", { languages: five } as ProfileFields);
    await fireEvent.changeText(screen.getByLabelText("Search"), "fren");
    await fireEvent.press(option("French"));
    expect(fields).toEqual({ languages: [...five, "fr"] });
    expect(chosen("French")).toBe(true);
  });

  it("takes every hobby across the groups, with no cap (#239)", async () => {
    const many = ["hiking", "gym", "cooking", "reading", "board_games", "sauna"];
    await show("hobbies", { hobbies: many } as ProfileFields);
    await fireEvent.press(option("Yoga"));
    expect(fields).toEqual({ hobbies: [...many, "yoga"] });
  });

  it("lets 'None of them' stand alone: it clears the parties, and a party clears it (#239)", async () => {
    await show("politics", { politics: ["kok", "vihr"] } as ProfileFields);
    await fireEvent.press(option("None of them"));
    expect(fields).toEqual({ politics: ["none_of_them"] });
    expect(chosen("National Coalition Party")).toBe(false);
    expect(chosen("None of them")).toBe(true);
    await fireEvent.press(option("Greens"));
    expect(fields).toEqual({ politics: ["vihr"] });
    expect(chosen("None of them")).toBe(false);
    await fireEvent.press(option("Greens"));
    expect(fields).toEqual({});
  });

  it("lets 'No snus or pouches' stand alone, and takes snus and pouches together (#239)", async () => {
    await show("nicotine");
    await fireEvent.press(option("Snus"));
    await fireEvent.press(option("Nicotine pouches"));
    expect(fields).toEqual({ nicotine: ["snus", "pouches"] });
    await fireEvent.press(option("No snus or pouches"));
    expect(fields).toEqual({ nicotine: ["none"] });
    await fireEvent.press(option("Snus"));
    expect(fields).toEqual({ nicotine: ["snus"] });
  });

  it("offers vaping among the ways of smoking (#239)", async () => {
    await show("smoking");
    await fireEvent.press(option("Vaping"));
    expect(fields).toEqual({ smoking: "vaping" });
  });

  it("offers non-religious among the stances, between spiritual and agnostic (#509)", async () => {
    await show("religion");
    const stances = screen.getAllByText(/^(Spiritual|Non-religious|Agnostic)$/);
    expect(stances.map((chip) => chip.props.children)).toEqual([
      "Spiritual",
      "Non-religious",
      "Agnostic",
    ]);
    await fireEvent.press(option("Non-religious"));
    expect(fields).toEqual({ religion: "non_religious" });
  });

  it("no longer offers the coffee party (#239)", async () => {
    await show("politics");
    expect(noOption("The Coffee Party")).toBe(true);
    expect(options()).toHaveLength(11);
  });

  it("puts a glyph before a party's name and still names the option by the party alone", async () => {
    await show("politics");
    const party = option("National Coalition Party");
    expect(party.props.accessibilityLabel).toBe("National Coalition Party");
    await fireEvent.press(party);
    expect(fields).toEqual({ politics: ["kok"] });
  });

  // In high contrast a chosen option is dark, and a mark in the ink would be lost on it.
  it("draws a party's mark in the colour of its words, chosen or not", async () => {
    const drawn = jest.mocked(Ink);
    drawn.mockClear();
    await show("politics", { politics: ["kok"] });
    const colours = Object.fromEntries(
      drawn.mock.calls.map(([{ source, className }]) => [
        PARTY_OPTIONS.find((party) => optionGlyph("politics", party) === source),
        className,
      ]),
    );
    expect(colours.kok).toBe("h-5 w-5 text-chosen-foreground");
    expect(colours.vihr).toBe("h-5 w-5 text-foreground");
  });
});

describe("FieldEditor: a long list", () => {
  it("offers a search that narrows the options to the matching ones", async () => {
    await show("languages");
    expect(option("Finnish")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Search"), "  GERM ");
    expect(option("German")).toBeTruthy();
    expect(noOption("Finnish")).toBe(true);
  });

  it("shows the hobbies in their groups, hides a group with no match, and keeps something else apart", async () => {
    await show("hobbies");
    expect(screen.getByText("Outdoors")).toBeTruthy();
    expect(option("Something else")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Search"), "yoga");
    expect(option("Yoga")).toBeTruthy();
    expect(screen.queryByText("Outdoors")).toBeNull();
    expect(noOption("Something else")).toBe(true);
    await fireEvent.changeText(screen.getByLabelText("Search"), "something");
    expect(option("Something else")).toBeTruthy();
    expect(noOption("Yoga")).toBe(true);
  });

  it("puts the search over a list shown whole, and under the first options of a longer one", async () => {
    const order = () => {
      const tree = JSON.stringify(screen.toJSON());
      return (
        tree.indexOf('"accessibilityLabel":"Search"') -
        tree.indexOf('"accessibilityRole":"checkbox"')
      );
    };
    await show("field");
    expect(order()).toBeLessThan(0);
    await show("languages");
    expect(order()).toBeGreaterThan(0);
  });

  it("offers no search over a short list", async () => {
    await show("smoking");
    expect(screen.queryByLabelText("Search")).toBeNull();
  });

  it.each([
    ["zodiac", "Corgi"],
    ["politics", "None of them"],
  ] as const)(
    "offers no search over the %s, whose every option fits a screen (#239)",
    async (field, last) => {
      await show(field);
      expect(screen.queryByLabelText("Search")).toBeNull();
      expect(option(last)).toBeTruthy();
    },
  );

  it("offers a search over the fields of study or work, seventeen since they are one list (#863)", async () => {
    await show("field");
    expect(options()).toHaveLength(17);
    await fireEvent.changeText(screen.getByLabelText("Search"), "logist");
    expect(options()).toHaveLength(1);
    expect(option("Transport and logistics")).toBeTruthy();
  });

  it("leads the languages with ten and the chosen, and finds the rest by search (#239)", async () => {
    await show("languages", { languages: ["de"] } as ProfileFields);
    for (const name of ["Finnish", "Swedish", "English", "Russian", "Somali", "German"]) {
      expect(option(name)).toBeTruthy();
    }
    // Vietnamese is eleventh: found by search only.
    expect(noOption("Vietnamese")).toBe(true);
    expect(noOption("French")).toBe(true);
    await fireEvent.changeText(screen.getByLabelText("Search"), "viet");
    await fireEvent.press(option("Vietnamese"));
    expect(fields).toEqual({ languages: ["de", "vi"] });
    // Chosen, it stays in view once the search is emptied.
    await fireEvent.changeText(screen.getByLabelText("Search"), "");
    expect(chosen("Vietnamese")).toBe(true);
    expect(noOption("French")).toBe(true);
  });

  it("offers Another language only once a search finds no language of the list, and keeps it in view once chosen (#616)", async () => {
    await show("languages");
    expect(noOption("Another language")).toBe(true);
    // A search that finds a language of the list offers that one alone.
    await fireEvent.changeText(screen.getByLabelText("Search"), "another");
    expect(option("Another language")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Search"), "germ");
    expect(option("German")).toBeTruthy();
    expect(noOption("Another language")).toBe(true);
    await fireEvent.changeText(screen.getByLabelText("Search"), "Icelandic");
    await fireEvent.press(option("Another language"));
    expect(fields).toEqual({ languages: ["other"] });
    await fireEvent.changeText(screen.getByLabelText("Search"), "");
    expect(chosen("Another language")).toBe(true);
  });

  it.each([
    ["sign language", ["Finnish Sign Language", "Finland-Swedish Sign Language"]],
    ["sami", ["Northern Sami", "Inari Sami", "Skolt Sami"]],
    ["karel", ["Karelian"]],
    ["romani", ["Finnish Romani", "Romanian"]],
  ] as const)("finds Finland's own languages by a search for %s (#616)", async (search, found) => {
    await show("languages");
    await fireEvent.changeText(screen.getByLabelText("Search"), search);
    for (const name of found) expect(option(name)).toBeTruthy();
    expect(noOption("Finnish")).toBe(true);
    expect(noOption("Another language")).toBe(true);
  });

  it("keeps a language beyond the first ten in view once taken back, so it can be chosen again (#239)", async () => {
    await show("languages", { languages: ["fi", "de"] } as ProfileFields);
    await fireEvent.press(option("German"));
    expect(fields).toEqual({ languages: ["fi"] });
    expect(chosen("German")).toBe(false);
    await fireEvent.press(option("German"));
    expect(fields).toEqual({ languages: ["fi", "de"] });
  });
});

describe("FieldEditor: the school and the guild (#677)", () => {
  const ANOTHER = "Another guild";
  /** An option's name or a button's: its label, or the words it holds. */
  type Node = ReturnType<typeof screen.getByRole>;
  const named = (node: Node): string =>
    typeof node.props.accessibilityLabel === "string"
      ? node.props.accessibilityLabel
      : node.children
          .map((child) => (typeof child === "string" ? child : named(child as Node)))
          .join("");
  /** What the picker offers by its words, its options and Other's button, in reading order, without the card's own box. */
  const offered = () =>
    screen
      .queryAllByRole(/^(checkbox|button)$/)
      .map((node) => named(node).replace(/^✓ /, ""))
      .filter((name) => !/^(Show on my card|Näytä kortillani|Visa på mitt kort): /.test(name));
  const SCHOOLS = [
    "University of Helsinki",
    "Aalto University",
    "Hanken School of Economics",
    "University of the Arts Helsinki",
    "Metropolia University of Applied Sciences",
    "Haaga-Helia University of Applied Sciences",
    "Laurea University of Applied Sciences",
    "Arcada University of Applied Sciences",
    "Diaconia University of Applied Sciences",
    "Humak University of Applied Sciences",
  ];
  const FACULTIES = [
    "Faculty of Theology",
    "Faculty of Law",
    "Faculty of Medicine",
    "Faculty of Arts",
    "Faculty of Science",
    "Faculty of Pharmacy",
    "Faculty of Biological and Environmental Sciences",
    "Faculty of Educational Sciences",
    "Faculty of Social Sciences",
    "Faculty of Agriculture and Forestry",
    "Faculty of Veterinary Medicine",
    "Swedish School of Social Science",
  ];
  const LAUREA = [
    "Restonomiopiskelijayhdistys LARE ry",
    "Tradenomiopiskelijat LATO ry",
    "Sosiaalialojen Opiskelijat LASO ry",
    "Tietojenkäsittelyopiskelijat Jenkins ry",
  ];
  const SHS = "Svenska Handelshögskolans Studentkår";

  const OTHER = "Other";
  const expanded = () =>
    screen.getByRole("button", { name: OTHER }).props.accessibilityState?.expanded;

  it("offers the ten schools, then Other, with the search, and takes as many as apply", async () => {
    await show("university");
    expect(offered()).toEqual([...SCHOOLS, OTHER]);
    expect(screen.getByLabelText("Search")).toBeTruthy();
    expect(expanded()).toBe(false);
    await fireEvent.press(option("Aalto University"));
    await fireEvent.press(option("Hanken School of Economics"));
    expect(fields).toEqual({ university: ["aalto", "hanken"] });
    expect(chosen("Aalto University")).toBe(true);
    expect(chosen("University of Helsinki")).toBe(false);
  });

  it("opens the rest of Finland's schools and a school abroad under Other, heard as expanded, and closes them again (#863)", async () => {
    await show("university");
    expect(noOption("Tampere University")).toBe(true);
    await fireEvent.press(screen.getByRole("button", { name: OTHER }));
    expect(expanded()).toBe(true);
    // The ten, Other where it stood, then what it opens: the ministry's thirteen universities less their
    // four and twenty-two UAS less their six, and a school abroad last.
    expect(offered()).toHaveLength(10 + 1 + 25 + 1);
    expect(offered().slice(0, 11)).toEqual([...SCHOOLS, OTHER]);
    expect(offered()[11]).toBe("University of Eastern Finland");
    expect(offered().at(-1)).toBe("University abroad");
    await fireEvent.press(option("Tampere University"));
    await fireEvent.press(option("University abroad"));
    expect(fields).toEqual({ university: ["tuni", "abroad"] });
    // Closed again, what was chosen stays in view, and the rest goes.
    await fireEvent.press(screen.getByRole("button", { name: OTHER }));
    expect(expanded()).toBe(false);
    expect(offered()).toEqual([...SCHOOLS, OTHER, "Tampere University", "University abroad"]);
    expect(chosen("Tampere University")).toBe(true);
    const found = pressables(screen.toJSON() as HostNode);
    expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
  });

  it("shows a school elsewhere that is already the answer with Other closed (#863)", async () => {
    await show("university", { university: ["abroad"] });
    expect(offered()).toEqual([...SCHOOLS, OTHER, "University abroad"]);
    expect(chosen("University abroad")).toBe(true);
  });

  it("finds a school elsewhere by the search, where Other steps aside (#863)", async () => {
    await show("university");
    await fireEvent.changeText(screen.getByLabelText("Search"), "oulu");
    expect(offered()).toEqual(["University of Oulu", "Oulu University of Applied Sciences (Oamk)"]);
    await fireEvent.changeText(screen.getByLabelText("Search"), "");
    expect(offered()).toEqual([...SCHOOLS, OTHER]);
  });

  it.each([
    ["en-US", "Other", "University abroad"],
    ["fi-FI", "Muu", "Yliopisto ulkomailla"],
    ["sv-FI", "Annan", "Universitet utomlands"],
  ])("says Other and a school abroad for a %s reader (#863)", async (tag, other, abroad) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    try {
      await show("university");
      await fireEvent.press(screen.getByRole("button", { name: other }));
      expect(option(abroad)).toBeTruthy();
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
  });

  it.each([
    ["no school", {}],
    ["no school, even with a guild left behind", { guild: ["aalto_fyysikkokilta"] }],
    ["only schools that have no guilds (#863)", { university: ["tuni", "abroad"] }],
  ] satisfies [string, ProfileFields][])(
    "asks no guild of somebody who named %s: nothing is drawn",
    async (_what, initial) => {
      await show("guild", initial);
      expect(screen.queryByText("Guild or student association")).toBeNull();
      expect(offered()).toEqual([]);
      expect(screen.queryByLabelText("Search")).toBeNull();
    },
  );

  it("asks a school's guilds under its name, by their own names in its list's order, another guild last, with no search over a short list", async () => {
    await show("guild", { university: ["laurea"] });
    expect(screen.getByText("Guild or student association")).toBeTruthy();
    expect(screen.getByText("Laurea University of Applied Sciences")).toBeTruthy();
    expect(offered()).toEqual([...LAUREA, ANOTHER]);
    expect(screen.queryByLabelText("Search")).toBeNull();
    // A school with no faculties in its list draws none.
    for (const faculty of FACULTIES) expect(screen.queryByText(faculty)).toBeNull();
    const found = pressables(screen.toJSON() as HostNode);
    expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
  });

  it("asks the union as the one guild of a school whose union lists none", async () => {
    await show("guild", { university: ["hanken"] });
    expect(offered()).toEqual([SHS, ANOTHER]);
  });

  it("takes as many guilds as apply and another guild beside them, and drops the field with the last", async () => {
    await show("guild", { university: ["aalto"] });
    await fireEvent.press(option("Fyysikkokilta (FK)"));
    await fireEvent.press(option(ANOTHER));
    expect(fields).toEqual({
      university: ["aalto"],
      guild: ["aalto_fyysikkokilta", "aalto_other"],
    });
    expect(chosen("Fyysikkokilta (FK)")).toBe(true);
    expect(chosen(ANOTHER)).toBe(true);
    expect(chosen("Teknologföreningen (TF)")).toBe(false);
    await fireEvent.press(option("Fyysikkokilta (FK)"));
    expect(fields).toEqual({ university: ["aalto"], guild: ["aalto_other"] });
    await fireEvent.press(option(ANOTHER));
    expect(fields).toEqual({ university: ["aalto"] });
  });

  it("orders Helsinki's guilds under their faculties, and Mythos under both of its own as one answer", async () => {
    await show("guild", { university: ["helsinki"] });
    expect(screen.getByText("University of Helsinki")).toBeTruthy();
    for (const faculty of FACULTIES) expect(screen.getByText(faculty)).toBeTruthy();
    expect(option("Pykälä ry")).toBeTruthy();
    // 115 guilds, two of them under two faculties, and another guild.
    expect(offered()).toHaveLength(115 + 2 + 1);
    expect(offered().at(-1)).toBe(ANOTHER);
    const twice = screen.getAllByRole("checkbox", { name: optionName("Mythos ry") });
    expect(twice).toHaveLength(2);
    await fireEvent.press(twice[0] as (typeof twice)[number]);
    expect(fields).toEqual({ university: ["helsinki"], guild: ["helsinki_mythos"] });
    for (const chip of screen.getAllByRole("checkbox", { name: optionName("Mythos ry") })) {
      expect(chip.props.accessibilityState?.checked).toBe(true);
    }
    const found = pressables(screen.toJSON() as HostNode);
    expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
  });

  it("searches a long list by the guilds' names, hides a faculty with no match, and keeps another guild whatever is searched for", async () => {
    await show("guild", { university: ["helsinki"] });
    await fireEvent.changeText(screen.getByLabelText("Search"), "  TKO-ä ");
    expect(offered()).toEqual(["TKO-äly ry", ANOTHER]);
    expect(screen.getByText("Faculty of Science")).toBeTruthy();
    expect(screen.queryByText("Faculty of Law")).toBeNull();
    // A search that finds nothing is how one learns the list lacks a guild.
    await fireEvent.changeText(screen.getByLabelText("Search"), "no such guild");
    expect(offered()).toEqual([ANOTHER]);
    expect(screen.getByText("University of Helsinki")).toBeTruthy();
    for (const faculty of FACULTIES) expect(screen.queryByText(faculty)).toBeNull();
    // The words of another guild are no name to search by: it is there anyway.
    await fireEvent.changeText(screen.getByLabelText("Search"), "another");
    expect(offered()).toEqual([ANOTHER]);
    await fireEvent.press(option(ANOTHER));
    expect(fields).toEqual({ university: ["helsinki"], guild: ["helsinki_other"] });
  });

  it.each([
    ["the name its members say", " nude", "Nuoret Designerit Ry (NuDe)"],
    ["its own name", "nuoret des", "Nuoret Designerit Ry (NuDe)"],
    ["the name its members say, whatever the case", "pjk", "Puunjalostajakilta ry (PJK)"],
  ])("finds a guild by %s, and writes both on its chip", async (_what, search, chip) => {
    await show("guild", { university: ["aalto"] });
    await fireEvent.changeText(screen.getByLabelText("Search"), search);
    expect(offered()).toEqual([chip, ANOTHER]);
    await fireEvent.press(option(chip));
    expect(chosen(chip)).toBe(true);
  });

  it("asks each named school's guilds under its own name, in the list's order whichever was named first, another guild of each", async () => {
    await show("guild", { university: ["laurea", "hanken"] });
    expect(offered()).toEqual([SHS, ANOTHER, ...LAUREA, ANOTHER]);
    const tree = JSON.stringify(screen.toJSON());
    expect(tree.indexOf("Hanken School of Economics")).toBeLessThan(
      tree.indexOf("Laurea University of Applied Sciences"),
    );
    const others = screen.getAllByRole("checkbox", { name: optionName(ANOTHER) });
    await fireEvent.press(others[1] as (typeof others)[number]);
    expect(fields).toEqual({ university: ["laurea", "hanken"], guild: ["laurea_other"] });
    expect(
      screen
        .getAllByRole("checkbox", { name: optionName(ANOTHER) })
        .map((chip) => chip.props.accessibilityState?.checked),
    ).toEqual([false, true]);
  });

  it.each([
    ["no search over thirteen", ["uniarts"], false],
    ["a search over fifteen", ["uniarts", "hanken"], true],
    ["a search over Aalto's thirty-six", ["aalto"], true],
  ] satisfies [string, ProfileFields["university"], boolean][])(
    "counts what the named schools offer, not the whole list: %s",
    async (_what, university, searchable) => {
      await show("guild", { university });
      expect(screen.queryByLabelText("Search") !== null).toBe(searchable);
    },
  );

  it.each([
    ["fi-FI", "Aalto-yliopisto", "Muu kilta", "Kilta tai ainejärjestö"],
    ["sv-FI", "Aalto-universitetet", "Annat gille", "Gille eller ämnesförening"],
  ])(
    "names a guild the same in %s, with the school, another guild and the question in the reader's language",
    async (tag, school, another, question) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        await show("guild", { university: ["aalto"] });
        expect(screen.getByText(question)).toBeTruthy();
        expect(screen.getByText(school)).toBeTruthy();
        expect(option("Fyysikkokilta (FK)")).toBeTruthy();
        expect(option("Teknologföreningen (TF)")).toBeTruthy();
        expect(offered().at(-1)).toBe(another);
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    },
  );

  it("takes a school's guilds along when the school is taken back, and keeps the other school's", async () => {
    await show("university", {
      university: ["aalto", "hanken"],
      guild: ["aalto_fyysikkokilta", "hanken_shs", "aalto_other"],
    });
    await fireEvent.press(option("Aalto University"));
    expect(fields).toEqual({ university: ["hanken"], guild: ["hanken_shs"] });
    await fireEvent.press(option("Hanken School of Economics"));
    expect(fields).toEqual({});
  });

  it("keeps the guilds chosen when another school is named", async () => {
    await show("university", { university: ["aalto"], guild: ["aalto_fyysikkokilta"] });
    await fireEvent.press(option("University of Helsinki"));
    expect(fields).toEqual({ university: ["aalto", "helsinki"], guild: ["aalto_fyysikkokilta"] });
  });

  it("leaves every other answer as it was when a school goes", async () => {
    await show("university", {
      university: ["aalto"],
      guild: ["aalto_fyysikkokilta"],
      education: "maisteri",
      field: ["tech"],
    });
    await fireEvent.press(option("Aalto University"));
    expect(fields).toEqual({ education: "maisteri", field: ["tech"] });
  });
});

describe("withoutStrayGuilds (#677)", () => {
  it.each([
    [
      "keeps the guilds of the schools named",
      { university: ["aalto"], guild: ["aalto_ky"] },
      ["aalto_ky"],
    ],
    [
      "drops a guild of a school not named, another guild as any",
      { university: ["hanken"], guild: ["aalto_ky", "hanken_shs", "aalto_other"] },
      ["hanken_shs"],
    ],
    [
      "drops the field with its last guild",
      { university: ["hanken"], guild: ["aalto_ky"] },
      undefined,
    ],
    ["drops every guild with no school named", { guild: ["aalto_ky"] }, undefined],
    ["has nothing to drop with no guild", { university: ["aalto"] }, undefined],
  ] satisfies [string, ProfileFields, ProfileFields["guild"]][])("%s", (_what, fields, guild) => {
    const before: ProfileFields = fields;
    const after = withoutStrayGuilds(before);
    expect(after.guild).toEqual(guild);
    expect("guild" in after).toBe(guild !== undefined);
    expect(after.university).toEqual(before.university);
  });

  it("leaves, of any schools and any guilds, what an update takes: the guilds of the schools named, in their order", () => {
    // The school of a guild read off its id, not through the lookup the function itself asks.
    const schoolOf = (guild: string) =>
      UNIVERSITIES.find((school) => guild.startsWith(`${school}_`));
    fc.assert(
      fc.property(
        fc.shuffledSubarray([...UNIVERSITIES], { maxLength: 4 }),
        fc.shuffledSubarray([...GUILD_OPTIONS], { maxLength: 8 }),
        (university, guild) => {
          const before = {
            intent: "long_term",
            ...(university.length > 0 && { university }),
            ...(guild.length > 0 && { guild }),
          } as ProfileFields;
          const after = withoutStrayGuilds(before);
          const kept = guild.filter((one) => university.some((school) => school === schoolOf(one)));
          expect(after).toEqual({
            intent: "long_term",
            ...(university.length > 0 && { university }),
            ...(kept.length > 0 && { guild: kept }),
          });
          expect("guild" in after).toBe(kept.length > 0);
          expect(withoutStrayGuilds(after)).toEqual(after);
          expect(
            ProfileUpdate.safeParse({
              displayName: "Aino",
              bio: null,
              bioPreset: null,
              prompts: [],
              fields: after,
            }).success,
          ).toBe(true);
        },
      ),
      { seed: 677, numRuns: 300 },
    );
  });
});

describe("visibleOptions", () => {
  const text = (option: string) => `Text of ${option}`;

  it("shows every option of a list that names no first ones, and filters any list by its texts", () => {
    expect(visibleOptions(["a", "b", "c"], undefined, [], "", text)).toEqual(["a", "b", "c"]);
    expect(visibleOptions(["a", "b", "c"], undefined, [], "  OF B ", text)).toEqual(["b"]);
    expect(visibleOptions(["a", "b", "other"], 1, ["b"], "of a", text)).toEqual(["a"]);
    expect(visibleOptions(["a", "b"], undefined, [], "nothing", text)).toEqual([]);
  });

  it("shows the first ones and the chosen of a list that names first ones", () => {
    expect(visibleOptions(["a", "b", "c", "d", "other"], 2, ["d"], "", text)).toEqual([
      "a",
      "b",
      "d",
    ]);
    expect(visibleOptions(["a", "b", "c", "other"], 2, ["other"], "", text)).toEqual([
      "a",
      "b",
      "other",
    ]);
    expect(visibleOptions(["a", "b", "c"], 0, [], " ", text)).toEqual([]);
  });

  it("keeps 'other' of a list that names first ones for a search that finds nothing else (#616)", () => {
    const options = ["a", "b", "c", "other"];
    expect(visibleOptions(options, 2, [], "of c", text)).toEqual(["c"]);
    // Its own text found is no language of the list found.
    expect(visibleOptions(options, 2, [], "of other", text)).toEqual(["other"]);
    expect(visibleOptions(options, 2, [], "nothing", text)).toEqual(["other"]);
    expect(visibleOptions(options, 2, ["other"], "of a", text)).toEqual(["a"]);
    // A list without one finds nothing.
    expect(visibleOptions(["a", "b", "c"], 2, [], "nothing", text)).toEqual([]);
  });
});

describe("toggled", () => {
  const spec = { alone: ["none"] };

  it("adds any option, as many as one likes, and takes a chosen one away", () => {
    expect(toggled([], "a", spec)).toEqual(["a"]);
    expect(toggled(["a"], "b", spec)).toEqual(["a", "b"]);
    expect(toggled(["a", "b", "c"], "d", spec)).toEqual(["a", "b", "c", "d"]);
    expect(toggled(["a", "b"], "a", spec)).toEqual(["b"]);
  });

  it("lets an option that stands alone replace the rest, and gives way to any other", () => {
    expect(toggled(["a", "b", "c"], "none", spec)).toEqual(["none"]);
    expect(toggled(["none"], "a", spec)).toEqual(["a"]);
    expect(toggled(["none"], "none", spec)).toEqual([]);
    expect(toggled(["a"], "b", { alone: [] })).toEqual(["a", "b"]);
  });
});

describe("FieldEditor: a short text", () => {
  it("keeps what is typed, says what to leave out, stops at its length itself, and drops the field when emptied", async () => {
    await show("occupationTitle");
    const input = screen.getByLabelText("Job title");
    expect(input.props.value).toBe("");
    // The maintainer's rule, which only these words carry; the field stops at 40 by itself (#581).
    expect(screen.getByText("Leave out your employer’s name")).toBeTruthy();
    expect(input.props.maxLength).toBe(40);
    await fireEvent.changeText(input, "Architect");
    expect(fields).toEqual({ occupationTitle: "Architect" });
    await fireEvent.changeText(input, "");
    expect(fields).toEqual({});
  });

  it.each([
    ["fi-FI", "Ilman työnantajan nimeä"],
    ["sv-FI", "Utan arbetsgivarens namn"],
  ])("says what to leave out in %s, with no length", async (tag, words) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    try {
      await show("occupationTitle");
      expect(screen.getByText(words)).toBeTruthy();
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
  });

  it("shows an empty box for a stored value that is not text", async () => {
    await show("occupationTitle", { occupationTitle: 7 } as unknown as ProfileFields);
    expect(screen.getByLabelText("Job title").props.value).toBe("");
  });
});

describe("FieldEditor: a number, with plain buttons (#861)", () => {
  beforeEach(() => {
    reader(true);
  });
  const showSteps = async (initial: ProfileFields = {}) => {
    await show("height", initial);
    await waitFor(() => expect(screen.getByRole("button", { name: "One more" })).toBeTruthy());
    expect(screen.queryByRole("adjustable")).toBeNull();
  };

  it("starts unanswered, takes the middle of the range on the first press, then moves by one", async () => {
    await showSteps();
    expect(screen.getByText("No answer yet")).toBeTruthy();
    // No line under the stepper about the range (#287): its ends say where it stops.
    expect(screen.queryByText(/whole number/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear the answer" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "One less" }));
    expect(fields).toEqual({ height: 175 });
    await fireEvent.press(screen.getByRole("button", { name: "One more" }));
    expect(fields).toEqual({ height: 176 });
    expect(screen.getByText("176\u00a0cm")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Clear the answer" }));
    expect(fields).toEqual({});
  });

  it("has every button labelled and a full target, Clear the answer a link", async () => {
    await showSteps({ height: 170 });
    expect(String(screen.getByText("Clear the answer").props.className)).toMatch(/\bunderline\b/);
    expect(pressables(screen.toJSON() as HostNode).flatMap((n) => a11yProblems(n))).toEqual([]);
  });

  it("names the field once: its own label, not the stepper's again (#238)", async () => {
    await showSteps({ height: 170 });
    expect(screen.getAllByText("Height")).toHaveLength(1);
  });

  it("stops at either end of the range", async () => {
    await showSteps({ height: 260 });
    const up = screen.getByRole("button", { name: "One more" });
    expect(up.props.accessibilityState?.disabled).toBe(true);
    await fireEvent.press(screen.getByRole("button", { name: "One less" }));
    expect(fields).toEqual({ height: 259 });
  });

  it("cannot go below the lower end", async () => {
    await showSteps({ height: 90 });
    expect(
      screen.getByRole("button", { name: "One less" }).props.accessibilityState?.disabled,
    ).toBe(true);
  });
});

describe("FieldEditor: a number, on a slider (#861)", () => {
  const knob = () => screen.getByRole("adjustable", { name: "Height" });
  const step = (actionName: "increment" | "decrement") =>
    fireEvent(knob(), "accessibilityAction", { nativeEvent: { actionName } });

  it("waits unanswered with its knob in the middle, and says there is no answer", async () => {
    await show("height");
    const words = screen.getByText("No answer yet");
    // A value and no heading: the field's name is the heading of it.
    expect(words.props.role).toBe("none");
    // Heard too: the knob in the middle is no answer of 175.
    expect(knob().props.accessibilityValue).toMatchObject({
      min: 90,
      max: 260,
      now: 175,
      text: "No answer yet",
    });
    expect(screen.queryByRole("button", { name: "One more" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear the answer" })).toBeNull();
    expect(fields).toEqual({});
    expect(patches).toEqual([]);
  });

  it("answers by a step from the middle, writes the answer large, and clears it", async () => {
    await show("height");
    await step("increment");
    expect(fields).toEqual({ height: 176 });
    expect(screen.getByText("176\u00a0cm")).toBeTruthy();
    expect(screen.queryByText("No answer yet")).toBeNull();
    expect(knob().props.accessibilityValue).toMatchObject({ now: 176, text: "176\u00a0cm" });
    await step("decrement");
    expect(fields).toEqual({ height: 175 });
    const clear = screen.getByRole("button", { name: "Clear the answer" });
    expect(a11yProblems(clear as unknown as HostNode)).toEqual([]);
    await fireEvent.press(clear);
    expect(fields).toEqual({});
    expect(screen.getByText("No answer yet")).toBeTruthy();
    expect(knob().props.accessibilityValue).toMatchObject({ now: 175 });
  });

  it.each([
    ["the upper", 260, "increment", "decrement", 259],
    ["the lower", 90, "decrement", "increment", 91],
  ] as const)("stops at %s end of the range", async (_what, height, out, back, next) => {
    await show("height", { height });
    await step(out);
    expect(patches).toEqual([]);
    await step(back);
    expect(fields).toEqual({ height: next });
  });

  it("writes the range's ends under the track, and the field's name once", async () => {
    await show("height", { height: 170 });
    expect(screen.getByText("90\u00a0cm")).toBeTruthy();
    expect(screen.getByText("260\u00a0cm")).toBeTruthy();
    expect(screen.getAllByText("Height")).toHaveLength(1);
  });
});

describe("optionTextKey", () => {
  it("reads the wants-kids options as more children once there are kids", () => {
    expect(optionTextKey("wantsKids", "want", {})).toBe("profile.option.wantsKids.want");
    expect(optionTextKey("wantsKids", "want", { hasKids: "no" } as ProfileFields)).toBe(
      "profile.option.wantsKids.want",
    );
    expect(optionTextKey("wantsKids", "want", { hasKids: "yes_with_me" } as ProfileFields)).toBe(
      "profile.optionWithKids.wantsKids.want",
    );
    expect(optionTextKey("smoking", "never", { hasKids: "yes_with_me" } as ProfileFields)).toBe(
      "profile.option.smoking.never",
    );
  });
});

describe("OptionSearch", () => {
  it("is a labelled field that hands on what is typed", async () => {
    const onChange = jest.fn();
    await renderWithTheme(<OptionSearch value="" onChange={onChange} />);
    const field = screen.getByLabelText("Search");
    expect(field.props.placeholder).toBe("Search");
    fireEvent.changeText(field, "fin");
    expect(onChange).toHaveBeenCalledWith("fin");
  });
});
