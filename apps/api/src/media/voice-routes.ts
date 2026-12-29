import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import {
  VoiceAnswer,
  VoiceAnswerResponse,
  VoiceParams,
  VoiceUploadRequest,
  VoiceUrlResponse,
} from "@kuutti/schema";
import type { MiddlewareHandler } from "hono";
import type { Deps } from "../app.ts";
import { callerOf } from "../lib/auth-middleware.ts";
import type { AppEnv } from "../lib/env.ts";
import { bearer, errorContent, json, unauthenticated } from "../lib/openapi.ts";
import { mediaUnavailable } from "./photos.ts";
import {
  issueVoiceUrl,
  readVoice,
  removeVoice,
  saveVoice,
  type VoiceServiceDeps,
} from "./voice.ts";
import type { VoiceChecks } from "./voice-check.ts";

// The voice answer (ADR-086). A recording fits the app-wide body limit
// (BODY_LIMIT_BYTES), so its upload has no limit of its own.

const readRoute = createRoute({
  method: "get",
  path: "/voice",
  summary: "The caller's voice answer",
  description: "Null when there is none: it is never asked for. Never a link; that has its route.",
  ...bearer,
  responses: {
    200: {
      description: "The recording's question, length and state.",
      ...json(VoiceAnswerResponse),
    },
    401: unauthenticated,
  },
});

const saveRoute = createRoute({
  method: "put",
  path: "/voice",
  summary: "Answer a question aloud",
  description:
    "Multipart: the question and one WAV of 16-bit mono samples at 16 kHz, one to thirty seconds. The API keeps the samples alone, under a header it writes, and nothing of the file that was sent. It takes the place of the recording before it. Nobody else hears it until the check or a person approves it.",
  ...bearer,
  request: {
    body: { required: true, content: { "multipart/form-data": { schema: VoiceUploadRequest } } },
  },
  responses: {
    200: { description: "Stored, pending the check.", ...json(VoiceAnswer) },
    400: errorContent("Validation failed (no recording, or not a question of the list)."),
    401: unauthenticated,
    404: errorContent("not_found: the account was erased meanwhile."),
    413: errorContent("payload_too_large: over what thirty seconds take."),
    415: errorContent("voice_unsupported: not a WAV of 16-bit mono samples at 16 kHz."),
    422: errorContent("voice_too_short or voice_too_long."),
    503: errorContent("media_unavailable: no object storage is configured here."),
  },
});

const removeRoute = createRoute({
  method: "delete",
  path: "/voice",
  summary: "Remove the voice answer",
  ...bearer,
  responses: {
    204: { description: "Gone, along with its file." },
    401: unauthenticated,
    404: errorContent("There was none."),
    503: errorContent("media_unavailable: no object storage is configured here."),
  },
});

const urlRoute = createRoute({
  method: "get",
  path: "/voice/{id}/url",
  summary: "A signed link to a voice answer",
  description:
    "The caller's own in any state, or an approved one on a card the caller was shown. Valid for fifteen minutes; every one is logged against the caller. The app asks when the person presses play, never before.",
  ...bearer,
  request: { params: VoiceParams },
  responses: {
    200: { description: "The link and when it stops working.", ...json(VoiceUrlResponse) },
    400: errorContent("Validation failed."),
    401: unauthenticated,
    404: errorContent("Not a recording this account may hear."),
    503: errorContent("media_unavailable: no object storage is configured here."),
  },
});

export function voiceRoutes(
  deps: Deps,
  requireSession: MiddlewareHandler<AppEnv>,
  checks: VoiceChecks | null,
) {
  const app = new OpenAPIHono<AppEnv>();
  const now = deps.now ?? (() => new Date());

  const service = (): VoiceServiceDeps & { checks: VoiceChecks } => {
    if (!deps.media || !checks) throw mediaUnavailable();
    const { store, signer } = deps.media;
    return { store, signer, db: deps.db, logger: deps.logger, now, checks };
  };

  // The guard first, so the body of an unauthenticated upload is never read.
  const paths = new Set(
    [readRoute, saveRoute, removeRoute, urlRoute].map((r) => r.getRoutingPath()),
  );
  for (const path of paths) app.use(path, requireSession);

  app.openapi(readRoute, async (c) => {
    return c.json({ voice: await readVoice(deps.db, callerOf(c).accountId) }, 200);
  });

  app.openapi(saveRoute, async (c) => {
    const to = service();
    const { question, recording } = c.req.valid("form");
    const bytes = new Uint8Array(await recording.arrayBuffer());
    const saved = await saveVoice(to, { accountId: callerOf(c).accountId, question, bytes });
    return c.json(saved, 200);
  });

  app.openapi(removeRoute, async (c) => {
    await removeVoice(service(), callerOf(c).accountId);
    return c.body(null, 204);
  });

  app.openapi(urlRoute, async (c) => {
    const voiceId = c.req.valid("param").id;
    const answer = await issueVoiceUrl(service(), { accountId: callerOf(c).accountId, voiceId });
    return c.json(answer, 200);
  });

  return app;
}
