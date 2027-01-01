import * as fc from "fast-check";
import { homeFromInvitation } from "./one-link";

// A friend's link, `/i/{code}` (ADR-074 §4): while the app takes no codes
// (ADR-044 §14; the maintainer, 01/01/2027) it opens home, whatever stands
// where its code would, and no other link is touched.

const CODE = "ABCDE-FGHJK";
const link = (rest: string) => `https://api.kumpa.fi/i/${rest}`;

describe("an invitation's link", () => {
  it.each([
    ["as it is shared", link(CODE)],
    ["in small letters", link("abcde-fghjk")],
    ["with a slash after it", link(`${CODE}/`)],
    ["with more of a path", link(`${CODE}/more`)],
    ["with a query after it", link(`${CODE}?utm_source=x`)],
    ["with a fragment after it", link(`${CODE}#top`)],
    ["with an encoded slash", link("ABCDE%2FFGHJK")],
    ["with a code that does not decode", link("ABCDE-FGHJ%E0%A4%A")],
    ["with a line break", link("ABCDE\nFGHJK")],
    ["with letters no code has", link("äö 🐟 <script>")],
    ["with another path in it", link("../auth/return?code=abc")],
    ["with no code", link("")],
    ["on the old name", `https://api.kuutti.app/i/${CODE}`],
    ["on staging", `https://api.staging.kumpa.fi/i/${CODE}`],
    ["on staging's old name", `https://api.staging.kuutti.app/i/${CODE}`],
    ["with the scheme and the host in capitals", `HTTPS://API.KUMPA.FI/i/${CODE}`],
    ["with a port", `https://api.kumpa.fi:443/i/${CODE}`],
  ])("opens home %s", (_what, from) => {
    expect(homeFromInvitation(from)).toBe("/");
  });

  it("opens home whatever stands in the place of its code", async () => {
    await fc.assert(
      fc.property(fc.string({ unit: "binary", maxLength: 40 }), (rest) => {
        expect(homeFromInvitation(link(rest))).toBe("/");
      }),
      { seed: 184, numRuns: 300 },
    );
  });
});

describe("any other link", () => {
  it.each([
    ["the scheme's return", "fi.kumpa://auth?code=abc"],
    ["the scheme with the link's path", `fi.kumpa://i/${CODE}`],
    ["the bank login's return", "https://api.kumpa.fi/auth/return?code=abc"],
    ["the store's link, which carries no code", "https://api.kumpa.fi/i"],
    ["the store's link with a query", "https://api.kumpa.fi/i?from=poster"],
    ["a longer first segment", `https://api.kumpa.fi/invite/${CODE}`],
    ["the path further down", `https://api.kumpa.fi/x/i/${CODE}`],
    ["the path in a query", `https://api.kumpa.fi/?next=/i/${CODE}`],
    ["the path in a fragment", `https://api.kumpa.fi/#/i/${CODE}`],
    ["a whole link in the scheme's query", `fi.kumpa://chats?next=${link(CODE)}`],
    ["plain http", `http://api.kumpa.fi/i/${CODE}`],
    ["a path without a host", `/i/${CODE}`],
    ["no host at all", `https:///i/${CODE}`],
    ["an app's own path", "/chats/5"],
    ["nothing", ""],
  ])("goes on as it came: %s", (_what, from) => {
    expect(homeFromInvitation(from)).toBe(from);
  });
});
