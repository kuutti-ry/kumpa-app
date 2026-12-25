// #741. From apps/api: node --import tsx scripts/failover-rehearsal.ts
// Only the test role on loopback. No AWS or phone is involved.
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as wait } from "node:timers/promises";
import { createPool, TEST_DATABASE_URL, withTemporaryDatabase } from "@kuutti/db";
import { WebSocket } from "ws";

const local = "127.0.0.1";
const children: ChildProcess[] = [];
const abort = new AbortController();
const { signal } = abort;
let phase = "checking the loopback database address";

async function until(done: () => boolean | Promise<boolean>) {
  const end = performance.now() + 45_000;
  while (!(await done())) {
    if (performance.now() > end) throw new Error("Timeout");
    await wait(100, undefined, { signal });
  }
}

async function start(url: string) {
  const socket = createServer().listen(0, local);
  await once(socket, "listening");
  const address = socket.address();
  await new Promise((done) => socket.close(done));
  assert(address && typeof address === "object");
  const { port } = address;
  const health = `http://${local}:${port}/health`;
  // The actual process listens on all interfaces in its container. Keep
  // this rehearsal private by binding its listener to loopback instead.
  const entry = `
    const { Server } = require("node:net");
    const listen = Server.prototype.listen;
    Server.prototype.listen = function(port, host, callback) {
      return listen.call(this, port, "127.0.0.1", callback);
    };
    void import("./src/index.ts");
  `;
  signal.throwIfAborted();
  const spawned = performance.now();
  const child = spawn(process.execPath, ["--import", "tsx", "--eval", entry], {
    cwd: resolve(import.meta.dirname, ".."),
    env: {
      PATH: process.env.PATH,
      NODE_ENV: "test",
      APP_ENV: "test",
      DATABASE_URL: url,
      PORT: String(port),
      API_MODE: "on",
      API_FAILOVER: "on",
      WS_AUTH_TIMEOUT_MS: "60000",
    },
    stdio: ["ignore", "pipe", "ignore"],
  });
  children.push(child);
  let jobs = 0;
  let listening = false;
  child.on("error", () => abort.abort());
  createInterface({ input: child.stdout }).on("line", (line) => {
    if (line.includes('"msg":"API listening"')) listening = true;
    if (line.includes('"msg":"nightly jobs armed"')) jobs++;
  });
  await until(() => {
    assert.equal(child.exitCode, null);
    return listening;
  });
  const check = (options: RequestInit = {}) =>
    fetch(health, { ...options, signal: AbortSignal.timeout(2_000), redirect: "error" });
  const liveness = () => check({ method: "HEAD", headers: { "x-kuutti-probe": "live" } });
  const live = await liveness();
  assert.equal(live.status, 204);
  assert.equal(live.headers.get("x-kuutti-probe"), "live");
  const liveMs = Math.round(performance.now() - spawned);
  const polling = async () => {
    const response = await liveness();
    return response.status === 204 && response.headers.get("x-kuutti-election") === "ready";
  };
  await until(polling);
  return {
    child,
    port,
    spawned,
    liveMs,
    polling,
    jobs: () => jobs,
    async status() {
      const response = await check();
      await response.body?.cancel();
      assert.equal(response.headers.has("x-kuutti-election"), false);
      return response.status;
    },
  };
}

type Host = Awaited<ReturnType<typeof start>>;

async function elected(host: Host) {
  await until(async () => (await host.status()) === 200);
  const served = performance.now();
  await until(() => host.jobs() > 0);
  assert.equal(host.jobs(), 1);
  return served;
}

async function rehearse(url: string) {
  const db = createPool({ connectionString: url, max: 1 });
  async function disrupt(host: Host) {
    const socket = new WebSocket(`ws://${local}:${host.port}/ws`, { handshakeTimeout: 2_000 });
    try {
      await once(socket, "open");
      const began = performance.now();
      const result = await db.query(
        `SELECT pg_terminate_backend(pid, 5000) AS gone
         FROM pg_locks JOIN pg_stat_activity USING (pid)
         WHERE datname = current_database() AND application_name = 'kuutti-api-election'
           AND locktype = 'advisory' AND granted`,
      );
      assert.deepEqual(result.rows, [{ gone: true }]);
      await until(() => host.child.exitCode !== null && socket.readyState === WebSocket.CLOSED);
      assert.equal(host.child.exitCode, 1);
      return began;
    } finally {
      socket.terminate();
    }
  }

  try {
    phase = "starting the first API with an empty database";
    const first = await start(url);
    const firstReady = await elected(first);
    console.log(
      `First spawn to live: ${first.liveMs} ms, to elected HTTP 200: ${Math.round(firstReady - first.spawned)} ms`,
    );

    // Cold mode starts the replacement after the old process has stopped.
    phase = "terminating the only API's election session";
    const coldStart = await disrupt(first);
    phase = "starting the replacement API";
    const next = await start(url);
    const coldReady = await elected(next);
    console.log(
      `Replacement spawn to live: ${next.liveMs} ms, to elected HTTP 200: ${Math.round(coldReady - next.spawned)} ms`,
    );
    console.log(`Cold session loss to HTTP 200: ${Math.round(coldReady - coldStart)} ms`);

    // Wait beyond the five-second freshness window. The standby must
    // keep polling while declining real traffic and leaving its timer off.
    phase = "checking the warm standby";
    const standby = await start(url);
    assert.equal(await standby.status(), 503);
    await wait(5_100, undefined, { signal });
    assert.equal(await standby.polling(), true);
    assert.equal(await standby.status(), 503);
    assert.equal(standby.jobs(), 0);
    assert.equal(await next.status(), 200);
    phase = "handing over to the warm standby";
    const warmStart = await disrupt(next);
    const warmReady = await elected(standby);
    console.log(`Warm session loss to HTTP 200: ${Math.round(warmReady - warmStart)} ms`);
  } finally {
    await Promise.all(
      children.map(async (child) => {
        if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
        const exit = once(child, "exit");
        child.kill("SIGTERM");
        const kill = setTimeout(() => child.kill("SIGKILL"), 12_000);
        try {
          await exit;
        } finally {
          clearTimeout(kill);
        }
      }),
    );
    await db.end();
  }
}

try {
  const db = new URL(TEST_DATABASE_URL);
  assert(["postgres:", "postgresql:"].includes(db.protocol));
  assert.equal(db.hostname, local);
  assert(!db.search && !db.hash);
  for (const name of ["SIGINT", "SIGTERM"] as const) process.on(name, () => abort.abort());
  phase = "creating the disposable database";
  await withTemporaryDatabase(rehearse);
  console.log("Passed cold and warm API replacement. Temporary database removed.");
} catch {
  // A driver error may contain a connection string. Never print it.
  console.error(
    `Local rehearsal failed during ${phase}. Use PostgreSQL on 127.0.0.1 with CREATEDB.`,
  );
  process.exitCode = 1;
}
