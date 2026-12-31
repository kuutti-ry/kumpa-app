import { PhotoRejectionReason } from "@kuutti/schema";
import { getRandomValues } from "expo-crypto";
import { saveSession } from "@/lib/session";
import { FakeXhr, partsOf } from "@/test/xhr";
import { checkBeforeBank, photosCheckedBeforeBank } from "./before-bank";

// The check of a photo before the bank (#959, ADR-090), from the phone's side:
// asked for only where the API says so, sent with nothing that names anybody,
// and a photo it cannot decide on let through.

const photo = {
  uri: "file:///cache/a.jpg#resized",
  width: 1200,
  height: 1600,
  mimeType: "image/jpeg",
};
const answers = (status: number, body: unknown) => {
  FakeXhr.answers = [{ status, body: typeof body === "string" ? body : JSON.stringify(body) }];
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => FakeXhr.install());

describe("whether the API checks photos here", () => {
  const asked = (answer: () => Promise<Response>) => {
    globalThis.fetch = jest.fn(answer) as unknown as typeof fetch;
    return photosCheckedBeforeBank();
  };

  it.each([true, false])("is what the API says: %s", async (on) => {
    expect(await asked(async () => json({ on }))).toBe(on);
    const [request] = (globalThis.fetch as jest.Mock).mock.calls[0] as [Request];
    expect([request.method, new URL(request.url).pathname]).toEqual(["GET", "/photo-check"]);
    expect(request.headers.get("authorization")).toBeNull();
  });

  it.each([
    ["an API from before the check", async () => json({ error: {} }, 404)],
    ["an answer that says nothing of it", async () => json({ off: 1 })],
    [
      "no network",
      async () => {
        throw new TypeError("Network request failed");
      },
    ],
  ])("is no on %s", async (_what, answer) => {
    expect(await asked(answer as () => Promise<Response>)).toBe(false);
  });
});

describe("one photo's check", () => {
  it("sends the picture, the run's number and nothing of a session", async () => {
    await saveSession({
      sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
      accessToken: "a".repeat(43),
      accessExpiresAt: "2030-01-01T00:15:00.000Z",
      refreshToken: `${"f".repeat(43)}.${"r".repeat(43)}`,
      refreshExpiresAt: "2030-04-01T00:00:00.000Z",
    });
    answers(200, { refused: null });
    expect(await checkBeforeBank(photo)).toBeNull();
    expect(await checkBeforeBank(photo)).toBeNull();
    const [first, second] = FakeXhr.sent;
    expect([first?.method, new URL(first?.url ?? "").pathname]).toEqual(["POST", "/photo-check"]);
    expect(Object.keys(first?.headers ?? {}).sort()).toEqual(["accept", "x-photo-check"]);
    // Random and the same for the whole run, for the API to count by.
    expect(first?.headers["x-photo-check"]).toMatch(/^[0-9a-f]{32}$/);
    expect(second?.headers["x-photo-check"]).toBe(first?.headers["x-photo-check"]);
    expect(getRandomValues).toHaveBeenCalledTimes(1);
    expect(partsOf(first)).toEqual([
      expect.objectContaining({ fieldName: "photo", uri: photo.uri, type: "image/jpeg" }),
    ]);
  });

  it.each(PhotoRejectionReason.options)("answers the API's reason %s", async (reason) => {
    answers(200, { refused: reason });
    expect(await checkBeforeBank(photo)).toBe(reason);
  });

  it("takes a reason it has no words for as a refusal all the same", async () => {
    answers(200, { refused: "a_newer_reason" });
    expect(await checkBeforeBank(photo)).toBe("other");
  });

  it.each([
    [404, "off meanwhile"],
    [413, "too large for it"],
    [422, "a picture it cannot read"],
    [429, "past a limit"],
    [503, "busy, or its check down"],
  ])("lets the photo through on %i: %s", async (status) => {
    answers(status, { error: { code: "x", message: "x", requestId: "r" }, refused: "nudity" });
    expect(await checkBeforeBank(photo)).toBeNull();
  });

  it.each([
    ["nothing", ""],
    ["no JSON", "<html>"],
    ["another shape", "[1]"],
    ["a reason of another type", { refused: 7 }],
  ])("lets it through on an answer of %s", async (_what, body) => {
    answers(200, body);
    expect(await checkBeforeBank(photo)).toBeNull();
  });

  it.each(["onerror", "ontimeout"] as const)(
    "waits fifteen seconds at most, and lets it through on %s",
    async (how) => {
      const seen: number[] = [];
      class Failing extends FakeXhr {
        timeout = 0;
        override send(): void {
          seen.push(this.timeout);
          setTimeout(() => this[how]?.(), 0);
        }
      }
      (globalThis as { XMLHttpRequest: unknown }).XMLHttpRequest = Failing;
      expect(await checkBeforeBank(photo)).toBeNull();
      expect(seen).toEqual([15_000]);
    },
  );
});
