import { saveSession } from "@/lib/session";
import { onboardingStatus } from "@/test/onboarding";
import { lacksOf, readLacks } from "./lacks";

// What a card still waits for (#922): the API's own count, and what it leaves
// out there since onboarding asked for it, the gender, the home and the intent.

const HOME = { town: { fi: "Helsinki", sv: "Helsingfors" }, area: null, showArea: false };
const FULL = { missing: [], fields: { intent: "casual" }, home: HOME, gender: "woman" } as const;

describe("lacksOf", () => {
  it("is nothing with everything in", () => {
    expect(lacksOf(FULL)).toEqual([]);
  });

  it.each([
    ["the gender", { gender: null }, ["gender"]],
    ["the home", { home: null }, ["home"]],
    ["what one is here for", { fields: {} }, ["intent"]],
    ["what the API counts", { missing: ["photos"] }, ["photos"]],
    ["no gender that is not known", { gender: undefined }, []],
  ] as const)("names %s", (_what, lacking, lacks) => {
    expect(lacksOf({ ...FULL, ...lacking })).toEqual(lacks);
  });

  it("has them in onboarding's order, whatever the API's is", () => {
    expect(
      lacksOf({
        missing: [
          "prompts",
          "photos",
          "age_window",
          "seeks",
          "languages",
          "education",
          "height",
          "display_name",
        ],
        fields: {},
        home: null,
        gender: null,
      }),
    ).toEqual([
      "display_name",
      "gender",
      "height",
      "home",
      "education",
      "languages",
      "seeks",
      "intent",
      "age_window",
      "photos",
      "prompts",
    ]);
  });
});

describe("readLacks", () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  const refused = () =>
    json({ error: { code: "internal_error", message: "x", requestId: "r" } }, 500);
  const serve = (profile: () => Response, status: () => Response) => {
    globalThis.fetch = jest.fn(async (input: Request | string) => {
      const { pathname } = new URL(input instanceof Request ? input.url : input);
      return pathname === "/profile" ? profile() : status();
    }) as unknown as typeof fetch;
  };
  const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
  beforeEach(() =>
    saveSession({
      sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
      accessToken: token("access"),
      accessExpiresAt: "2030-01-01T00:15:00.000Z",
      refreshToken: `${token("family")}.${token("refresh")}`,
      refreshExpiresAt: "2030-04-01T00:00:00.000Z",
    }),
  );
  /** Somebody of whom nothing but the languages is stored yet: no profile document at all. */
  const nothing = () =>
    json({
      profile: null,
      completeness: { complete: false, missing: ["display_name"] },
      home: null,
    });

  it("reads them of somebody with no profile stored at all", async () => {
    serve(nothing, () => json(onboardingStatus({ gender: null })));
    await expect(readLacks()).resolves.toEqual(["display_name", "gender", "home", "intent"]);
  });

  it("leaves the gender out where it cannot be read, and says the rest", async () => {
    serve(nothing, refused);
    await expect(readLacks()).resolves.toEqual(["display_name", "home", "intent"]);
  });

  it("fails where the profile cannot be read", async () => {
    serve(refused, () => json(onboardingStatus()));
    await expect(readLacks()).rejects.toMatchObject({ code: "internal_error" });
  });
});
