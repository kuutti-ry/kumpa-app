import { act, fireEvent, screen } from "@testing-library/react-native";
import { useLocales } from "expo-localization";
import { clearSession, saveSession } from "@/lib/session";
import { noProblems } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { ProfileButton } from "./ProfileButton";

// The person's own photo at the top right of the main screens, the way to their
// profile (the maintainer, 01/01/2027): which photo stands in it, the outline
// where there is none or none could be read, and what the next screen starts with.

const { __router: router, __focus: focus } = jest.requireMock("expo-router") as {
  __router: { push: jest.Mock };
  __focus: () => void;
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const ID = (n: number) => `0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a0${n}`;

const photo = (n: number, state: string, hidden = false) => ({
  id: ID(n),
  blurhash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
  width: 1600,
  height: 1200,
  state,
  rejectionReason: null,
  appealable: false,
  hidden,
  position: n,
  createdAt: "2026-09-25T12:00:00.000Z",
});
const photosAre = (...photos: ReturnType<typeof photo>[]) =>
  json({ photos, maxPhotos: 6, tips: [], fishSpecies: null });

let photos: () => Response | Promise<Response>;
/** The photos whose picture was asked for, as its path names it. */
let pictured: string[];
beforeEach(async () => {
  router.push.mockReset();
  (useLocales as jest.Mock).mockReturnValue([{ languageTag: "en-US" }]);
  pictured = [];
  photos = () => photosAre();
  globalThis.fetch = jest.fn(async (input: Request) => {
    const { pathname } = new URL(input.url);
    if (pathname === "/photos") return photos();
    pictured.push(pathname);
    return json({
      url: "https://media.test/thumb.webp",
      variant: "thumb",
      expiresAt: "2030-01-01T00:15:00.000Z",
    });
  }) as unknown as typeof fetch;
  // Signed out between two tests, as between two people: the button forgets the photo.
  await clearSession();
  await saveSession({
    sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
    accessToken: token("access"),
    accessExpiresAt: "2030-01-01T00:15:00.000Z",
    refreshToken: `${token("family")}.${token("refresh")}`,
    refreshExpiresAt: "2030-04-01T00:00:00.000Z",
  });
});

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
const show = async () => {
  await renderWithTheme(<ProfileButton />);
  await settle();
};
const button = () => screen.getByRole("button", { name: "Your profile" });
/** The photo in the circle, by its id, or null where the outline stands. */
const shown = () => {
  const picture = screen.queryByRole("image", { includeHiddenElements: true });
  return picture ? (picture.props.recyclingKey as string) : null;
};
const press = () =>
  act(async () => {
    fireEvent.press(button());
  });

describe("the person's own photo, the way to their profile", () => {
  it.each([
    ["the first of the approved ones", [photo(1, "approved"), photo(2, "approved")], 1],
    ["an approved one before one being checked", [photo(1, "pending"), photo(2, "approved")], 2],
    [
      "an approved one others see before one hidden",
      [photo(1, "approved", true), photo(2, "approved")],
      2,
    ],
    ["one being checked, with none approved", [photo(1, "rejected"), photo(2, "pending")], 2],
    ["one waiting for its review, with none approved", [photo(1, "queued")], 1],
    ["one being checked before one hidden", [photo(1, "approved", true), photo(2, "queued")], 2],
  ])("is %s, as a thumb, and leads to the profile", async (_, given, n) => {
    photos = () => photosAre(...given);
    await show();
    expect(shown()).toBe(ID(n));
    expect(pictured).toEqual([`/photos/${ID(n)}/thumb`]);
    noProblems();
    await press();
    expect(router.push.mock.calls).toEqual([["/profile"]]);
  });

  it.each([
    ["there is no photo", () => photosAre()],
    ["the only one was rejected", () => photosAre(photo(1, "rejected"))],
    ["the only one is hidden", () => photosAre(photo(1, "approved", true))],
    ["the photos could not be read", () => json({ error: { code: "internal" } }, 500)],
    ["the phone is offline", () => Promise.reject(new TypeError("offline"))],
  ])("is a person's outline where %s, and leads to the profile all the same", async (_, answer) => {
    photos = answer;
    await show();
    expect(shown()).toBeNull();
    expect(pictured).toEqual([]);
    noProblems();
    await press();
    expect(router.push.mock.calls).toEqual([["/profile"]]);
  });

  it.each([
    ["fi-FI", "Profiilisi"],
    ["sv-FI", "Din profil"],
  ])("is named in %s", async (languageTag, name) => {
    (useLocales as jest.Mock).mockReturnValue([{ languageTag }]);
    await show();
    expect(screen.getByRole("button", { name })).toBeTruthy();
  });

  it("is read again once its screen is back in front, and keeps what it shows when that read fails", async () => {
    photos = () => photosAre(photo(1, "approved"));
    await show();
    photos = () => photosAre(photo(2, "approved"));
    await act(async () => focus());
    await settle();
    expect(shown()).toBe(ID(2));

    photos = () => json({ error: { code: "internal" } }, 500);
    await act(async () => focus());
    await settle();
    expect(shown()).toBe(ID(2));
  });

  it("is not read out as a picture of its own inside the button", async () => {
    photos = () => photosAre(photo(1, "approved"));
    await show();
    expect(shown()).toBe(ID(1));
    expect(screen.queryByRole("image")).toBeNull();
  });

  it("drops an answer that comes once its screen has gone, which may be the last person's", async () => {
    let answer: (response: Response) => void = () => undefined;
    photos = () => new Promise<Response>((resolve) => (answer = resolve));
    const { unmount } = await renderWithTheme(<ProfileButton />);
    await settle();
    await unmount();
    await act(async () => clearSession());
    await act(async () => answer(photosAre(photo(1, "approved"))));
    await settle();

    photos = () => new Promise<Response>(() => undefined);
    await show();
    expect(shown()).toBeNull();
  });

  it("starts the next screen with the photo it has, and whoever signs in next with none", async () => {
    photos = () => photosAre(photo(1, "approved"));
    await show();
    const never = () => new Promise<Response>(() => undefined);
    photos = never;
    await show();
    expect(shown()).toBe(ID(1));

    await act(async () => clearSession());
    await show();
    expect(shown()).toBeNull();
  });
});
