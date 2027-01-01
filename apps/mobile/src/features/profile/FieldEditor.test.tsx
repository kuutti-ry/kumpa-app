import {
  GUILD_OPTIONS,
  type HiddenField,
  PARTY_OPTIONS,
  PROFILE_FIELDS,
  type ProfileFieldKey,
  type ProfileFields,
  ProfileUpdate,
  SCHOOLS,
  type School,
  UNIVERSITIES,
  VOCATIONAL_SCHOOLS,
} from "@kuutti/schema";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import * as fc from "fast-check";
import { useState } from "react";
import { AccessibilityInfo, StyleSheet } from "react-native";
import { Ink } from "@/components/ui/ink";
import { a11yProblems, type HostNode, optionName, pressables } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import {
  FieldEditor,
  HEIGHT_START,
  optionTextKey,
  toggled,
  withAnswer,
  withHeight,
  withoutStrays,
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
// over the whole width, a short text, a number on a wheel or between two
// buttons, and a long list its most common first, or in groups that open.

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
  ...how
}: {
  field: ProfileFieldKey;
  initial: ProfileFields;
  hidden?: HiddenField[];
  needed?: boolean;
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
      {...how}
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
    .filter(
      (node) =>
        !/^(Show on my card|Näytä kortillani|Visa på mitt kort):/.test(
          String(node.props.accessibilityLabel),
        ),
    );
/** The shapes drawn on an option before its glyph and words: its mark. */
const marks = (name: string) =>
  option(name)
    .queryAll((node) => /^RNSVG(Circle|Rect|Path)$/.test(String(node.type)))
    .map((node) => [node.type, node.props.d ?? node.props.r ?? node.props.width]);
/** A screen reader running: a number is a minus and a plus, not a wheel (`usePlainButtons`, #861). */
const reader = (on: boolean) =>
  (AccessibilityInfo.isScreenReaderEnabled as jest.Mock).mockResolvedValue(on);
const chosen = (name: string) => option(name).props.accessibilityState?.checked;
/** The options' words in reading order, without the ticks. */
const words = () =>
  options().map((node) => String(node.props.accessibilityLabel).replace(/^✓ /, ""));
const more = () => fireEvent.press(screen.getByRole("button", { name: "Show more" }));
/** Opens one of the rows that hold a part of the options, or closes it. */
const open = (row: string) => fireEvent.press(screen.getByRole("button", { name: row }));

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
    await show("smoking", { smoking: "never" }, ["pets", "smoking"]);
    expect(ticked(SMOKING)).toBe(false);
    await fireEvent.press(box(SMOKING));
    expect(hiddenFields).toEqual(["pets"]);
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
    ["identityLabel", { identityLabel: ["agender"] }, NOT_USED],
    ["politics", { politics: ["vas"] }, USED],
    ["religion", { religion: "atheist" }, USED],
    ["occupationTitle", { occupationTitle: "Nurse" }, NOT_USED],
    ["university", { university: ["aalto"] }, NOT_USED],
    ["nicotine", { nicotine: ["vaping"] }, USED],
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
    ["drinking", { drinking: "rarely" }],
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

  // Off the card until its owner wants it there, and never read by a filter (#958).
  it("offers the level of education its box, and says matching still reads it once it is hidden", async () => {
    await show("education", { education: "kandi" }, ["education"]);
    expect(ticked("Show on my card: Education level")).toBe(false);
    expect(screen.getByText(USED)).toBeTruthy();
    await fireEvent.press(box("Show on my card: Education level"));
    expect(hiddenFields).toEqual([]);
    expect(screen.queryByText(USED)).toBeNull();
  });

  describe("of a question somebody would not answer (#958)", () => {
    const KIDS =
      "“Prefer not to say” isn’t on your card. In other people’s filters it counts as having kids.";
    const SMOKES =
      "“Prefer not to say” isn’t on your card. In other people’s filters it counts as smoking.";

    it.each([
      ["hasKids", "Kids", KIDS, "No kids"],
      ["smoking", "Smoking", SMOKES, "Never"],
    ] as const)(
      "says of %s what it does in other people's filters, in place of the box, until there is an answer",
      async (field, title, line, answer) => {
        await show(field);
        expect(ticked(`Show on my card: ${title}`)).toBe(true);
        expect(words().at(-1)).toBe("Prefer not to say");
        expect(screen.queryByText(line)).toBeNull();
        await fireEvent.press(option("Prefer not to say"));
        expect(fields).toEqual({ [field]: "prefer_not_to_say" });
        expect(screen.getByText(line)).toBeTruthy();
        expect(screen.queryByText(WORDS)).toBeNull();
        expect(screen.queryByRole("checkbox")).toBeNull();
        await fireEvent.press(option(answer));
        expect(screen.queryByText(line)).toBeNull();
        expect(ticked(`Show on my card: ${title}`)).toBe(true);
      },
    );

    it("keeps an answer hidden before off the card once there is one again", async () => {
      await show("hasKids", { hasKids: "prefer_not_to_say" }, ["hasKids"]);
      expect(screen.getByText(KIDS)).toBeTruthy();
      expect(screen.queryByText(USED)).toBeNull();
      await fireEvent.press(option("No kids"));
      expect(ticked("Show on my card: Kids")).toBe(false);
      expect(screen.getByText(USED)).toBeTruthy();
    });

    it.each(["fi-FI", "sv-FI"])("says it in %s", async (tag) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        for (const field of ["hasKids", "smoking"] as const) {
          await show(field, { [field]: "prefer_not_to_say" });
          expect(screen.queryByRole("checkbox")).toBeNull();
          expect(screen.queryByText(/profile\.notTold|Prefer not to say/)).toBeNull();
        }
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });
  });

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
    await show("pets", { pets: ["dog"] });
    expect(hiddenFields).toBeUndefined();
    await fireEvent.press(box("Show on my card: Pets"));
    expect(hiddenFields).toEqual(["pets"]);
  });

  it.each([
    ["none given", {}, undefined],
    ["one given", { height: 171 }, undefined],
    ["one an earlier build hid", { height: 171 }, ["height"]],
  ] satisfies [string, ProfileFields, HiddenField[] | undefined][])(
    "says the height is always on the card, %s, with no box to tick (#960)",
    async (_what, initial, hidden) => {
      await show("height", initial, hidden);
      expect(screen.getByText("Always on your card")).toBeTruthy();
      expect(screen.queryByRole("checkbox")).toBeNull();
      expect(screen.queryByText(WORDS)).toBeNull();
      expect(screen.queryByText(USED)).toBeNull();
    },
  );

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
  const SMOKING_LINE = "Pick the one closest to you. Vapes, snus and pouches come next.";

  it("has its name over it, and leaves it out where the screen's title asks it", async () => {
    await show("smoking");
    expect(screen.getByText("Smoking")).toBeTruthy();
    await renderWithTheme(
      <FieldEditor field="smoking" draft={{ fields: {} }} update={jest.fn()} untitled />,
    );
    expect(screen.queryByText("Smoking")).toBeNull();
    expect(screen.queryByText(SMOKING_LINE)).toBeNull();
    expect(option("Never")).toBeTruthy();
  });

  // The captions of the questions (#958): how to fill in the answer, under its name.
  it.each([
    ["a choice", "smoking", {}, SMOKING_LINE],
    ["several", "pets", {}, "Pick the pets you have, or No pets."],
    ["whole rows", "intent", {}, "Pick one. You will meet people looking for the same."],
    [
      "the hobbies",
      "hobbies",
      {},
      "Pick as many as you like. If yours is missing, pick Something else and type it.",
    ],
    ["a number", "height", {}, "In centimetres, without shoes."],
    ["a short text", "occupationTitle", {}, "Write what you do, but not who you work for."],
    [
      "a setting",
      "hideFromField",
      {},
      "Turn this on to stay hidden from people in the fields you picked.",
    ],
    [
      "the schools",
      "university",
      { education: "kandi" },
      "Add every school you study at or have studied at.",
    ],
    [
      "the guilds",
      "guild",
      { university: ["aalto"] },
      "Pick every one you belong to, now or before.",
    ],
  ] satisfies [string, ProfileFieldKey, ProfileFields, string][])(
    "has its caption right under its name: %s",
    async (_what, field, initial, line) => {
      await show(field, initial);
      const drawn = screen.getAllByText(/./).map((node) => String(node.props.children));
      expect(drawn[1]).toBe(line);
    },
  );

  it.each([
    ["fi-FI", "Tupakointi"],
    ["sv-FI", "Rökning"],
  ])("has it in %s", async (tag, title) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    try {
      await show("smoking");
      const [name, line] = screen.getAllByText(/./).map((node) => String(node.props.children));
      expect(name).toBe(title);
      expect(line).not.toBe(SMOKING_LINE);
      expect(line).toMatch(/\.$/);
      expect(line).not.toMatch(/^profile\./);
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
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
  it.each(["intent", "politics", "height", "hobbies"] as const)(
    "leaves the box to it: %s",
    async (field) => {
      await alone(field);
      expect(screen.queryByText("Show on my card")).toBeNull();
    },
  );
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
      "Prefer not to say",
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

  it("draws what one is here for as radios over the whole width", async () => {
    await show("intent");
    expect(radioGroups()).toEqual(["Looking for"]);
    expect(screen.getAllByRole("radio")).toHaveLength(4);
    expect(least("Something casual")).toBe(52);
    expect(pressables(screen.toJSON() as HostNode).flatMap((n) => a11yProblems(n))).toEqual([]);
  });

  // Since #958 the words for one's gender are several answers, in the rows they had.
  it("draws the words for one's gender as checkboxes over the whole width, in no group that says one goes", async () => {
    await show("identityLabel");
    expect(radioGroups()).toEqual([]);
    expect(screen.queryByRole("radio")).toBeNull();
    expect(words()).toEqual([
      "Agender",
      "Genderfluid",
      "Genderqueer",
      "Bigender",
      "Transfeminine",
      "Transmasculine",
      "Questioning",
      "Something else",
      "Just non-binary",
    ]);
    expect(least("Genderqueer")).toBe(52);
    expect(pressables(screen.toJSON() as HostNode).flatMap((n) => a11yProblems(n))).toEqual([]);
  });

  it.each([
    ["the parties", "politics", "Greens", "checkbox"],
    ["the stances", "religion", "Agnostic", "radio"],
    ["the star signs", "zodiac", "Corgi", "radio"],
    ["the fields", "field", "Health care", "checkbox"],
    ["the languages", "languages", "Finnish", "checkbox"],
    ["the hobbies", "hobbies", "Yoga", "checkbox"],
  ] as const)("draws %s as pills, each what its mark shows", async (_what, field, word, role) => {
    await show(field);
    if (field === "hobbies") await open("Sports and wellbeing");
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
    await more();
    await more();
    await fireEvent.press(option("French"));
    expect(fields).toEqual({ languages: [...five, "fr"] });
    expect(chosen("French")).toBe(true);
  });

  it("takes every hobby across the groups, with no cap (#239)", async () => {
    const many = ["hiking", "gym", "cooking", "reading", "board_games", "sauna"];
    await show("hobbies", { hobbies: many } as ProfileFields);
    await open("Sports and wellbeing");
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

  it("lets having no pets and wanting none each stand alone, and asks after no allergy (#960)", async () => {
    await show("pets");
    await fireEvent.press(option("Dog"));
    await fireEvent.press(option("Don't want pets"));
    expect(fields).toEqual({ pets: ["dont_want"] });
    await fireEvent.press(option("No pets"));
    expect(fields).toEqual({ pets: ["none"] });
    await fireEvent.press(option("Cat"));
    expect(fields).toEqual({ pets: ["cat"] });
    expect(screen.queryByText(/allerg/i)).toBeNull();
  });

  it("lets 'None of these' stand alone, and takes vaping, snus and pouches together (#239, #958)", async () => {
    await show("nicotine");
    expect(words()).toEqual(["Vaping", "Snus", "Nicotine pouches", "None of these"]);
    await fireEvent.press(option("Vaping"));
    await fireEvent.press(option("Snus"));
    await fireEvent.press(option("Nicotine pouches"));
    expect(fields).toEqual({ nicotine: ["vaping", "snus", "pouches"] });
    await fireEvent.press(option("None of these"));
    expect(fields).toEqual({ nicotine: ["none"] });
    await fireEvent.press(option("Snus"));
    expect(fields).toEqual({ nicotine: ["snus"] });
  });

  it("takes several words for one's gender, and lets 'Just non-binary' stand alone (#958)", async () => {
    await show("identityLabel");
    await fireEvent.press(option("Genderfluid"));
    await fireEvent.press(option("Something else"));
    expect(fields).toEqual({ identityLabel: ["genderfluid", "other"] });
    await fireEvent.press(option("Just non-binary"));
    expect(fields).toEqual({ identityLabel: ["non_binary"] });
    expect(chosen("Genderfluid")).toBe(false);
    await fireEvent.press(option("Agender"));
    expect(fields).toEqual({ identityLabel: ["agender"] });
    await fireEvent.press(option("Agender"));
    expect(fields).toEqual({});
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
  // The maintainer, 28/12/2026: "no search bars anywhere".
  it.each(["languages", "field", "university", "hobbies", "politics", "zodiac"] as const)(
    "offers no search over the %s",
    async (field) => {
      await show(field, { education: "maisteri" });
      expect(screen.container.queryAll((node) => /TextInput/.test(String(node.type)))).toEqual([]);
    },
  );

  it.each([
    ["zodiac", 13],
    ["politics", 11],
    ["religion", 12],
  ] as const)("shows the %s whole, which a screen holds (#239)", async (field, count) => {
    await show(field);
    expect(options()).toHaveLength(count);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("begins the languages with the most spoken ten, and ends with another one after all of them", async () => {
    await show("languages");
    expect(words()).toEqual([
      "Finnish",
      "Swedish",
      "English",
      "Russian",
      "Estonian",
      "Ukrainian",
      "Arabic",
      "Persian",
      "Chinese",
      "Somali",
    ]);
    await more();
    expect(words()).toHaveLength(20);
    expect(words()[10]).toBe("Vietnamese");
    await more();
    await more();
    await more();
    expect(words()).toHaveLength(41);
    // Finland's own languages are all in the list (#616).
    expect(words()).toEqual(
      expect.arrayContaining([
        "Northern Sami",
        "Inari Sami",
        "Skolt Sami",
        "Karelian",
        "Finnish Romani",
        "Finnish Sign Language",
        "Finland-Swedish Sign Language",
      ]),
    );
    expect(words().at(-1)).toBe("Another language");
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    await fireEvent.press(option("Another language"));
    expect(fields).toEqual({ languages: ["other"] });
  });

  it("begins the fields of study or work with those most people work in, and ends with another one", async () => {
    await show("field");
    expect(words()).toHaveLength(10);
    expect(words()[0]).toBe("Health care");
    await more();
    expect(words()).toHaveLength(17);
    expect(words().at(-1)).toBe("Something else");
  });

  it("keeps a chosen language in sight wherever it stands in the list, also once taken back (#239)", async () => {
    await show("languages", { languages: ["fi", "de"] } as ProfileFields);
    expect(words()).toHaveLength(11);
    await fireEvent.press(option("German"));
    expect(fields).toEqual({ languages: ["fi"] });
    // Taken back, it can be chosen again.
    expect(chosen("German")).toBe(false);
    await fireEvent.press(option("German"));
    expect(fields).toEqual({ languages: ["fi", "de"] });
  });
});

describe("FieldEditor: the hobbies (the maintainer, 28/12/2026)", () => {
  const PARTS = [
    "Outdoors",
    "Sports and wellbeing",
    "Arts and culture",
    "Food and company",
    "Games and tech",
    "Home and travel",
    "Animals",
  ];

  it("has seven groups, all closed at first, and something else under them", async () => {
    await show("hobbies");
    for (const part of PARTS) {
      expect(screen.getByRole("button", { name: part }).props.accessibilityValue.text).toBe(
        "closed",
      );
    }
    expect(words()).toEqual(["Something else"]);
    const found = pressables(screen.toJSON() as HostNode);
    expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
  });

  it("opens one group at a time, whole, and says on a closed one what is chosen in it", async () => {
    await show("hobbies", { hobbies: ["hiking"] });
    expect(screen.getByRole("button", { name: "Outdoors" }).props.accessibilityHint).toBe("Hiking");
    await open("Outdoors");
    expect(words()).toHaveLength(9 + 1);
    await fireEvent.press(option("Climbing"));
    await open("Animals");
    expect(words()).toEqual(["Dogs", "Cats", "Horses", "Birdwatching", "Something else"]);
    expect(screen.getByText("Hiking, Climbing")).toBeTruthy();
    await fireEvent.press(option("Something else"));
    expect(fields).toEqual({ hobbies: ["hiking", "climbing", "other"] });
  });

  it("asks every hobby in one group alone", async () => {
    await show("hobbies");
    const all: string[] = [];
    for (const part of PARTS) {
      await open(part);
      all.push(...words().slice(0, -1));
    }
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength(PROFILE_FIELDS.hobbies.options.length - 1);
  });

  describe("one the list lacks (#958)", () => {
    const own = () => screen.queryByLabelText("Your own hobby");

    it("opens a field for its name under Something else, and takes the name along when it is taken back", async () => {
      await show("hobbies", { hobbies: ["hiking"] });
      expect(own()).toBeNull();
      await fireEvent.press(option("Something else"));
      expect(own()?.props.value).toBe("");
      expect(own()?.props.placeholder).toBe("For example beekeeping");
      expect(own()?.props.maxLength).toBe(40);
      await fireEvent.changeText(own() as never, "Curling");
      expect(fields).toEqual({ hobbies: ["hiking", "other"], hobbyOther: "Curling" });
      const found = pressables(screen.toJSON() as HostNode);
      expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
      await fireEvent.press(option("Something else"));
      expect(own()).toBeNull();
      expect(fields).toEqual({ hobbies: ["hiking"] });
    });

    it("may go without a name: blanks are no answer", async () => {
      await show("hobbies", { hobbies: ["other"], hobbyOther: "Curling" });
      expect(own()?.props.value).toBe("Curling");
      await fireEvent.changeText(own() as never, "  ");
      expect(fields).toEqual({ hobbies: ["other"] });
    });

    it("says under it that contact details cannot be on the card", async () => {
      await show("hobbies", { hobbies: ["other"] });
      await fireEvent.changeText(own() as never, "Curling, @aino.k on Instagram");
      expect(screen.getByText(/contact details/i)).toBeTruthy();
    });

    it("keeps the name as another hobby comes and goes", async () => {
      await show("hobbies", { hobbies: ["other"], hobbyOther: "Curling" });
      await open("Outdoors");
      await fireEvent.press(option("Hiking"));
      await fireEvent.press(option("Hiking"));
      expect(fields).toEqual({ hobbies: ["other"], hobbyOther: "Curling" });
    });

    it("has no box of its own: the hobbies' says both", async () => {
      await show("hobbies", { hobbies: ["other"], hobbyOther: "Curling" });
      expect(screen.getAllByText("Show on my card")).toHaveLength(1);
      expect(screen.getByRole("checkbox", { name: "Show on my card: Hobbies" })).toBeTruthy();
    });

    it("draws nothing as a field of its own", async () => {
      await show("hobbyOther", { hobbies: ["other"], hobbyOther: "Curling" });
      expect(own()).toBeNull();
      expect(screen.queryByText(/./)).toBeNull();
    });

    it.each(["fi-FI", "sv-FI"])("has its words in %s", async (tag) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        await show("hobbies", { hobbies: ["other"] });
        const [field] = screen.container.queryAll((node) => node.type === "TextInput");
        for (const text of [field?.props.accessibilityLabel, field?.props.placeholder]) {
          expect(text).toBeTruthy();
          expect(text).not.toMatch(/^profile\.|^Your own|beekeeping/);
        }
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });
  });
});

describe("FieldEditor: the school and the guild (#677)", () => {
  const ANOTHER = "Another guild";
  /** Shows a long list to its end. */
  const whole = async (words = "Show more") => {
    for (let button = screen.queryByRole("button", { name: words }); button; ) {
      await fireEvent.press(button);
      button = screen.queryByRole("button", { name: words });
    }
  };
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

  it.each(["kandi", "maisteri"] as const)(
    "begins the schools after %s with those most people study in, of both kinds, one abroad the tenth of them (#960)",
    async (education) => {
      await show("university", { education });
      expect(words()).toEqual([
        "University of Helsinki",
        "Tampere University",
        "Aalto University",
        "Metropolia University of Applied Sciences",
        "University of Turku",
        "University of Eastern Finland",
        "University of Jyväskylä",
        "University of Oulu",
        "Turku University of Applied Sciences",
        "University abroad",
      ]);
      await whole();
      // The ministry's thirteen universities and twenty-two UAS, and a school abroad.
      expect(words()).toHaveLength(35 + 1);
      expect(new Set(words()).size).toBe(36);
      expect(words()[9]).toBe("University abroad");
      const found = pressables(screen.toJSON() as HostNode);
      expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
    },
  );

  it("takes as many schools as apply", async () => {
    await show("university", { education: "kandi", university: ["hanken"] });
    // Thirty-second in the list, and in sight as an answer.
    expect(chosen("Hanken School of Economics")).toBe(true);
    await fireEvent.press(option("Aalto University"));
    expect(fields).toEqual({ education: "kandi", university: ["hanken", "aalto"] });
    expect(chosen("University of Helsinki")).toBe(false);
  });

  it.each([
    ["en-US", "Show more", "University abroad"],
    ["fi-FI", "Näytä lisää", "Yliopisto ulkomailla"],
    ["sv-FI", "Visa fler", "Universitet utomlands"],
  ])(
    "shows a %s reader a school abroad before %s is pressed (#960)",
    async (tag, button, abroad) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        await show("university", { education: "maisteri" });
        expect(option(abroad)).toBeTruthy();
        expect(screen.getByRole("button", { name: button })).toBeTruthy();
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    },
  );

  it.each([
    ["no school", {}],
    ["no school, even with a guild left behind", { guild: ["aalto_fyysikkokilta"] }],
    ["only schools that have no guilds (#863)", { university: ["tuni", "abroad"] }],
  ] satisfies [string, ProfileFields][])(
    "asks no guild of somebody who named %s: nothing is drawn",
    async (_what, initial) => {
      await show("guild", initial);
      expect(screen.queryByText("Guild or student association")).toBeNull();
      expect(options()).toEqual([]);
    },
  );

  it("asks a school's guilds under its name, by their own names in its list's order, another guild last", async () => {
    await show("guild", { university: ["laurea"] });
    expect(screen.getByText("Guild or student association")).toBeTruthy();
    expect(screen.getByText("Laurea University of Applied Sciences")).toBeTruthy();
    expect(words()).toEqual([...LAUREA, ANOTHER]);
    // A school with no faculties in its list draws none.
    for (const faculty of FACULTIES) expect(screen.queryByText(faculty)).toBeNull();
    const found = pressables(screen.toJSON() as HostNode);
    expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
  });

  it("asks the union as the one guild of a school whose union lists none", async () => {
    await show("guild", { university: ["hanken"] });
    expect(words()).toEqual([SHS, ANOTHER]);
  });

  it("takes as many guilds as apply and another guild beside them, and drops the field with the last", async () => {
    await show("guild", { university: ["aalto"] });
    await whole();
    expect(words()).toHaveLength(35 + 1);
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

  it("holds Helsinki's guilds in its faculties, one open at a time, another guild under them", async () => {
    await show("guild", { university: ["helsinki"] });
    expect(screen.getByText("University of Helsinki")).toBeTruthy();
    expect(words()).toEqual([ANOTHER]);
    const all: string[] = [];
    for (const faculty of FACULTIES) {
      await open(faculty);
      await whole();
      expect(words().at(-1)).toBe(ANOTHER);
      all.push(...words().slice(0, -1));
    }
    // 115 guilds, two of them under two faculties.
    expect(all).toHaveLength(115 + 2);
    expect(new Set(all).size).toBe(115);
    await fireEvent.press(option(ANOTHER));
    expect(fields).toEqual({ university: ["helsinki"], guild: ["helsinki_other"] });
    const found = pressables(screen.toJSON() as HostNode);
    expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
  });

  it("asks a guild of two faculties under both as one answer", async () => {
    await show("guild", { university: ["helsinki"] });
    await open("Faculty of Theology");
    await fireEvent.press(option("Mythos ry"));
    expect(fields).toEqual({ university: ["helsinki"], guild: ["helsinki_mythos"] });
    await open("Faculty of Arts");
    expect(chosen("Mythos ry")).toBe(true);
    // Closed, the other says it too.
    expect(
      screen.getByRole("button", { name: "Faculty of Theology" }).props.accessibilityHint,
    ).toBe("Mythos ry");
  });

  it("writes the name a guild's members say beside its own", async () => {
    await show("guild", { university: ["aalto"] });
    await whole();
    expect(words()).toEqual(
      expect.arrayContaining(["Nuoret Designerit Ry (NuDe)", "Puunjalostajakilta ry (PJK)"]),
    );
  });

  it("asks each named school's guilds under its own name, in the list's order whichever was named first, another guild of each", async () => {
    await show("guild", { university: ["laurea", "hanken"] });
    expect(words()).toEqual([SHS, ANOTHER, ...LAUREA, ANOTHER]);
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
    ["fi-FI", "Aalto-yliopisto", "Muu kilta", "Kilta tai ainejärjestö", "Näytä lisää"],
    ["sv-FI", "Aalto-universitetet", "Annat gille", "Gille eller ämnesförening", "Visa fler"],
  ])(
    "names a guild the same in %s, with the school, another guild and the question in the reader's language",
    async (tag, school, another, question, button) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        await show("guild", { university: ["aalto"] });
        expect(screen.getByText(question)).toBeTruthy();
        expect(screen.getByText(school)).toBeTruthy();
        await whole(button);
        expect(option("Fyysikkokilta (FK)")).toBeTruthy();
        expect(option("Teknologföreningen (TF)")).toBeTruthy();
        expect(words().at(-1)).toBe(another);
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
    const education = "kandi";
    await show("university", { education, university: ["aalto"], guild: ["aalto_fyysikkokilta"] });
    await fireEvent.press(option("University of Helsinki"));
    expect(fields).toEqual({
      education,
      university: ["aalto", "helsinki"],
      guild: ["aalto_fyysikkokilta"],
    });
  });

  describe("by the level of education (#958)", () => {
    const OTHERS = "Other schools";

    it("offers vocational schools first after upper secondary, by their own names, and the others under a row", async () => {
      await show("university", { education: "toinen_aste" });
      expect(words().slice(0, 3)).toEqual([
        "Stadin ammattiopisto",
        "Tampereen seudun ammattiopisto Tredu",
        "Omnia",
      ]);
      expect(words()).toHaveLength(10);
      await whole();
      expect(words()).toHaveLength(VOCATIONAL_SCHOOLS.length + 1);
      expect(words().at(-1)).toBe("Another vocational school");
      await open(OTHERS);
      expect(words()).toContain("University of Helsinki");
      await fireEvent.press(option("Omnia"));
      await fireEvent.press(option("University of Helsinki"));
      expect(fields.university).toEqual(["voc_omnia", "helsinki"]);
      await open(OTHERS);
      expect(screen.getByRole("button", { name: OTHERS }).props.accessibilityHint).toBe(
        "University of Helsinki",
      );
      const found = pressables(screen.toJSON() as HostNode);
      expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
    });

    it("offers the universities that give a doctorate first after one, and one abroad", async () => {
      await show("university", { education: "tohtori" });
      await whole();
      expect(words()).toHaveLength(14);
      expect(words()).toContain("Hanken School of Economics");
      expect(words().at(-1)).toBe("University abroad");
      expect(words().filter((school) => /Applied Sciences/.test(school))).toEqual([]);
      await open(OTHERS);
      expect(words()).toContain("Metropolia University of Applied Sciences");
    });

    it.each(["toinen_aste", "kandi", "maisteri", "tohtori"] as const)(
      "has every school in one place or the other after %s",
      async (education) => {
        await show("university", { education });
        await whole();
        await open(OTHERS);
        await whole();
        expect(words()).toHaveLength(SCHOOLS.length);
        expect(new Set(words()).size).toBe(SCHOOLS.length);
      },
    );

    it.each([
      ["before there is a level", {}],
      ["after comprehensive school", { education: "peruskoulu" }],
    ] satisfies [string, ProfileFields][])("asks no school %s", async (_what, initial) => {
      await show("university", initial);
      expect(screen.queryByText(/./)).toBeNull();
      expect(options()).toEqual([]);
    });

    it.each([
      ["before there is a level", {}],
      ["after comprehensive school", { education: "peruskoulu" }],
    ] satisfies [string, ProfileFields][])(
      "draws a school already named all the same %s, alone, to be taken back",
      async (_what, initial) => {
        await show("university", { ...initial, university: ["voc_omnia", "aalto"] });
        // In the list's order, and with no others to open.
        expect(words()).toEqual(["Aalto University", "Omnia"]);
        expect(screen.queryByRole("button", { name: OTHERS })).toBeNull();
        await fireEvent.press(option("Omnia"));
        expect(words()).toEqual(["Aalto University", "Omnia"]);
        expect(chosen("Omnia")).toBe(false);
        await fireEvent.press(option("Aalto University"));
        expect(fields).toEqual(initial);
      },
    );

    it("keeps a named school of the others in sight on their row, closed", async () => {
      await show("university", { education: "kandi", university: ["voc_sedu"] });
      expect(noOption("Sedu")).toBe(true);
      expect(screen.getByText("Sedu")).toBeTruthy();
      await open(OTHERS);
      expect(chosen("Sedu")).toBe(true);
    });

    it("starts another level's list from its own first ten, with its others closed", async () => {
      function Both() {
        const [draft, setDraft] = useState<{ fields: ProfileFields }>({
          fields: { education: "kandi" },
        });
        const how = {
          draft,
          update: (patch: { fields?: ProfileFields }) =>
            setDraft((before) => ({ ...before, ...patch })),
        };
        return (
          <>
            <FieldEditor field="university" {...how} />
            <FieldEditor field="education" {...how} />
          </>
        );
      }
      await renderWithTheme(<Both />);
      await whole();
      await open(OTHERS);
      await fireEvent.press(option("Upper secondary or vocational school"));
      expect(screen.getByRole("button", { name: OTHERS }).props.accessibilityValue.text).toBe(
        "closed",
      );
      expect(words()[0]).toBe("Stadin ammattiopisto");
      // Ten schools, and then the levels.
      expect(words().indexOf("Comprehensive school")).toBe(10);
    });

    it.each([
      ["fi-FI", "Muut oppilaitokset"],
      ["sv-FI", "Andra läroanstalter"],
    ])("names a vocational school the same in %s, and the row in its words", async (tag) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        await show("university", { education: "toinen_aste" });
        expect(option("Stadin ammattiopisto")).toBeTruthy();
        const rows = screen.getAllByRole("button").map((row) => row.props.accessibilityLabel);
        expect(rows).not.toContain(OTHERS);
        expect(rows.filter((row) => /^profile\./.test(String(row)))).toEqual([]);
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });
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

  describe("a school abroad (#960)", () => {
    const NAME = "Name of the university abroad";
    const name = () => screen.queryByLabelText(NAME);

    it("opens a field for its name once it is chosen, and takes the name along when it is taken back", async () => {
      await show("university", { education: "kandi", university: ["aalto"] });
      expect(name()).toBeNull();
      await fireEvent.press(option("University abroad"));
      expect(name()?.props.value).toBe("");
      // The example is in the line over the field, which stays as one types (#958).
      expect(
        screen.getByText("Write its full name, for example University of Tartu."),
      ).toBeTruthy();
      expect(name()?.props.placeholder).toBeUndefined();
      expect(name()?.props.maxLength).toBe(60);
      await fireEvent.changeText(name() as never, "Tartu Ülikool");
      expect(fields).toEqual({
        education: "kandi",
        university: ["aalto", "abroad"],
        universityAbroad: "Tartu Ülikool",
      });
      const found = pressables(screen.toJSON() as HostNode);
      expect(found.flatMap((node) => a11yProblems(node))).toEqual([]);
      await fireEvent.press(option("University abroad"));
      expect(name()).toBeNull();
      expect(fields).toEqual({ education: "kandi", university: ["aalto"] });
    });

    it("may go without a name: an emptied field is no answer", async () => {
      await show("university", { university: ["abroad"], universityAbroad: "Tartu" });
      await fireEvent.changeText(name() as never, "");
      expect(fields).toEqual({ university: ["abroad"] });
    });

    it("says under the name that contact details cannot be on the card", async () => {
      await show("university", { university: ["abroad"] });
      await fireEvent.changeText(name() as never, "Tartu, @aino.k on Instagram");
      expect(screen.getByText(/contact details/i)).toBeTruthy();
    });

    // The maintainer, 31/12/2026: no picture before it, which no other school has.
    it("looks like any other school, chosen or not", async () => {
      const drawn = (school: string) => JSON.stringify(marks(school));
      await show("university", { education: "kandi" });
      expect(drawn("University abroad")).toBe(drawn("Aalto University"));
      await fireEvent.press(option("University abroad"));
      await fireEvent.press(option("Aalto University"));
      expect(drawn("University abroad")).toBe(drawn("Aalto University"));
    });

    it("has no box of its own: the school's says both", async () => {
      await show("university", { university: ["abroad"], universityAbroad: "Tartu" });
      expect(screen.getAllByText("Show on my card")).toHaveLength(1);
      expect(screen.getByRole("checkbox", { name: /^Show on my card: / })).toBeTruthy();
    });

    it("draws nothing as a field of its own", async () => {
      await show("universityAbroad", { university: ["abroad"], universityAbroad: "Tartu" });
      expect(name()).toBeNull();
      expect(options()).toEqual([]);
    });
  });
});

describe("withoutStrays (#677)", () => {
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
    const after = withoutStrays(before);
    expect(after.guild).toEqual(guild);
    expect("guild" in after).toBe(guild !== undefined);
    expect(after.university).toEqual(before.university);
  });

  it.each([
    ["keeps the name of a school abroad with it", ["aalto", "abroad"], "Tartu"],
    ["drops the name once the school abroad goes", ["aalto"], undefined],
    ["drops the name with the last school", undefined, undefined],
  ] satisfies [string, ProfileFields["university"], string | undefined][])(
    "%s (#960)",
    (_what, university, kept) => {
      const after = withoutStrays({
        ...(university && { university }),
        universityAbroad: "Tartu",
        height: 170,
      });
      expect(after.universityAbroad).toBe(kept);
      expect("universityAbroad" in after).toBe(kept !== undefined);
      expect(after.height).toBe(170);
    },
  );

  it.each([
    ["keeps a typed hobby beside Something else", ["sauna", "other"], "Curling"],
    ["drops it once Something else goes", ["sauna"], undefined],
    ["drops it with the last hobby", undefined, undefined],
  ] satisfies [string, ProfileFields["hobbies"], string | undefined][])(
    "%s (#958)",
    (_what, hobbies, kept) => {
      const after = withoutStrays({ ...(hobbies && { hobbies }), hobbyOther: "Curling" });
      expect(after.hobbyOther).toBe(kept);
      expect("hobbyOther" in after).toBe(kept !== undefined);
      expect(after.hobbies).toEqual(hobbies);
    },
  );

  it("leaves, of any schools and any guilds, what an update takes: the guilds of the schools named, in their order", async () => {
    // The school of a guild read off its id, not through the lookup the function itself asks.
    const schoolOf = (guild: string) =>
      UNIVERSITIES.find((school) => guild.startsWith(`${school}_`));
    await fc.assert(
      fc.property(
        fc.shuffledSubarray<School>([...SCHOOLS], { maxLength: 4 }),
        fc.shuffledSubarray([...GUILD_OPTIONS], { maxLength: 8 }),
        (university, guild) => {
          const before = {
            intent: "long_term",
            ...(university.length > 0 && { university }),
            ...(guild.length > 0 && { guild }),
          } as ProfileFields;
          const after = withoutStrays(before);
          const kept = guild.filter((one) => university.some((school) => school === schoolOf(one)));
          expect(after).toEqual({
            intent: "long_term",
            ...(university.length > 0 && { university }),
            ...(kept.length > 0 && { guild: kept }),
          });
          expect("guild" in after).toBe(kept.length > 0);
          expect(withoutStrays(after)).toEqual(after);
          expect(
            ProfileUpdate.safeParse({
              displayName: "Aino",
              bio: null,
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

describe("withAnswer (#958)", () => {
  const STUDIED: ProfileFields = {
    education: "maisteri",
    university: ["aalto", "abroad"],
    universityAbroad: "Tartu",
    guild: ["aalto_ky"],
    height: 170,
  };

  it("takes the schools, the guilds and the name of one abroad with a change to comprehensive school", () => {
    expect(withAnswer(STUDIED, "education", "peruskoulu")).toEqual({
      education: "peruskoulu",
      height: 170,
    });
  });

  it.each([
    ["another level", "toinen_aste"],
    ["no level at all, which is no word about the school", undefined],
  ])("keeps them with %s", (_what, education) => {
    const { education: _before, ...rest } = STUDIED;
    expect(withAnswer(STUDIED, "education", education)).toEqual({
      ...rest,
      ...(education && { education }),
    });
  });

  it("drops what went only with the answer before", () => {
    expect(withAnswer(STUDIED, "university", ["hanken"])).toEqual({
      education: "maisteri",
      university: ["hanken"],
      height: 170,
    });
    expect(withAnswer({ hobbies: ["other"], hobbyOther: "Curling" }, "hobbies", undefined)).toEqual(
      {},
    );
  });

  it("is what the editor does: comprehensive school pressed clears the schools", async () => {
    await show("education", STUDIED);
    await fireEvent.press(option("Comprehensive school"));
    expect(fields).toEqual({ education: "peruskoulu", height: 170 });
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
  it("keeps what is typed, stops at its length itself, and drops the field when emptied", async () => {
    await show("occupationTitle");
    const input = screen.getByLabelText("Job title");
    expect(input.props.value).toBe("");
    // The field stops at 40 by itself, with no line that says so (#581).
    expect(input.props.maxLength).toBe(40);
    await fireEvent.changeText(input, "Architect");
    expect(fields).toEqual({ occupationTitle: "Architect" });
    await fireEvent.changeText(input, "");
    expect(fields).toEqual({});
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
    await fireEvent.press(screen.getByRole("button", { name: "One less" }));
    expect(fields).toEqual({ height: HEIGHT_START });
    await fireEvent.press(screen.getByRole("button", { name: "One more" }));
    expect(fields).toEqual({ height: HEIGHT_START + 1 });
    expect(screen.getByText("176\u00a0cm")).toBeTruthy();
  });

  // The maintainer, 28/12/2026: "but can't pass/skip height".
  it("has every button labelled and a full target, and none that takes the answer away", async () => {
    await showSteps({ height: 170 });
    expect(pressables(screen.toJSON() as HostNode).flatMap((n) => a11yProblems(n))).toEqual([]);
    expect(screen.getAllByRole("button").map((button) => button.props.accessibilityLabel)).toEqual([
      "One less",
      "One more",
    ]);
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

describe("FieldEditor: the height on a wheel (the maintainer, 28/12/2026)", () => {
  const wheel = () => screen.getByRole("adjustable", { name: "Height" });
  const step = (actionName: "increment" | "decrement") =>
    fireEvent(wheel(), "accessibilityAction", { nativeEvent: { actionName } });

  it("waits unanswered at 175 cm, and says there is no answer", async () => {
    await show("height");
    expect(wheel().props.accessibilityValue).toEqual({
      min: 90,
      max: 260,
      now: 175,
      text: "No answer yet",
    });
    expect(screen.getAllByText("Height")).toHaveLength(1);
    expect(screen.queryByRole("button")).toBeNull();
    expect(patches).toEqual([]);
  });

  it("answers in whole centimetres", async () => {
    await show("height");
    await step("increment");
    expect(fields).toEqual({ height: 176 });
    expect(wheel().props.accessibilityValue).toMatchObject({ now: 176, text: "176\u00a0cm" });
    await step("decrement");
    expect(fields).toEqual({ height: 175 });
  });

  it.each([
    ["fi-FI", "Pituus", "175\u00a0cm"],
    ["sv-FI", "Längd", "175\u00a0cm"],
  ])("says it in %s, in centimetres alone", async (tag, name, shown) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
    try {
      await show("height", { height: 175 });
      expect(screen.getByRole("adjustable", { name }).props.accessibilityValue.text).toBe(shown);
    } finally {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
    }
  });
});

describe("withHeight", () => {
  it("answers with where the wheel stands, and leaves a height already given", () => {
    expect(withHeight({})).toEqual({ height: 175 });
    expect(withHeight({ education: "kandi" })).toEqual({ education: "kandi", height: 175 });
    const given: ProfileFields = { height: 160 };
    expect(withHeight(given)).toBe(given);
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

  it("takes nobody who would not say for a parent (#958)", () => {
    expect(optionTextKey("wantsKids", "want", { hasKids: "prefer_not_to_say" })).toBe(
      "profile.option.wantsKids.want",
    );
  });
});
