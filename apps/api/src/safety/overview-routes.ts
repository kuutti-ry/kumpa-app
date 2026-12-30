import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { AdminOverview, AdminOverviewQuery } from "@kuutti/schema";
import type { MiddlewareHandler } from "hono";
import type { Deps } from "../app.ts";
import { foundThemCounts } from "../identity/index.ts";
import { staffOf } from "../lib/admin-middleware.ts";
import type { AppEnv } from "../lib/env.ts";
import { finnishDay } from "../lib/finnish-day.ts";
import { bearer, errorContent, json, staffErrors } from "../lib/openapi.ts";
import { queuesOf } from "./queues.ts";

// The panel's front page (#303): every queue's count and the age of its
// oldest, against the response time the association promises (#299). Counts
// of queues, nothing about a person, so no audit row. The API's clock comes
// with the answer, so the panel measures ages by it and not by the browser's.
// The reports' count leaves out those the reader is a party to, as their
// queue does (#311, ADR-030 §6).

/**
 * "Löysin hänet" (#83, ADR-040): the overview's recent window, in Finnish
 * days, today included. A way of showing the count, not a rule of the
 * product, so a constant and not a row.
 */
const FOUND_THEM_RECENT_DAYS = 30;

const overviewRoute = createRoute({
  method: "get",
  path: "/admin/overview",
  summary: "What waits for the moderators",
  description:
    "Per queue (reports not decided that the reader is no party to, the automatic shadow bans nobody has confirmed or reversed but the reader's own, photos and voice answers waiting for a person, feedback not handled), how many wait, how many of those came in the last twenty-four hours, and since when the oldest; with since, the now of an earlier answer, also how many joined the queue after it, for a panel left open to tell of; the API's clock; matching_config moderation_response_hours, past which the oldest is late, and auto_shadow_ban_review_hours, the automatic bans' own. And the association's measure (#83): how many told Kuutti they found somebody, by reason, over the last thirty Finnish days and in all, from a count that names nobody. Moderators and admins.",
  ...bearer,
  request: { query: AdminOverviewQuery },
  responses: {
    200: {
      description: "The queues.",
      ...json(AdminOverview),
    },
    400: errorContent("Validation failed."),
    ...staffErrors,
  },
});

export function overviewAdminRoutes(deps: Deps, requireModerator: MiddlewareHandler<AppEnv>) {
  const app = new OpenAPIHono<AppEnv>();
  const now = () => (deps.now ?? (() => new Date()))();
  app.use(overviewRoute.getRoutingPath(), requireModerator);

  app.openapi(overviewRoute, async (c) => {
    const staff = staffOf(c);
    const { since } = c.req.valid("query");
    const at = now();
    const [{ responseHours, reviewHours, queues }, recent, allTime] = await Promise.all([
      queuesOf(deps.db, staff.identityId, at, since ? new Date(since) : at),
      foundThemCounts(deps.db, { today: finnishDay(at), days: FOUND_THEM_RECENT_DAYS }),
      foundThemCounts(deps.db),
    ]);
    return c.json(
      {
        now: at.toISOString(),
        responseHours,
        reviewHours,
        queues: queues.map(({ queue, waiting, added, fresh, oldestSince }) => ({
          queue,
          waiting,
          added,
          ...(since ? { fresh } : {}),
          oldestSince: oldestSince?.toISOString() ?? null,
        })),
        foundThem: { days: FOUND_THEM_RECENT_DAYS, recent, allTime },
      },
      200,
    );
  });

  return app;
}
