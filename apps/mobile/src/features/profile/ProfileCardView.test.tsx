import {
  CARD_FIELD_KEYS,
  DISTANCE_BANDS,
  type LikeAnchor,
  PROFILE_FIELDS,
  type ProfileCard,
} from "@kuutti/schema";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { Image } from "expo-image";
import { useLocales } from "expo-localization";
import * as SecureStore from "expo-secure-store";
import { useState } from "react";
import { AccessibilityInfo, Pressable } from "react-native";
import { saveSession } from "@/lib/session";
import { a11yProblems, type HostNode, noProblems, pressables } from "@/test/a11y";
import { renderWithTheme, underProviders } from "@/test/render";
import { InScroll, layOut, placePhotos, scrollTo } from "@/test/sight";
import { ProfileCardView } from "./ProfileCardView";

// A card as others see it (#47, #150): what it shows when the person has
// given little, what wins when they have given more, and a refused photo
// handed to the screen.

const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const PHOTO = "0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a01" as ProfileCard["photos"][number]["id"];
const photoAt = (
  n: number,
  caption: ProfileCard["photos"][number]["caption"] = null,
  description: ProfileCard["photos"][number]["description"] = null,
) => ({
  id: `0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a0${n}` as ProfileCard["photos"][number]["id"],
  blurhash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
  width: 1200,
  height: 1600,
  caption,
  description,
});
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 10)));
const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;

const bare: ProfileCard = {
  accountId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
  displayName: "Aino",
  age: { years: 36, verifiedByBank: true },
  gender: null,
  place: null,
  photos: [],
  fields: {},
  bio: null,
  prompts: [],
  voice: null,
  shared: { hobbies: [], languages: [], university: [], guild: [] },
};

/** Every text of the rendered tree, in reading order. */
const texts = (node: unknown): string[] => {
  if (typeof node === "string") return [node];
  if (Array.isArray(node)) return node.flatMap(texts);
  if (node && typeof node === "object" && "children" in node) {
    return texts((node as { children: unknown }).children);
  }
  return [];
};

/** The texts and the photos, as "[photo n]" by the card's order of them, in reading order: the whole screen's, or a part's. */
const reading = (card: ProfileCard, part: unknown = screen.toJSON()) => {
  const walk = (node: unknown): string[] => {
    if (typeof node === "string") return [node];
    if (Array.isArray(node)) return node.flatMap(walk);
    if (!node || typeof node !== "object") return [];
    const id = (node as { props?: { testID?: unknown } }).props?.testID;
    const at = card.photos.findIndex((photo) => id === `card-photo-${photo.id}`);
    if (at >= 0) return [`[photo ${at + 1}]`];
    return "children" in node ? walk((node as { children: unknown }).children) : [];
  };
  return walk(part);
};

beforeEach(async () => {
  placePhotos();
  store.delete("kuutti.preference.photoDescriptions");
  await saveSession({
    sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
    accessToken: token("access"),
    accessExpiresAt: "2030-01-01T00:15:00.000Z",
    refreshToken: `${token("family")}.${token("refresh")}`,
    refreshExpiresAt: "2030-04-01T00:00:00.000Z",
  });
  globalThis.fetch = jest.fn(async () =>
    json({ error: { code: "not_found", message: "x", requestId: "r" } }, 404),
  ) as unknown as typeof fetch;
});

describe("ProfileCardView", () => {
  it("shows the name with the age as the title, and nothing the person did not give", async () => {
    await renderWithTheme(<ProfileCardView card={bare} />);
    // The age as visible as the name, and no word on the bank: every account is verified (#239).
    expect(screen.getByRole("heading", { name: "Aino, 36" })).toBeTruthy();
    expect(texts(screen.toJSON())).toEqual(["Aino, 36"]);
    expect(screen.queryByRole("image")).toBeNull();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  describe("the place and how far (#514, ADR-061)", () => {
    const place = { fi: "Kallio", sv: "Berghäll" };

    it("says the place, the band, the height, the gender and the words for it on one line under the name, apart by a drawn dot, before the words (#644; the maintainer, 01/01/2027)", async () => {
      await renderWithTheme(
        <ProfileCardView
          card={{
            ...bare,
            gender: "non_binary",
            fields: { identityLabel: ["questioning"], height: 168 },
            place,
            bio: "Long walks.",
          }}
          distance="close"
        />,
      );
      const words = ["Kallio", "Close to you", "168\u00a0cm", "Non-binary", "Questioning"];
      expect(texts(screen.toJSON())).toEqual(["Aino, 36", ...words, "Long walks."]);
      // One line, each word a text of its own and heard on its own; the dots are no text.
      const line = screen.getByTestId("card-line");
      for (const word of words) {
        expect(within(line).getByText(word)).toBeTruthy();
      }
      expect(within(line).queryByText("Long walks.")).toBeNull();
      expect(screen.queryAllByTestId("card-line-dot")).toEqual([]);
      expect(screen.getAllByTestId("card-line-dot", { includeHiddenElements: true })).toHaveLength(
        4,
      );
    });

    it("keeps each dot with the word after it, in room that is cut off where the line wraps, so that no line begins or ends with one (the maintainer, 01/01/2027)", async () => {
      await renderWithTheme(
        <ProfileCardView
          card={{ ...bare, gender: "woman", fields: { height: 168 }, place }}
          distance="close"
        />,
      );
      const line = screen.getByTestId("card-line");
      const classes = (node: typeof line | null) => String(node?.props.className).split(" ");
      const px = (node: typeof line | null, name: string) =>
        Number(
          classes(node)
            .find((each) => each.startsWith(`${name}-[`))
            ?.match(/\[(\d+)px\]/)?.[1],
        );
      const row = screen.getByText("Kallio").parent?.parent ?? null;
      expect(row?.parent).toBe(line);
      expect(classes(row)).toContain("flex-wrap");
      // Every word starts as far in as the row starts out, past the edge that cuts.
      expect(classes(line)).toContain("overflow-hidden");
      const room = px(row, "-ml");
      for (const [at, word] of ["Kallio", "Close to you", "168\u00a0cm", "Woman"].entries()) {
        const box = screen.getByText(word).parent;
        expect(px(box, "pl")).toBe(room);
        const dots = within(box as typeof line).queryAllByTestId("card-line-dot", {
          includeHiddenElements: true,
        });
        expect(dots).toHaveLength(at === 0 ? 0 : 1);
        for (const dot of dots) {
          expect(classes(dot)).toContain("absolute");
          expect(px(dot, "left") + px(dot, "w")).toBeLessThanOrEqual(room);
        }
      }
    });

    describe("the gender", () => {
      type Words = ProfileCard["fields"]["identityLabel"];
      const line = async (gender: ProfileCard["gender"], identityLabel?: Words) => {
        await renderWithTheme(
          <ProfileCardView card={{ ...bare, gender, fields: { identityLabel } }} />,
        );
        return texts(screen.toJSON()).slice(1);
      };

      it.each<[string, NonNullable<Words>, string[]]>([
        ["Agender", ["agender"], ["Agender"]],
        ["Genderfluid", ["genderfluid"], ["Genderfluid"]],
        ["Genderqueer", ["genderqueer"], ["Genderqueer"]],
        ["Bigender", ["bigender"], ["Bigender"]],
        ["two of them", ["bigender", "agender"], ["Bigender", "Agender"]],
        ["one of them, first", ["agender", "questioning"], ["Agender", "Questioning"]],
        ["one of them, last", ["transfeminine", "genderqueer"], ["Transfeminine", "Genderqueer"]],
        // What an API from before 01/01/2027 still sends.
        ["one of them, by Just non-binary", ["non_binary", "agender"], ["Agender"]],
      ])(
        "gives its place to a word that says somebody is non-binary by itself (the maintainer, 01/01/2027): %s",
        async (_what, words, said) => {
          expect(await line("non_binary", words)).toEqual(said);
        },
      );

      it.each<[string, NonNullable<Words>, string[]]>([
        ["Transfeminine", ["transfeminine"], ["Non-binary", "Transfeminine"]],
        ["Transmasculine", ["transmasculine"], ["Non-binary", "Transmasculine"]],
        ["Questioning", ["questioning"], ["Non-binary", "Questioning"]],
        [
          "two of them",
          ["transmasculine", "questioning"],
          ["Non-binary", "Transmasculine", "Questioning"],
        ],
        ["Something else by one", ["other", "transfeminine"], ["Non-binary", "Transfeminine"]],
      ])(
        "stays before the words that do not say it, which a trans woman or man may use too: %s",
        async (_what, words, said) => {
          expect(await line("non_binary", words)).toEqual(said);
        },
      );

      it.each<[string, ProfileCard["gender"], Words, string[]]>([
        ["for Something else", "non_binary", ["other"], ["Non-binary"]],
        ["for Just non-binary", "non_binary", ["non_binary"], ["Non-binary"]],
        ["with no word given", "non_binary", undefined, ["Non-binary"]],
        ["for a woman", "woman", undefined, ["Woman"]],
        ["for a man", "man", undefined, ["Man"]],
      ])("stands alone %s", async (_what, gender, words, said) => {
        expect(await line(gender, words)).toEqual(said);
      });

      it.each([
        ["en-US", ["Agender", "Questioning"], ["Non-binary", "Questioning"]],
        ["fi-FI", ["Sukupuoleton", "Pohdin vielä"], ["Muunsukupuolinen", "Pohdin vielä"]],
        ["sv-FI", ["Agender", "Funderar ännu"], ["Icke-binär", "Funderar ännu"]],
      ])("is said so for a %s reader", async (tag, instead, before) => {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
        try {
          expect(await line("non_binary", ["agender", "questioning"])).toEqual(instead);
          expect(await line("non_binary", ["questioning"])).toEqual(before);
        } finally {
          (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
        }
      });
    });

    it.each([
      ["en-US", "Woman", "Kallio", "Height: 168\u00a0cm"],
      ["fi-FI", "Nainen", "Kallio", "Pituus: 168\u00a0cm"],
      ["sv-FI", "Kvinna", "Berghäll", "Längd: 168\u00a0cm"],
    ])(
      "says the height between the place and the gender, heard with its question, and on no chip, for a %s reader (the maintainer, 01/01/2027)",
      async (tag, gender, home, heard) => {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
        try {
          await renderWithTheme(
            <ProfileCardView card={{ ...bare, gender: "woman", fields: { height: 168 }, place }} />,
          );
          expect(texts(screen.toJSON())).toEqual(["Aino, 36", home, "168\u00a0cm", gender]);
          expect(texts(screen.getByLabelText(heard))).toEqual(["168\u00a0cm"]);
          // The words say by themselves of what they are.
          for (const word of [gender, home]) {
            expect(screen.getByText(word).props.accessibilityLabel).toBeUndefined();
          }
          expect(screen.queryAllByTestId(/^chip-/)).toEqual([]);
        } finally {
          (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
        }
      },
    );

    it("draws no dot beside a word alone (#644)", async () => {
      await renderWithTheme(<ProfileCardView card={{ ...bare, place }} />);
      expect(within(screen.getByTestId("card-line")).getByText("Kallio")).toBeTruthy();
      expect(
        screen.queryAllByTestId("card-line-dot", { includeHiddenElements: true }),
      ).toHaveLength(0);
    });

    it("has no line at all when there is nothing to say on it", async () => {
      await renderWithTheme(<ProfileCardView card={bare} />);
      expect(screen.queryByTestId("card-line")).toBeNull();
    });

    it.each([
      ["en-US", ["Near you", "Close to you", "Around you", "Far from you"]],
      ["fi-FI", ["Lähelläsi", "Melko lähellä sinua", "Seudullasi", "Kauempana sinusta"]],
      ["sv-FI", ["Nära dig", "Ganska nära dig", "I dina trakter", "Längre bort från dig"]],
    ])("says each band in words, for a %s reader", async (tag, words) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        for (const [at, band] of DISTANCE_BANDS.entries()) {
          await renderWithTheme(<ProfileCardView card={bare} distance={band} />);
          expect(screen.getByText(words[at] as string)).toBeTruthy();
        }
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });

    it.each([
      ["no band on a card from outside a queue", undefined],
      ["no band on an entry from before distance", null],
    ])("says %s", async (_what, distance) => {
      await renderWithTheme(<ProfileCardView card={{ ...bare, place }} distance={distance} />);
      expect(texts(screen.toJSON())).toEqual(["Aino, 36", "Kallio"]);
    });

    it("says no place for somebody without a home, and a band all the same", async () => {
      await renderWithTheme(<ProfileCardView card={bare} distance="far" />);
      expect(texts(screen.toJSON())).toEqual(["Aino, 36", "Far from you"]);
    });

    it.each([
      ["en-US", "Kallio"],
      ["fi-FI", "Kallio"],
      ["sv-FI", "Berghäll"],
    ])("reads the place as the list has it, for a %s reader", async (tag, name) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        await renderWithTheme(<ProfileCardView card={{ ...bare, place }} />);
        expect(screen.getByText(name)).toBeTruthy();
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });

    it("says it in words alone: no digits, no kilometres, no colour of its own", async () => {
      await renderWithTheme(<ProfileCardView card={{ ...bare, place }} distance="nearby" />);
      for (const line of texts(screen.toJSON())) {
        expect(line).not.toMatch(/\d{5}|\bkm\b/);
      }
      // The muted line of every fact on the card, like the gender's: the word is the meaning.
      expect(screen.getByText("Near you").props.className).toBe(
        screen.getByText("Kallio").props.className,
      );
    });
  });

  it("says a number in its unit, a choice in words, and each of several answers as a chip of its own", async () => {
    await renderWithTheme(
      <ProfileCardView
        card={{ ...bare, fields: { height: 171, intent: "casual", languages: ["fi", "en"] } }}
      />,
    );
    expect(screen.getByText("171 cm")).toBeTruthy();
    expect(screen.getByText("Something casual")).toBeTruthy();
    expect(screen.getByText("Finnish")).toBeTruthy();
    expect(screen.getByText("English")).toBeTruthy();
  });

  it("says a dance partner as what the person is looking for (#175)", async () => {
    await renderWithTheme(
      <ProfileCardView card={{ ...bare, fields: { intent: "dance_partner" } }} />,
    );
    // The question is heard, not drawn: the compass says it to the eye (#644).
    expect(texts(screen.toJSON())).toEqual(["Aino, 36", "A dance partner"]);
    expect(screen.getByLabelText("Looking for: A dance partner")).toBeTruthy();
  });

  it("names the photos by position and hands a refused one to the screen", async () => {
    globalThis.fetch = jest.fn(async () =>
      json({ error: { code: "photo_budget_exceeded", message: "x", requestId: "r" } }, 429),
    ) as unknown as typeof fetch;
    const refused = jest.fn();
    await renderWithTheme(
      <ProfileCardView
        card={{
          ...bare,
          photos: [
            {
              id: PHOTO,
              blurhash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
              width: 1200,
              height: 1600,
              caption: null,
              description: null,
            },
          ],
        }}
        onRefused={refused}
      />,
    );
    await layOut();
    await settle();
    expect(screen.getByLabelText("Photo 1 of 1")).toBeTruthy();
    expect(refused).toHaveBeenCalledWith("photo_budget_exceeded");
  });

  it("shows the owner's caption inside the photo's frame for the eye, and says it once, with the photo, to a screen reader (#296)", async () => {
    await renderWithTheme(
      <ProfileCardView
        card={{
          ...bare,
          photos: [photoAt(1, "summer_day"), photoAt(2), photoAt(3, "four_legged")],
        }}
      />,
    );
    await settle();
    // Each photo with its line: visible, hidden from the accessibility tree,
    // since the label carries it, whether or not the photo has come yet.
    expect(screen.getAllByRole("image").map((image) => image.props.accessibilityLabel)).toEqual([
      "Photo 1 of 3. A summer day",
      "Photo 2 of 3",
      "Photo 3 of 3. With a four-legged friend",
    ]);
    for (const [n, lines] of [
      [1, ["A summer day"]],
      [2, []],
      [3, ["With a four-legged friend"]],
    ] as const) {
      // One border around the picture and, under it, the line (the maintainer, 28/12/2026).
      const frame = screen.getByTestId(`photo-frame-${photoAt(n).id}`);
      expect(frame.props.className).toMatch(/\bborder-stroke\b/);
      expect(reading({ ...bare, photos: [photoAt(n)] }, frame)).toEqual(["[photo 1]", ...lines]);
      for (const line of lines) {
        expect(screen.getAllByText(line, { includeHiddenElements: true })).toHaveLength(1);
        expect(screen.queryByText(line)).toBeNull();
      }
    }
  });

  it("reads the check's description after the caption on every photo, and shows it under the photo when the setting asks (#296)", async () => {
    const lakeside = {
      people: 1,
      setting: "outdoors" as const,
      scene: ["lake" as const],
      objects: ["hiking" as const, "dog" as const],
      smile: true,
      glasses: false,
      sunglasses: true,
      facialHair: false,
    };
    const sauna = {
      ...lakeside,
      setting: "indoors" as const,
      scene: ["sauna" as const],
      objects: [],
    };
    const card = {
      ...bare,
      photos: [photoAt(1, "summer_day", lakeside), photoAt(2, null, sauna), photoAt(3)],
    };
    const lakesideWords =
      "Automatic description: One person, outdoors, by a lake. Smiling, sunglasses. Hiking, with a dog.";
    const saunaWords =
      "Automatic description: One person, indoors, in a sauna. Smiling, sunglasses.";
    await renderWithTheme(<ProfileCardView card={card} />);
    await settle();
    // The caption first, then the machine's words, named as such; a photo without a description says nothing more.
    expect(screen.getByLabelText(`Photo 1 of 3. A summer day. ${lakesideWords}`)).toBeTruthy();
    expect(screen.getByLabelText(`Photo 2 of 3. ${saunaWords}`)).toBeTruthy();
    expect(screen.getByLabelText("Photo 3 of 3")).toBeTruthy();
    expect(screen.queryByText(lakesideWords, { includeHiddenElements: true })).toBeNull();

    // Shown under the photos, hidden from the accessibility tree, with the face left out everywhere.
    store.set(
      "kuutti.preference.photoDescriptions",
      JSON.stringify({ shown: true, people: true, face: false, objects: true }),
    );
    await renderWithTheme(<ProfileCardView card={card} />);
    await settle();
    const lakesideNoFace =
      "Automatic description: One person, outdoors, by a lake. Hiking, with a dog.";
    const saunaNoFace = "Automatic description: One person, indoors, in a sauna.";
    expect(
      await screen.findByLabelText(`Photo 1 of 3. A summer day. ${lakesideNoFace}`),
    ).toBeTruthy();
    expect(screen.getByText(lakesideNoFace, { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByText(lakesideNoFace)).toBeNull();
    expect(screen.getByLabelText(`Photo 2 of 3. ${saunaNoFace}`)).toBeTruthy();
    // Each under its own photo, in the card's order, and none under a photo without one.
    expect(
      texts(screen.toJSON()).filter((line) => line.startsWith("Automatic description")),
    ).toEqual([lakesideNoFace, saunaNoFace]);
    expect(screen.getByText(saunaNoFace, { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByText(saunaNoFace)).toBeNull();
  });
  it("has no block or report on the owner's own card", async () => {
    await renderWithTheme(<ProfileCardView card={bare} />);
    expect(screen.queryByRole("button", { name: "Block or report" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Aino, 36" }).props.accessibilityActions).toBe(
      undefined,
    );
  });

  it("offers block or report on someone else's card, as a button beside the name and as an action on it, and hands the card back after a block (#84)", async () => {
    globalThis.fetch = jest.fn(async (input: Request | string) => {
      const request = input instanceof Request ? input : new Request(input);
      return new URL(request.url).pathname === "/blocks"
        ? new Response(null, { status: 204 })
        : json({ error: { code: "not_found", message: "x", requestId: "r" } }, 404);
    }) as unknown as typeof fetch;
    const gone = jest.fn();
    await renderWithTheme(<ProfileCardView card={bare} onGone={gone} />);
    expect(screen.getByRole("button", { name: "Block or report" })).toBeTruthy();
    expect(pressables(screen.toJSON() as HostNode).flatMap((node) => a11yProblems(node))).toEqual(
      [],
    );
    const name = screen.getByRole("heading", { name: "Aino, 36" });
    expect(name.props.accessibilityActions).toEqual([
      { name: "blockOrReport", label: "Block or report" },
    ]);
    // Another action reaching the name opens nothing.
    await act(async () => {
      fireEvent(name, "accessibilityAction", { nativeEvent: { actionName: "activate" } });
    });
    expect(screen.queryByRole("button", { name: "Report and block" })).toBeNull();
    await act(async () => {
      fireEvent(name, "accessibilityAction", { nativeEvent: { actionName: "blockOrReport" } });
    });
    await act(async () => {
      fireEvent.press(screen.getByRole("button", { name: "Block" }));
    });
    await act(async () => {
      fireEvent.press(screen.getByRole("button", { name: "Block" }));
    });
    await screen.findByText("Blocked.");
    await act(async () => {
      fireEvent.press(screen.getByRole("button", { name: "Done" }));
    });
    await waitFor(() => expect(gone).toHaveBeenCalledWith(bare.accountId));
  });

  it("offers the card's own photos in its report, named as the card names them and drawn from the phone's cache, signs nothing more, and reports the one chosen (#476)", async () => {
    const asked: string[] = [];
    const sent: unknown[] = [];
    globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const path = new URL(request.url).pathname;
      asked.push(path);
      if (request.method === "POST" && path === "/reports") {
        sent.push(JSON.parse(await request.text()));
        return new Response(null, { status: 204 });
      }
      return json({ error: { code: "not_found", message: "x", requestId: "r" } }, 404);
    }) as unknown as typeof fetch;
    const cache = jest.spyOn(Image, "readFromCacheAsync");
    const sauna = {
      people: 1,
      setting: "indoors" as const,
      scene: ["sauna" as const],
      objects: [],
      smile: false,
      glasses: false,
      sunglasses: false,
      facialHair: false,
    };
    const card = { ...bare, photos: [photoAt(1), photoAt(2, "summer_day", sauna)] };
    await renderWithTheme(
      <InScroll>
        <ProfileCardView card={card} onGone={jest.fn()} />
      </InScroll>,
    );
    await layOut();
    await settle();
    const signed = () => asked.filter((path) => path.startsWith("/photos/"));
    // The first photo's card variant, and the other's once it came into sight.
    expect(signed()).toEqual([`/photos/${photoAt(1).id}/card`]);
    await scrollTo(2);
    expect(signed()).toEqual([`/photos/${photoAt(1).id}/card`, `/photos/${photoAt(2).id}/card`]);
    const press = (name: string, role: "button" | "radio" = "button") =>
      act(async () => {
        fireEvent.press(screen.getByRole(role, { name }));
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
      });
    await press("Block or report");
    await press("Report and block");
    const heard =
      "Photo 2 of 2. A summer day. Automatic description: One person, indoors, in a sauna.";
    expect(
      within(screen.getByLabelText("Is your report about a specific photo?"))
        .getAllByRole("radio")
        .map((radio) => radio.props.accessibilityLabel),
    ).toEqual(["✓ No specific photo", "Photo 1 of 2", heard]);
    // Seen beside its picture: the place and the caption, as under the photo.
    expect(screen.getByText("Photo 2 of 2. A summer day")).toBeTruthy();
    // Under the keys the card painted them by, and no URL signed again.
    expect(cache.mock.calls).toEqual([[`${photoAt(1).id}/card`], [`${photoAt(2).id}/card`]]);
    expect(signed()).toHaveLength(2);
    expect(pressables(screen.toJSON() as HostNode).flatMap((node) => a11yProblems(node))).toEqual(
      [],
    );
    await press(heard, "radio");
    await press("Something else", "radio");
    await press("Send report");
    await waitFor(() =>
      expect(sent).toEqual([
        { accountId: bare.accountId, reason: "other", photoId: photoAt(2).id },
      ]),
    );
    cache.mockRestore();
  });

  it("shows every photo down one scroll, each heard with its place, and asks for each once, only when it first comes into sight (ADR-008)", async () => {
    const asked: string[] = [];
    globalThis.fetch = jest.fn(async (input: Request | string) => {
      asked.push(new URL(input instanceof Request ? input.url : input).pathname);
      return json({ error: { code: "not_found", message: "x", requestId: "r" } }, 404);
    }) as unknown as typeof fetch;
    const card = { ...bare, photos: [photoAt(1), photoAt(2, "summer_day"), photoAt(3)] };
    await renderWithTheme(
      <InScroll>
        <ProfileCardView card={card} onGone={jest.fn()} />
      </InScroll>,
    );
    await settle();
    // Nothing before the card is laid out on the screen.
    expect(asked).toEqual([]);
    await layOut();
    await settle();
    // Every photo is on the card and heard, the ones further down as their blurhash.
    expect(screen.getAllByRole("image").map((image) => image.props.accessibilityLabel)).toEqual([
      "Photo 1 of 3",
      "Photo 2 of 3. A summer day",
      "Photo 3 of 3",
    ]);
    // Nothing beyond what is in sight asked for (prefetch counts as exposure).
    expect(asked).toEqual([`/photos/${photoAt(1).id}/card`]);
    await scrollTo(2);
    expect(asked).toEqual([1, 2].map((n) => `/photos/${photoAt(n).id}/card`));
    await scrollTo(3);
    await scrollTo(1);
    await scrollTo(3);
    // Each signed once, in the card size, however often it came back into sight.
    expect(asked).toEqual([1, 2, 3].map((n) => `/photos/${photoAt(n).id}/card`));
    // Nothing to tap through: no Previous, no Next, no Show the whole card.
    expect(screen.getAllByRole("button").map((button) => button.props.accessibilityLabel)).toEqual([
      "Block or report",
    ]);
    expect(pressables(screen.toJSON() as HostNode).flatMap((node) => a11yProblems(node))).toEqual(
      [],
    );
  });

  describe("one scroll, the way Hinge has it (the maintainer, 26/11/2026)", () => {
    /** What each chip says to a screen reader, in reading order. */
    const heardChips = () =>
      screen.queryAllByTestId(/^chip-/).map((chip) => chip.props.accessibilityLabel as string);
    const sunday: ProfileCard["prompts"][number] = { key: "sunday", answer: "A long breakfast." };
    const prompts: ProfileCard["prompts"] = [
      sunday,
      { key: "hidden_talent", answer: "I can whistle with my mouth full." },
    ];
    const full: ProfileCard = {
      ...bare,
      fields: {
        intent: "long_term",
        smoking: "never",
        exercise: "once_a_week",
        hobbies: ["yoga", "hiking"],
        politics: ["kesk"],
        religion: "non_religious",
        occupationTitle: "Architect",
      },
      bio: "Long walks.",
      prompts,
    };

    it("shows the key facts as chips in the person's own words, in the card's order, each field's first chip heard with its question, and the height not among them", async () => {
      await renderWithTheme(
        <ProfileCardView
          card={{
            ...bare,
            fields: {
              height: 171,
              languages: ["fi", "en"],
              smoking: "never",
              wantsKids: "want",
              hasKids: "no",
              monogamy: "monogamous",
              intent: "long_term",
              exercise: "once_a_week",
            },
          }}
        />,
      );
      expect(heardChips()).toEqual([
        "Looking for: Something long-term",
        "Relationship structure: Monogamous",
        "Kids: No kids",
        "Kids in the future: Want kids",
        "Smoking: Never",
        "Languages: Finnish",
        "English",
        // Exercise is no key fact: it comes with the rest of the answers, under its section.
        "Exercise: Once a week",
      ]);
      // The eye reads the answer after its icon, and no label line: a cigarette before "Never".
      expect(screen.getByText("Never")).toBeTruthy();
      expect(screen.queryByText("Smoking")).toBeNull();
      expect(
        within(screen.getByTestId("chip-smoking.never")).getByTestId("field-icon-smoking", {
          includeHiddenElements: true,
        }),
      ).toBeTruthy();
      expect(
        within(screen.getByTestId("chip-exercise.once_a_week")).getByTestId("field-icon-exercise", {
          includeHiddenElements: true,
        }),
      ).toBeTruthy();
      expect(screen.getByRole("heading", { name: "Lifestyle" })).toBeTruthy();
    });

    it("reads down one scroll: the first photo, the key facts, the bio, then the prompts and the other answers in turn, the beliefs last, with the photos between them (the maintainer, 01/01/2027)", async () => {
      const card = { ...full, photos: [photoAt(1), photoAt(2), photoAt(3), photoAt(4)] };
      await renderWithTheme(<ProfileCardView card={card} />);
      expect(reading(card)).toEqual([
        "Aino, 36",
        "[photo 1]",
        "Something long-term",
        "Never",
        "Long walks.",
        "Work and education",
        "Architect",
        "[photo 2]",
        "My ideal Sunday",
        "A long breakfast.",
        "Interests",
        "Yoga",
        "Hiking",
        "[photo 3]",
        "My hidden talent",
        "I can whistle with my mouth full.",
        "[photo 4]",
        "Lifestyle",
        "Once a week",
        "Beliefs",
        "Centre Party",
        "Non-religious",
      ]);
      // The card's own four headings, each answer heard with its question.
      for (const title of ["Work and education", "Lifestyle", "Interests", "Beliefs"]) {
        expect(screen.getByRole("heading", { name: title })).toBeTruthy();
      }
      expect(heardChips()).toEqual([
        "Looking for: Something long-term",
        "Smoking: Never",
        "Job title: Architect",
        "Interests: Yoga",
        "Hiking",
        "Exercise: Once a week",
        "Parties you could vote for: Centre Party",
        "Religion: Non-religious",
      ]);
      // A hobby carries its group's icon, a party its own mark, a religion its word alone.
      expect(
        within(screen.getByTestId("chip-hobbies.hiking")).getByTestId("hobby-group-icon-outdoors", {
          includeHiddenElements: true,
        }),
      ).toBeTruthy();
      expect(
        within(screen.getByTestId("chip-hobbies.yoga")).getByTestId("hobby-group-icon-sports", {
          includeHiddenElements: true,
        }),
      ).toBeTruthy();
      expect(
        within(screen.getByTestId("chip-politics.kesk")).queryByTestId("field-icon-politics", {
          includeHiddenElements: true,
        }),
      ).toBeNull();
      expect(
        within(screen.getByTestId("chip-religion.non_religious")).queryByTestId(/icon/, {
          includeHiddenElements: true,
        }),
      ).toBeNull();
      // Nothing folded away, nothing to tap open.
      expect(screen.queryByRole("button")).toBeNull();
      expect(pressables(screen.toJSON() as HostNode).flatMap((node) => a11yProblems(node))).toEqual(
        [],
      );
    });

    it.each([1, 2, 3, 4, 5, 6])(
      "spreads %d photos in their order, as many of the answers between any two as between the others, or one more (the maintainer, 01/01/2027)",
      async (count) => {
        const card = {
          ...full,
          photos: Array.from({ length: count }, (_, at) => photoAt(at + 1)),
        };
        await renderWithTheme(<ProfileCardView card={card} />);
        const parts = (screen.getByText("Long walks.").parent?.children ?? []).map(
          (part) => reading(card, part)[0],
        );
        // The name, the first photo and the key facts stand first.
        expect(parts.slice(0, 3)).toEqual(["Aino, 36", "[photo 1]", "Something long-term"]);
        const rest = parts.slice(3);
        const photos = rest.flatMap((part, at) => (/^\[photo/.test(String(part)) ? [at] : []));
        expect(photos.map((at) => rest[at])).toEqual(
          Array.from({ length: count - 1 }, (_, at) => `[photo ${at + 2}]`),
        );
        const between = [...photos, rest.length].map(
          (at, n) => at - (n === 0 ? 0 : (photos[n - 1] ?? 0) + 1),
        );
        // The bio, two prompts and four headings with their answers.
        expect(between.reduce((sum, each) => sum + each, 0)).toBe(7);
        expect(Math.max(...between) - Math.min(...between)).toBeLessThanOrEqual(1);
      },
    );

    it("begins with an answered question after the key facts where there is no bio, a heading's answers before the prompt they meet", async () => {
      await renderWithTheme(<ProfileCardView card={{ ...full, bio: null }} />);
      expect(texts(screen.toJSON())).toEqual([
        "Aino, 36",
        "Something long-term",
        "Never",
        "My ideal Sunday",
        "A long breakfast.",
        "Work and education",
        "Architect",
        "Interests",
        "Yoga",
        "Hiking",
        "My hidden talent",
        "I can whistle with my mouth full.",
        "Lifestyle",
        "Once a week",
        "Beliefs",
        "Centre Party",
        "Non-religious",
      ]);
    });

    it("has every answer a card carries once, the height and the word for one's gender in the line under the name (#912)", async () => {
      const fields = Object.fromEntries(
        CARD_FIELD_KEYS.map((key) => {
          const spec = PROFILE_FIELDS[key];
          if (spec.kind === "number") return [key, spec.min];
          if (spec.kind === "text") return [key, "Architect"];
          const first = "options" in spec ? spec.options[0] : true;
          return [key, spec.kind === "multi" ? [first] : first];
        }),
      ) as ProfileCard["fields"];
      await renderWithTheme(<ProfileCardView card={{ ...bare, gender: "non_binary", fields }} />);
      const drawn = screen
        .getAllByTestId(/^chip-/)
        .map((chip) => String(chip.props.testID).replace(/^chip-|\..*$/g, ""));
      // A school abroad is one chip, in the name the person gave it (#960).
      const inAnother = ["identityLabel", "height", "universityAbroad", "hobbyOther"];
      expect(drawn.sort()).toEqual(
        CARD_FIELD_KEYS.filter((key) => !inAnother.includes(key)).sort(),
      );
      expect(texts(screen.getByTestId("card-line"))).toEqual([
        `${PROFILE_FIELDS.height.min}\u00a0cm`,
        "Agender",
      ]);
    });

    it("puts the bio after the key facts on a card with one photo or none, and the prompts after it", async () => {
      const one = { ...full, photos: [photoAt(1)] };
      await renderWithTheme(<ProfileCardView card={one} />);
      expect(reading(one).slice(0, 9)).toEqual([
        "Aino, 36",
        "[photo 1]",
        "Something long-term",
        "Never",
        "Long walks.",
        "Work and education",
        "Architect",
        "My ideal Sunday",
        "A long breakfast.",
      ]);
      await renderWithTheme(<ProfileCardView card={{ ...bare, bio: "Long walks.", prompts }} />);
      expect(texts(screen.toJSON())).toEqual([
        "Aino, 36",
        "Long walks.",
        "My ideal Sunday",
        "A long breakfast.",
        "My hidden talent",
        "I can whistle with my mouth full.",
      ]);
    });

    it("goes on with the photos when the words run out", async () => {
      const card = { ...bare, prompts: [sunday], photos: [1, 2, 3, 4].map((n) => photoAt(n)) };
      await renderWithTheme(<ProfileCardView card={card} />);
      expect(reading(card)).toEqual([
        "Aino, 36",
        "[photo 1]",
        "[photo 2]",
        "My ideal Sunday",
        "A long breakfast.",
        "[photo 3]",
        "[photo 4]",
      ]);
    });

    it("gives the bio when there is no prompt", async () => {
      await renderWithTheme(<ProfileCardView card={{ ...bare, bio: "Long walks." }} />);
      expect(texts(screen.toJSON())).toEqual(["Aino, 36", "Long walks."]);
    });

    // The most answers beside the fewest photos (#891; the maintainer, 28/12/2026).
    it("stands the second of two photos and the interests in the middle of six answers in the person's order, the bio before them", async () => {
      const six = [
        sunday,
        { key: "teach_me", answer: "To knit." },
        { key: "first_date", answer: "You laugh at yourself." },
        { key: "never_again", answer: "Ice swimming." },
        { key: "ask_me", answer: "My bees." },
        { key: "hidden_talent", answer: "Whistling." },
      ] as const satisfies ProfileCard["prompts"];
      const card = {
        ...bare,
        photos: [photoAt(1), photoAt(2)],
        fields: { intent: "long_term" as const, hobbies: ["yoga" as const] },
        bio: "Long walks.",
        prompts: [...six],
      };
      await renderWithTheme(<ProfileCardView card={card} />);
      expect(reading(card)).toEqual([
        "Aino, 36",
        "[photo 1]",
        "Something long-term",
        "Long walks.",
        "My ideal Sunday",
        "A long breakfast.",
        "Teach me",
        "To knit.",
        "A good first date is",
        "You laugh at yourself.",
        "[photo 2]",
        "Interests",
        "Yoga",
        "Never again",
        "Ice swimming.",
        "Ask me about",
        "My bees.",
        "My hidden talent",
        "Whistling.",
      ]);
    });

    describe("the school and the guild (#677)", () => {
      const studied: ProfileCard = {
        ...bare,
        fields: {
          intent: "long_term",
          occupationTitle: "Architect",
          university: ["aalto", "hanken"],
          guild: ["aalto_fyysikkokilta", "aalto_other", "hanken_shs", "hanken_other"],
        },
      };

      it("shows them with the rest of the answers, after the job title and not among the key facts, a chip a school and a chip a guild by its own name, and another guild once however many schools have it", async () => {
        await renderWithTheme(<ProfileCardView card={studied} />);
        expect(heardChips()).toEqual([
          "Looking for: Something long-term",
          "Job title: Architect",
          "School: Aalto University",
          "Hanken School of Economics",
          "Guild or student association: Fyysikkokilta (FK)",
          "Another guild",
          "Svenska Handelshögskolans Studentkår",
        ]);
        expect(screen.getAllByText("Another guild")).toHaveLength(1);
        for (const [chip, icon] of [
          ["chip-university.aalto", "field-icon-university"],
          ["chip-guild.aalto_fyysikkokilta", "field-icon-guild"],
        ] as const) {
          expect(
            within(screen.getByTestId(chip)).getByTestId(icon, { includeHiddenElements: true }),
          ).toBeTruthy();
        }
      });

      it("marks a school and a guild both named as any shared answer, and another guild never", async () => {
        await renderWithTheme(
          <ProfileCardView
            card={{
              ...studied,
              shared: { ...bare.shared, university: ["hanken"], guild: ["aalto_fyysikkokilta"] },
            }}
          />,
        );
        expect(heardChips().slice(2)).toEqual([
          "School: Aalto University",
          "Hanken School of Economics, shared",
          "Guild or student association: Fyysikkokilta (FK), shared",
          "Another guild",
          "Svenska Handelshögskolans Studentkår",
        ]);
      });

      it("shows a guild alone when the school is hidden, and a school alone when no guild was given", async () => {
        await renderWithTheme(
          <ProfileCardView card={{ ...bare, fields: { guild: ["helsinki_tko_aly"] } }} />,
        );
        expect(heardChips()).toEqual(["Guild or student association: TKO-äly ry"]);
        await renderWithTheme(
          <ProfileCardView card={{ ...bare, fields: { university: ["metropolia"] } }} />,
        );
        expect(heardChips()).toEqual(["School: Metropolia University of Applied Sciences"]);
      });

      it.each([
        [
          "fi-FI",
          [
            "Oppilaitos: Aalto-yliopisto",
            "Kilta tai ainejärjestö: Fyysikkokilta (FK)",
            "Muu kilta",
          ],
        ],
        [
          "sv-FI",
          [
            "Skola: Aalto-universitetet",
            "Gille eller ämnesförening: Fyysikkokilta (FK)",
            "Annat gille",
          ],
        ],
      ])(
        "names the guild the same in %s, and the rest in the reader's language",
        async (tag, heard) => {
          (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
          try {
            await renderWithTheme(
              <ProfileCardView
                card={{
                  ...bare,
                  fields: { university: ["aalto"], guild: ["aalto_fyysikkokilta", "aalto_other"] },
                }}
              />,
            );
            expect(heardChips()).toEqual(heard);
          } finally {
            (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
          }
        },
      );
    });

    it("names a vocational school by its own name, and one not on the list by a word (#958)", async () => {
      await renderWithTheme(
        <ProfileCardView card={{ ...bare, fields: { university: ["voc_omnia", "voc_other"] } }} />,
      );
      expect(heardChips()).toEqual(["School: Omnia", "Another vocational school"]);
    });

    it("says the level of education before the school, once its owner shows it (#958)", async () => {
      await renderWithTheme(
        <ProfileCardView
          card={{
            ...bare,
            fields: { university: ["aalto"], education: "maisteri", occupationTitle: "Architect" },
          }}
        />,
      );
      expect(texts(screen.toJSON())).toEqual([
        "Aino, 36",
        "Work and education",
        "Architect",
        "Master's or YAMK",
        "Aalto University",
      ]);
      expect(heardChips()[1]).toBe("Education level: Master's or YAMK");
    });

    it("says a typed hobby in the person's words in place of Something else, and nothing without them (#958)", async () => {
      const hobbies: ProfileCard["fields"]["hobbies"] = ["yoga", "other"];
      await renderWithTheme(
        <ProfileCardView card={{ ...bare, fields: { hobbies, hobbyOther: "Curling" } }} />,
      );
      expect(texts(screen.toJSON())).toEqual(["Aino, 36", "Interests", "Yoga", "Curling"]);
      await renderWithTheme(<ProfileCardView card={{ ...bare, fields: { hobbies } }} />);
      expect(texts(screen.toJSON())).toEqual(["Aino, 36", "Interests", "Yoga"]);
      // Alone and unnamed, it leaves no heading over nothing either.
      await renderWithTheme(<ProfileCardView card={{ ...bare, fields: { hobbies: ["other"] } }} />);
      expect(texts(screen.toJSON())).toEqual(["Aino, 36"]);
    });

    it("says no nicotine in words that stand without the question's list, and vaping as it is (#958)", async () => {
      await renderWithTheme(
        <ProfileCardView card={{ ...bare, fields: { smoking: "never", nicotine: ["none"] } }} />,
      );
      expect(texts(screen.toJSON())).toEqual([
        "Aino, 36",
        "Never",
        "Lifestyle",
        "No other nicotine",
      ]);
      await renderWithTheme(
        <ProfileCardView card={{ ...bare, fields: { nicotine: ["vaping", "snus"] } }} />,
      );
      expect(texts(screen.toJSON()).slice(2)).toEqual(["Vaping", "Snus"]);
    });

    it.each([
      ["en-US", ["Kids: Prefer not to say", "Smoking: Prefer not to say"]],
      ["fi-FI", ["Lapset: En halua kertoa", "Tupakointi: En halua kertoa"]],
      ["sv-FI", ["Barn: Vill inte säga", "Rökning: Vill inte säga"]],
    ])(
      "says that somebody would rather not say after its question, for the eye too, for a %s reader (the maintainer, 01/01/2027)",
      async (tag, lines) => {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
        try {
          await renderWithTheme(
            <ProfileCardView
              card={{
                ...bare,
                fields: { hasKids: "prefer_not_to_say", smoking: "prefer_not_to_say" },
              }}
            />,
          );
          // Of two such answers, the words alone would not say which is which.
          expect(texts(screen.toJSON()).slice(1)).toEqual(lines);
          // The question once, not before itself again.
          expect(heardChips()).toEqual(lines);
        } finally {
          (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
        }
      },
    );

    it("keeps the parties and the religion at the card's end, though each can be a deal-breaker (#960, #958)", async () => {
      await renderWithTheme(
        <ProfileCardView
          card={{
            ...bare,
            fields: { politics: ["vihr"], religion: "agnostic", nicotine: ["snus"], height: 171 },
          }}
        />,
      );
      expect(texts(screen.toJSON())).toEqual([
        "Aino, 36",
        "171\u00a0cm",
        "Lifestyle",
        "Snus",
        "Beliefs",
        "Greens",
        "Agnostic",
      ]);
    });

    it("draws what one does now and the field of study or work as chips of their own, each heard with its question once (#863)", async () => {
      await renderWithTheme(
        <ProfileCardView
          card={{
            ...bare,
            fields: {
              status: ["student", "at_work"],
              field: ["arts", "science"],
              occupationTitle: "Architect",
            },
          }}
        />,
      );
      expect(heardChips()).toEqual([
        "Work status: Student",
        "At work",
        "Field of study or work: Arts and culture",
        "Science and research",
        "Job title: Architect",
      ]);
      for (const [chip, icon] of [
        ["chip-status.student", "field-icon-status"],
        ["chip-field.arts", "field-icon-field"],
      ]) {
        expect(
          within(screen.getByTestId(chip as string)).getByTestId(icon as string, {
            includeHiddenElements: true,
          }),
        ).toBeTruthy();
      }
    });

    it.each([
      ["en-US", ["Work status: Retired", "Field of study or work: Transport and logistics"]],
      ["fi-FI", ["Työtilanne: Eläkkeellä", "Opiskelu- tai työala: Kuljetus ja logistiikka"]],
      [
        "sv-FI",
        ["Sysselsättning: Pensionerad", "Studie- eller yrkesområde: Transport och logistik"],
      ],
    ])(
      "says the work status and a line of work that is a field now, for a %s reader (#863)",
      async (tag, heard) => {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
        try {
          await renderWithTheme(
            <ProfileCardView
              card={{ ...bare, fields: { status: ["retired"], field: ["transport"] } }}
            />,
          );
          expect(heardChips()).toEqual(heard);
        } finally {
          (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
        }
      },
    );

    it("marks an answer both gave by the ink's outline and bold words, heard as shared, the languages in the order given and a shared hobby first, and never says 'you too'", async () => {
      await renderWithTheme(
        <ProfileCardView
          card={{
            ...bare,
            fields: { languages: ["fi", "en"], hobbies: ["yoga", "hiking"] },
            shared: { ...bare.shared, languages: ["en"], hobbies: ["hiking"] },
          }}
        />,
      );
      expect(heardChips()).toEqual([
        "Languages: Finnish",
        "English, shared",
        "Interests: Hiking, shared",
        "Yoga",
      ]);
      // Every chip has its pastel; in the high-contrast sets, where that fill is the
      // background, a shared one is still told by its outline and its bold.
      const look = (id: string, words: string) => {
        const chip = String(screen.getByTestId(id).props.className).split(" ");
        const text = String(screen.getByText(words).props.className).split(" ");
        return {
          outlined: chip.includes("border-2") && chip.includes("border-stroke"),
          bare: chip.includes("border-transparent"),
          pastel: chip.some((name) => /^bg-chip-[123]$/.test(name)),
          bold: text.includes("font-semibold") && text.includes("text-foreground"),
        };
      };
      const shared = { outlined: true, bare: false, pastel: true, bold: true };
      const own = { outlined: false, bare: true, pastel: true, bold: false };
      expect(look("chip-languages.en", "English")).toEqual(shared);
      expect(look("chip-hobbies.hiking", "Hiking")).toEqual(shared);
      expect(look("chip-languages.fi", "Finnish")).toEqual(own);
      expect(look("chip-hobbies.yoga", "Yoga")).toEqual(own);
      for (const line of texts(screen.toJSON())) expect(line).not.toMatch(/you too/i);
    });

    it.each([
      ["en-US", "Photo 1 of 1", "Smoking: Never", "Languages: Finnish, shared", "My ideal Sunday"],
      [
        "fi-FI",
        "Kuva 1 / 1",
        "Tupakointi: En koskaan",
        "Kielet: Suomi, yhteinen",
        "Täydellinen sunnuntaini",
      ],
      [
        "sv-FI",
        "Foto 1 av 1",
        "Rökning: Aldrig",
        "Språk: Finska, det har ni gemensamt",
        "Min perfekta söndag",
      ],
    ])(
      "says a photo's place, a question, a shared answer and a prompt for a %s reader",
      async (tag, photo, fact, shared, prompt) => {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
        try {
          const card = {
            ...bare,
            fields: { smoking: "never" as const, languages: ["fi" as const] },
            shared: { ...bare.shared, languages: ["fi"] },
            prompts: [sunday],
            photos: [photoAt(1)],
          };
          await renderWithTheme(<ProfileCardView card={card} />);
          expect(screen.getByRole("image").props.accessibilityLabel).toBe(photo);
          expect(heardChips()).toEqual([fact, shared]);
          // The prompt's question in the reader's language, the answer in the person's words.
          expect(reading(card).slice(-2)).toEqual([prompt, "A long breakfast."]);
        } finally {
          (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
        }
      },
    );
  });

  // A person may have ten of them (the maintainer, 01/01/2027).
  describe("the hobbies past five", () => {
    type Hobbies = NonNullable<ProfileCard["fields"]["hobbies"]>;
    const TEN: Hobbies = [
      "yoga",
      "hiking",
      "chess",
      "sauna",
      "baking",
      "reading",
      "cinema",
      "gym",
      "dance",
      "cats",
    ];
    const having = (
      hobbies: Hobbies,
      shared: Hobbies = [],
      more: Partial<ProfileCard> = {},
    ): ProfileCard => ({
      ...bare,
      fields: { hobbies },
      shared: { ...bare.shared, hobbies: shared },
      ...more,
    });
    /** The hobbies on the screen, as a screen reader hears them. */
    const heard = () =>
      screen
        .getAllByTestId(/^chip-hobbies\./)
        .map((chip) => String(chip.props.accessibilityLabel).replace(/^Interests: /, ""));
    const more = () => screen.queryByTestId("card-more-hobbies");
    const open = async () => {
      await act(async () => {
        fireEvent.press(more() as NonNullable<ReturnType<typeof more>>);
      });
    };

    it("are none at exactly five, and no other answer is ever held back", async () => {
      await renderWithTheme(
        <ProfileCardView
          card={{
            ...bare,
            fields: {
              hobbies: TEN.slice(0, 5),
              languages: ["fi", "sv", "en", "ru", "et", "uk", "de"],
            },
          }}
        />,
      );
      expect(heard()).toEqual(["Yoga", "Hiking", "Chess", "Sauna", "Baking"]);
      expect(screen.getAllByTestId(/^chip-languages\./)).toHaveLength(7);
      expect(screen.queryByRole("button")).toBeNull();
    });

    it("wait behind a button that counts them, and come after the five at a press, which takes it away", async () => {
      await renderWithTheme(<ProfileCardView card={having(TEN)} />);
      expect(heard()).toEqual(["Yoga", "Hiking", "Chess", "Sauna", "Baking"]);
      expect(screen.getByRole("button", { name: "Show 5 more interests" })).toBe(more());
      expect(screen.getByText("+5 more")).toBeTruthy();
      noProblems();
      await open();
      expect(heard()).toEqual([
        "Yoga",
        "Hiking",
        "Chess",
        "Sauna",
        "Baking",
        "Reading",
        "Cinema",
        "Gym",
        "Dance",
        "Cats",
      ]);
      expect(more()).toBeNull();
      // The question is heard with the first of them alone, before the press and after it.
      expect(screen.getAllByLabelText(/^Interests: /)).toHaveLength(1);
    });

    it("are never the shared ones while there is room: those come first, each part in its owner's order", async () => {
      await renderWithTheme(<ProfileCardView card={having(TEN, ["cats", "chess", "gym"])} />);
      expect(heard()).toEqual(["Chess, shared", "Gym, shared", "Cats, shared", "Yoga", "Hiking"]);
      await open();
      expect(heard()).toEqual([
        "Chess, shared",
        "Gym, shared",
        "Cats, shared",
        "Yoga",
        "Hiking",
        "Sauna",
        "Baking",
        "Reading",
        "Cinema",
        "Dance",
      ]);
    });

    it("are counted whole with more than five shared, which the button says nothing of (ADR-009 §7)", async () => {
      await renderWithTheme(<ProfileCardView card={having(TEN, TEN.slice(3))} />);
      expect(heard()).toEqual([
        "Sauna, shared",
        "Baking, shared",
        "Reading, shared",
        "Cinema, shared",
        "Gym, shared",
      ]);
      expect(more()?.props.accessibilityLabel).toBe("Show 5 more interests");
    });

    it("count a typed one in the person's words, and not one its owner left unnamed", async () => {
      const hobbies: Hobbies = [...TEN.slice(0, 5), "other"];
      await renderWithTheme(
        <ProfileCardView card={{ ...bare, fields: { hobbies, hobbyOther: "Curling" } }} />,
      );
      expect(heard()).not.toContain("Curling");
      expect(screen.getByText("+1 more")).toBeTruthy();
      await open();
      expect(heard()).toEqual(["Yoga", "Hiking", "Chess", "Sauna", "Baking", "Curling"]);
      await renderWithTheme(<ProfileCardView card={{ ...bare, fields: { hobbies } }} />);
      expect(heard()).toHaveLength(5);
      expect(more()).toBeNull();
    });

    it.each([
      ["en-US", 1, "+1 more", "Show 1 more interest"],
      ["en-US", 2, "+2 more", "Show 2 more interests"],
      ["fi-FI", 1, "+1 muu", "Näytä 1 kiinnostuksen kohde lisää"],
      ["fi-FI", 2, "+2 muuta", "Näytä 2 kiinnostuksen kohdetta lisää"],
      ["sv-FI", 1, "+1 till", "Visa 1 intresse till"],
      ["sv-FI", 2, "+2 till", "Visa 2 intressen till"],
    ])("are said to a %s reader: %d", async (tag, left, words, label) => {
      (useLocales as jest.Mock).mockReturnValue([{ languageTag: tag }]);
      try {
        await renderWithTheme(<ProfileCardView card={having(TEN.slice(0, 5 + left))} />);
        expect(within(screen.getByRole("button", { name: label })).getByText(words)).toBeTruthy();
      } finally {
        (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
      }
    });

    it("take a screen reader to the first the press brought, and nowhere as the card comes", async () => {
      const focus = AccessibilityInfo.sendAccessibilityEvent as jest.Mock;
      focus.mockClear();
      await renderWithTheme(<ProfileCardView card={having(TEN)} />);
      expect(focus).not.toHaveBeenCalled();
      await open();
      expect(
        focus.mock.calls.map(([node, event]) => [node.props.accessibilityLabel, event]),
      ).toEqual([["Reading", "focus"]]);
    });

    it("stay open on the same person's card, and wait again on the next one's", async () => {
      const view = await renderWithTheme(<ProfileCardView card={having(TEN)} />);
      await open();
      await view.rerender(
        underProviders(<ProfileCardView card={having(TEN, [], { bio: "Long walks." })} />),
      );
      expect(heard()).toHaveLength(10);
      await view.rerender(
        underProviders(
          <ProfileCardView
            card={having(TEN.slice(0, 8), [], {
              accountId: "7a1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4c",
            })}
          />,
        ),
      );
      expect(heard()).toHaveLength(5);
      expect(more()?.props.accessibilityLabel).toBe("Show 3 more interests");
    });

    it("can be picked for a like once in sight, where both have them; the button itself is no part of the card (#463)", async () => {
      const onPick = jest.fn();
      await renderWithTheme(
        <ProfileCardView card={having(TEN, TEN.slice(0, 6))} picking={{ anchor: null, onPick }} />,
      );
      expect(more()?.props.accessibilityHint).toBeUndefined();
      await open();
      expect(onPick).not.toHaveBeenCalled();
      await act(async () => {
        fireEvent.press(screen.getByRole("button", { name: "Reading, shared" }));
      });
      expect(onPick.mock.calls).toEqual([
        [{ kind: "shared", field: "hobbies", option: "reading" }],
      ]);
      noProblems();
    });
  });

  describe("the voice answer (ADR-086)", () => {
    const voice = {
      id: "0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3b01" as NonNullable<ProfileCard["voice"]>["id"],
      question: "worst_joke" as const,
      durationMs: 12_400,
    };
    const heard: ProfileCard = {
      ...bare,
      photos: [photoAt(1), photoAt(2)],
      bio: "Long walks.",
      prompts: [
        { key: "sunday", answer: "A long breakfast." },
        { key: "ask_me", answer: "Rowing." },
      ],
      voice,
    };

    it("stands first after the key facts, before the bio and what was answered in writing, with its question and the player and no other word (the maintainer, 01/01/2027)", async () => {
      const card: ProfileCard = { ...heard, fields: { smoking: "never" } };
      await renderWithTheme(<ProfileCardView card={card} />);
      expect(reading(card)).toEqual([
        "Aino, 36",
        "[photo 1]",
        "Never",
        "My worst joke",
        "0:00 / 0:12",
        "Long walks.",
        "[photo 2]",
        "My ideal Sunday",
        "A long breakfast.",
        "Ask me about",
        "Rowing.",
      ]);
      const part = within(screen.getByTestId("card-voice"));
      expect(texts(screen.getByTestId("card-voice"))).toEqual(["My worst joke", "0:00 / 0:12"]);
      expect(part.getByRole("button", { name: "Play: My worst joke" })).toBeTruthy();
      noProblems();
    });

    it("stands on a card with no word written, and is on no card without one", async () => {
      const only = await renderWithTheme(<ProfileCardView card={{ ...bare, voice }} />);
      expect(screen.getByTestId("card-voice")).toBeTruthy();
      await only.unmount();
      await renderWithTheme(<ProfileCardView card={{ ...heard, voice: null }} />);
      expect(screen.queryByTestId("card-voice")).toBeNull();
      expect(screen.queryByRole("button", { name: /^Play/ })).toBeNull();
    });

    it("is picked for a like by its question, and played by its button, each without the other", async () => {
      const onPick = jest.fn();
      const view = await renderWithTheme(
        <ProfileCardView card={heard} picking={{ anchor: null, onPick }} />,
      );
      const question = () => screen.getByRole("button", { name: "My worst joke: Voice answer" });
      expect(question().props.accessibilityState).toEqual({ selected: false });
      expect(screen.queryByTestId("part-picked")).toBeNull();
      await act(async () => {
        fireEvent.press(screen.getByRole("button", { name: "Play: My worst joke" }));
      });
      expect(onPick).not.toHaveBeenCalled();
      await act(async () => {
        fireEvent.press(question());
      });
      const picked = { kind: "voice", voiceId: voice.id } as const;
      expect(onPick).toHaveBeenCalledWith(picked);

      await view.rerender(
        underProviders(<ProfileCardView card={heard} picking={{ anchor: picked, onPick }} />),
      );
      expect(question().props.accessibilityState).toEqual({ selected: true });
      expect(within(screen.getByTestId("card-voice")).getByText("In your like")).toBeTruthy();
      noProblems();
      // A second tap takes it back; another recording's id is not this one.
      await act(async () => {
        fireEvent.press(question());
      });
      expect(onPick).toHaveBeenLastCalledWith(null);
      const former = { kind: "voice", voiceId: voice.id.replace("b01", "b02") as typeof voice.id };
      await view.rerender(
        underProviders(
          <ProfileCardView card={heard} picking={{ anchor: former as LikeAnchor, onPick }} />,
        ),
      );
      expect(question().props.accessibilityState).toEqual({ selected: false });
    });
  });

  describe("a part picked for a like (#463, ADR-077)", () => {
    const sunday: ProfileCard["prompts"][number] = { key: "sunday", answer: "A long breakfast." };
    const full: ProfileCard = {
      ...bare,
      photos: [photoAt(1), photoAt(2)],
      bio: "Long walks.",
      prompts: [sunday],
      fields: { smoking: "never", hobbies: ["yoga", "chess"], languages: ["fi"] },
      shared: { ...bare.shared, hobbies: ["yoga"] },
    };
    const PARTS = [
      "Photo 1 of 2",
      "Long walks.",
      "Interests: Yoga, shared",
      "Photo 2 of 2",
      "My ideal Sunday: A long breakfast.",
    ];
    const picks: (LikeAnchor | null)[] = [];
    /** The queue's side of it: the pick held, every pick handed over. */
    function Picking({ card = full }: { card?: ProfileCard }) {
      const [anchor, setAnchor] = useState<LikeAnchor | null>(null);
      return (
        <ProfileCardView
          card={card}
          picking={{
            anchor,
            onPick: (next) => {
              picks.push(next);
              setAnchor(next);
            },
          }}
        />
      );
    }
    const tap = async (name: string) => {
      await act(async () => {
        fireEvent.press(screen.getByRole("button", { name }));
      });
    };
    const parts = () => screen.queryAllByRole("button");
    const picked = () =>
      parts()
        .filter((part) => part.props.accessibilityState?.selected === true)
        .map((part) => part.props.accessibilityLabel);

    beforeEach(() => {
      picks.length = 0;
    });

    it("makes each photo, the answered prompt, the bio and each shared answer a button, and nothing else", async () => {
      await renderWithTheme(<Picking />);
      expect(parts().map((part) => part.props.accessibilityLabel)).toEqual(PARTS);
      for (const part of parts()) {
        expect(part.props.accessibilityHint).toBe(
          "Highlights this part of the card when you send a like",
        );
        expect(part.props.accessibilityState).toEqual({ selected: false });
      }
      // An answer only one of the two gave, and one the card asks nothing of, are no parts.
      expect(screen.getByLabelText("Chess")).toBeTruthy();
      expect(screen.getByLabelText("Smoking: Never")).toBeTruthy();
      expect(screen.queryByText("In your like")).toBeNull();
      noProblems();
    });

    it("picks a part with a tap, marked with a check and its words, heard as selected, and takes it back with a second tap", async () => {
      await renderWithTheme(<Picking />);
      await tap("My ideal Sunday: A long breakfast.");
      expect(picks).toEqual([{ kind: "prompt", prompt: "sunday" }]);
      expect(picked()).toEqual(["My ideal Sunday: A long breakfast."]);
      const mark = within(screen.getByTestId("card-prompt-sunday")).getByTestId("part-picked");
      expect(within(mark).getByText("In your like")).toBeTruthy();

      await tap("My ideal Sunday: A long breakfast.");
      expect(picks).toEqual([{ kind: "prompt", prompt: "sunday" }, null]);
      expect(picked()).toEqual([]);
      expect(screen.queryByTestId("part-picked")).toBeNull();
    });

    it.each([
      ["Photo 2 of 2", { kind: "photo", photoId: photoAt(2).id }, "card-pick-photo-"],
      ["Long walks.", { kind: "bio" }, "card-bio"],
      [
        "Interests: Yoga, shared",
        { kind: "shared", field: "hobbies", option: "yoga" },
        "chip-hobbies.yoga",
      ],
    ] as const)(
      "names %s as the API takes it, one part at a time",
      async (name, anchor, testID) => {
        await renderWithTheme(<Picking />);
        await tap("Photo 1 of 2");
        await tap(name);
        expect(picks.at(-1)).toEqual(anchor);
        // The newer pick is the one: the like names a single part.
        expect(picked()).toEqual([name]);
        expect(screen.getAllByTestId("part-picked", { includeHiddenElements: true })).toHaveLength(
          1,
        );
        const part = screen.getByRole("button", { name });
        expect(String(part.props.testID)).toContain(testID);
        expect(
          within(part).getByTestId("part-picked", { includeHiddenElements: true }),
        ).toBeTruthy();
        noProblems();
      },
    );

    it("keeps a picked photo's words over its corner and a picked chip's check after its words", async () => {
      await renderWithTheme(<Picking />);
      await tap("Photo 1 of 2");
      const photo = screen.getByRole("button", { name: "Photo 1 of 2" });
      expect(within(photo).getByText("In your like")).toBeTruthy();
      await tap("Interests: Yoga, shared");
      const chip = screen.getByRole("button", { name: "Interests: Yoga, shared" });
      // The chip says it with the check alone: the line over the buttons has the words.
      expect(within(chip).queryByText("In your like")).toBeNull();
      expect(texts(chip)).toEqual(["Yoga"]);
      // The check is drawn, and hidden: the chip is heard as selected.
      expect(within(chip).getByTestId("part-picked", { includeHiddenElements: true })).toBeTruthy();
    });

    it("takes a tap on a photo's caption for its photo, whose frame holds both", async () => {
      await renderWithTheme(
        <Picking card={{ ...full, photos: [photoAt(1, "summer_day"), photoAt(2)] }} />,
      );
      await act(async () => {
        fireEvent.press(screen.getByText("A summer day", { includeHiddenElements: true }));
      });
      expect(picks).toEqual([{ kind: "photo", photoId: photoAt(1).id }]);
      expect(picked()).toEqual(["Photo 1 of 2. A summer day"]);
      noProblems();
    });

    it("has no bio to pick on a card without one", async () => {
      await renderWithTheme(<Picking card={{ ...full, bio: null }} />);
      // The prompt is first then, so the photo and the interests come after it.
      expect(parts().map((part) => part.props.accessibilityLabel)).toEqual([
        "Photo 1 of 2",
        "My ideal Sunday: A long breakfast.",
        "Photo 2 of 2",
        "Interests: Yoga, shared",
      ]);
    });

    it("has what the queue offers beside the first photo alone, which its press does not pick", async () => {
      const offered = jest.fn();
      await renderWithTheme(
        <ProfileCardView
          card={full}
          picking={{ anchor: null, onPick: (next) => picks.push(next) }}
          action={
            <Pressable accessibilityRole="button" accessibilityLabel="Offer" onPress={offered} />
          }
        />,
      );
      expect(parts().map((part) => part.props.accessibilityLabel)).toEqual([
        "Photo 1 of 2",
        "Offer",
        ...PARTS.slice(1),
      ]);
      await tap("Offer");
      expect(offered).toHaveBeenCalledTimes(1);
      expect(picks).toEqual([]);
    });

    it("leaves every part as it is read without a pick to make: no button, no hint", async () => {
      await renderWithTheme(<ProfileCardView card={full} />);
      expect(parts()).toEqual([]);
      expect(screen.getByText("Long walks.")).toBeTruthy();
      expect(screen.getByLabelText("Interests: Yoga, shared")).toBeTruthy();
    });
  });
});
