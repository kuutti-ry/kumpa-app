import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import {
  DealBreakersResponse,
  DealBreakersUpdate,
  PreferencesResponse,
  PreferencesUpdate,
} from "@kuutti/schema";
import type { MiddlewareHandler } from "hono";
import type { Deps } from "../app.ts";
import { callerOf } from "../lib/auth-middleware.ts";
import type { AppEnv } from "../lib/env.ts";
import { noLiveAccount } from "../lib/errors.ts";
import { distanceEdges } from "../lib/matching-config.ts";
import { bearer, errorContent, json, unauthenticated } from "../lib/openapi.ts";
import {
  dealBreakersMax,
  type OwnFieldsReader,
  readDealBreakers,
  saveDealBreakers,
} from "./deal-breakers.ts";
import { readPreferences, type SensitiveConsentReader, savePreferences } from "./preferences.ts";

const readRoute = createRoute({
  method: "get",
  path: "/preferences",
  summary: "Whom the caller seeks and the age window",
  description:
    "The two hard filters of rule 7 as the person set them; null until onboarding sets them.",
  ...bearer,
  responses: {
    200: { description: "The preferences.", ...json(PreferencesResponse) },
    401: unauthenticated,
  },
});

const saveRoute = createRoute({
  method: "put",
  path: "/preferences",
  summary: "Set whom the caller seeks, the age window, or both",
  description:
    "Either or both, each replacing its row: a non-empty set of genders, an age window within 18 and 99 with min at most max. Onboarding saves each on its own screen (ADR-010 §13). Hard rows: the queue's builder never crosses them, in either direction. The set of genders needs the sensitive-answers consent of the current wording (ADR-010 §16).",
  ...bearer,
  request: { body: { required: true, ...json(PreferencesUpdate) } },
  responses: {
    200: { description: "Saved; the preferences as stored.", ...json(PreferencesResponse) },
    400: errorContent("Validation failed."),
    401: unauthenticated,
    403: errorContent(
      "consent_required: whom one seeks without the sensitive-answers consent of the current wording; nothing was saved, a window in the same request included.",
    ),
    404: errorContent("No live account (erased meanwhile)."),
  },
});

const dealBreakersRoute = createRoute({
  method: "get",
  path: "/preferences/deal-breakers",
  summary: "The caller's deal-breakers",
  description:
    "Each with whether it is paused: a deal-breaker waits while the person's own answer on its field is missing, or is prefer_not_to_say, which counts as none (#149, #958, the disclose-to-filter rule). One on distance has no field and is never paused. `max` is how many a person may have. `distanceKm` is where each band of the distance ends now, in kilometres, for what the filter's own buttons say; it tells of no person.",
  ...bearer,
  responses: {
    200: { description: "The deal-breakers.", ...json(DealBreakersResponse) },
    401: unauthenticated,
  },
});

const saveDealBreakersRoute = createRoute({
  method: "put",
  path: "/preferences/deal-breakers",
  summary: "Set the caller's deal-breakers",
  description:
    "The whole set, at most `max`, each on a distinct whitelisted field the person has answered themselves, accepting options the field has, never prefer_not_to_say or a list's other. One on nicotine accepts not_vaping alone, which passes whoever does not vape, whatever else they use. A person already past a lowered `max` may still remove or change what they hold; only a new field past it is refused. One on distance has no field: it accepts the bands up to nearby, close or around, and lets through those who did not answer whatever the request says, since nobody can leave it unanswered. One on religion or on politics is set or changed only with the sensitive-answers consent of the current wording, and goes when that consent is withdrawn; sent back as it stands it is kept. Hard rows: #87 applies them in the pool, both ways.",
  ...bearer,
  request: { body: { required: true, ...json(DealBreakersUpdate) } },
  responses: {
    200: { description: "Saved; the deal-breakers as stored.", ...json(DealBreakersResponse) },
    400: errorContent(
      "Validation failed: a new field past what is allowed, a field twice, an answer the field has not, or bands that do not run up to one.",
    ),
    401: unauthenticated,
    403: errorContent(
      "consent_required: a new or changed deal-breaker on religion or politics without the sensitive-answers consent of the current wording; nothing was saved.",
    ),
    404: errorContent("No live account (erased meanwhile)."),
    409: errorContent(
      "filter_unanswered: a deal-breaker on a field the person has not answered themselves (the log names the field, the screen knows it).",
    ),
  },
});

/**
 * `readOwnFields` hands in the caller's own profile answers and
 * `sensitiveConsent` their consent to the sensitive answers, whom they seek
 * and a filter on religion or the parties among them; the app wires them from the profile and
 * the identity slices.
 */
export function preferencesRoutes(
  deps: Deps,
  requireSession: MiddlewareHandler<AppEnv>,
  readOwnFields: OwnFieldsReader,
  sensitiveConsent: SensitiveConsentReader,
) {
  const app = new OpenAPIHono<AppEnv>();
  const routes = [readRoute, saveRoute, dealBreakersRoute, saveDealBreakersRoute];
  for (const path of new Set(routes.map((r) => r.getRoutingPath()))) {
    app.use(path, requireSession);
  }
  const dealBreakersOf = async (accountId: string) => ({
    dealBreakers: await readDealBreakers(deps.db, accountId, await readOwnFields(accountId)),
    max: await dealBreakersMax(deps.db),
    distanceKm: await distanceEdges(deps.db),
  });

  app.openapi(dealBreakersRoute, async (c) => {
    return c.json(await dealBreakersOf(callerOf(c).accountId), 200);
  });

  app.openapi(saveDealBreakersRoute, async (c) => {
    const { accountId } = callerOf(c);
    const own = await readOwnFields(accountId);
    const max = await dealBreakersMax(deps.db);
    const update = c.req.valid("json");
    if (
      !(await saveDealBreakers(deps.db, accountId, update, own, max, new Date(), sensitiveConsent))
    ) {
      throw noLiveAccount();
    }
    // The fields and values stay out of the log (rule 5): how many, and nothing
    // else. A refusal's line names its field, never a value.
    deps.logger.info(
      { accountId, dealBreakers: update.dealBreakers.length },
      "deal-breakers saved",
    );
    return c.json(await dealBreakersOf(accountId), 200);
  });

  app.openapi(readRoute, async (c) => {
    return c.json(await readPreferences(deps.db, callerOf(c).accountId), 200);
  });

  app.openapi(saveRoute, async (c) => {
    const update = c.req.valid("json");
    const { accountId } = callerOf(c);
    if (!(await savePreferences(deps.db, accountId, update, new Date(), sensitiveConsent))) {
      throw noLiveAccount();
    }
    // The values stay out of the log (rule 5): this line says only that they were set.
    deps.logger.info({ accountId }, "preferences saved");
    return c.json(await readPreferences(deps.db, accountId), 200);
  });

  return app;
}
