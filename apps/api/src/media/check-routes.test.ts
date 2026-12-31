import { randomBytes } from "node:crypto";
import type { RekognitionClient } from "@aws-sdk/client-rekognition";
import {
  PHOTO_CHECK_HEADER,
  PHOTO_CHECK_MAX_BYTES,
  PhotoCheckAnswer,
  PhotoCheckState,
} from "@kuutti/schema";
import { createApp } from "../app.ts";
import { withMatchingConfig } from "../test/account.ts";
import { errorCode } from "../test/answers.ts";
import {
  captureLogger,
  count,
  describe,
  expect,
  type TestContext,
  test,
  testConfig,
} from "../test/harness.ts";
import {
  checked,
  fixtureGif,
  fixtureHugeJpegHeader,
  fixtureJpeg,
  fixturePng,
  scriptedModerator,
  testMediaDeps,
} from "../test/media.ts";
import { type Moderator, queueAllModerator, rekognitionModerator } from "./moderation.ts";

// The check of a photo before the bank (#959, ADR-090,
// features/media/check-before-bank.feature). Nobody is signed in, so the
// address is the one Traefik reports, from the documentation ranges.

const HERE = "203.0.113.7";
const THERE = "198.51.100.23";
const ON = {
  photo_checks_per_onboarding: 30,
  photo_checks_per_address_hour: 100,
  photo_checks_per_day: 3000,
  photo_moderation_label_threshold: 60,
  photo_moderation_face_threshold: 90,
};

/** An app's number, as the phone makes one. */
const onboarding = () => randomBytes(16).toString("hex");

async function appWith(
  ctx: TestContext,
  options: {
    moderator?: Moderator;
    media?: false;
    config?: Partial<typeof ON>;
    concurrency?: number;
  } = {},
) {
  await withMatchingConfig(ctx.client, { ...ON, ...options.config });
  const { logger, lines } = await captureLogger();
  const media = testMediaDeps({ concurrency: options.concurrency ?? 2 });
  const moderator = options.moderator ?? scriptedModerator(checked([]));
  const app = createApp({
    config: testConfig({ TRUSTED_PROXY: "traefik" }),
    logger,
    db: ctx.client,
    ...(options.media === false ? {} : { media: { ...media.deps, moderator } }),
  });
  return { app, media, logs: lines };
}

type App = ReturnType<typeof createApp>;

/** A promise the test itself settles. */
function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

const picture = await fixtureJpeg({ width: 600, height: 800 });

function form(bytes: Uint8Array, type = "image/jpeg", field = "photo"): FormData {
  const body = new FormData();
  body.append(field, new Blob([new Uint8Array(bytes)], { type }), "photo.jpg");
  return body;
}

const check = (
  app: App,
  {
    number = onboarding(),
    address = HERE,
    body = form(picture),
  }: { number?: string | null; address?: string; body?: FormData } = {},
) =>
  app.request("/photo-check", {
    method: "POST",
    headers: {
      "x-forwarded-for": address,
      ...(number === null ? {} : { [PHOTO_CHECK_HEADER]: number }),
    },
    body,
  });

const isOn = async (app: App) =>
  PhotoCheckState.parse(await (await app.request("/photo-check")).json()).on;

describe("The answer about a photo picked before the bank", () => {
  test.for([
    { labels: [], faces: [99], told: null },
    { labels: [], faces: [], told: "no_person" },
    { labels: [], faces: [99, 98], told: "several_people" },
    { labels: [["Explicit Nudity", 97]], faces: [99], told: "nudity" },
    { labels: [["Weapons", 93]], faces: [99], told: "violence" },
    { labels: [["Hate Symbols", 91]], faces: [99], told: "other" },
    // What the check is unsure of is a person's to decide, after the upload.
    { labels: [["Explicit Nudity", 75]], faces: [99], told: null },
    { labels: [], faces: [70], told: null },
  ] as const)(
    "labels $labels and faces $faces: $told",
    async ({ labels, faces, told }, { ctx }) => {
      const { app } = await appWith(ctx, { moderator: scriptedModerator(checked(labels, faces)) });
      const res = await check(app);
      expect(res.status).toBe(200);
      expect(PhotoCheckAnswer.parse(await res.json())).toEqual({ refused: told });
    },
  );
});

describe("the check before the bank", () => {
  test("A photo checked before the bank is kept by nobody", async ({ ctx }) => {
    const { app, media, logs } = await appWith(ctx, {
      moderator: scriptedModerator(checked([]), checked([["Explicit Nudity", 97]])),
    });
    const before = {
      photos: await count(ctx, "SELECT count(*) FROM photo"),
      reviews: await count(ctx, "SELECT count(*) FROM photo_review"),
      notes: await count(ctx, "SELECT count(*) FROM photo_check_note"),
    };
    const number = onboarding();

    expect(await (await check(app, { number })).json()).toEqual({ refused: null });
    expect(await (await check(app, { number })).json()).toEqual({ refused: "nudity" });

    expect({
      photos: await count(ctx, "SELECT count(*) FROM photo"),
      reviews: await count(ctx, "SELECT count(*) FROM photo_review"),
      notes: await count(ctx, "SELECT count(*) FROM photo_check_note"),
    }).toEqual(before);
    expect(media.store.objects.size).toBe(0);
    const moderated = logs().filter((line) => line.msg === "photo moderated");
    expect(moderated.map((line) => line.decision)).toEqual(["approved", "rejected"]);
    const written = JSON.stringify(logs());
    for (const kept of [number, HERE, "nudity", "Nudity"]) expect(written).not.toContain(kept);
  });

  test("A check before the bank asks for nothing but what decides", async ({ ctx }) => {
    const asked: Array<{ name: string; input: Record<string, unknown> }> = [];
    const client = {
      async send(command: { constructor: { name: string }; input: Record<string, unknown> }) {
        asked.push({ name: command.constructor.name, input: command.input });
        return { ModerationLabels: [], FaceDetails: [{ Confidence: 99 }] };
      },
    } as unknown as RekognitionClient;
    const { app } = await appWith(ctx, { moderator: rekognitionModerator(client) });

    expect(await (await check(app)).json()).toEqual({ refused: null });

    expect(asked.map(({ name }) => name).sort()).toEqual([
      "DetectFacesCommand",
      "DetectModerationLabelsCommand",
    ]);
    const faces = asked.find(({ name }) => name === "DetectFacesCommand");
    expect(faces?.input.Attributes).toEqual(["DEFAULT"]);
  });

  test("No photo is taken while the check before the bank is off", async ({ ctx }) => {
    const moderator = scriptedModerator(checked([]));
    const off = [
      await appWith(ctx, { moderator, config: { photo_checks_per_onboarding: 0 } }),
      await appWith(ctx, { moderator: queueAllModerator() }),
      await appWith(ctx, { media: false }),
    ];
    // The last call's values stand for all three: each is off for a reason of its own.
    await withMatchingConfig(ctx.client, { photo_checks_per_onboarding: 0 });
    expect(await isOn(off[0]?.app as App)).toBe(false);
    expect((await check(off[0]?.app as App)).status).toBe(404);
    await withMatchingConfig(ctx.client, { photo_checks_per_onboarding: 30 });
    expect(await isOn(off[0]?.app as App)).toBe(true);
    for (const { app } of off.slice(1)) {
      expect(await isOn(app)).toBe(false);
      const res = await check(app);
      expect([res.status, await errorCode(res)]).toEqual([404, "not_found"]);
    }
    expect(moderator.seen).toEqual([]);
  });

  test("The checks before the bank are counted by onboarding, by address and by day", async ({
    ctx,
  }) => {
    const limits = async (config: Partial<typeof ON>) => (await appWith(ctx, { config })).app;

    const perOnboarding = await limits({ photo_checks_per_onboarding: 2 });
    const mine = onboarding();
    expect((await check(perOnboarding, { number: mine })).status).toBe(200);
    // The number holds wherever the phone goes.
    expect((await check(perOnboarding, { number: mine, address: THERE })).status).toBe(200);
    const third = await check(perOnboarding, { number: mine });
    expect([third.status, await errorCode(third)]).toEqual([429, "rate_limited"]);
    expect(Number(third.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await check(perOnboarding)).status).toBe(200);

    const perAddress = await limits({ photo_checks_per_address_hour: 1 });
    expect((await check(perAddress)).status).toBe(200);
    expect((await check(perAddress)).status).toBe(429);
    expect((await check(perAddress, { address: THERE })).status).toBe(200);
    // One home's IPv6 addresses are one address: a subscriber is given a /56.
    expect((await check(perAddress, { address: "2001:db8:1:ab01::1" })).status).toBe(200);
    expect((await check(perAddress, { address: "2001:db8:1:abff::1" })).status).toBe(429);
    expect((await check(perAddress, { address: "2001:db8:1:ac01::1" })).status).toBe(200);

    const perDay = await limits({ photo_checks_per_day: 1 });
    expect((await check(perDay)).status).toBe(200);
    expect((await check(perDay, { address: THERE })).status).toBe(429);
  });

  test("a request without the app's number is refused, and spends its address's count alone", async ({
    ctx,
  }) => {
    const moderator = scriptedModerator(checked([]));
    const { app } = await appWith(ctx, {
      moderator,
      config: { photo_checks_per_address_hour: 5, photo_checks_per_day: 1 },
    });
    for (const number of [null, "abc", "A".repeat(32), "a".repeat(33)]) {
      const res = await check(app, { number });
      expect([number, res.status, await errorCode(res)]).toEqual([
        number,
        400,
        "validation_failed",
      ]);
    }
    expect(moderator.seen).toEqual([]);
    // The day's one check is still there, and the address's five are now spent.
    expect((await check(app)).status).toBe(200);
    expect((await check(app, { number: null })).status).toBe(429);
  });

  test("a body that is no usable photo is refused as an upload's is", async ({ ctx }) => {
    const moderator = scriptedModerator(checked([]));
    const { app } = await appWith(ctx, { moderator });
    // A PNG whose header says 32×32 and whose picture is missing.
    const headerAlone = (await fixturePng(32, 32)).subarray(0, 40);
    const cases = [
      [form(picture, "image/jpeg", "picture"), 400, "validation_failed"],
      [form(await fixtureGif(), "image/jpeg"), 415, "photo_unsupported"],
      [form(fixtureHugeJpegHeader()), 422, "photo_too_many_pixels"],
      // An upload may have it; the app sends no more than 1600 × 1600 here.
      [form(await fixtureJpeg({ width: 1800, height: 1700 })), 422, "photo_too_many_pixels"],
      [form(headerAlone), 422, "photo_invalid"],
      [form(new Uint8Array(PHOTO_CHECK_MAX_BYTES + 1)), 413, "payload_too_large"],
    ] as const;
    for (const [body, status, code] of cases) {
      const res = await check(app, { body });
      expect([res.status, await errorCode(res)]).toEqual([status, code]);
    }
    expect(moderator.seen).toEqual([]);
  });

  test("a photo larger than the app-wide body limit still reaches the check", async ({ ctx }) => {
    const { app } = await appWith(ctx);
    const padded = Buffer.concat([picture, Buffer.alloc(2 * 1024 * 1024)]);
    expect((await check(app, { body: form(padded) })).status).toBe(200);
  });

  test("a check that cannot run says busy, never that the photo is fine", async ({ ctx }) => {
    const failing = [
      scriptedModerator(new Error("Rekognition unavailable")),
      scriptedModerator(checked(null)),
    ];
    for (const moderator of failing) {
      const { app } = await appWith(ctx, { moderator });
      const res = await check(app);
      expect([res.status, await errorCode(res)]).toEqual([503, "media_busy"]);
      expect(res.headers.get("retry-after")).toBe("30");
    }
  });

  test("no more than ten checks are held at once, and each gives its place back", async ({
    ctx,
  }) => {
    const all = gate();
    const answer = gate();
    let looking = 0;
    const slow: Moderator = {
      ...scriptedModerator(),
      async inspect() {
        looking += 1;
        if (looking === 10) all.resolve();
        await answer.promise;
        return checked([]);
      },
    };
    const { app } = await appWith(ctx, { moderator: slow });
    const ten = Array.from({ length: 10 }, () => check(app));
    await all.promise;
    const eleventh = await check(app);
    expect([eleventh.status, await errorCode(eleventh)]).toEqual([503, "media_busy"]);
    expect(eleventh.headers.get("retry-after")).toBe("5");
    answer.resolve();
    expect((await Promise.all(ten)).map((res) => res.status)).toEqual(Array(10).fill(200));
    expect((await check(app)).status).toBe(200);
  });

  test("two photos checked together leave an upload its place", async ({ ctx }) => {
    const { app, media } = await appWith(ctx, { concurrency: 2 });
    const { promise, resolve: release } = gate();
    // One slot is an upload's: were the checks not taken in turn, the second would find none.
    const upload = media.deps.limit(() => promise);
    const both = await Promise.all([check(app), check(app)]);
    expect(both.map((res) => res.status)).toEqual([200, 200]);
    release();
    await upload;
  });

  test("a check at the images' concurrency limit is refused as busy", async ({ ctx }) => {
    const { app, media } = await appWith(ctx, { concurrency: 1 });
    const { promise, resolve: release } = gate();
    const held = media.deps.limit(() => promise);
    const res = await check(app);
    expect([res.status, await errorCode(res)]).toEqual([503, "media_busy"]);
    expect(res.headers.get("retry-after")).toBe("5");
    release();
    await held;
    expect((await check(app)).status).toBe(200);
  });
});
