import type { HiddenField, HomeSummary, ProfileUpdate } from "@kuutti/schema";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import { saveSession } from "@/lib/session";
import {
  changesOf,
  EMPTY_PROFILE,
  fillingOf,
  type ProfileChanges,
  saveWhereMissing,
  useProfile,
  withChanges,
  withField,
} from "./useProfile";

// The profile as a draft (#47): what the API stored, what is typed since, the
// save that trims and leaves unanswered prompts out, and what a failed read or
// save leaves on screen.

const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const refusal = (code: string, status: number) =>
  json({ error: { code, message: "x", requestId: "r" } }, status);

const DOCUMENT: ProfileUpdate = {
  displayName: "Aino",
  bio: "Long walks.",
  fields: { intent: "long_term", height: 170 },
  prompts: [{ key: "sunday", answer: "A long breakfast." }],
  hiddenFields: [],
};
/** What starts off the card while it is unanswered (#960, #958; other nicotine since 01/01/2027). */
const OFF: HiddenField[] = ["religion", "politics", "education", "nicotine"];
/** The document as a draft holds it, and as a save sends it. */
const DRAFT: ProfileUpdate = { ...DOCUMENT, hiddenFields: OFF };
const stored = (document: ProfileUpdate | null, home: HomeSummary | null = null) => ({
  profile: document
    ? { ...document, specialCategoryConsent: null, updatedAt: "2026-09-26T10:00:00.000Z" }
    : null,
  completeness: { complete: false, missing: ["photos"] },
  home,
});

type Answer = Response | Promise<Response>;
/** GET /profile and PUT /profile, answered in turn; the PUT bodies are kept. */
function serve(reads: Array<() => Answer>, saves: Array<(body: unknown) => Answer> = []) {
  const saved: unknown[] = [];
  let r = 0;
  let s = 0;
  globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (request.method === "GET") {
      const read = reads[Math.min(r, reads.length - 1)];
      r += 1;
      if (!read) throw new Error("no read prepared");
      return read();
    }
    const body = await request.json();
    saved.push(body);
    const save = saves[Math.min(s, saves.length - 1)];
    s += 1;
    if (!save) throw new Error("no save prepared");
    return save(body);
  }) as unknown as typeof fetch;
  return saved;
}

async function ready() {
  const view = await renderHook(() => useProfile());
  await waitFor(() => expect(view.result.current.status).not.toBe("loading"));
  return view;
}

beforeEach(async () => {
  await saveSession({
    sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
    accessToken: token("access"),
    accessExpiresAt: "2030-01-01T00:15:00.000Z",
    refreshToken: `${token("family")}.${token("refresh")}`,
    refreshExpiresAt: "2030-04-01T00:00:00.000Z",
  });
});

describe("useProfile: the home (ADR-061)", () => {
  const HOME: HomeSummary = {
    town: { fi: "Helsinki", sv: "Helsingfors" },
    area: { fi: "Kallio", sv: "Berghäll" },
    showArea: false,
  };

  it("reads it beside the document, with no home until the first read", async () => {
    serve([() => json(stored(DOCUMENT, HOME))]);
    const { result } = await ready();
    expect(result.current.home).toEqual(HOME);
  });

  it("has none where the API says none", async () => {
    serve([() => json(stored(DOCUMENT))]);
    const { result } = await ready();
    expect(result.current.home).toBeNull();
  });

  it("is never part of the draft, what a save sends or what leaving would lose", async () => {
    const saved = serve(
      [() => json(stored(DOCUMENT, HOME))],
      [() => json(stored({ ...DOCUMENT, displayName: "Aino K." }, HOME))],
    );
    const { result } = await ready();
    expect(result.current.draft).toEqual(DRAFT);
    expect(result.current.dirty).toBe(false);
    await act(async () => {
      result.current.update({ displayName: "Aino K." });
    });
    await act(async () => {
      await result.current.save();
    });
    expect(JSON.stringify(saved)).not.toContain("Kallio");
    expect(result.current.home).toEqual(HOME);
  });

  it("follows what a save answers", async () => {
    const moved = { ...HOME, showArea: true };
    serve(
      [() => json(stored(DOCUMENT, HOME))],
      [() => json(stored({ ...DOCUMENT, displayName: "Aino K." }, moved))],
    );
    const { result } = await ready();
    await act(async () => {
      result.current.update({ displayName: "Aino K." });
    });
    await act(async () => {
      await result.current.save();
    });
    expect(result.current.home).toEqual(moved);
  });

  it("keeps what it knew when a read again fails", async () => {
    serve([() => json(stored(DOCUMENT, HOME)), () => refusal("internal_error", 500)]);
    const { result } = await ready();
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.home).toEqual(HOME);
  });
});

describe("useProfile: reading", () => {
  it("loads the stored document as the draft, with what is missing", async () => {
    serve([() => json(stored(DOCUMENT))]);
    const { result } = await ready();
    expect(result.current.status).toBe("ready");
    expect(result.current.draft).toEqual(DRAFT);
    expect(result.current.saved).toEqual(DRAFT);
    expect(result.current.completeness).toEqual({ complete: false, missing: ["photos"] });
    expect(result.current.dirty).toBe(false);
  });

  it("starts from an empty document before the first save", async () => {
    serve([() => json(stored(null))]);
    const { result } = await ready();
    expect(result.current.draft).toEqual(EMPTY_PROFILE);
    expect(result.current.dirty).toBe(false);
  });

  it("is an error when the first read fails", async () => {
    serve([() => refusal("internal_error", 500)]);
    const { result } = await ready();
    expect(result.current.status).toBe("error");
  });

  it("keeps what it showed when a read again fails, and takes a read again that succeeds", async () => {
    const reads = [
      () => json(stored(DOCUMENT)),
      () => refusal("internal_error", 500),
      () => json(stored({ ...DOCUMENT, displayName: "Aino K." })),
    ];
    serve(reads);
    const { result } = await ready();
    await act(async () => result.current.reload());
    expect(result.current.status).toBe("ready");
    expect(result.current.draft.displayName).toBe("Aino");
    await act(async () => result.current.reload());
    expect(result.current.draft.displayName).toBe("Aino K.");
  });
});

describe("useProfile: editing and saving", () => {
  it("is dirty after an edit, and not for the same document with its keys in another order", async () => {
    serve([() => json(stored(DOCUMENT))]);
    const { result } = await ready();
    await act(async () =>
      result.current.update({
        fields: { height: 170, intent: "long_term" },
        prompts: [...DOCUMENT.prompts],
      }),
    );
    expect(result.current.dirty).toBe(false);
    await act(async () => result.current.update({ displayName: "Aino K." }));
    expect(result.current.dirty).toBe(true);
  });

  it("saves the name and bio trimmed, a blank bio as none, and only the answered prompts", async () => {
    const saved = serve(
      [() => json(stored(DOCUMENT))],
      [() => json(stored({ ...DOCUMENT, displayName: "Aino", bio: null, prompts: [] }))],
    );
    const { result } = await ready();
    await act(async () =>
      result.current.update({
        displayName: "  Aino  ",
        bio: "   ",
        prompts: [
          { key: "sunday", answer: "  " },
          { key: "hidden_talent", answer: " Whistling. " },
        ],
      }),
    );
    let refusal: unknown;
    await act(async () => {
      refusal = await result.current.save();
    });
    expect(refusal).toBeNull();
    expect(saved[0]).toMatchObject({
      displayName: "Aino",
      bio: null,
      prompts: [{ key: "hidden_talent", answer: "Whistling." }],
    });
    // The stored document replaces the draft: nothing left to lose.
    expect(result.current.draft).toMatchObject({ bio: null, prompts: [] });
    expect(result.current.dirty).toBe(false);
    expect(result.current.saving).toBe(false);
  });

  it("keeps what was typed while the save was in flight", async () => {
    let answer: ((response: Response) => void) | undefined;
    serve(
      [() => json(stored(DOCUMENT))],
      [
        () =>
          new Promise<Response>((resolve) => {
            answer = resolve;
          }),
      ],
    );
    const { result } = await ready();
    await act(async () => result.current.update({ displayName: "Aino K" }));
    let saving: Promise<unknown> | undefined;
    await act(async () => {
      saving = result.current.save();
    });
    expect(result.current.saving).toBe(true);
    await act(async () => result.current.update({ displayName: "Aino Ka" }));
    await act(async () => {
      answer?.(json(stored({ ...DOCUMENT, displayName: "Aino K" })));
      await saving;
    });
    expect(result.current.draft.displayName).toBe("Aino Ka");
    expect(result.current.saved.displayName).toBe("Aino K");
    expect(result.current.dirty).toBe(true);
  });

  it("saves what its draft changed onto the document as stored, so two drafts read together both keep theirs (#238)", async () => {
    // One stored document, as the API keeps it: a save replaces it whole.
    let document: ProfileUpdate = DOCUMENT;
    globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      if (request.method === "PUT") {
        // The word of which app this is stays with the save (#958).
        const {
          educationBox: _,
          refusalBox: __,
          ...sent
        } = (await request.json()) as ProfileUpdate;
        document = sent;
      }
      return json(stored(document));
    }) as unknown as typeof fetch;
    const name = await ready();
    const height = await ready();
    await act(async () => name.result.current.update({ displayName: "Aino K" }));
    await act(async () =>
      height.result.current.update({ fields: { ...DOCUMENT.fields, height: 180 } }),
    );
    await act(async () => {
      await name.result.current.save();
    });
    await act(async () => {
      await height.result.current.save();
    });
    expect(document).toEqual({
      ...DRAFT,
      displayName: "Aino K",
      fields: { intent: "long_term", height: 180 },
    });
    // Each draft is the stored document after its save: nothing of the other is undone on screen.
    expect(height.result.current.draft).toEqual(document);
    expect(height.result.current.dirty).toBe(false);
  });

  it("keeps the draft when the API answers a save without a document", async () => {
    serve([() => json(stored(DOCUMENT))], [() => json(stored(null))]);
    const { result } = await ready();
    await act(async () => result.current.update({ displayName: "Aino K." }));
    await act(async () => {
      await result.current.save();
    });
    expect(result.current.draft.displayName).toBe("Aino K.");
    expect(result.current.saved.displayName).toBe("Aino");
  });

  it("answers and says why when the save is refused, and clears that on the next edit", async () => {
    serve([() => json(stored(DOCUMENT))], [() => refusal("validation_failed", 422)]);
    const { result } = await ready();
    let answer: unknown;
    await act(async () => {
      answer = await result.current.save();
    });
    expect(answer).toEqual({ kind: "error", code: "validation_failed" });
    expect(result.current.notice).toEqual({ kind: "error", code: "validation_failed" });
    expect(result.current.saving).toBe(false);
    await act(async () => result.current.update({ displayName: "Aino K." }));
    expect(result.current.notice).toBeNull();
  });

  it("says the save failed without a code when the network fails", async () => {
    serve(
      [() => json(stored(DOCUMENT))],
      [
        () => {
          throw new TypeError("Network request failed");
        },
      ],
    );
    const { result } = await ready();
    await act(async () => {
      await result.current.save();
    });
    expect(result.current.notice).toEqual({ kind: "error", code: undefined });
  });
});

describe("useProfile: a section that has gone (#238)", () => {
  it("puts held changes back over the stored document, with the reason, on the first read only", async () => {
    // Saved by another section since the changes were refused: kept under them (#238).
    serve([() => json(stored({ ...DOCUMENT, displayName: "Aino K" }))]);
    const held = {
      changes: { bio: "Call me on 040 123 4567." },
      notice: { kind: "error", code: "text_contact_details" } as const,
    };
    const view = await renderHook(() => useProfile(held));
    await waitFor(() => expect(view.result.current.status).toBe("ready"));
    expect(view.result.current.draft).toEqual({
      ...DRAFT,
      displayName: "Aino K",
      bio: "Call me on 040 123 4567.",
    });
    expect(view.result.current.saved.bio).toBe("Long walks.");
    expect(view.result.current.changes).toEqual(held.changes);
    expect(view.result.current.dirty).toBe(true);
    expect(view.result.current.notice).toEqual(held.notice);
    await act(async () => {
      await view.result.current.reload();
    });
    expect(view.result.current.draft.bio).toBe("Long walks.");
  });

  it("answers a refusal to a screen that has already gone", async () => {
    let answer: ((response: Response) => void) | undefined;
    serve(
      [() => json(stored(DOCUMENT))],
      [
        () =>
          new Promise<Response>((resolve) => {
            answer = resolve;
          }),
      ],
    );
    const { result, unmount } = await ready();
    await act(async () => result.current.update({ bio: "aino@example.com" }));
    let saving: Promise<unknown> | undefined;
    await act(async () => {
      saving = result.current.save();
    });
    await act(async () => unmount());
    answer?.(refusal("text_contact_details", 400));
    expect(await saving).toEqual({ kind: "error", code: "text_contact_details" });
  });

  it("answers null to a screen that has already gone when the save is taken", async () => {
    let answer: ((response: Response) => void) | undefined;
    serve(
      [() => json(stored(DOCUMENT))],
      [
        () =>
          new Promise<Response>((resolve) => {
            answer = resolve;
          }),
      ],
    );
    const { result, unmount } = await ready();
    await act(async () => result.current.update({ displayName: "Aino K" }));
    let saving: Promise<unknown> | undefined;
    await act(async () => {
      saving = result.current.save();
    });
    await act(async () => unmount());
    answer?.(json(stored({ ...DOCUMENT, displayName: "Aino K" })));
    expect(await saving).toBeNull();
  });
});

describe("useProfile: hiding an answer (#515)", () => {
  it("reads an answer that names none as none hidden", async () => {
    const { hiddenFields: _, ...older } = DOCUMENT;
    serve([() => json(stored(older))]);
    const { result } = await ready();
    expect(result.current.draft.hiddenFields).toEqual(OFF);
    expect(result.current.dirty).toBe(false);
  });

  it("starts the religion, the parties, the level of education and other nicotine off the card while they are unanswered, and changes nothing by it (#960, #958)", async () => {
    serve([
      () => json(stored({ ...DOCUMENT, fields: { politics: ["vihr"] }, hiddenFields: [] })),
      () =>
        json(
          stored({
            ...DOCUMENT,
            fields: {
              religion: "agnostic",
              politics: ["vihr"],
              education: "kandi",
              nicotine: ["snus"],
            },
          }),
        ),
    ]);
    const { result } = await ready();
    // Whoever has answered keeps what they chose: the parties stay on the card.
    expect(result.current.draft.hiddenFields).toEqual(["religion", "education", "nicotine"]);
    expect(result.current.dirty).toBe(false);
    expect(result.current.changes).toEqual({});
    const { result: answered } = await ready();
    expect(answered.current.draft.hiddenFields).toEqual([]);
  });

  it("is dirty after a Hide, and clean again once it is taken back", async () => {
    serve([() => json(stored({ ...DOCUMENT, hiddenFields: ["smoking"] }))]);
    const { result } = await ready();
    expect(result.current.draft.hiddenFields).toEqual(["smoking", ...OFF]);
    await act(async () => result.current.update({ hiddenFields: ["smoking", ...OFF, "intent"] }));
    expect(result.current.dirty).toBe(true);
    expect(result.current.changes).toEqual({ hidden: { intent: true } });
    await act(async () => result.current.update({ hiddenFields: ["smoking", ...OFF] }));
    expect(result.current.dirty).toBe(false);
  });

  it("saves a Hide onto the set as stored, so two screens read together both keep theirs", async () => {
    const saved = serve(
      [
        () => json(stored(DOCUMENT)),
        () => json(stored({ ...DOCUMENT, hiddenFields: ["smoking"] })),
      ],
      [(body) => json(stored(body as ProfileUpdate))],
    );
    const { result } = await ready();
    await act(async () => result.current.update({ hiddenFields: [...OFF, "intent"] }));
    await act(async () => {
      await result.current.save();
    });
    expect(saved).toMatchObject([{ hiddenFields: ["smoking", ...OFF, "intent"] }]);
    expect(result.current.draft.hiddenFields).toEqual(["smoking", ...OFF, "intent"]);
    expect(result.current.dirty).toBe(false);
  });
});

describe("changesOf and withChanges: what a draft changed, put on another document (#238)", () => {
  it("names nothing for the same document with its keys in another order", () => {
    const reordered = {
      ...DOCUMENT,
      fields: { height: 170, intent: "long_term" },
    } as ProfileUpdate;
    expect(changesOf(DOCUMENT, reordered)).toEqual({});
  });

  it("names the name, the prompts, and each field set, changed or taken away", () => {
    const to = {
      ...DOCUMENT,
      displayName: "Aino K",
      prompts: [],
      fields: { intent: "casual", smoking: "never" },
    } as ProfileUpdate;
    expect(changesOf(DOCUMENT, to)).toEqual({
      displayName: "Aino K",
      prompts: [],
      fields: { intent: "casual", height: undefined, smoking: "never" },
    });
  });

  it("names each field hidden or shown again, and nothing for the same set in another order (#515)", () => {
    const from = { ...EMPTY_PROFILE, hiddenFields: ["smoking", "pets"] as HiddenField[] };
    expect(changesOf(from, { ...from, hiddenFields: ["pets", "smoking"] })).toEqual({});
    expect(changesOf(from, { ...from, hiddenFields: ["pets", "hobbies"] })).toEqual({
      hidden: { smoking: false, hobbies: true },
    });
    expect(
      changesOf(
        { ...EMPTY_PROFILE, hiddenFields: undefined },
        { ...EMPTY_PROFILE, hiddenFields: [] },
      ),
    ).toEqual({});
    expect(changesOf(from, { ...from, hiddenFields: undefined })).toEqual({
      hidden: { smoking: false, pets: false },
    });
  });

  it("puts each one on the stored set, so a Hide from another screen stays (#515)", () => {
    const stored = { ...EMPTY_PROFILE, hiddenFields: ["religion", "pets"] as HiddenField[] };
    expect(withChanges(stored, { hidden: { pets: false, smoking: true } }).hiddenFields).toEqual([
      "religion",
      "smoking",
    ]);
    expect(withChanges(stored, {}).hiddenFields).toEqual(["religion", "pets"]);
    expect(
      withChanges({ ...EMPTY_PROFILE, hiddenFields: undefined }, { hidden: { smoking: true } })
        .hiddenFields,
    ).toEqual(["smoking"]);
  });

  it("names the bio when it was written anew or emptied, and not otherwise", () => {
    expect(changesOf(DOCUMENT, { ...DOCUMENT, bio: null })).toEqual({ bio: null });
    expect(changesOf(DOCUMENT, { ...DOCUMENT, bio: DOCUMENT.bio })).toEqual({});
    expect(changesOf(DOCUMENT, { ...DOCUMENT, bio: "Short walks." })).toEqual({
      bio: "Short walks.",
    });
  });

  it("puts the changes on the document and keeps what they do not name, a field taken away gone", () => {
    const document = {
      ...DOCUMENT,
      displayName: "Aino K",
      fields: { intent: "casual", height: 170 },
    };
    expect(
      withChanges(document as ProfileUpdate, {
        bio: null,
        fields: { height: undefined, smoking: "never" },
      }),
    ).toEqual({
      ...DOCUMENT,
      displayName: "Aino K",
      bio: null,
      fields: { intent: "casual", smoking: "never" },
    });
    expect(withChanges(DOCUMENT, {})).toEqual(DOCUMENT);
  });
});

describe("withField", () => {
  const fields = { height: 180, smoking: "no" } as ProfileUpdate["fields"];

  it("puts an answer on the fields and leaves the rest as they were", () => {
    expect(withField(fields, "drinking", "weekly")).toEqual({
      height: 180,
      smoking: "no",
      drinking: "weekly",
    });
    expect(withField(fields, "height", 181)).toEqual({ height: 181, smoking: "no" });
  });

  it("takes an answer off when it is undefined", () => {
    expect(withField(fields, "smoking", undefined)).toEqual({ height: 180 });
    expect(withField(fields, "religion", undefined)).toEqual(fields);
  });

  it("never changes the fields it is given", () => {
    withField(fields, "smoking", undefined);
    withField(fields, "drinking", "weekly");
    expect(fields).toEqual({ height: 180, smoking: "no" });
  });
});

describe("fillingOf: what was answered before an account, only where the document has nothing (#863)", () => {
  const empty = (over: Partial<ProfileUpdate> = {}): ProfileUpdate => ({
    ...EMPTY_PROFILE,
    ...over,
  });
  const PROMPT = { key: "sunday", answer: "A long breakfast." } as const;

  it("takes everything on a document that has nothing", () => {
    const changes = {
      displayName: "Aino",
      bio: "Long walks.",
      prompts: [PROMPT],
      fields: { intent: "casual", height: 170 },
      hidden: { height: true },
    } as ProfileChanges;
    expect(fillingOf(empty(), changes)).toEqual({ ...changes });
  });

  it("takes nothing where the document has it all, and nothing where nothing was answered", () => {
    const changes = {
      displayName: "Other",
      bio: "Other words.",
      prompts: [{ key: "hidden_talent", answer: "Whistling." }],
      fields: { intent: "casual", height: 190 },
      hidden: { height: true },
    } as ProfileChanges;
    expect(fillingOf(DOCUMENT, changes)).toEqual({});
    expect(fillingOf(empty(), {})).toEqual({});
  });

  it.each([
    ["none", "", { displayName: "Aino" }],
    ["blanks", "  ", { displayName: "Aino" }],
    ["one", "Helmi", {}],
  ])("takes the name where the document has %s", (_what, displayName, filling) => {
    expect(fillingOf(empty({ displayName }), { displayName: "Aino" })).toEqual(filling);
  });

  it.each([
    ["a bio where there is none", {}, { bio: "Mine." }, { bio: "Mine." }],
    ["nothing over a bio", { bio: "Stored." }, { bio: "Mine." }, {}],
    ["nothing where it was left empty", {}, { bio: null }, {}],
  ] as [string, Partial<ProfileUpdate>, ProfileChanges, ProfileChanges][])(
    "takes %s",
    (_what, stored, changes, filling) => {
      expect(fillingOf(empty(stored), changes)).toEqual(filling);
    },
  );

  it("takes the questions only whole: given some, and the document has none", () => {
    expect(fillingOf(empty(), { prompts: [PROMPT] })).toEqual({ prompts: [PROMPT] });
    expect(fillingOf(empty(), { prompts: [] })).toEqual({});
    expect(
      fillingOf(empty({ prompts: [{ key: "hidden_talent", answer: "Whistling." }] }), {
        prompts: [PROMPT],
      }),
    ).toEqual({});
  });

  it("takes each field on its own, beside the ones that are answered", () => {
    const stored = empty({ fields: { height: 170 } });
    expect(
      fillingOf(stored, { fields: { height: 190, smoking: "never", drinking: undefined } }),
    ).toEqual({ fields: { smoking: "never" } });
  });

  it.each([
    ["with its answer", {}, { smoking: "never" }, { smoking: true }, { smoking: true }],
    [
      "not where the document has the answer",
      { smoking: "sometimes" },
      { smoking: "never" },
      { smoking: true },
      undefined,
    ],
    ["not without an answer", {}, {}, { smoking: true }, undefined],
    ["and that it is shown", {}, { smoking: "never" }, { smoking: false }, { smoking: false }],
    [
      "nor that it is shown where the document has the answer",
      { smoking: "sometimes" },
      { smoking: "never" },
      { smoking: false },
      undefined,
    ],
  ] as [
    string,
    ProfileUpdate["fields"],
    ProfileUpdate["fields"],
    ProfileChanges["hidden"],
    unknown,
  ][])("takes what the box on the card said %s", (_what, fields, answered, hidden, expected) => {
    expect(fillingOf(empty({ fields }), { fields: answered, hidden }).hidden).toEqual(expected);
  });

  it("takes a guild with its schools, and not onto schools the document names itself (#677)", () => {
    const fields = {
      university: ["aalto"],
      guild: ["aalto_fyysikkokilta"],
    } as ProfileUpdate["fields"];
    expect(fillingOf(empty(), { fields })).toEqual({ fields });
    const stored = empty({ fields: { university: ["hanken"] } });
    expect(fillingOf(stored, { fields, hidden: { guild: true } })).toEqual({});
  });

  it("takes the name of a school abroad with its schools, and not onto schools the document names itself (#960)", () => {
    const fields = {
      university: ["abroad"],
      universityAbroad: "Tartu Ülikool",
    } as ProfileUpdate["fields"];
    expect(fillingOf(empty(), { fields })).toEqual({ fields });
    expect(fillingOf(empty({ fields: { university: ["abroad"] } }), { fields })).toEqual({});
  });

  it("takes a typed hobby with the hobbies, and not onto hobbies the document names itself (#958)", () => {
    const fields = { hobbies: ["other"], hobbyOther: "Curling" } as ProfileUpdate["fields"];
    expect(fillingOf(empty(), { fields })).toEqual({ fields });
    expect(fillingOf(empty({ fields: { hobbies: ["sauna"] } }), { fields })).toEqual({});
  });

  it("keeps a refusal the document has: who would not say has answered (#958)", () => {
    const fields: ProfileUpdate["fields"] = { smoking: "never" };
    const stored = empty({ fields: { smoking: "prefer_not_to_say" } });
    expect(fillingOf(stored, { fields })).toEqual({});
  });
});

describe("saveWhereMissing (#863)", () => {
  const changes = {
    displayName: "Other",
    fields: { height: 190, smoking: "never" },
    hidden: { smoking: true },
  } as ProfileChanges;

  it("fills the stored document as it is when the save goes, and keeps what it says", async () => {
    const saved = serve(
      [() => json(stored({ ...DOCUMENT, hiddenFields: ["pets"] }))],
      [() => json(stored(DOCUMENT))],
    );
    await act(async () => {
      await saveWhereMissing(changes);
    });
    expect(saved).toEqual([
      {
        ...DOCUMENT,
        fields: { intent: "long_term", height: 170, smoking: "never" },
        hiddenFields: ["pets", ...OFF, "smoking"],
        educationBox: true,
        refusalBox: true,
      },
    ]);
  });

  it("writes the answers alone where nothing is stored yet", async () => {
    const saved = serve([() => json(stored(null))], [() => json(stored(DOCUMENT))]);
    await act(async () => {
      await saveWhereMissing(changes);
    });
    expect(saved).toEqual([
      {
        ...EMPTY_PROFILE,
        displayName: "Other",
        fields: { height: 190, smoking: "never" },
        hiddenFields: [...OFF, "smoking"],
        educationBox: true,
        refusalBox: true,
      },
    ]);
  });
});
