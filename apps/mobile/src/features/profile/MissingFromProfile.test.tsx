import { act } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { Text, View } from "react-native";
import type { HostNode } from "@/test/a11y";
import { onboardingStatus } from "@/test/onboarding";
import { renderWithTheme } from "@/test/render";
import { MissingFromProfile } from "./MissingFromProfile";

// What the profile lacks, for the home screen's matching card (#745): the
// profile screen's lines, read from GET /profile, and nothing while they cannot be.

/** The screen gets the focus again, as on coming back to it (jest.setup.js). */
const { __focus: focus } = jest.requireMock("expo-router") as { __focus: () => void };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** One of the person's photos as the list has it. */
const photo = (state: "pending" | "approved" | "rejected", hidden = false) => ({
  id: "0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a01",
  blurhash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
  width: 1600,
  height: 1200,
  state,
  rejectionReason: state === "rejected" ? "other" : null,
  appealable: false,
  position: 0,
  hidden,
  createdAt: "2026-12-28T12:00:00.000Z",
});
const photos =
  (...own: ReturnType<typeof photo>[]) =>
  () =>
    json({ photos: own, maxPhotos: 6, tips: [] });

/** A profile lacking these by the API's own count, with the answers it does not count there. */
const lacking =
  (missing: string[], { intent = true, home = true } = {}) =>
  () =>
    json({
      profile: {
        displayName: "Aino",
        bio: null,
        fields: intent ? { intent: "casual" } : {},
        prompts: [],
        specialCategoryConsent: null,
        updatedAt: "2026-12-28T12:00:00.000Z",
      },
      completeness: { complete: missing.length === 0, missing },
      home: home
        ? { town: { fi: "Helsinki", sv: "Helsingfors" }, area: null, showArea: false }
        : null,
    });
const broken = () => json({ error: { code: "internal_error", message: "x", requestId: "r" } }, 500);

type Answer = () => Response | Promise<Response>;
/** The profile's answers in the order it is asked, the last one again after them, and the photos'. */
function answering(
  answers: Answer[],
  own: Answer = photos(),
  gender: Answer = () => json(onboardingStatus()),
) {
  const calls: Request[] = [];
  let read = 0;
  globalThis.fetch = jest.fn(async (input: Request | string) => {
    const request = input instanceof Request ? input : new Request(input);
    calls.push(request);
    const path = new URL(request.url).pathname;
    if (path === "/photos") return own();
    if (path === "/onboarding") return gender();
    const answer = answers[Math.min(read, answers.length - 1)];
    read += 1;
    if (!answer) throw new Error("no answer prepared");
    return answer();
  }) as unknown as typeof fetch;
  return calls;
}
const asked = (calls: readonly Request[]) =>
  calls.map((call) => `${call.method} ${new URL(call.url).pathname}`);

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

/** Every word drawn, in the order it is read. */
const said = (node: HostNode | HostNode[] | string | null): string[] =>
  node === null
    ? []
    : typeof node === "string"
      ? [node]
      : Array.isArray(node)
        ? node.flatMap(said)
        : (node.children ?? []).flatMap((child) => said(child));

/** The card's own sentence, which stands over the list. */
const SENTENCE = "Complete your profile before you start matching.";
async function shown() {
  const screen = await renderWithTheme(
    <View testID="slot">
      <MissingFromProfile>
        <Text>{SENTENCE}</Text>
      </MissingFromProfile>
    </View>,
  );
  await settle();
  return screen;
}

beforeEach(() => {
  (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
});

describe("MissingFromProfile", () => {
  it("reads the profile, and the photos only while they are missing", async () => {
    const calls = answering([lacking(["education", "prompts"])]);
    await shown();
    expect(asked(calls)).toEqual(["GET /profile", "GET /onboarding"]);
    const more = answering([lacking(["photos"])]);
    await shown();
    expect(asked(more)).toEqual(["GET /profile", "GET /onboarding", "GET /photos"]);
  });

  it("names everything the profile lacks, a line each, in the profile screen's words and order", async () => {
    answering([lacking(["display_name", "photos", "seeks", "age_window"])]);
    const screen = await shown();
    expect(said(screen.toJSON() as HostNode)).toEqual([
      SENTENCE,
      "A name on the card",
      "Who you’re looking for",
      "Your preferred age range",
      "At least 2 approved photos",
    ]);
  });

  it.each([
    ["en-US", ["Your gender", "Where you live", "What you’re here for"]],
    ["fi-FI", ["Sukupuolesi", "Missä asut", "Mitä etsit täältä"]],
    ["sv-FI", ["Ditt kön", "Var du bor", "Vad du är här för"]],
  ])(
    "names in %s what only onboarding used to ask: the gender, the home and what one is here for (#922)",
    async (languageTag, lines) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
      answering([lacking([], { intent: false, home: false })], photos(), () =>
        json(onboardingStatus({ gender: null })),
      );
      const screen = await shown();
      expect(said(screen.toJSON() as HostNode).slice(1)).toEqual(lines);
    },
  );

  it("says nothing of a gender it could not read (#922)", async () => {
    answering([lacking(["education"])], photos(), broken);
    const screen = await shown();
    expect(said(screen.toJSON() as HostNode)).toEqual([SENTENCE, "Your education level"]);
  });

  it.each([
    ["fi-FI", "Vähintään 2 hyväksyttyä kuvaa"],
    ["sv-FI", "Minst 2 godkända foton"],
  ])("says it in %s too", async (languageTag, line) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
    answering([lacking(["photos"])]);
    const screen = await shown();
    expect(said(screen.toJSON() as HostNode)).toEqual([SENTENCE, line]);
  });

  it.each([
    ["a finished profile", lacking([])],
    ["a profile that could not be read", broken],
    [
      "an answer this build cannot read",
      () =>
        json({
          profile: null,
          completeness: { complete: false, missing: ["a_later_item"] },
          home: null,
        }),
    ],
  ])("adds nothing to the sentence for %s", async (_case, answer) => {
    answering([answer]);
    const screen = await shown();
    expect(said(screen.toJSON() as HostNode)).toEqual([SENTENCE]);
  });

  it("adds nothing while the answer is on its way", async () => {
    answering([() => new Promise<Response>(() => undefined)]);
    const screen = await shown();
    expect(said(screen.toJSON() as HostNode)).toEqual([SENTENCE]);
  });

  it("reads again when the screen comes back to the front, and says what is still missing", async () => {
    const calls = answering([lacking(["display_name", "photos"]), lacking(["photos"])]);
    const screen = await shown();
    expect(said(screen.toJSON() as HostNode)).toEqual([
      SENTENCE,
      "A name on the card",
      "At least 2 approved photos",
    ]);
    await act(async () => {
      focus();
    });
    await settle();
    const once = ["GET /profile", "GET /onboarding", "GET /photos"];
    expect(asked(calls)).toEqual([...once, ...once]);
    expect(said(screen.toJSON() as HostNode)).toEqual([SENTENCE, "At least 2 approved photos"]);
  });

  it("keeps what it knew when a later read fails", async () => {
    answering([lacking(["photos"]), broken]);
    const screen = await shown();
    await act(async () => {
      focus();
    });
    await settle();
    expect(said(screen.toJSON() as HostNode)).toEqual([SENTENCE, "At least 2 approved photos"]);
  });

  // The maintainer, 28/12/2026: a clear word that the photos are in review.
  describe("with photos in review", () => {
    it.each([
      ["en-US", "Your profile is finished. Your photos are in review."],
      ["fi-FI", "Profiilisi on valmis. Kuvasi ovat tarkistuksessa."],
      ["sv-FI", "Din profil är färdig. Dina foton granskas."],
    ])(
      "says in %s, in the sentence's place, that nothing is left to do",
      async (languageTag, words) => {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
        answering([lacking(["photos"])], photos(photo("pending"), photo("approved")));
        const screen = await shown();
        expect(said(screen.toJSON() as HostNode)).toEqual([words]);
      },
    );

    it("keeps the sentence while something else is missing, the photos named as in review", async () => {
      answering([lacking(["education", "photos"])], photos(photo("pending"), photo("pending")));
      const screen = await shown();
      expect(said(screen.toJSON() as HostNode)).toEqual([
        SENTENCE,
        "Your education level",
        "Your photos are in review",
      ]);
    });

    it.each([
      ["one photo in review", photos(photo("pending"))],
      ["a second that was refused", photos(photo("pending"), photo("rejected"))],
      ["a second the person hides", photos(photo("pending"), photo("approved", true))],
      ["photos that could not be read", broken],
    ] as [string, Answer][])("still asks for two photos with %s", async (_what, own) => {
      answering([lacking(["photos"])], own);
      const screen = await shown();
      expect(said(screen.toJSON() as HostNode)).toEqual([SENTENCE, "At least 2 approved photos"]);
    });
  });

  it("lets the later of two reads under way speak", async () => {
    // The first answer comes when the test lets it, after the second.
    let arrive: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    answering([
      async () => {
        await held;
        return lacking(["display_name", "photos"])();
      },
      lacking(["photos"]),
    ]);
    const screen = await shown();
    await act(async () => {
      focus();
    });
    await settle();
    expect(said(screen.toJSON() as HostNode)).toEqual([SENTENCE, "At least 2 approved photos"]);
    await act(async () => {
      arrive();
    });
    await settle();
    expect(said(screen.toJSON() as HostNode)).toEqual([SENTENCE, "At least 2 approved photos"]);
  });
});
