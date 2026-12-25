import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ReviewUnlockRequest } from "@kuutti/schema";
import type { Deps } from "../app.ts";
import type { AppEnv } from "../lib/env.ts";
import { AppError } from "../lib/errors.ts";
import { heldSecretOf } from "../lib/held-secret.ts";
import { errorContent, json } from "../lib/openapi.ts";
import { addressOf, rateLimit } from "../lib/rate-limit.ts";
import { SIGN_IN_IPV6_PREFIX, SIGN_IN_WINDOW_MS } from "./routes.ts";

const unlockRoute = createRoute({
  method: "post",
  path: "/review/unlock",
  summary: "Check the reviewers' password",
  description:
    "For the stores' reviewers, who have no Finnish bank (#560, ADR-081). The app's signed-out screens carry a labelled lock; what is typed there is checked here, by the API the build was made for, against the password this environment holds, and on a yes the app works against the test environment, among invented people, and says so. Nothing is created or looked up: no session, no account, no row. The bank login there is the same as anywhere.",
  request: { body: { required: true, ...json(ReviewUnlockRequest) } },
  responses: {
    204: { description: "It is the password this environment holds." },
    400: errorContent("Validation failed."),
    403: errorContent("review_refused: not the password this environment holds."),
    404: errorContent("not_found: this environment holds no reviewers' password."),
    429: errorContent(
      "rate_limited: too many tries or too many requests from this address (ADR-026 §1, §4); Retry-After is the wait.",
    ),
  },
});

/**
 * The reviewers' way in (#560, ADR-081). A store's reviewer cannot identify
 * at a Finnish bank, and no account exists without one (TD-1), so the store
 * build carries a lock on its signed-out screens: the password of the store's
 * review notes, checked here, turns that one phone to the test environment,
 * where the bank login is Telia's test bed and every person is invented.
 *
 * The password signs nobody in and reads nothing. It is held in the parameter
 * store, never in the bundle or the repository, compared in constant time
 * (`heldSecretOf`), and never written to a log line, the validation's
 * included (the logger redacts `password`). Tries are counted as the sign-in
 * doors count starts: this route's own window per address, an IPv6 address by
 * its /56, before anything is compared.
 */
export function reviewRoutes(deps: Deps) {
  const app = new OpenAPIHono<AppEnv>();
  const check = heldSecretOf(deps.config.reviewPasswords);
  app.use(
    unlockRoute.getRoutingPath(),
    rateLimit({
      limit: deps.config.SIGN_IN_RATE_LIMIT_PER_MINUTE,
      windowMs: SIGN_IN_WINDOW_MS,
      keyOf: addressOf(deps.config, { ipv6Prefix: SIGN_IN_IPV6_PREFIX }),
    }),
  );

  app.openapi(unlockRoute, (c) => {
    const answer = check(c.req.valid("json").password);
    if (answer === "unset") {
      throw new AppError(404, "not_found", "No reviewers' password is held here");
    }
    if (answer !== "valid")
      throw new AppError(403, "review_refused", "Not the reviewers' password");
    // That the lock was opened, and nothing of who opened it: the one trace of
    // whether a review ever came this way.
    deps.logger.info({ requestId: c.get("requestId") }, "the reviewers' password was accepted");
    return c.body(null, 204);
  });

  return app;
}
