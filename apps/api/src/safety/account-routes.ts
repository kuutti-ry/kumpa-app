import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { transaction } from "@kuutti/db";
import { AdminAccount, AdminAccountParams, CaseList, CaseParams } from "@kuutti/schema";
import type { MiddlewareHandler } from "hono";
import type { Deps } from "../app.ts";
import { staffOf } from "../lib/admin-middleware.ts";
import type { AppEnv } from "../lib/env.ts";
import { AppError } from "../lib/errors.ts";
import { bearer, errorContent, json, staffErrors } from "../lib/openapi.ts";
import { accountPage } from "./accounts.ts";
import { recordAudit } from "./audit.ts";
import { findCases } from "./sanctions.ts";

// A person's page in the panel (#306): one account by its id, never a search
// (rules/admin.md: never a bulk export; TD-6). Opening it writes account.view
// before the page is read: a look whose audit row failed is a look that does
// not happen (audit.ts). Moderators and admins. The one other way to it is a
// sanction's case number (#929), which its person quotes to contest it.

const pageRoute = createRoute({
  method: "get",
  path: "/admin/accounts/{id}",
  summary: "A person's page",
  description:
    "One account by its id: its raw state and the identity's standing, the profile as the card shows it, the photos (the pictures by GET /admin/photos/{id}/card), the feedback the person sent, and the audit rows about them. Never the hash, the broker's ids or the e-mail. An erased account answers its deletion date and nothing else. Every look is an audit row.",
  ...bearer,
  request: { params: AdminAccountParams },
  responses: {
    200: { description: "The page.", ...json(AdminAccount) },
    400: errorContent("Validation failed."),
    ...staffErrors,
    404: errorContent("No such account."),
  },
});

const caseRoute = createRoute({
  method: "get",
  path: "/admin/cases/{number}",
  summary: "What a case number leads to",
  description:
    "The sanction with this case number and its account's id; more than one only where two share a number. No audit row, as for the lists: opening the person's page writes it.",
  ...bearer,
  request: { params: CaseParams },
  responses: {
    200: { description: "The sanction.", ...json(CaseList) },
    400: errorContent("Validation failed."),
    ...staffErrors,
    404: errorContent("No case has this number."),
  },
});

export function accountAdminRoutes(deps: Deps, requireModerator: MiddlewareHandler<AppEnv>) {
  const app = new OpenAPIHono<AppEnv>();
  const now = () => (deps.now ?? (() => new Date()))();
  for (const route of [pageRoute, caseRoute]) app.use(route.getRoutingPath(), requireModerator);

  app.openapi(caseRoute, async (c) => {
    const items = await findCases(deps.db, c.req.valid("param").number);
    if (items.length === 0) throw new AppError(404, "not_found", "No such case");
    return c.json({ items }, 200);
  });

  app.openapi(pageRoute, async (c) => {
    const staff = staffOf(c);
    const { id } = c.req.valid("param");
    const page = await transaction(deps.db, async (tx) => {
      const exists = await tx.query("SELECT 1 FROM account WHERE id = $1", [id]);
      if (exists.rowCount !== 1) throw new AppError(404, "not_found", "No such account");
      await recordAudit(tx, {
        actorIdentityId: staff.identityId,
        action: "account.view",
        subjectType: "account",
        subjectId: id,
      });
      return accountPage(tx, id, now());
    });
    if (!page) throw new AppError(404, "not_found", "No such account");
    deps.logger.info({ staffIdentityId: staff.identityId, accountId: id }, "account viewed");
    return c.json(page, 200);
  });

  return app;
}
