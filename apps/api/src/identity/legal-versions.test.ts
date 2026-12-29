import { afterEach, vi } from "vitest";
import {
  captureLogger,
  describe,
  expect,
  type LogLine,
  type TestContext,
  test,
} from "../test/harness.ts";
import { published, siteAnswering } from "../test/legal-versions.ts";
import { versionsInForce } from "./consent-versions.ts";
import { readLegalVersions, watchLegalVersions } from "./legal-versions.ts";

// The versions of the terms and the privacy notice as the website has them
// (#911, ADR-010 §26). Nothing here goes over the network.

const seen = async (ctx: TestContext, kind: string) =>
  (
    await ctx.client.query<{ version: string }>(
      "SELECT version FROM legal_text WHERE kind = $1 ORDER BY seen_at",
      [kind],
    )
  ).rows.map((row) => row.version);

const asked = (lines: LogLine[]) =>
  lines
    .filter((line) => line.msg === "new legal text: everybody is asked to agree")
    .map(({ kind, version }) => [kind, version]);

describe("reading the website's versions", () => {
  test("a database starts with a version of both, so there is always one to agree to", async ({
    ctx,
  }) => {
    expect(await versionsInForce(ctx.client)).toMatchObject({
      terms: "2026-12-1",
      privacy: "2026-12-3",
    });
  });

  test("a version not seen before is in force from then on, for its own text alone, and is logged once", async ({
    ctx,
  }) => {
    const { logger, lines } = await captureLogger();
    const read = (terms: string, privacy: string) =>
      readLegalVersions({
        db: ctx.client,
        logger,
        fetchImpl: siteAnswering(published({ terms, privacy })),
      });
    const before = await versionsInForce(ctx.client);
    await read(before.terms, before.privacy);
    expect(await versionsInForce(ctx.client)).toEqual(before);
    expect(asked(lines())).toEqual([]);

    await read("2099-01-1", before.privacy);
    await read("2099-01-1", before.privacy);
    expect(await versionsInForce(ctx.client)).toEqual({ ...before, terms: "2099-01-1" });
    // By the time it was seen, not by its name.
    await read("2099-01-1", "2098-12-9");
    await read("2099-01-1", "2098-12-10");
    expect((await versionsInForce(ctx.client)).privacy).toBe("2098-12-10");
    expect(asked(lines())).toEqual([
      ["terms", "2099-01-1"],
      ["privacy", "2098-12-9"],
      ["privacy", "2098-12-10"],
    ]);
  });

  test("a version seen before does not come back, as from a stale copy, and that is logged", async ({
    ctx,
  }) => {
    const { logger, lines } = await captureLogger();
    const before = await versionsInForce(ctx.client);
    const next = { ...before, privacy: "2099-01-1" };
    for (const versions of [next, before]) {
      await readLegalVersions({
        db: ctx.client,
        logger,
        fetchImpl: siteAnswering(published(versions)),
      });
    }
    expect(await versionsInForce(ctx.client)).toEqual(next);
    expect(await seen(ctx, "privacy")).toEqual([before.privacy, "2099-01-1"]);
    // Said, since the text people read there is then not the one their agreement names.
    expect(
      lines()
        .filter((line) => line.msg === "the website shows another legal text than the one in force")
        .map(({ level, kind, version, inForce }) => [level, kind, version, inForce]),
    ).toEqual([[40, "privacy", before.privacy, "2099-01-1"]]);
  });

  test.for([
    ["an error", siteAnswering(published({ terms: "2099-01-1", privacy: "2099-01-1" }), 500)],
    ["a page that is not there", siteAnswering("not found", 404)],
    ["a page of the site's", siteAnswering("<!doctype html>")],
    ["no privacy notice", siteAnswering({ terms: { version: "2099-01-1" } })],
    ["no terms", siteAnswering({ privacy: { version: "2099-01-1" } })],
    ...(
      [
        ["an empty version", ""],
        ["a draft's version", "2099-01-draft-1"],
        ["a slip of the site's build", "undefined"],
        ["a version with a space after it", "2099-01-1 "],
        ["a version with a line after it", "2099-01-1\n"],
        ["a version with no number of its own", "2099-01"],
        ["a version with a number too long", "2099-01-1000"],
        ["a version that is no text", 2],
      ] as const
    ).map(
      ([what, version]) =>
        [what, siteAnswering({ terms: { version: "2099-01-1" }, privacy: { version } })] as const,
    ),
    [
      "an answer longer than the file can be",
      siteAnswering({
        ...published({ terms: "2099-01-1", privacy: "2099-01-1" }),
        more: "x".repeat(64 * 1024),
      }),
    ],
  ] as const)("%s changes nothing", async ([, fetchImpl], { ctx }) => {
    const { logger } = await captureLogger();
    const before = await versionsInForce(ctx.client);
    await expect(readLegalVersions({ db: ctx.client, logger, fetchImpl })).rejects.toThrow();
    expect(await versionsInForce(ctx.client)).toEqual(before);
  });

  test("it asks the one address, follows no redirect and does not wait for ever", async ({
    ctx,
  }) => {
    const { logger } = await captureLogger();
    const calls: [string, RequestInit | undefined][] = [];
    await readLegalVersions({
      db: ctx.client,
      logger,
      fetchImpl: async (input, init) => {
        calls.push([String(input), init]);
        return Response.json(published(await versionsInForce(ctx.client)));
      },
    });
    expect(calls).toMatchObject([
      [
        "https://kumpa.fi/legal/versions.json",
        { redirect: "error", signal: expect.any(AbortSignal) },
      ],
    ]);
  });
});

describe("while the API runs", () => {
  afterEach(() => vi.useRealTimers());

  /** The reads run behind: waits for one without moving the clock, which vi.waitFor would. */
  const until = async (done: () => boolean) => {
    while (!done()) await new Promise((resolve) => setImmediate(resolve));
  };

  test("it reads at once and every five minutes, a failure is said and passed over, and it stops", async ({
    ctx,
  }) => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const { logger, lines } = await captureLogger();
    const before = await versionsInForce(ctx.client);
    const answers = [
      siteAnswering("down", 503),
      siteAnswering(published({ ...before, terms: "2099-01-1" })),
    ];
    let reads = 0;
    const stop = watchLegalVersions({
      db: ctx.client,
      logger,
      fetchImpl: (...args) => (answers[reads++] ?? siteAnswering("down", 503))(...args),
    });
    expect(reads).toBe(1);
    const said = "legal versions not read from the website; the last ones stand";
    await until(() => lines().some((line) => line.msg === said));
    expect(await versionsInForce(ctx.client)).toEqual(before);
    vi.advanceTimersByTime(5 * 60 * 1000 - 1);
    expect(reads).toBe(1);
    vi.advanceTimersByTime(1);
    expect(reads).toBe(2);
    await until(() => asked(lines()).length > 0);
    expect((await versionsInForce(ctx.client)).terms).toBe("2099-01-1");
    stop();
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(reads).toBe(2);
  });
});
