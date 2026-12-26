import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { DEMO_SUBJECT_PREFIX, demoHetuHmac } from "@kuutti/db/demo";
import { PhotoList, QueueResponse, SessionResponse } from "@kuutti/schema";
import { it } from "vitest";
import { createApp } from "../../src/app.ts";
import { hashToken } from "../../src/lib/auth-middleware.ts";
import { openMatchingHere, signedInAccount, withMatchingConfig } from "../../src/test/account.ts";
import {
  captureLogger,
  count,
  describe,
  expect,
  test,
  testConfig,
} from "../../src/test/harness.ts";
import { testMediaDeps } from "../../src/test/media.ts";
import {
  checkLoadDatabase,
  cleanupLoad,
  LoadError,
  loadCommand,
  prepareLoad,
  readDigests,
} from "./load.ts";
import { loadAccountIds } from "./load-accounts.ts";

const env = { APP_ENV: "staging" };
const args = ["--env", "staging", "run", "--drivers"];
const tokens = Array.from({ length: 300 }, (_, i) =>
  createHash("sha256").update(`test only: driver ${i}`).digest("base64url"),
);
const hashes = tokens.map(hashToken);
const from = async function* (lines: string[]) {
  yield* lines;
};

describe("the load command's two staging checks", () => {
  it("only accepts explicit staging and a bounded driver count or recovery", () => {
    for (const n of [50, 400]) {
      expect(loadCommand([...args, String(n)], env)).toEqual({ action: "run", drivers: n });
    }
    expect(loadCommand(["--env", "staging", "cleanup"], env)).toEqual({ action: "cleanup" });
    for (const bad of [
      [],
      ["--env", "production", "cleanup"],
      ["--env", "staging", "cleanup", "extra"],
      [...args, "300", "--account", "someone"],
      ["--env", "staging", "run", "--sessions", "50"],
      ...["49", "401", "50.5", "3e2", "", "NaN"].map((n) => [...args, n]),
    ]) {
      expect(() => loadCommand(bad, env)).toThrow(LoadError);
    }
    for (const bad of [
      {},
      { APP_ENV: "production" },
      { ...env, DATABASE_URL: "override" },
      { ...env, DB_PORT: "5432" },
      { ...env, SSM_PARAMETER_PREFIX: "/kuutti/prod/" },
    ]) {
      expect(() => loadCommand([...args, "50"], bad)).toThrow(LoadError);
    }
  });

  it("refuses a second host, another role or database, and unverified TLS", () => {
    const url =
      "postgres://kuutti_app@kuutti-staging.example.eu-central-1.rds.amazonaws.com:5432/kuutti?sslmode=verify-full&sslrootcert=%2Fapp%2Fcerts%2Frds-eu-central-1-bundle.pem";
    checkLoadDatabase(url);
    for (const bad of [
      url.replace("staging", "prod"),
      url.replace("postgres:", "http:"),
      url.replace("5432", "5433"),
      url.replace("/kuutti?", "/other?"),
      url.replace("kuutti_app", "other"),
      url.replace("verify-full", "require"),
      url.replace("bundle.pem", "other.pem"),
      `${url}&host=elsewhere`,
    ])
      expect(() => checkLoadDatabase(bad)).toThrow(LoadError);
  });

  it("the entry refuses production and supplied credentials before contacting SSM or printing arguments", async () => {
    for (const appEnv of ["production", "staging"]) {
      await expect(
        promisify(execFile)(
          process.execPath,
          ["--import", "tsx", "scripts/demo-load.ts", ...args, "300"],
          {
            cwd: resolve(import.meta.dirname, "../.."),
            env: { ...process.env, APP_ENV: appEnv, DATABASE_URL: "never-print-this" },
          },
        ),
      ).rejects.toMatchObject({
        code: 1,
        stdout: "",
        stderr: "Requires the staging container without database or SSM overrides.\n",
      });
    }
  }, 30_000);

  it("takes the exact number of distinct digests, in order, and a separate start line", async () => {
    const input = from([...hashes, "start", "cleanup"]);
    expect(await readDigests(input, 300)).toEqual(hashes);
    expect((await input.next()).value).toBe("cleanup");
    for (const bad of [
      hashes,
      [...hashes, "extra", "start"],
      hashes.slice(0, 40),
      [tokens[0] ?? "", ...hashes],
      [hashes[0] ?? "", ...hashes],
    ]) {
      await expect(readDigests(from(bad), 300)).rejects.toThrow(LoadError);
    }
  });
});

test("no population or sessions without enough distinct digests and an open pond", async ({
  ctx,
}) => {
  await withMatchingConfig(ctx.client, { matching_open: false });
  for (const bad of [hashes.slice(0, 49), [...hashes, "bad"], [...hashes, ...hashes.slice(0, 1)]]) {
    await expect(prepareLoad(ctx.client, bad)).rejects.toThrow(/digests/);
  }
  await expect(prepareLoad(ctx.client, hashes)).rejects.toThrow(/open/);
  expect(await cleanupLoad(ctx.client)).toEqual({ removed: 0 });
});

test("recovery requires the exact load label, its hash and no bank authentication", async ({
  ctx,
}) => {
  const identities = [
    ["demo-load-686-00001", demoHetuHmac("other"), null],
    ["demo-load-686-00002", demoHetuHmac("demo-load-686-00002"), new Date()],
    ["demo-load-686-other", demoHetuHmac("demo-load-686-other"), null],
    ["demo-0003", demoHetuHmac("demo-0003"), null],
    ["demo-load-686-00004", demoHetuHmac("demo-load-686-00004"), null],
  ] as const;
  for (const [label, hash, authenticated] of identities) {
    await ctx.client.query(
      "INSERT INTO identity (broker_subject,hetu_hmac,authenticated_at) VALUES ($1,$2,$3)",
      [DEMO_SUBJECT_PREFIX + label, hash, authenticated],
    );
  }
  expect(await cleanupLoad(ctx.client)).toEqual({ removed: 1 });
  expect(
    await count(ctx, "SELECT count(*) n FROM identity WHERE hetu_hmac = ANY($1)", [
      identities.slice(0, 4).map((r) => r[1]),
    ]),
  ).toBe(4);
});

test("the entire write rolls back if the live home rules leave too few eligible people", async ({
  ctx,
}) => {
  await withMatchingConfig(ctx.client, { matching_open: true, home_min_inhabitants: 10_000_000 });
  await expect(prepareLoad(ctx.client, hashes)).rejects.toThrow(/Too few eligible drivers/);
  expect(await cleanupLoad(ctx.client)).toEqual({ removed: 0 });
}, 120_000);

test("a collision in the final session insert leaves the original session and no fixtures", async ({
  ctx,
}) => {
  await openMatchingHere(ctx.client);
  const existing = await signedInAccount(ctx.client);
  const conflicting = [hashToken(existing.accessToken), ...hashes.slice(1)];
  await expect(prepareLoad(ctx.client, conflicting)).rejects.toMatchObject({ code: "23505" });
  expect(await cleanupLoad(ctx.client)).toEqual({ removed: 0 });
  expect((await ctx.app.request("/auth/session", { headers: existing.headers })).status).toBe(200);
}, 120_000);

test("a full run authenticates only new eligible drivers, decides a card and cleans up without replacing staging", async ({
  ctx,
}) => {
  const db = ctx.client;
  await openMatchingHere(db);
  const existing = await signedInAccount(db);
  const ids = loadAccountIds(hashes);
  const before = await count(ctx, "SELECT count(*) n FROM account");
  const result = await prepareLoad(db, hashes);
  expect(result).toMatchObject({ added: 5000, drivers: 300 });
  expect(result.eligible).toBeGreaterThan(3900);
  expect(result.eligible).toBeLessThan(5000);
  expect(result.totalEligible).toBeGreaterThanOrEqual(result.eligible);
  expect(new Set(ids).size).toBe(5000);
  expect(loadAccountIds([...hashes].reverse())[0]).not.toBe(ids[0]);
  expect(
    await count(
      ctx,
      `SELECT count(DISTINCT s.account_id) n FROM session s JOIN account a ON a.id=s.account_id
    JOIN identity i ON i.id=a.identity_id WHERE s.access_hash = ANY($1) AND a.id = ANY($2::uuid[])
    AND a.state='active' AND i.standing='ok' AND i.authenticated_at IS NULL
    AND s.expires_at=s.access_expires_at AND s.expires_at-s.created_at=interval '15 minutes'
    AND s.access_hash<>s.refresh_hash AND s.refresh_hash<>s.family_hash`,
      [hashes, ids],
    ),
  ).toBe(300);
  await expect(prepareLoad(db, hashes)).rejects.toThrow(/fixtures remain/);

  const { logger } = await captureLogger();
  const app = createApp({ config: testConfig(), logger, db, media: testMediaDeps().deps });
  const headers = { authorization: `Bearer ${tokens[0]}` };
  const get = (path: string) => app.request(path, { headers });
  const session = SessionResponse.parse(await (await get("/auth/session")).json());
  expect(ids).toContain(session.accountId);
  const { photos } = PhotoList.parse(await (await get("/photos")).json());
  expect(photos.map((p) => p.state)).toEqual(["approved", "approved"]);
  expect((await get(`/photos/${photos[0]?.id}/thumb`)).status).toBe(200);
  const queue = QueueResponse.parse(await (await get("/queue/today")).json());
  const entry = queue.entries?.[0];
  expect(ids).toContain(entry?.card.accountId);
  const liked = await app.request(`/queue/${queue.day}/entries/${entry?.position}/decision`, {
    method: "PUT",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ decision: "like" }),
  });
  expect(liked.status).toBe(200);
  // The session guard reads wall time independently of the routes' clock.
  // Expire one driver's row and keep the first live through cleanup.
  await db.query(
    "UPDATE session SET access_expires_at = statement_timestamp() - interval '1 minute' WHERE access_hash = $1",
    [hashes[1]],
  );
  const expired = { authorization: `Bearer ${tokens[1]}` };
  expect((await app.request("/auth/session", { headers: expired })).status).toBe(401);
  expect((await get("/auth/session")).status).toBe(200);
  expect(await cleanupLoad(db)).toEqual({ removed: 5000 });
  expect(await cleanupLoad(db)).toEqual({ removed: 0 });
  expect(await count(ctx, "SELECT count(*) n FROM account")).toBe(before);
  expect((await get("/auth/session")).status).toBe(401);
  expect((await app.request("/auth/session", { headers: existing.headers })).status).toBe(200);
}, 120_000);
