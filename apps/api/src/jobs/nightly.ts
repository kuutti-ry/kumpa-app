import pg from "pg";
import { msUntilFinnishHour } from "../lib/finnish-day.ts";
import type { Logger } from "../lib/logger.ts";

/**
 * The nightly jobs run inside the API process (rules/api.md): one timer to
 * the next 04:00 in Helsinki, set again for the next 04:00 after each run, so
 * the night summer time begins or ends waits 23 or 25 hours. Each job runs
 * alone and its rejection is logged, never thrown, so one rejected job does not
 * stop the others or the server. Tests call `runNightly` directly; the timer
 * is unref'd so a process with nothing else to do can exit.
 * A job that never settles still holds the sequence: its database and object
 * writes have no cancellation contract. Racing a timer would leave them
 * running beside dependent jobs, or beside tomorrow's retry. Bound the
 * underlying operation before adding a runner deadline.
 */
export type NightlyJob = { name: string; run: () => Promise<Record<string, number>> };

const NIGHTLY_HOUR = 4;
const NIGHTLY_LOCK_KEY = 725_121_156;

/** Milliseconds from `now` to the next 04:00 Europe/Helsinki. */
export function msUntilNightly(now: Date): number {
  return msUntilFinnishHour(now, NIGHTLY_HOUR);
}

export async function runNightly(
  jobs: NightlyJob[],
  logger: Logger,
  lock?: pg.Client,
): Promise<void> {
  for (const job of jobs) {
    try {
      const result = await job.run();
      logger.info({ job: job.name, ...result }, "nightly job done");
    } catch (err) {
      logger.error({ job: job.name, err }, "nightly job failed");
    }
    // A failover can drop the session while a job is working. Finish that
    // job, then check the same connection before starting any more work.
    await lock?.query("SELECT 1");
  }
}

// ADR-079 §6: two processes can wake at 04:00 during a handover. Never
// queue behind the other run. This excludes overlap, not a later rerun.
// The jobs need the pool themselves, so the lock has its own connection,
// held only for the batch. Closing it releases the session lock.
export async function runScheduledNightly(
  jobs: NightlyJob[],
  logger: Logger,
  databaseUrl: string,
): Promise<void> {
  const lock = new pg.Client({
    connectionString: databaseUrl,
    application_name: "kuutti-nightly",
    connectionTimeoutMillis: 5_000,
    query_timeout: 5_000,
  });
  // An idle client emits an error outside query(). The next query on
  // this client fails too, so no remaining job runs on a new session.
  lock.on("error", (err) => logger.warn({ err }, "nightly lock connection lost"));
  try {
    await lock.connect();
    const { rows } = await lock.query<{ held: boolean }>(
      "SELECT pg_try_advisory_lock($1) AS held",
      [NIGHTLY_LOCK_KEY],
    );
    if (!rows[0]?.held) {
      logger.info("nightly jobs already running");
      return;
    }
    await runNightly(jobs, logger, lock);
  } finally {
    await lock.end();
  }
}

export function scheduleNightly(
  jobs: NightlyJob[],
  logger: Logger,
  databaseUrl: string,
  now: () => Date = () => new Date(),
): () => void {
  let timer: NodeJS.Timeout | undefined;
  const arm = () => {
    timer = setTimeout(async () => {
      try {
        await runScheduledNightly(jobs, logger, databaseUrl);
      } catch (err) {
        logger.error({ job: "nightly-lock", err }, "nightly job failed");
      }
      arm();
    }, msUntilNightly(now()));
    timer.unref();
  };
  arm();
  logger.info({ jobs: jobs.map((j) => j.name), inMs: msUntilNightly(now()) }, "nightly jobs armed");
  return () => clearTimeout(timer);
}
