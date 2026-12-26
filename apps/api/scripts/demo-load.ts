/**
 * Staging only, inside its running API container (ADR-085).
 *   node dist/demo-load.js --env staging run --drivers 300
 *   node dist/demo-load.js --env staging cleanup
 * See docs/runbooks/capacity.md for the two terminals and rollback.
 */
import { createInterface } from "node:readline";
import { createPool, type Pool } from "@kuutti/db";
import { assertDemoTarget, describeTarget } from "@kuutti/db/demo";
import { loadConfig } from "../src/lib/config.ts";
import {
  checkLoadDatabase,
  cleanupLoad,
  LoadError,
  loadCommand,
  prepareLoad,
  readDigests,
} from "./demo/load.ts";

async function run(pool: Pool, drivers: number) {
  const input = createInterface({ input: process.stdin, terminal: false });
  const lines = input[Symbol.asyncIterator]();
  const close = () => input.close();
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  for (const signal of signals) process.on(signal, close);
  // A disconnected terminal that never sends EOF must not hold the lock
  // indefinitely while waiting for the first paste.
  const waiting = setTimeout(close, 5 * 60_000);
  let closed = false;
  input.on("close", () => {
    closed = true;
  });
  try {
    console.log(`Paste ${drivers} digest lines in order, then type start on its own line.`);
    const hashes = await readDigests(lines, drivers);
    clearTimeout(waiting);
    if (closed) throw new LoadError("Keep the control terminal open.");
    const result = await prepareLoad(pool, hashes);
    // Only the command whose setup committed may automatically remove it.
    const expiry = setTimeout(close, 15 * 60_000);
    try {
      if (!closed) {
        console.log(JSON.stringify(result));
        console.log("Check the counts. Type ready on the laptop, then cleanup here when finished.");
        // EOF, a signal, the timer or any further line releases the fixtures.
        await lines.next();
      }
    } finally {
      clearTimeout(expiry);
      console.log(JSON.stringify(await cleanupLoad(pool)));
    }
  } finally {
    clearTimeout(waiting);
    close();
    for (const signal of signals) process.off(signal, close);
  }
}

async function main() {
  const command = loadCommand(process.argv.slice(2), process.env);
  const config = await loadConfig();
  checkLoadDatabase(config.databaseUrl);
  const pool = createPool({
    connectionString: config.databaseUrl,
    max: 2,
    applicationName: "kuutti-demo-load",
  });
  // pg drops a broken idle worker. It can replace it while the separate
  // lock session still protects this run. Never log the connection error.
  pool.on("error", () => console.error("Lost an idle database connection."));
  try {
    assertDemoTarget(await describeTarget(pool), "staging");
    // Reserve one connection for the whole window. A recovery command cannot
    // delete a live run. On a hard kill PostgreSQL releases the session lock.
    const lock = await pool.connect();
    lock.on("error", () => {
      // Without the lock another run might own the namespace. Never let
      // our finally block issue a delete on its behalf.
      console.error("Lost the load lock. Verify recovery with --env staging cleanup.");
      process.exit(1);
    });
    try {
      const { rows } = await lock.query<{ held: boolean }>(
        "SELECT pg_try_advisory_lock(hashtext('kuutti-demo-load-686')) AS held",
      );
      if (!rows[0]?.held) throw new LoadError("Another load command is active.");
      if (command.action === "cleanup") console.log(JSON.stringify(await cleanupLoad(pool)));
      else await run(pool, command.drivers);
    } finally {
      lock.release(true);
    }
  } finally {
    await pool.end();
  }
}

try {
  await main();
} catch (error) {
  // A database error can contain a row, a hash or connection details.
  console.error(
    error instanceof LoadError
      ? error.message
      : "Load command failed. Check staging and verify cleanup via --env staging cleanup.",
  );
  process.exitCode = 1;
}
