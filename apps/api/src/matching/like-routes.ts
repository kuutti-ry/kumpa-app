import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { QueueEntryParams, type SentLike, SentLikeCard, SentLikeList } from "@kuutti/schema";
import type { MiddlewareHandler } from "hono";
import { callerOf } from "../lib/auth-middleware.ts";
import type { AppEnv } from "../lib/env.ts";
import { bearer, errorContent, json, unauthenticated } from "../lib/openapi.ts";
import { type CardOf, notFound } from "./queue.ts";

// The person's own likes that are not past their days (the maintainer,
// 01/01/2027), beside the Later list in the app. They say what the person did and
// never what became of it. A like is given and changed on its card, by the queue's
// routes; here it is read, by its own day and place, and no route takes another
// person's id.

const listRoute = createRoute({
  method: "get",
  path: "/likes",
  summary: "The people the caller liked",
  description:
    "The caller's own likes and fish of the last matching_config like_expiry_days, the fish first and then the latest first, today's among them, each with a name, an age and the first of the photos the caller was shown. Somebody who passed stays on it, so no absence says a pass. A like that became a match is left out, and so is whoever may not be shown to the caller now, with no word why. It serves no card and signs no photo.",
  ...bearer,
  responses: {
    200: { description: "The list, perhaps empty.", ...json(SentLikeList) },
    401: unauthenticated,
  },
});

const openRoute = createRoute({
  method: "get",
  path: "/likes/{day}/{position}",
  summary: "The card of somebody the caller liked",
  description:
    "To read again: it comes into no day's log and nothing is decided on it. Served as the queue serves a card, and counted as one (ADR-008, ADR-041).",
  ...bearer,
  request: { params: QueueEntryParams },
  responses: {
    200: { description: "The card.", ...json(SentLikeCard) },
    400: errorContent("Validation failed."),
    401: unauthenticated,
    404: errorContent(
      "not_found: no such like of the caller's, or somebody the list leaves out now.",
    ),
    429: errorContent(
      "card_budget_exceeded: the day's cards are used up; Retry-After is the wait until the day rolls.",
    ),
  },
});

/**
 * `likes` reads across slices and lives with the jobs; `read` is the safety slice's
 * velocity check, as after a read of the queue (#86, ADR-041), since opening one
 * serves a card.
 */
export function likeRoutes(
  requireSession: MiddlewareHandler<AppEnv>,
  cardOf: CardOf,
  likes: (
    accountId: string,
  ) => Promise<{ like: SentLike; candidateId: string; distance: SentLikeCard["distance"] }[]>,
  read: (accountId: string) => Promise<void>,
) {
  const app = new OpenAPIHono<AppEnv>();
  for (const route of [listRoute, openRoute]) app.use(route.getRoutingPath(), requireSession);

  app.openapi(listRoute, async (c) => {
    const own = await likes(callerOf(c).accountId);
    return c.json({ items: own.map(({ like }) => like) }, 200);
  });

  app.openapi(openRoute, async (c) => {
    const { accountId } = callerOf(c);
    const { day, position } = c.req.valid("param");
    const own = (await likes(accountId)).find(
      ({ like }) => like.day === day && like.position === position,
    );
    const card = own && (await cardOf(accountId, own.candidateId));
    if (!card) throw notFound();
    await read(accountId);
    return c.json({ card, distance: own.distance }, 200);
  });

  return app;
}
