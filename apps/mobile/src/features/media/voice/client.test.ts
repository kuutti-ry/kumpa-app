import { currentSession, saveSession } from "@/lib/session";
import { FakeXhr, partsOf } from "@/test/xhr";
import { fetchVoice, fetchVoiceUrl, removeVoice, saveVoice } from "./client";

// The voice answer's routes as the app calls them (ADR-086).

const ID = "0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a01";
const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const session = {
  sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
  accessToken: token("access"),
  accessExpiresAt: "2030-01-01T00:15:00.000Z",
  refreshToken: `${token("family")}.${token("refresh")}`,
  refreshExpiresAt: "2030-04-01T00:00:00.000Z",
};
const answer = {
  id: ID,
  question: "worst_joke",
  durationMs: 4200,
  state: "pending",
  rejectionReason: null,
  createdAt: "2026-12-29T12:00:00.000Z",
};
const recorded = {
  uri: "file:///cache/kumpa-voice/1-1.wav",
  durationMs: 4200,
  question: "worst_joke",
} as const;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const envelope = (code: string) => ({ error: { code, message: "x", requestId: "r" } });

/** The API answering each request with the next of these; what was asked, in order. */
function answering(...responses: Response[]): string[] {
  const asked: string[] = [];
  globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    asked.push(`${request.method} ${new URL(request.url).pathname}`);
    const next = responses.shift();
    if (!next) throw new Error("nothing left to answer");
    return next;
  }) as unknown as typeof fetch;
  return asked;
}

const RealXhr = globalThis.XMLHttpRequest;
const RealFormData = globalThis.FormData;
beforeEach(async () => {
  FakeXhr.install();
  await saveSession(session);
});
afterAll(() => {
  globalThis.XMLHttpRequest = RealXhr;
  globalThis.FormData = RealFormData;
});

describe("the person's own recording", () => {
  it("is read, or is none", async () => {
    const asked = answering(json({ voice: answer }), json({ voice: null }));
    expect(await fetchVoice()).toEqual(answer);
    expect(await fetchVoice()).toBeNull();
    expect(asked).toEqual(["GET /voice", "GET /voice"]);
  });

  it("reads an API newer than the build: a key it does not know, and a reason it has no words for", async () => {
    answering(
      json({ voice: { ...answer, state: "rejected", rejectionReason: "sung_badly", mood: "x" } }),
    );
    expect(await fetchVoice()).toEqual({ ...answer, state: "rejected", rejectionReason: "other" });
  });

  it("fails with the API's code, and on an answer that is none", async () => {
    answering(
      json(envelope("internal_error"), 500),
      json({ voice: { id: 1 } }),
      json({ voice: [] }),
    );
    await expect(fetchVoice()).rejects.toMatchObject({ status: 500, code: "internal_error" });
    await expect(fetchVoice()).rejects.toThrow();
    await expect(fetchVoice()).rejects.toThrow();
  });
});

describe("sending a recording", () => {
  it("puts the question and the file, and gives what was stored", async () => {
    FakeXhr.answers = [{ status: 200, body: JSON.stringify(answer) }];
    expect(await saveVoice(recorded)).toEqual(answer);
    const [sent] = FakeXhr.sent;
    expect(sent?.method).toBe("PUT");
    expect(sent?.url).toMatch(/\/voice$/);
    expect(sent?.headers.authorization).toBe(`Bearer ${session.accessToken}`);
    // How long it is, the API reads from the file itself.
    expect(partsOf(sent)).toEqual([
      expect.objectContaining({ fieldName: "question", string: "worst_joke" }),
      expect.objectContaining({ fieldName: "recording", uri: recorded.uri, type: "audio/wav" }),
    ]);
  });

  it.each([
    [422, "voice_too_short"],
    [415, "voice_unsupported"],
    [503, "media_unavailable"],
  ])("says why it was refused: %i %s", async (status, code) => {
    FakeXhr.answers = [{ status, body: JSON.stringify(envelope(code)) }];
    await expect(saveVoice(recorded)).rejects.toMatchObject({
      status,
      code,
      message: `voice answer upload answered ${status}`,
    });
  });
});

describe("removing it", () => {
  it("is done, and done for one that is gone already", async () => {
    const asked = answering(new Response(null, { status: 204 }), json(envelope("not_found"), 404));
    await expect(removeVoice()).resolves.toBeUndefined();
    await expect(removeVoice()).resolves.toBeUndefined();
    expect(asked).toEqual(["DELETE /voice", "DELETE /voice"]);
  });

  it("fails where the API did not remove it", async () => {
    answering(json(envelope("media_unavailable"), 503));
    await expect(removeVoice()).rejects.toMatchObject({ code: "media_unavailable" });
  });
});

describe("a link to a recording", () => {
  it("is asked for by its id, or refused", async () => {
    const link = {
      url: "https://media.test/v/voice.wav?sig=1",
      expiresAt: "2026-12-29T12:15:00.000Z",
    };
    const asked = answering(json(link), json(envelope("not_found"), 404));
    expect(await fetchVoiceUrl(ID)).toEqual(link);
    await expect(fetchVoiceUrl(ID)).rejects.toMatchObject({ status: 404 });
    expect(asked).toEqual([`GET /voice/${ID}/url`, `GET /voice/${ID}/url`]);
    expect(currentSession()).not.toBeNull();
  });
});
