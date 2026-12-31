import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import {
  PHOTO_CHECK_HEADER,
  PHOTO_CHECK_MAX_BYTES,
  PhotoCheckAnswer,
  PhotoCheckHeaders,
  PhotoCheckNumber,
  PhotoCheckState,
  PhotoUploadRequest,
} from "@kuutti/schema";
import type { MiddlewareHandler } from "hono";
import pLimit from "p-limit";
import type { Deps } from "../app.ts";
import type { AppEnv } from "../lib/env.ts";
import { AppError, localisedEnvelope } from "../lib/errors.ts";
import { DAY_MS, HOUR_MS } from "../lib/finnish-day.ts";
import { matchingConfigNumber } from "../lib/matching-config.ts";
import { errorContent, json } from "../lib/openapi.ts";
import { addressOf, rateLimit } from "../lib/rate-limit.ts";
import type { Moderator } from "./moderation.ts";
import { checkPhotoBeforeBank, type MediaDeps, RETRY_AFTER_SECONDS } from "./photos.ts";
import { photoBodyLimit } from "./routes.ts";

// The check of a photo before the bank (#959, ADR-090). A newcomer picks their
// photos before there is an account to upload them to, so until now they
// learned that one would not do only after the bank. The app sends each photo
// here as it is picked: it goes through the upload's own pipeline and check in
// memory, the answer says why it cannot be used, and nothing is kept. The
// upload after the bank is checked again whatever was answered here.

/** One app's checks in a day; 0 is off, and the app is told so before it sends anything. */
const PER_ONBOARDING_KEY = "photo_checks_per_onboarding";
const PER_ADDRESS_KEY = "photo_checks_per_address_hour";
const PER_DAY_KEY = "photo_checks_per_day";

/** One subscriber's IPv6 addresses, as the sign-in doors count them (ADR-026 §4): nobody is known here either. */
const IPV6_PREFIX = 56;

/**
 * Checks under way at once, the reading of their pictures included: the
 * counts say how many come in an hour, not how many are held in memory
 * together. A slow body keeps its place until Node's five minutes for a
 * request are over; what that costs is the early answer, never the upload's.
 */
const AT_ONCE = 10;

const PATH = "/photo-check";

/** Its body may exceed the app-wide limit, as an upload's may; app.ts skips the global cap for it. */
export const PHOTO_CHECK_ROUTE = { method: "POST", path: PATH } as const;

const stateRoute = createRoute({
  method: "get",
  path: PATH,
  summary: "Whether photos are checked before the bank",
  description:
    "Asked by the app on onboarding's photos screen (#959). While it is off the app sends no photo and says nothing of a check.",
  responses: { 200: { description: "On or off.", ...json(PhotoCheckState) } },
});

const checkRoute = createRoute({
  method: "post",
  path: PATH,
  summary: "Check a photo picked before the bank",
  description:
    "Multipart with one part named photo, as an upload's, at most 4 MB. The picture is checked in memory as an upload is and kept by nobody: no account, no row, no object. The answer says why it cannot be used, or null; a photo the check is unsure of is null, since a person decides on it once it is uploaded. There is no appeal. Counted by the number in the header, by the client address and by the day.",
  request: {
    headers: PhotoCheckHeaders,
    body: { required: true, content: { "multipart/form-data": { schema: PhotoUploadRequest } } },
  },
  responses: {
    200: { description: "The check's answer.", ...json(PhotoCheckAnswer) },
    400: errorContent("Validation failed."),
    404: errorContent("not_found: photos are not checked before the bank here."),
    413: errorContent("payload_too_large: over 4 MB."),
    415: errorContent("photo_unsupported: the bytes are not a JPEG, PNG or WebP."),
    422: errorContent("photo_too_many_pixels or photo_invalid: refused before or by the decoder."),
    429: errorContent("rate_limited, with Retry-After."),
    503: errorContent(
      "media_busy with Retry-After: image processing is at capacity, or the check cannot run.",
    ),
  },
});

export function photoCheckRoutes(deps: Deps) {
  const app = new OpenAPIHono<AppEnv>();
  const now = deps.now ?? (() => new Date());

  /** What the check needs, or null while it is off: no value set, or no machine to look at a photo. */
  const checkDeps = async (): Promise<(MediaDeps & { moderator: Moderator }) | null> => {
    const moderator = deps.media?.moderator;
    if (!deps.media || moderator?.kind !== "rekognition") return null;
    if ((await matchingConfigNumber(deps.db, PER_ONBOARDING_KEY)) <= 0) return null;
    return { ...deps.media, moderator };
  };

  // All before a byte of the picture is read. A value is asked on each
  // request, so an admin's change holds from the next one; the counts are in
  // memory, so a restart forgets them, as the day's tries of a sent photo are.
  // The address comes first and the number's shape before the day, so that
  // neither one address nor a web page, which cannot send the header, uses up
  // everybody's day.
  const counted = (
    key: string,
    windowMs: number,
    keyOf: Parameters<typeof rateLimit>[0]["keyOf"],
  ) => rateLimit({ limit: () => matchingConfigNumber(deps.db, key), windowMs, keyOf });
  const numbered: MiddlewareHandler<AppEnv> = async (c, next) =>
    PhotoCheckNumber.safeParse(c.req.header(PHOTO_CHECK_HEADER)).success
      ? next()
      : c.json(localisedEnvelope(c, "validation_failed"), 400);
  let open = 0;
  const oneOfFew: MiddlewareHandler<AppEnv> = async (c, next) => {
    if (open >= AT_ONCE) {
      c.header("Retry-After", String(RETRY_AFTER_SECONDS));
      throw new AppError(503, "media_busy", "Too many checks before the bank at once", { open });
    }
    open += 1;
    try {
      await next();
    } finally {
      open -= 1;
    }
  };
  app.on(
    PHOTO_CHECK_ROUTE.method,
    PATH,
    async (_c, next) => {
      if (!(await checkDeps()))
        throw new AppError(404, "not_found", "No check before the bank here");
      return next();
    },
    counted(PER_ADDRESS_KEY, HOUR_MS, addressOf(deps.config, { ipv6Prefix: IPV6_PREFIX })),
    numbered,
    counted(PER_DAY_KEY, DAY_MS, () => "everybody"),
    counted(PER_ONBOARDING_KEY, DAY_MS, (c) => c.req.header(PHOTO_CHECK_HEADER) ?? null),
    oneOfFew,
    photoBodyLimit(PHOTO_CHECK_MAX_BYTES),
  );

  const inTurn = pLimit(1);

  app.openapi(stateRoute, async (c) => c.json({ on: (await checkDeps()) !== null }, 200));

  app.openapi(checkRoute, async (c) => {
    const media = await checkDeps();
    if (!media) throw new AppError(404, "not_found", "No check before the bank here");
    const { photo } = c.req.valid("form");
    const bytes = new Uint8Array(await photo.arrayBuffer());
    try {
      const refused = await checkPhotoBeforeBank(
        { ...media, db: deps.db, logger: deps.logger, now, inTurn },
        bytes,
      );
      return c.json({ refused }, 200);
    } catch (error) {
      if (error instanceof AppError && error.code === "media_busy") {
        c.header("Retry-After", String(RETRY_AFTER_SECONDS));
      }
      throw error;
    }
  });

  return app;
}
