import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { transaction } from "@kuutti/db";
import {
  PhotoReviewQueueQuery,
  VoiceDecisionRequest,
  VoiceDecisionResponse,
  VoiceParams,
  VoiceReviewQueue,
  VoiceUrlResponse,
} from "@kuutti/schema";
import type { MiddlewareHandler } from "hono";
import type { Deps } from "../app.ts";
import { staffOf } from "../lib/admin-middleware.ts";
import type { AppEnv } from "../lib/env.ts";
import { AppError } from "../lib/errors.ts";
import { bearer, errorContent, json, staffErrors } from "../lib/openapi.ts";
import { recordAudit } from "../safety/index.ts";
import { mediaUnavailable } from "./photos.ts";
import { signedVoiceUrl } from "./voice.ts";
import * as repo from "./voice-repo.ts";

// The queue of voice answers a person is to listen to (ADR-086 §4), built as the
// photos' is (admin-routes.ts): behind the moderators' guard, an audit row
// before every listening and with every decision.

const queueRoute = createRoute({
  method: "get",
  path: "/admin/voices/queue",
  summary: "Voice answers waiting for a person",
  description:
    "Oldest first, with what the check was not sure of. Never what it heard: nothing of that is kept.",
  ...bearer,
  request: { query: PhotoReviewQueueQuery },
  responses: {
    200: { description: "The queue.", ...json(VoiceReviewQueue) },
    400: errorContent("Validation failed."),
    ...staffErrors,
  },
});

const urlRoute = createRoute({
  method: "get",
  path: "/admin/voices/{id}/url",
  summary: "A signed link to a voice answer, for review",
  description:
    "Any recording, any state. Every link is an audit_log row naming the member of staff.",
  ...bearer,
  request: { params: VoiceParams },
  responses: {
    200: { description: "The link and when it stops working.", ...json(VoiceUrlResponse) },
    400: errorContent("Validation failed."),
    ...staffErrors,
    404: errorContent("No such recording: removed, or replaced by another."),
    503: errorContent("media_unavailable: no object storage is configured here."),
  },
});

const decisionRoute = createRoute({
  method: "post",
  path: "/admin/voices/{id}/decision",
  summary: "Approve or reject a queued voice answer, or take an approved one down",
  description:
    "approve lets others hear it; reject and take_down keep it from everybody but its owner, who is told the reason in words and may record another. Each is taken once, on the state it is for. Nothing is deleted. Written to audit_log.",
  ...bearer,
  request: { params: VoiceParams, body: { required: true, ...json(VoiceDecisionRequest) } },
  responses: {
    200: { description: "The recording's new state.", ...json(VoiceDecisionResponse) },
    400: errorContent("Validation failed (a rejection without a reason, for example)."),
    ...staffErrors,
    404: errorContent("No such recording: removed, or replaced by another."),
    409: errorContent(
      "voice_not_queued: approve or reject on one not waiting for a decision. voice_not_approved: take_down on one that is not approved.",
    ),
  },
});

const noSuchVoice = () => new AppError(404, "not_found", "No such recording");

export function voiceAdminRoutes(deps: Deps, requireModerator: MiddlewareHandler<AppEnv>) {
  const app = new OpenAPIHono<AppEnv>();
  const now = deps.now ?? (() => new Date());

  const paths = new Set([queueRoute, urlRoute, decisionRoute].map((r) => r.getRoutingPath()));
  for (const path of paths) app.use(path, requireModerator);

  app.openapi(queueRoute, async (c) => {
    return c.json(await repo.listVoiceQueue(deps.db, c.req.valid("query").limit), 200);
  });

  app.openapi(urlRoute, async (c) => {
    const { identityId } = staffOf(c);
    const { id } = c.req.valid("param");
    if (!deps.media) throw mediaUnavailable();
    const voice = await repo.findVoiceForStaff(deps.db, id);
    if (!voice) throw noSuchVoice();
    // The audit row first: a listening whose row could not be written does not happen.
    await recordAudit(deps.db, {
      actorIdentityId: identityId,
      action: "voice.listen",
      subjectType: "voice",
      subjectId: id,
      detail: { state: voice.state },
    });
    const at = now();
    const answer = await signedVoiceUrl(deps.media.signer, voice.key, at);
    deps.logger.info({ staffIdentityId: identityId, voiceId: id, at }, "staff voice link");
    return c.json(answer, 200);
  });

  app.openapi(decisionRoute, async (c) => {
    const { identityId } = staffOf(c);
    const { id } = c.req.valid("param");
    const body = c.req.valid("json");
    // The decision names the state it is for, never the state found, so of two
    // moderators deciding at once the first stands (#477).
    const from = body.decision === "take_down" ? "approved" : "queued";
    const decision = body.decision === "approve" ? "approved" : "rejected";
    const reason = body.decision === "approve" ? null : body.reason;
    const row = await transaction(deps.db, async (tx) => {
      const updated = await repo.decideVoice(tx, {
        voiceId: id,
        from,
        decision,
        reason,
        decidedBy: identityId,
        at: now(),
      });
      if (!updated) {
        if (!(await repo.findVoiceForStaff(tx, id))) throw noSuchVoice();
        throw from === "approved"
          ? new AppError(409, "voice_not_approved", "Only an approved recording is taken down")
          : new AppError(409, "voice_not_queued", "Only a queued recording takes a decision");
      }
      await recordAudit(tx, {
        actorIdentityId: identityId,
        action: body.decision === "approve" ? "voice.approve" : "voice.reject",
        subjectType: "voice",
        subjectId: id,
        detail: { from, to: decision, reason },
      });
      return updated;
    });
    deps.logger.info(
      { staffIdentityId: identityId, voiceId: id, from, to: decision, reason },
      "voice decided",
    );
    return c.json({ voiceId: row.id, state: row.state, rejectionReason: row.rejectionReason }, 200);
  });

  return app;
}
