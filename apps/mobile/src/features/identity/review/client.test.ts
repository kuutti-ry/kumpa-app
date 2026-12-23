import { clearSession, saveSession } from "@/lib/session";
import { checkReviewPassword } from "./client";

// The reviewers' lock on the phone's side of the wire (#560, ADR-081): what
// is typed goes to the build's own API once, in the body and nowhere else,
// and a no comes back as the API's code.

const token = (seed: string) => (seed + "x".repeat(43)).slice(0, 43);
const refusal = (code: string, status: number) =>
  new Response(JSON.stringify({ error: { code, message: "x", requestId: "r" } }), {
    status,
    headers: { "content-type": "application/json" },
  });
const PASSWORD = "a-review-password-of-forty-characters-0001";

function answering(answer: () => Response | Promise<Response>) {
  const seen: Request[] = [];
  globalThis.fetch = jest.fn(async (input: Request | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    seen.push(request.clone());
    return answer();
  }) as unknown as typeof fetch;
  return seen;
}

afterEach(() => clearSession());

describe("checkReviewPassword", () => {
  it("posts what was typed, as it was typed, and resolves on the API's yes", async () => {
    const seen = answering(() => new Response(null, { status: 204 }));
    await expect(checkReviewPassword(PASSWORD)).resolves.toBeUndefined();
    expect(seen).toHaveLength(1);
    const [request] = seen;
    expect(request?.method).toBe("POST");
    const url = new URL(request?.url ?? "");
    expect(url.pathname).toBe("/review/unlock");
    // In the body alone: an address ends up in logs, a body does not.
    expect(url.search).toBe("");
    expect(await request?.json()).toEqual({ password: PASSWORD });
  });

  it("carries no session, on a phone that has one too", async () => {
    await saveSession({
      sessionId: "6f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b",
      accessToken: token("access"),
      accessExpiresAt: "2030-01-01T00:15:00.000Z",
      refreshToken: `${token("family")}.${token("refresh")}`,
      refreshExpiresAt: "2030-04-01T00:00:00.000Z",
    });
    const seen = answering(() => new Response(null, { status: 204 }));
    await checkReviewPassword(PASSWORD);
    expect(seen[0]?.headers.get("authorization")).toBeNull();
  });

  it.each([
    ["review_refused", 403],
    ["rate_limited", 429],
    ["not_found", 404],
    ["validation_failed", 400],
    ["internal_error", 500],
  ])("fails with the API's code on %s", async (code, status) => {
    answering(() => refusal(code, status));
    await expect(checkReviewPassword(PASSWORD)).rejects.toMatchObject({
      name: "ApiError",
      status,
      code,
      message: `the reviewers' lock answered ${status}`,
    });
  });

  it("fails without a code on an answer that is no envelope", async () => {
    answering(() => new Response("<html>bad gateway</html>", { status: 502 }));
    await expect(checkReviewPassword(PASSWORD)).rejects.toMatchObject({
      name: "ApiError",
      status: 502,
      code: undefined,
    });
  });

  it("fails as the network failed when nothing answers", async () => {
    answering(() => Promise.reject(new TypeError("Network request failed")));
    await expect(checkReviewPassword(PASSWORD)).rejects.toThrow("Network request failed");
  });

  it("never names the password in a failure", async () => {
    answering(() => refusal("review_refused", 403));
    const failure = await checkReviewPassword(PASSWORD).catch((error: unknown) => error);
    expect(JSON.stringify(failure, Object.getOwnPropertyNames(failure))).not.toContain(PASSWORD);
  });
});
