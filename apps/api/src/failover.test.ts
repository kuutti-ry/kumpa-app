import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { createPool, TEST_DATABASE_URL, withTemporaryDatabase } from "@kuutti/db";
import { expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { createSocketServer } from "./chat/index.ts";
import { activeFetch, startFailover } from "./failover.ts";
import { captureLogger, test } from "./test/harness.ts";

// Only the election clock is manual. Every lock, connection and heartbeat
// goes to Postgres. Advancing one contender never advances its peer.
async function contender(databaseUrl: string) {
  let time = 0;
  let next: (() => Promise<void>) | undefined;
  const { logger, lines } = await captureLogger();
  const activate = vi.fn();
  let resolveLoss: () => void = () => undefined;
  const loss = new Promise<void>((resolve) => {
    resolveLoss = resolve;
  });
  const lost = vi.fn(resolveLoss);
  const config = { API_FAILOVER: "on" as const, databaseUrl };
  const role = await startFailover({
    config,
    logger,
    activate,
    lost,
    now: () => time,
    schedule(ms, task) {
      expect(ms).toBe(2_000);
      next = task;
      return () => {
        next = undefined;
      };
    },
  });
  return {
    ...role,
    activate,
    lost,
    loss,
    lines,
    config,
    pending: () => !!next,
    pause(ms: number) {
      time += ms;
    },
    async tick(ms = 2_000) {
      time += ms;
      const task = next;
      next = undefined;
      if (!task) throw new Error("Missing heartbeat");
      await task();
    },
  };
}

it.each(["off", "standby"] as const)("%s never competes for the lock", async (API_FAILOVER) => {
  const { logger, lines } = await captureLogger();
  const activate = vi.fn();
  const lost = vi.fn();
  const role = await startFailover({
    config: { API_FAILOVER, databaseUrl: TEST_DATABASE_URL },
    logger,
    activate,
    lost,
  });
  expect(role.active()).toBe(API_FAILOVER === "off");
  expect(role.ready()).toBe(API_FAILOVER === "standby");
  expect(activate).toHaveBeenCalledTimes(API_FAILOVER === "off" ? 1 : 0);
  expect(lines()).toEqual([]);
  const competitor = await contender(TEST_DATABASE_URL);
  try {
    await competitor.tick(5_000);
    expect(competitor.active()).toBe(true);
  } finally {
    await competitor.stop();
  }
  await role.stop();
  expect(role.active()).toBe(false);
  expect(lost).not.toHaveBeenCalled();
});

it("a healthy passive host reports fresh polls but waits for the leader to lose its session", async () => {
  await withTemporaryDatabase(async (url) => {
    const first = await contender(url);
    const second = await contender(url);
    const db = createPool({ connectionString: url, max: 1 });
    try {
      expect(first.active()).toBe(false);
      for (let n = 0; n < 4; n++) {
        await first.tick();
        await second.tick();
        expect(first.active()).toBe(n >= 2);
        expect(first.ready()).toBe(true);
        expect(second.ready()).toBe(true);
        expect(second.active()).toBe(false);
      }
      expect(first.activate).toHaveBeenCalledTimes(1);
      expect(second.activate).not.toHaveBeenCalled();
      second.pause(5_000);
      expect(second.ready()).toBe(false);
      await second.tick(0);
      expect(second.ready()).toBe(true);
      expect(second.active()).toBe(false);
      const cut = await db.query(
        `SELECT pg_terminate_backend(pid, 5000) AS gone FROM pg_locks
         WHERE database = (SELECT oid FROM pg_database WHERE datname = current_database())
           AND locktype = 'advisory' AND granted`,
      );
      expect(cut.rows).toEqual([{ gone: true }]);
      await first.loss;
      expect(first.active()).toBe(false);
      expect(first.ready()).toBe(false);
      expect(first.pending()).toBe(false);
      expect(first.lost).toHaveBeenCalledTimes(1);
      expect(first.lines().filter((l) => l.level === 50)).toMatchObject([
        { msg: "API leader lost" },
      ]);
      await second.tick();
      await second.tick(4_999);
      expect(second.active()).toBe(false);
      expect(second.ready()).toBe(true);
      await second.tick(1);
      expect(second.ready()).toBe(true);
      expect(second.active()).toBe(true);
      expect(second.activate).toHaveBeenCalledTimes(1);
    } finally {
      await first.stop();
      await second.stop();
      await db.end();
    }
  });
});

it.each(["request", "timer"] as const)(
  "a late %s cannot revive an expired leader",
  async (event) => {
    const role = await contender(TEST_DATABASE_URL);
    try {
      await role.tick(5_000);
      expect(role.active()).toBe(true);
      role.pause(4_999);
      expect(role.active()).toBe(true);
      if (event === "request") role.pause(1);
      else await role.tick(1);
      expect(role.active()).toBe(false);
      expect(role.lost).toHaveBeenCalledTimes(1);
      expect(role.pending()).toBe(false);
    } finally {
      await role.stop();
    }
  },
);

it("a failed connection stays unavailable and retries without logging the password", async () => {
  const role = await contender("postgres://unused:never-log-me@127.0.0.1:1/absent");
  try {
    expect(role.active()).toBe(false);
    expect(role.ready()).toBe(false);
    expect(role.lines()).toMatchObject([{ msg: "API election will retry" }]);
    expect(JSON.stringify(role.lines())).not.toContain("never-log-me");
    role.config.databaseUrl = TEST_DATABASE_URL;
    await role.tick();
    expect(role.active()).toBe(false);
    expect(role.ready()).toBe(true);
    await role.tick(5_000);
    expect(role.active()).toBe(true);
    expect(role.lost).not.toHaveBeenCalled();
  } finally {
    await role.stop();
  }
  expect(role.pending()).toBe(false);
});

it("graceful shutdown cancels the real timer and releases the monitoring connection", async () => {
  const { logger } = await captureLogger();
  const activate = vi.fn();
  const lost = vi.fn();
  const role = await startFailover({
    config: { API_FAILOVER: "standby", databaseUrl: TEST_DATABASE_URL },
    logger,
    activate,
    lost,
  });
  await role.stop();
  expect(role.active()).toBe(false);
  expect(activate).not.toHaveBeenCalled();
  expect(lost).not.toHaveBeenCalled();
  const next = await contender(TEST_DATABASE_URL);
  try {
    await next.tick(5_000);
    expect(next.active()).toBe(true);
  } finally {
    await next.stop();
  }
});

test("only the loopback liveness probe reaches a standby, including on a real WebSocket upgrade", async ({
  ctx,
}) => {
  let active = false;
  let ready = false;
  const dispatch = activeFetch(ctx.app, {
    active: () => active,
    ready: () => ready,
  });
  const server = serve({
    fetch: dispatch,
    websocket: { server: createSocketServer() },
    hostname: "127.0.0.1",
    port: 0,
  });
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  const probe = { method: "HEAD", headers: { "x-kuutti-probe": "live" } };
  try {
    const liveOnly = await fetch(`${base}/health`, probe);
    expect(liveOnly.status).toBe(204);
    expect(liveOnly.headers.has("x-kuutti-election")).toBe(false);
    ready = true;
    expect((await fetch(`${base}/health`, probe)).headers.get("x-kuutti-election")).toBe("ready");
    for (const response of [
      await fetch(`${base}/health`),
      await fetch(`${base}/health`, { method: "HEAD" }),
      await fetch(`${base}/queue/today`, probe),
      await fetch(`${base}/auth/start`),
      await fetch(`${base}/auth/exchange`, { method: "POST" }),
      await dispatch(
        new Request(`${base}/health`, {
          method: "HEAD",
          headers: { ...probe.headers, "x-forwarded-for": "127.0.0.1" },
        }),
        { incoming: { socket: { remoteAddress: "10.0.0.1" } } },
      ),
    ]) {
      expect(response.status).toBe(503);
      expect(response.headers.has("x-kuutti-election")).toBe(false);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.text()).toBe("");
    }
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await expect(once(ws, "open")).rejects.toThrow("Unexpected server response: 503");
    active = true;
    expect((await fetch(`${base}/health`, probe)).headers.get("x-kuutti-election")).toBe("ready");
    const publicHealth = await fetch(`${base}/health`);
    expect(publicHealth.status).toBe(200);
    expect(publicHealth.headers.has("x-kuutti-election")).toBe(false);
    expect((await fetch(`${base}/queue/today`)).status).toBe(401);
    const live = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await once(live, "open");
    live.terminate();
  } finally {
    await new Promise((done) => server.close(done));
  }
});
