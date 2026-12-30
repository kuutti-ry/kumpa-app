import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { transaction } from "@kuutti/db";
import { StaffList, StaffNickname, StaffParams } from "@kuutti/schema";
import type { MiddlewareHandler } from "hono";
import type { Deps } from "../app.ts";
import { staffOf } from "../lib/admin-middleware.ts";
import type { AppEnv } from "../lib/env.ts";
import { AppError } from "../lib/errors.ts";
import { bearer, errorContent, json, staffErrors } from "../lib/openapi.ts";
import { recordAudit } from "./audit.ts";
import { listStaff, lockStaffMember, mayName, setStaffNickname } from "./staff.ts";

// The staff list (#310), for every member of staff since #929: who holds a
// role, under which account, and what the others call them. An admin also reads
// since when, from whom, and the last sign-in to the panel, so the access
// policy can be checked against what is true (#192). Reading it writes no
// audit row; a nickname set or cleared writes one, without the words.
// Granting and revoking a role stay the maintainer's tool (ADR-006 §5:
// "written by the maintainer, never by a route"), so no route here writes one.

const listRoute = createRoute({
  method: "get",
  path: "/admin/staff",
  summary: "Who holds a role",
  description:
    "Every member of staff: the account id (null with no account now), the role, the nickname, and whether the reader may set it. For an admin also the record: the identity id, when and by whom the role was granted, the last sign-in to the panel. Granting and revoking stay the maintainer's tool.",
  ...bearer,
  responses: {
    200: { description: "The staff.", ...json(StaffList) },
    ...staffErrors,
  },
});

const nicknameRoute = createRoute({
  method: "post",
  path: "/admin/staff/{id}/nickname",
  summary: "Set or clear a nickname of staff",
  description:
    "By account id. Everyone sets their own and that of anybody at their level or below: a moderator a moderator's, an admin everybody's. Null clears it. Written to audit_log without the words; what changes nothing writes nothing.",
  ...bearer,
  request: { params: StaffParams, body: { ...json(StaffNickname), required: true } },
  responses: {
    200: { description: "The nickname as kept.", ...json(StaffNickname) },
    400: errorContent("Validation failed."),
    ...staffErrors,
    404: errorContent("No member of staff has that account."),
  },
});

export function staffAdminRoutes(deps: Deps, requireModerator: MiddlewareHandler<AppEnv>) {
  const app = new OpenAPIHono<AppEnv>();
  for (const route of [listRoute, nicknameRoute]) app.use(route.getRoutingPath(), requireModerator);

  app.openapi(listRoute, async (c) => c.json(await listStaff(deps.db, staffOf(c)), 200));

  app.openapi(nicknameRoute, async (c) => {
    const staff = staffOf(c);
    const { id } = c.req.valid("param");
    const { nickname } = c.req.valid("json");
    const changed = await transaction(deps.db, async (tx) => {
      const member = await lockStaffMember(tx, id);
      if (!member) throw new AppError(404, "not_found", "No such member of staff");
      if (!mayName(staff.role, member.role)) {
        throw new AppError(403, "admin_forbidden", "This role does not allow that");
      }
      if (!(await setStaffNickname(tx, member.identityId, nickname))) return false;
      await recordAudit(tx, {
        actorIdentityId: staff.identityId,
        action: "staff.nickname",
        subjectType: "identity",
        subjectId: member.identityId,
        detail: { nickname: nickname === null ? "cleared" : "set" },
      });
      return true;
    });
    if (changed) {
      deps.logger.info(
        { staffIdentityId: staff.identityId, accountId: id, cleared: nickname === null },
        "staff nickname set",
      );
    }
    return c.json({ nickname }, 200);
  });

  return app;
}
