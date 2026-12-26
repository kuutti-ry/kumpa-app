import { randomBytes } from "node:crypto";
import { type Queryable, transaction } from "@kuutti/db";
import {
  appendLoadPopulation,
  assertStagingProcess,
  DEMO_SEED,
  DEMO_SUBJECT_PREFIX,
  deleteIdentities,
  demoHetuHmac,
} from "@kuutti/db/demo";
import { CURRENT_CONSENT_VERSIONS } from "../../src/identity/index.ts";
import { subjectsOfPond } from "../../src/jobs/pool.ts";
import { matchingOpen } from "../../src/lib/matching-config.ts";
import { populationWithHomes } from "./homes.ts";
import { loadAccountIds } from "./load-accounts.ts";

/** Only fixed messages of this type may reach the terminal. */
export class LoadError extends Error {}

export function loadCommand(args: string[], env: NodeJS.ProcessEnv) {
  try {
    assertStagingProcess(env);
  } catch {
    throw new LoadError("Requires the staging container without database or SSM overrides.");
  }
  if (env.DB_PORT !== undefined || args[0] !== "--env" || args[1] !== "staging") {
    throw new LoadError("Requires --env staging and staging's own database port.");
  }
  if (args.length === 3 && args[2] === "cleanup") return { action: "cleanup" } as const;
  const drivers = Number(args[4]);
  if (
    args.length !== 5 ||
    args[2] !== "run" ||
    args[3] !== "--drivers" ||
    String(drivers) !== args[4] ||
    !validCount(drivers)
  ) {
    throw new LoadError("Expected run --drivers 50…400 or cleanup.");
  }
  return { action: "run", drivers } as const;
}

// A managed database alone cannot distinguish the two environments. Also
// pin the address from SSM to the instance in infra/modules/data and to the
// image's CA bundle. pg accepts connection options from the query string.
export function checkLoadDatabase(connectionString: string) {
  const url = new URL(connectionString);
  if (
    !/^kuutti-staging\.[a-z0-9]+\.eu-central-1\.rds\.amazonaws\.com$/.test(url.hostname) ||
    url.protocol !== "postgres:" ||
    url.port !== "5432" ||
    url.pathname !== "/kuutti" ||
    url.username !== "kuutti_app" ||
    url.searchParams.size !== 2 ||
    url.searchParams.get("sslmode") !== "verify-full" ||
    url.searchParams.get("sslrootcert") !== "/app/certs/rds-eu-central-1-bundle.pem"
  )
    throw new LoadError("Expected the staging RDS endpoint with verified TLS.");
}

const validCount = (n: number) => Number.isInteger(n) && n >= 50 && n <= 400;
const digest = /^[a-f0-9]{64}$/;

/** Ordered digests only. Never take a bearer, an account id or a subject. */
export async function readDigests(
  input: AsyncIterator<string>,
  drivers: number,
): Promise<string[]> {
  const hashes = new Set<string>();
  for (let i = 0; i < drivers; i++) {
    const line = await input.next();
    if (line.done || !digest.test(line.value) || hashes.has(line.value)) {
      throw new LoadError("Expected one distinct SHA-256 digest per driver.");
    }
    hashes.add(line.value);
  }
  const last = await input.next();
  if (last.done || last.value !== "start")
    throw new LoadError("Expected start after the last digest.");
  return [...hashes];
}

const labelPrefix = "demo-load-686-";

/** Recheck the proof even for recovery after a hard kill. A subject can
 * come from a bank, so neither its prefix nor its spelling proves anything. */
async function fixtureIdentities(tx: Queryable) {
  const { rows } = await tx.query<{
    id: string;
    broker_subject: string;
    hetu_hmac: string;
    authenticated_at: Date | null;
  }>(
    `SELECT id, broker_subject, hetu_hmac, authenticated_at FROM identity
     WHERE broker_subject LIKE $1 FOR UPDATE`,
    [`${DEMO_SUBJECT_PREFIX}${labelPrefix}%`],
  );
  return rows.flatMap((row) => {
    const label = row.broker_subject.slice(DEMO_SUBJECT_PREFIX.length);
    return /^demo-load-686-[0-9]{5}$/.test(label) &&
      row.authenticated_at === null &&
      row.hetu_hmac === demoHetuHmac(label)
      ? [row.id]
      : [];
  });
}

export async function cleanupLoad(db: Queryable) {
  return transaction(db, async (tx) => {
    const ids = await fixtureIdentities(tx);
    await deleteIdentities(tx, ids);
    return { removed: ids.length };
  });
}

/** The population and its sessions become visible together. The public API
 * knows nothing about load tests and authenticates each bearer as usual. */
export async function prepareLoad(db: Queryable, hashes: readonly string[]) {
  if (
    !validCount(hashes.length) ||
    !hashes.every((h) => digest.test(h)) ||
    new Set(hashes).size !== hashes.length
  )
    throw new LoadError("Invalid driver digests.");
  return transaction(db, async (tx) => {
    if ((await fixtureIdentities(tx)).length)
      throw new LoadError("Load fixtures remain. Check and clean up first.");
    if (!(await matchingOpen(tx))) throw new LoadError("Matching must already be open.");
    const ids = loadAccountIds(hashes);
    const people = populationWithHomes({ size: ids.length, seed: DEMO_SEED }).map((person, i) => ({
      ...person,
      label: `${labelPrefix}${String(i + 1).padStart(5, "0")}`,
      // Two approved rows for signing, no upload, no bytes to download.
      fillsTheBar: person.profile !== null,
    }));
    await appendLoadPopulation(tx, people, CURRENT_CONSENT_VERSIONS, ids);
    const pond = await subjectsOfPond(tx, new Date());
    const visible = new Set(pond.filter((s) => s.visible).map((s) => s.id));
    // The generator groups genders. The run's UUIDs give a mixed sample.
    const eligible = ids.filter((id) => visible.has(id)).sort();
    const drivers = eligible.slice(0, hashes.length);
    if (drivers.length !== hashes.length) throw new LoadError("Too few eligible drivers.");

    // Only IDs freshly inserted in this transaction can be selected. No
    // refresh credential exists for either of the independent random fields.
    // statement_timestamp() starts the clock after the population write.
    const unused = () => hashes.map(() => randomBytes(32).toString("hex"));
    const { rows } = await tx.query<{ expires_at: Date }>(
      `INSERT INTO session (account_id, platform, user_agent, access_hash, refresh_hash, family_hash,
                           created_at, last_used_at, access_expires_at, expires_at)
       SELECT id, 'ios', 'demo-load', access, refresh, family,
              statement_timestamp(), statement_timestamp(),
              statement_timestamp() + interval '15 minutes', statement_timestamp() + interval '15 minutes'
       FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[]) d(id, access, refresh, family)
       RETURNING expires_at`,
      [drivers, hashes, unused(), unused()],
    );
    return {
      added: ids.length,
      eligible: eligible.length,
      totalEligible: visible.size,
      drivers: rows.length,
      expiresAt: rows[0]?.expires_at,
    };
  });
}
