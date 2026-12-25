import { Hono } from "hono";
import pg from "pg";
import type { App } from "./app.ts";
import { containerProbe } from "./health/index.ts";
import type { Config } from "./lib/config.ts";
import type { AppEnv } from "./lib/env.ts";
import type { Logger } from "./lib/logger.ts";

// ADR-079, #741. One session owns the right to serve. A host whose network
// disappears stops serving before Postgres times out its idle session. If
// Postgres drops the lock first, the successor waits out the old deadline.
const API_LOCK = 725_121_157;
const HEARTBEAT_MS = 2_000;
const SILENCE_MS = 5_000;

type Schedule = (ms: number, task: () => Promise<void>) => () => void;

const scheduleTimer: Schedule = (ms, task) => {
  const timer = setTimeout(task, ms);
  timer.unref();
  return () => clearTimeout(timer);
};

export async function startFailover({
  config,
  logger,
  activate,
  lost,
  now = () => performance.now(),
  schedule = scheduleTimer,
}: {
  config: Pick<Config, "API_FAILOVER" | "databaseUrl">;
  logger: Logger;
  activate: () => void;
  lost: () => void;
  now?: () => number;
  schedule?: Schedule;
}) {
  let session: pg.Client | undefined;
  let cancel: (() => void) | undefined;
  let stopped = false;
  let active = false;
  let heldSince: number | undefined;
  let deadline = 0;

  function disconnect(client: pg.Client, err: unknown) {
    // An error, the query rejection and end can all report the same loss.
    if (client !== session) return;
    session = undefined;
    heldSince = undefined;
    deadline = 0;
    void client.end();
    if (active) {
      active = false;
      stopped = true;
      cancel?.();
      logger.error({ err }, "API leader lost");
      lost();
    } else {
      logger.warn({ err }, "API election will retry");
    }
  }

  async function check() {
    const client =
      session ??
      new pg.Client({
        connectionString: config.databaseUrl,
        application_name: "kuutti-api-election",
        connectionTimeoutMillis: HEARTBEAT_MS,
        query_timeout: HEARTBEAT_MS,
        options: "-c idle_session_timeout=10000",
      });
    try {
      if (!session) {
        session = client;
        client.on("error", (err) => disconnect(client, err));
        client.on("end", () => disconnect(client, new Error("Election connection ended")));
        await client.connect();
      }
      const sent = now();
      // Taking a session lock twice would stack it. After winning we only
      // need to prove the same connection is still alive.
      let won = false;
      if (config.API_FAILOVER === "on" && heldSince === undefined) {
        const { rows } = await client.query<{ won: boolean }>(
          "SELECT pg_try_advisory_lock($1) AS won",
          [API_LOCK],
        );
        won = rows[0]?.won === true;
      } else {
        await client.query("SELECT 1");
      }
      if (client !== session) return;
      const at = now();
      if (at >= sent + SILENCE_MS || (active && at >= deadline)) {
        throw new Error("Election heartbeat expired");
      }
      deadline = sent + SILENCE_MS;
      if (won) heldSince = at;
      if (heldSince !== undefined && !active && at - heldSince >= SILENCE_MS) {
        active = true;
        activate();
        logger.info("API leader elected");
      }
    } catch (err) {
      disconnect(client, err);
    } finally {
      if (!stopped) cancel = schedule(HEARTBEAT_MS, check);
    }
  }

  if (config.API_FAILOVER === "off") {
    active = true;
    activate();
  } else {
    await check();
  }

  return {
    // The host monitors election connectivity even while passive. It
    // needs a separate successful GET /health before moving the address.
    ready() {
      return !!session && now() < deadline;
    },
    active() {
      // A paused event loop can resume with a request before its timer.
      if (active && session && now() >= deadline) {
        disconnect(session, new Error("Election heartbeat expired"));
      }
      return active;
    },
    async stop() {
      stopped = true;
      active = false;
      cancel?.();
      const client = session;
      session = undefined;
      await client?.end();
    },
  };
}

// The node adapter runs WebSocket upgrades through fetch too. A standby
// has no product routes, even on a direct request.
export function activeFetch(
  app: App,
  role: Pick<Awaited<ReturnType<typeof startFailover>>, "active" | "ready">,
): App["fetch"] {
  const idle = new Hono<AppEnv>().all("*", (c) => {
    if (c.req.path === "/health") {
      const probe = containerProbe(c);
      if (probe) return probe;
    }
    return c.body(null, 503, { "Cache-Control": "no-store" });
  });
  return async (req, env) => {
    const response = await (role.active() ? app : idle).fetch(req, env);
    // This marker is for the host's docker exec probe only.
    if (
      response.status === 204 &&
      response.headers.get("x-kuutti-probe") === "live" &&
      role.ready()
    ) {
      response.headers.set("x-kuutti-election", "ready");
    }
    return response;
  };
}
