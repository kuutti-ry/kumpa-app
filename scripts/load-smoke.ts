/**
 * load:smoke: an environment driven the way five thousand people would drive it in a bad hour
 * (#200), by hand once per milestone. The procedure, the sessions file, what to watch on the
 * server meanwhile and the table its numbers go to are docs/runbooks/capacity.md.
 *
 *   pnpm load:smoke -- --target http://localhost:3000                      the public routes alone
 *   pnpm load:smoke -- --target <api> --sessions <file> --rates 0.5,1,2 [--stage 60]
 *                      [--sockets 28] [--concurrency 16] [--stop-p95 1000] [--confirm-staging]
 *   pnpm load:smoke -- --target <local API> --sessions <file of synthetic people> --decide --rates 1,2,4
 *   node scripts/load-smoke.ts --target https://api.staging.kumpa.fi --confirm-staging \
 *                      --decide --staging-drivers 300 --rates 0.5,1,2,3,4,6
 *   node scripts/load-smoke.ts --self-test     the command line, the refusals and the sums, and
 *                                              runs against a stand-in on this computer
 *
 * A visit is an assumption about a bad hour (capacity.md): a person opening the app (the onboarding
 * status, then the home's gate), reading the queue once (ADR-062: a read that finds nothing left
 * walks the pool, the new cost) and looking at their profile (the profile and the photo list); on
 * one visit in N they also open the photos screen, which reads the list again and asks a signed
 * URL for each thumbnail (ADR-008), N spread so an account's URLs last the run. The public part
 * goes out at the visit's start: every second visit asks for the pond counter (cacheable for an
 * hour), and every fourth sends the sign-in's last step, the exchange, with a code nobody holds:
 * its shape without the bank. Without sessions a visit is that public part alone. A stage offers
 * visits at a fixed rate, an open model: a visit that finds every request slot busy is counted as
 * dropped, never queued, so slow answers show instead of slowing the offer. A timed-out request
 * counts in the percentiles at the timeout. The run stops after the first stage that bends (its p95
 * over --stop-p95, more than 1 % errors or dropped visits), or that held back more than 1 % of its
 * visits' parts for a resting budget: that stage sent less than its rate, and is no measurement.
 *
 * With --decide (#686) a read of the queue goes on through the cards it served, one after another:
 * a like for the first while the day's likes last, a pass for the rest. Every card decided, that
 * account's next read finds none left and walks the pool, so each read of the stage is a walk,
 * which a run that decides nothing makes once a day. A decision writes the person's day, so only
 * synthetic people decide. Locally the sessions file must say "# synthetic population". On
 * staging only --staging-drivers can decide. Each driver gets a fresh access token held in
 * memory. Only the hashes go to stdout for the separate staging job. The operator confirms
 * readiness on stdin before the first request. No refresh or sessions file in this mode.
 * A staging driver may like only this run's accounts and passes all other cards.
 *
 * With --sockets, that many of the chat's sockets (GET /ws, #349) open round the accounts before
 * the first stage and are held, idle, through the run: each signs in with its first frame, sends
 * its one resume naming no conversation, and answers every ping. Each frame the server sends is
 * read against the contract and counted when outside it, never printed. A socket that does not
 * open, or that the server closes, stops the run.
 *
 * For the other runs, sessions come from the product's own sign-in: a file of refresh
 * tokens, one a line, under a `# target <origin>` line naming the API they belong to, made by
 * signing test persons in by hand (capacity.md). Each is rotated once at the start and written back
 * at once, so the file serves the next milestone too; one the API refuses is commented out, not
 * deleted. An access token lives fifteen minutes, so a run lasts ten at most.
 *
 * What keeps it safe:
 * - The target is this computer or staging. Production by name, any other host (a name under
 *   staging's included), APP_ENV=production and an APP_ENV that disagrees with the target are
 *   refused. Before any load the server is asked: /health must be ours and ready, and
 *   /openapi.json must be served, which production never does (app.ts); it is counted in the
 *   address's window, so a spent window refuses it with 429 and its wait.
 * - Staging needs --confirm-staging: it is the demo, where the team tries the app while the run
 *   spends the API's time (its address limit counts each viewer since ADR-066).
 * - The sessions file is refused inside any git work tree, readable by others, with a token twice,
 *   or naming another API than the target: an unknown token and a revoked one get the same 401.
 *   --decide refuses all files on staging and any unmarked file locally.
 * - Hard caps no flag passes: 50 visits a second, 8 stages, 10 minutes, 64 requests in flight,
 *   50 sessions, or 400 of synthetic people, 60 thumbnail URLs per account (a tenth of the day's
 *   budget), 10 s a request, 200 sockets and 4 an account (the API holds 5 and closes the oldest
 *   for a sixth, which must never be a persona's own phone).
 * - The alarms on a reader (ADR-041): the plan takes at most 40 % of each per account. Thirty
 *   reads of the queue a minute (auto_shadow_ban_queue_reads): a rate past that reads the queue on
 *   one visit in Q, spread as the photos screen is. Three hundred different people's cards in ten
 *   minutes (auto_shadow_ban_cards_served), which only a run that decides nears: a page of ten
 *   every fifty seconds an account at most, so a walk a second takes fifty accounts. A run never
 *   shadow-bans the people it acts as. Nor does it send a like the day's budget would refuse: a
 *   page's one like goes out only while its read says likes are left, and one account decides
 *   one page at a time.
 * - ADR-026's budgets: never a sign-in start (the doors). The plan takes at most 40 % of the
 *   address's window and of each person's (from the RateLimit-Limit the API reports), a socket's
 *   upgrade counted on the address, which never gives it back (no guard admits it), and refuses
 *   a file whose sessions' opening refreshes alone would take more of the address's; as it goes,
 *   an answer with under half its window left rests that budget for a window. The first 429 of any
 *   kind or 401 of a session stops the run. At the third server error or unanswered request the
 *   run stops sending; the requests already in flight, up to --concurrency, still finish, so the
 *   5xx alarm (five in five minutes) may mail at the bend.
 * - Nothing personal out: routes by template, error codes from the envelope or the error frame,
 *   sessions, accounts and sockets by count; never a token, an id, a URL the API handed out, a
 *   body or a frame.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { type Duplex, Readable } from "node:stream";
import { loadAccountIds } from "../apps/api/scripts/demo/load-accounts.ts";
// By path: the root is no workspace of @kuutti/schema. The contracts are the API's (ADR-003).
import { ClientFrame, ServerFrame } from "../packages/schema/src/chat-frames.ts";
import { ErrorResponse } from "../packages/schema/src/errors.ts";
import { HealthResponse } from "../packages/schema/src/health.ts";
import {
  AuthExchangeRequest,
  AuthRefreshRequest,
  SessionResponse,
  SessionTokens,
} from "../packages/schema/src/identity.ts";
import {
  QUEUE_PAGE,
  QueueDecisionAnswer,
  QueueDecisionUpdate,
  QueueEntry,
  QueueResponse,
} from "../packages/schema/src/matching.ts";
import { PhotoList } from "../packages/schema/src/media.ts";

const ROOT = resolve(import.meta.dirname, "..");
const STAGING = "https://api.staging.kumpa.fi";
/** Production's API, by the app's name and by the one before it (ADR-072). */
const PRODUCTION = new Set(["api.kumpa.fi", "api.kuutti.app"]);
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Hard caps: a flag may ask for less, never for more. */
const CAP = {
  // Visits a second, some 270 requests a second. 20 until 10/11/2026, when staging held 20
  // without bending (#200), so the ceiling was not named.
  rate: 50,
  stages: 8,
  // An access token lives fifteen minutes and is refreshed once, at the start.
  runSeconds: 600,
  sessions: 50,
  // Of synthetic people (--decide): fifty accounts for each walk a second (CARDS_ALARM), so eight
  // walks a second, past the bad hour's 5.6 visits a second with a page on every visit.
  synthetic: 400,
} as const;
const NUMBERS = {
  "--staging-drivers": { min: 50, max: CAP.synthetic, fallback: 0 },
  "--stage": { min: 10, max: 300, fallback: 60 },
  "--concurrency": { min: 1, max: 64, fallback: 16 },
  "--stop-p95": { min: 50, max: 10_000, fallback: 1000 },
  // Four for each of the file's fifty sessions at most; none unless asked.
  "--sockets": { min: 1, max: 200, fallback: 0 },
} as const;
const DEFAULT_RATES = [0.5];
const REQUEST_TIMEOUT_MS = 10_000;
/**
 * The share of a window the API counts, the address's or a person's, that the plan may take. Under
 * REST_SHARE, so a stage planned to the full ceiling does not trip its own rest: the gap is for the
 * sessions' opening requests and a persona's own phone.
 */
const PLAN_SHARE = 0.4;
/** An answer with less than this share of its window left rests that budget for a window. */
const REST_SHARE = 0.5;
/** A window of the API's limiters (ADR-026 §5): a budget seen under its share rests this long. */
const WINDOW_MS = 60_000;
/** Thumbnail URLs per account in one run: a tenth of the day's 600 (photo_fetches_per_day, ADR-008 §1). */
const URLS_PER_ACCOUNT = 60;
/** Reads of the queue a minute at which an account is shadow-banned: matching_config auto_shadow_ban_queue_reads (ADR-041 §3). */
const QUEUE_READS_ALARM = 30;
/**
 * Different people's cards served to one account, and the seconds they are counted over, at which
 * it is shadow-banned: matching_config auto_shadow_ban_cards_served and its minutes (ADR-062 §9).
 */
const CARDS_ALARM = { cards: 300, seconds: 600 } as const;
/**
 * The 5xx alarm fires at five in five minutes (infra/modules/observability); the run stops sending
 * at three, and what is in flight then still finishes.
 */
const SERVER_ERRORS_MAX = 3;
/** The share of errors, dropped visits or held-back parts past which a stage is not one that held. */
const BEND_SHARE = 0.01;
// A launch evening's share of first sign-ins: an assumption, and the visit's cheapest request.
const EXCHANGE_EVERY = 4;
/** The signed-in requests of every visit, the queue's read aside: onboarding, gate, counter, profile, photo list. */
const SIGNED_IN_PER_VISIT = 5;
/**
 * The chat's sockets an account may hold in a run: one under the API's WS_SOCKETS_PER_ACCOUNT (5),
 * which closes an account's oldest for a sixth, so a persona's own phone is never the one closed.
 */
const SOCKETS_PER_ACCOUNT = 4;
const ERROR_CODE = /^[a-z0-9_]{1,64}$/;
const TARGET_LINE = /^# target (\S+)$/;
/**
 * The line of a file whose sessions are all synthetic people's (docs/runbooks/capacity.md): the
 * word of whoever made the file, and what --decide asks for.
 */
const SYNTHETIC_LINE = "# synthetic population";
// The self-test's stand-in's, up here: the self-test runs before the constants further down exist.
/** RFC 6455 §1.3: the key's answer is the SHA-1 of the key and this. */
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
/** What the stand-in's frames outside the contract carry: never printed. */
const STRAY = "stray-6f1d0c";

type Kind = "local" | "staging";
type Options = {
  target: URL;
  kind: Kind;
  sessions?: string;
  stagingDrivers?: number;
  rates: number[];
  stageSeconds: number;
  concurrency: number;
  stopP95: number;
  /** The chat's sockets held through the run; 0 for none. */
  sockets: number;
  /** Each read of the queue goes on through its cards (#686); synthetic people only. */
  decide: boolean;
};
type Io = { log: (line: string) => void; hash: (line: string) => void; input: Readable };

type Route = {
  name: string;
  method: "GET" | "POST" | "PUT";
  signedIn: boolean;
  expect: number;
  code?: string;
};
const ROUTES = {
  exchange: {
    name: "POST /auth/exchange",
    method: "POST",
    signedIn: false,
    expect: 401,
    code: "auth_code_used",
  },
  counter: { name: "GET /ponds/counter", method: "GET", signedIn: true, expect: 200 },
  onboarding: { name: "GET /onboarding", method: "GET", signedIn: true, expect: 200 },
  gate: { name: "GET /gate", method: "GET", signedIn: true, expect: 200 },
  queue: { name: "GET /queue/today", method: "GET", signedIn: true, expect: 200 },
  decision: {
    name: "PUT /queue/{day}/entries/{position}/decision",
    method: "PUT",
    signedIn: true,
    expect: 200,
  },
  profile: { name: "GET /profile", method: "GET", signedIn: true, expect: 200 },
  photos: { name: "GET /photos", method: "GET", signedIn: true, expect: 200 },
  thumb: { name: "GET /photos/{id}/thumb", method: "GET", signedIn: true, expect: 200 },
} satisfies Record<string, Route>;

type Outcome = "ok" | "unexpected" | "server" | "timeout" | "limited" | "signed-out";
type Sample = { route: string; ms: number | null; outcome: Outcome; label: string };
type Account = {
  access: string[];
  visits: number;
  urlsLeft: number;
  restUntil: number;
  /** A page of this account's is being decided: a read that would overlap it is skipped. */
  deciding: boolean;
  /** A like of this account's was refused: it passes from then on. */
  passing: boolean;
};
/**
 * What a stage decided (--decide): the reads that answered with a queue, those of them with no
 * card (the queue at its end), the cards decided, the likes among them, the reads skipped and
 * any likes withheld from people outside a staging run.
 */
type Decided = {
  pages: number;
  ended: number;
  cards: number;
  likes: number;
  skipped: number;
  prevented?: number;
};
/** Why the run stopped sending: a guard (2, no measurement) or the server's errors (0, a bend). */
type Stop = { why: string; status: 2 } | { status: 0 };
/** The chat's sockets of a run: how many were asked, how many are open, and their stray frames. */
type Sockets = {
  asked: number;
  open: number;
  /** Frames the server sent outside the contract: counted, never printed. */
  outside: number;
  all: WebSocket[];
  /** Set once the run closes them itself: a close from then on is the run's, not the server's. */
  closing: boolean;
};
type Run = {
  base: URL;
  accounts: Account[];
  /** Only the fixture accounts for this particular run may act or receive a like on staging. */
  stagingAccounts?: ReadonlySet<string>;
  sockets: Sockets;
  thumbEvery: number;
  queueEvery: number;
  decide: boolean;
  decided: Decided;
  slots: ReturnType<typeof slots>;
  anonymousRestUntil: number;
  samples: Sample[];
  parts: number;
  held: number;
  serverErrors: number;
  stop: Stop | null;
  visits: number;
};
type Summary = {
  requests: number;
  errors: number;
  timeouts: number;
  urls: number;
  rps: number;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  max: number | null;
  /** The p95 of the queue's read alone: with --decide, the walk's. */
  queueP95: number | null;
  byRoute: string[];
  problems: string[];
};
type StageResult = Summary & {
  rate: number;
  planned: number;
  started: number;
  dropped: number;
  /** A visit's parts: each public request, and its signed-in run of requests. */
  parts: number;
  held: number;
  decided: Decided;
  /** Pages read a second: with --decide, the walks. */
  pagesPerSecond: number;
};

if (process.argv.includes("--self-test")) await selfTest();
let options: Options;
try {
  options = parseArgs(process.argv.slice(2), process.env);
} catch (error) {
  console.error(`load-smoke: ${(error as Error).message}`);
  process.exit(1);
}
// In the staging handoff stdout contains only the lines the operator copies to the job.
process.exitCode = await execute(options, {
  log: options.stagingDrivers ? console.error : console.log,
  hash: console.log,
  input: process.stdin,
});

/**
 * The command line, every refusal it can make without asking anybody (the house rule of #235: a
 * flag without a usable value, given twice or unknown is refused, never read as absent). Nothing
 * a refusal prints is a value it was handed but the host and the numbers.
 */
function parseArgs(argv: string[], env: Record<string, string | undefined>): Options {
  const args = argv.filter((arg) => arg !== "--");
  const values = new Map<string, string>();
  let confirmed = false;
  let decide = false;
  for (let at = 0; at < args.length; at++) {
    const arg = args[at] ?? "";
    const equals = arg.startsWith("--") ? arg.indexOf("=") : -1;
    const flag = equals < 0 ? arg : arg.slice(0, equals);
    const inline = equals < 0 ? undefined : arg.slice(equals + 1);
    if (flag === "--self-test") throw new Error("--self-test takes no value");
    if (flag === "--confirm-staging") {
      if (inline !== undefined) throw new Error("--confirm-staging takes no value");
      if (confirmed) throw new Error("--confirm-staging is given twice");
      confirmed = true;
      continue;
    }
    if (flag === "--decide") {
      if (inline !== undefined) throw new Error("--decide takes no value");
      if (decide) throw new Error("--decide is given twice");
      decide = true;
      continue;
    }
    if (flag !== "--target" && flag !== "--sessions" && flag !== "--rates" && !(flag in NUMBERS)) {
      if (!flag.startsWith("-")) {
        throw new Error(
          "unexpected argument: every option is named (--target, --sessions, --staging-drivers, --rates, --stage, --sockets, --concurrency, --stop-p95, --decide, --confirm-staging)",
        );
      }
      throw new Error(`unknown option ${flag}`);
    }
    let value = inline;
    if (value === undefined) {
      at += 1;
      value = args[at];
    }
    if (value === undefined || value.trim() === "" || value.startsWith("-")) {
      throw new Error(`${flag} takes a value`);
    }
    if (values.has(flag)) throw new Error(`${flag} is given twice`);
    values.set(flag, value.trim());
  }

  if (env.APP_ENV === "production") {
    throw new Error("APP_ENV is production: the load smoke never runs there");
  }
  const raw = values.get("--target");
  if (raw === undefined) {
    throw new Error(
      `--target is required: http://localhost:3000, or ${STAGING} with --confirm-staging`,
    );
  }
  const { target, kind } = targetOf(raw);
  if (env.APP_ENV) {
    const agrees =
      kind === "staging"
        ? env.APP_ENV === "staging"
        : env.APP_ENV === "development" || env.APP_ENV === "test";
    if (!agrees) {
      throw new Error(
        `APP_ENV says ${env.APP_ENV}, and the target is ${kind === "staging" ? "staging" : "this computer"}`,
      );
    }
  }
  if (kind === "staging" && !confirmed) {
    throw new Error(
      "staging is the demo, and its address limit is the team's phones' too: add --confirm-staging once the run is announced (docs/runbooks/capacity.md)",
    );
  }
  if (kind === "local" && confirmed) {
    throw new Error("--confirm-staging is for staging; the target is this computer");
  }

  const parts = values.get("--rates")?.split(",") ?? DEFAULT_RATES.map(String);
  if (parts.length > CAP.stages) {
    throw new Error(`--rates names ${parts.length} stages; at most ${CAP.stages}`);
  }
  const rates = parts.map((part) => {
    const rate = Number(part.trim());
    if (part.trim() === "" || !Number.isFinite(rate) || rate <= 0 || rate > CAP.rate) {
      throw new Error(
        `--rates wants visits a second, each above 0 and at most ${CAP.rate}, not ${part.trim() || "nothing"}`,
      );
    }
    return rate;
  });
  const whole = (flag: keyof typeof NUMBERS): number => {
    const { min, max, fallback } = NUMBERS[flag];
    const given = values.get(flag);
    if (given === undefined) return fallback;
    const number = Number(given);
    if (!Number.isInteger(number) || number < min || number > max) {
      throw new Error(`${flag} wants a whole number from ${min} to ${max}, not ${given}`);
    }
    return number;
  };
  const stageSeconds = whole("--stage");
  if (rates.length * stageSeconds > CAP.runSeconds) {
    throw new Error(
      `the run would last ${rates.length * stageSeconds} s; at most ${CAP.runSeconds} (an access token lives fifteen minutes and is refreshed once, at the start)`,
    );
  }
  const sockets = whole("--sockets");
  const stagingDrivers = whole("--staging-drivers");
  if (stagingDrivers) {
    if (kind !== "staging" || !decide) {
      throw new Error("--staging-drivers requires staging, --confirm-staging and --decide");
    }
    if (values.has("--sessions")) {
      throw new Error("--staging-drivers cannot be combined with --sessions");
    }
    if (queueInterval(Math.max(...rates), stagingDrivers, true) !== 1) {
      throw new Error(
        "--staging-drivers needs 50 accounts per visit a second at the highest rate to read a page every visit",
      );
    }
  } else if (kind === "staging" && decide) {
    throw new Error("on staging --decide requires --staging-drivers");
  }
  if (sockets > 0 && !values.has("--sessions") && !stagingDrivers) {
    throw new Error("--sockets needs --sessions: a socket signs in with a session's access token");
  }
  if (decide && !values.has("--sessions") && !stagingDrivers) {
    throw new Error("--decide needs --sessions: a card is decided by the person it was served to");
  }
  return {
    target,
    kind,
    sessions: values.get("--sessions"),
    stagingDrivers,
    rates,
    stageSeconds,
    concurrency: whole("--concurrency"),
    stopP95: whole("--stop-p95"),
    sockets,
    decide,
  };
}

/** This computer or staging, by the address alone; production and every other host by name. */
function targetOf(raw: string): { target: URL; kind: Kind } {
  if (!URL.canParse(raw)) throw new Error("--target is no address");
  const target = new URL(raw);
  if (target.username || target.password) {
    throw new Error("--target carries credentials; the load smoke takes none in an address");
  }
  if (target.pathname !== "/" || target.search || target.hash) {
    throw new Error("--target is the API's origin alone, with no path");
  }
  if (PRODUCTION.has(target.hostname)) {
    throw new Error(`${target.hostname} is production: the load smoke never runs there`);
  }
  if (LOOPBACK.has(target.hostname) && /^https?:$/.test(target.protocol)) {
    return { target, kind: "local" };
  }
  if (target.origin === STAGING) return { target, kind: "staging" };
  throw new Error(
    `${target.host} is neither this computer nor staging (${STAGING}): the load smoke drives nothing else`,
  );
}

/** The p-th percentile by nearest rank: the smallest value with at least p % of them at or below it. */
function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  // Less a hair before rounding up: 0.999 * 1000 is 999.0000000000001 in binary, which would
  // take the 1000th value for the 999th.
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length - 1e-9));
  return sorted[rank - 1] ?? null;
}

/** How often a visit may read the queue under the alarms at the highest requested rate. */
function queueInterval(top: number, accounts: number, decide: boolean): number {
  const each = accounts === 0 ? 0 : top / accounts;
  const byReads = (each * 60) / (PLAN_SHARE * QUEUE_READS_ALARM);
  const byCards = decide
    ? (each * CARDS_ALARM.seconds * QUEUE_PAGE) / (PLAN_SHARE * CARDS_ALARM.cards)
    : 0;
  // Less a hair before rounding up, as percentile does: three accounts at 2.1 visits a second
  // are one visit in exactly 35, which binary arithmetic puts at 35.00000000000001.
  return Math.max(1, Math.ceil(Math.max(byReads, byCards) - 1e-9));
}

/**
 * What the budgets allow (ADR-026 §1, §2, §5), the plan taking PLAN_SHARE of each window: the
 * address's counts the public requests and holds a signed-in one until it is answered, so the
 * requests in flight count against it too; each account's counts its signed-in requests, the
 * visits going round its accounts. The photos screen comes on one visit in thumbEvery, spread so
 * an account's URLs last the whole run: ADR-008's budget, not the app, sets how often. The queue is
 * read on every visit until the top rate would take an account past PLAN_SHARE of its alarm, and
 * on one visit in queueEvery then: the alarm sets that too, or a run would ban its own test
 * persons. A run that decides is served a new page of QUEUE_PAGE people by every read, so the
 * alarm on cards served binds it long before the one on reads does, and each read is followed by
 * a decision a card. A socket's upgrade counts on the address and is never given back (the socket signs in
 * by its first frame, so no guard admits it); they go out before the first stage and fall in one
 * window or two, and the plan counts them in every one, on the safe side.
 */
function planOf(
  options: Pick<Options, "rates" | "stageSeconds" | "concurrency" | "sockets"> & {
    decide?: boolean;
  },
  budgets: { addressLimit: number; personLimit: number; accounts: number; photosMax: number },
): { thumbEvery: number; queueEvery: number; ceiling: number; neededLimit: number } {
  const { accounts, photosMax } = budgets;
  const visits = options.rates.reduce((sum, rate) => sum + rate * options.stageSeconds, 0);
  const top = Math.max(...options.rates);
  const thumbEvery =
    accounts === 0 || photosMax === 0
      ? 1
      : Math.max(1, Math.ceil(((visits / accounts) * photosMax) / URLS_PER_ACCOUNT));
  const queueEvery = queueInterval(top, accounts, options.decide ?? false);
  const publicPerVisit = 1 / EXCHANGE_EVERY;
  // The queue's read, with a decision a card where the run decides; then the photos screen, which
  // reads the list again and asks a URL a photo.
  const personPerVisit =
    SIGNED_IN_PER_VISIT +
    (1 + (options.decide ? QUEUE_PAGE : 0)) / queueEvery +
    (1 + photosMax) / thumbEvery;
  // What the address's window holds besides the public requests: the signed-in requests in
  // flight, and the sockets' upgrades.
  const held = (accounts > 0 ? options.concurrency : 0) + options.sockets;
  const byAddress = (PLAN_SHARE * budgets.addressLimit - held) / (publicPerVisit * 60);
  const byPerson =
    accounts > 0
      ? (accounts * PLAN_SHARE * budgets.personLimit) / (personPerVisit * 60)
      : Number.POSITIVE_INFINITY;
  const neededLimit = Math.ceil(
    Math.max(
      (top * publicPerVisit * 60 + held) / PLAN_SHARE,
      accounts > 0 ? ((top / accounts) * personPerVisit * 60) / PLAN_SHARE : 0,
    ),
  );
  return {
    thumbEvery,
    queueEvery,
    ceiling: Math.max(0, Math.min(byAddress, byPerson)),
    neededLimit,
  };
}

/** What an answer means for the run; the expected refusal of nobody's code is a success. */
function outcomeOf(route: Route, status: number, code: string): Outcome {
  if (status === 429) return "limited";
  if (status >= 500) return "server";
  if (status === route.expect && (route.code === undefined || code === route.code)) return "ok";
  if (status === 401 && route.signedIn) return "signed-out";
  return "unexpected";
}

/** Why a finished stage has bent, or null: where it bends is the ceiling's other side. */
function bendOf(result: StageResult, stopP95: number): string | null {
  if (result.p95 !== null && result.p95 > stopP95) {
    return `p95 ${Math.round(result.p95)} ms is over ${stopP95}`;
  }
  if (result.errors > BEND_SHARE * result.requests) {
    return `${result.errors} of ${result.requests} answers were errors`;
  }
  if (result.dropped > BEND_SHARE * result.planned) {
    return `${result.dropped} of ${result.planned} visits were dropped: every request slot was busy`;
  }
  return null;
}

/**
 * Why a finished stage is no measurement at its rate, or null: a resting budget held back parts
 * of its visits, so it sent less than its rate, and neither held nor bent there.
 */
function shortOf(result: StageResult): string | null {
  return result.held > BEND_SHARE * result.parts
    ? `${result.held} of ${result.parts} parts of its visits were held back for a resting budget`
    : null;
}

/** The numbers of a stage's answers; a timed-out request counts at the timeout, a lower bound. */
function summarise(samples: readonly Sample[], seconds: number): Summary {
  const timed = (some: readonly Sample[]) =>
    some.flatMap((sample) => (sample.ms === null ? [] : [sample.ms]));
  const all = timed(samples);
  const routes = [...new Set(samples.map((sample) => sample.route))];
  const problems = new Map<string, number>();
  for (const sample of samples) {
    if (sample.outcome !== "ok") problems.set(sample.label, (problems.get(sample.label) ?? 0) + 1);
  }
  return {
    requests: samples.length,
    errors: samples.filter((sample) => sample.outcome !== "ok").length,
    timeouts: samples.filter((sample) => sample.outcome === "timeout").length,
    urls: samples.filter((sample) => sample.route === ROUTES.thumb.name).length,
    // Answered a second: a timeout was not.
    rps: samples.filter((s) => s.ms !== null && s.outcome !== "timeout").length / seconds,
    p50: percentile(all, 50),
    p95: percentile(all, 95),
    p99: percentile(all, 99),
    max: percentile(all, 100),
    queueP95: percentile(timed(samples.filter((s) => s.route === ROUTES.queue.name)), 95),
    byRoute: routes.map(
      (route) => `${route} ${ms(percentile(timed(samples.filter((s) => s.route === route)), 95))}`,
    ),
    problems: [...problems].map(([label, count]) => `${label} ×${count}`),
  };
}

/** The same API: one origin, or this computer by any of its names on one port. */
function sameApi(a: URL, b: URL): boolean {
  if (a.origin === b.origin) return true;
  return (
    LOOPBACK.has(a.hostname) &&
    LOOPBACK.has(b.hostname) &&
    a.protocol === b.protocol &&
    a.port === b.port
  );
}

/** The envelope's code, or "unreadable": only a code's shape is ever printed. */
function codeOf(json: unknown): string {
  const envelope = ErrorResponse.safeParse(json);
  return envelope.success && ERROR_CODE.test(envelope.data.error.code)
    ? envelope.data.error.code
    : "unreadable";
}

function budgetOf(headers: Headers): { limit: number; remaining: number } | null {
  const limit = Number(headers.get("ratelimit-limit"));
  const remaining = Number(headers.get("ratelimit-remaining"));
  return Number.isInteger(limit) && limit > 0 && Number.isInteger(remaining) && remaining >= 0
    ? { limit, remaining }
    : null;
}

/** A code and a verifier of the right shape that no attempt holds: the exchange's refusal path. */
function nobodysCode(): { code: string; verifier: string } {
  return { code: randomBytes(32).toString("base64url"), verifier: randomBytes(32).toString("hex") };
}

/** Request slots: a request waits for one; a visit that finds none free is dropped. */
function slots(size: number) {
  let busy = 0;
  const waiting: Array<() => void> = [];
  return {
    free: () => size - busy,
    take: async (): Promise<void> => {
      if (busy < size) {
        busy += 1;
        return;
      }
      await new Promise<void>((resolveTake) => waiting.push(resolveTake));
    },
    give: (): void => {
      const next = waiting.shift();
      if (next) next();
      else busy -= 1;
    },
  };
}

type Answer = { status: number; headers: Headers; json: unknown; ms: number };

/** One request, never following a redirect: whoever answers here answers for itself. */
async function ask(
  base: URL,
  path: string,
  init: { method?: Route["method"]; token?: string; body?: unknown } = {},
): Promise<Answer | "timeout" | "unreachable"> {
  const headers: Record<string, string> = { "user-agent": "kuutti-load-smoke" };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.body !== undefined) headers["content-type"] = "application/json";
  const started = performance.now();
  try {
    const response = await fetch(new URL(path, base), {
      method: init.method ?? "GET",
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
    const text = await response.text();
    const ms = performance.now() - started;
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      // Not JSON: read as no envelope.
    }
    return { status: response.status, headers: response.headers, json, ms };
  } catch (error) {
    return (error as Error).name === "TimeoutError" ? "timeout" : "unreachable";
  }
}

/** One request of a visit, counted, with the guards of the header applied to what it answered. */
async function call(
  run: Run,
  route: Route,
  path: string,
  extra: { token?: string; account?: Account; body?: unknown } = {},
): Promise<unknown> {
  if (run.stop) return null;
  await run.slots.take();
  let answer: Answer | "timeout" | "unreachable";
  try {
    if (run.stop) return null;
    answer = await ask(run.base, path, {
      method: route.method,
      token: extra.token,
      body: extra.body,
    });
  } finally {
    run.slots.give();
  }
  if (typeof answer === "string") {
    run.samples.push(unanswered(route, answer));
    countServerError(run);
    return null;
  }
  const code = answer.status >= 400 ? codeOf(answer.json) : "";
  const outcome = outcomeOf(route, answer.status, code);
  const label = `${route.name} ${answer.status}${code ? ` ${code}` : ""}`;
  run.samples.push({ route: route.name, ms: answer.ms, outcome, label });
  if (outcome === "limited") {
    run.stop = {
      why: `${label}: a budget the run keeps under half is spent, by somebody else as well or by a wrong plan`,
      status: 2,
    };
  } else if (outcome === "signed-out") {
    run.stop = { why: `${label}: a session ended during the run`, status: 2 };
  } else if (outcome === "server") {
    countServerError(run);
  }
  // Under its share, a budget rests for a window: the person's on a signed-in route (its limiter
  // speaks last), the address's on a public one.
  const budget = budgetOf(answer.headers);
  if (budget && budget.remaining < budget.limit * REST_SHARE) {
    const rested = performance.now() + WINDOW_MS;
    if (route.signedIn && extra.account) extra.account.restUntil = rested;
    else if (!route.signedIn) run.anonymousRestUntil = rested;
  }
  return outcome === "ok" ? answer.json : null;
}

/** A request nobody answered: a timeout counts at the timeout, a lower bound of what it took. */
function unanswered(route: Route, failure: "timeout" | "unreachable"): Sample {
  const timedOut = failure === "timeout";
  return {
    route: route.name,
    ms: timedOut ? REQUEST_TIMEOUT_MS : null,
    outcome: timedOut ? "timeout" : "server",
    label: `${route.name} ${failure}`,
  };
}

/** The run stops sending at the third; what is already in flight still finishes, and counts. */
function countServerError(run: Run): void {
  run.serverErrors += 1;
  if (run.serverErrors >= SERVER_ERRORS_MAX && !run.stop) run.stop = { status: 0 };
}

/**
 * A person opening the app, reading the queue and looking at their profile (useOnboardingGate and
 * HomeScreen, then the people screen, then ProfileScreen); the photos screen on one visit in
 * thumbEvery. The public part, a sign-in's last step, goes out at the start: one request's place
 * in a visit.
 */
async function visit(run: Run, n: number): Promise<void> {
  const jobs: Promise<unknown>[] = [];
  const offer = (resting: boolean, job: () => Promise<unknown>) => {
    run.parts += 1;
    if (resting) run.held += 1;
    else jobs.push(job());
  };
  const publicly = (route: Route, path: string, body?: unknown) =>
    offer(performance.now() < run.anonymousRestUntil, () => call(run, route, path, { body }));
  if (n % EXCHANGE_EVERY === 0) publicly(ROUTES.exchange, "/auth/exchange", nobodysCode());
  const account = run.accounts[n % run.accounts.length];
  if (account) offer(performance.now() < account.restUntil, () => signedIn(run, account));
  await Promise.all(jobs);
}

async function signedIn(run: Run, account: Account): Promise<void> {
  const token = account.access[account.visits % account.access.length];
  const thumbs = account.visits % run.thumbEvery === 0;
  const queue = account.visits % run.queueEvery === 0;
  account.visits += 1;
  const get = (route: Route, path: string) => call(run, route, path, { token, account });
  await get(ROUTES.onboarding, "/onboarding");
  // The home's two reads, the counter asked with the session for the pond's bar (ADR-013 §18).
  await Promise.all([get(ROUTES.gate, "/gate"), get(ROUTES.counter, "/ponds/counter")]);
  if (queue && run.decide) await decidePage(run, account, token);
  else if (queue) await get(ROUTES.queue, "/queue/today");
  await Promise.all([get(ROUTES.profile, "/profile"), get(ROUTES.photos, "/photos")]);
  if (!thumbs) return;
  // The photos screen reads the list itself (usePhotos), then a URL for each thumbnail.
  const list = await get(ROUTES.photos, "/photos");
  if (list === null) return;
  const photos = PhotoList.safeParse(list);
  if (!photos.success) {
    run.samples.push({
      route: ROUTES.photos.name,
      ms: null,
      outcome: "unexpected",
      label: `${ROUTES.photos.name} 200 outside the contract`,
    });
    return;
  }
  const ids = photos.data.photos.map((photo) => photo.id).slice(0, account.urlsLeft);
  account.urlsLeft -= ids.length;
  await Promise.all(ids.map((id) => get(ROUTES.thumb, `/photos/${id}/thumb`)));
}

/**
 * A person going through a page (--decide, #686): the read, then every card it served decided in
 * order, one after another as a person does, a like for the first while the day's likes last and
 * a pass for the rest. The page decided, the account's next read finds no card left and walks the
 * pool (ADR-062 §1). One page at a time an account: a read that would overlap the last page, as
 * when answers take longer than the visits are apart, is skipped and counted, since two pages
 * decided at once could both send the day's last like, and the second would be refused with a
 * 429. A refused like, whatever refused it (the conversations on the person's turn, a card that
 * can no longer be shown), counts as an answer not expected; the card gets a pass, so that the
 * page is still decided whole, and the account passes from then on. A refused pass (the day
 * ended at midnight in Finland, the card gone) leaves the page: the next read says what is left.
 */
async function decidePage(run: Run, account: Account, token: string | undefined): Promise<void> {
  if (account.deciding) {
    run.decided.skipped += 1;
    return;
  }
  account.deciding = true;
  try {
    const read = await call(run, ROUTES.queue, "/queue/today", { token, account });
    if (read === null) return;
    const page = pageOf(read);
    if (!page) {
      // No queue (matching not open, or a profile that is not complete), or no answer of ours.
      run.samples.push({
        route: ROUTES.queue.name,
        ms: null,
        outcome: "unexpected",
        label: `${ROUTES.queue.name} 200 with no queue to decide`,
      });
      return;
    }
    run.decided.pages += 1;
    if (page.positions.length === 0) run.decided.ended += 1;
    const decide = (position: number, decision: "like" | "pass") =>
      call(run, ROUTES.decision, `/queue/${page.day}/entries/${position}/decision`, {
        token,
        account,
        body: { decision },
      });
    for (const [nth, position] of page.positions.entries()) {
      let like = nth === 0 && page.likesLeft > 0 && !account.passing;
      if (like && run.stagingAccounts && !firstCardInRun(read, run.stagingAccounts)) {
        run.decided.prevented = (run.decided.prevented ?? 0) + 1;
        like = false;
      }
      let answer = await decide(position, like ? "like" : "pass");
      if (answer === null && like && !run.stop) {
        account.passing = true;
        like = false;
        answer = await decide(position, "pass");
      }
      if (answer === null) return;
      run.decided.cards += 1;
      if (like) run.decided.likes += 1;
    }
  } finally {
    account.deciding = false;
  }
}

/** A missing or unfamiliar id is a pass. No part of the card is kept. */
function firstCardInRun(json: unknown, accounts: ReadonlySet<string>): boolean {
  const first = (json as { entries?: { card?: { accountId?: unknown } }[] } | null)?.entries?.[0];
  const id = first?.card?.accountId;
  return typeof id === "string" && accounts.has(id);
}

/**
 * What a page's decisions need of a read: its day, the places of its cards and the likes left.
 * Never a card: nothing of anybody is kept. Null where the answer has no queue (entries null) or
 * is not the contract's in those three.
 */
function pageOf(json: unknown): { day: string; positions: number[]; likesLeft: number } | null {
  const answer = (typeof json === "object" && json !== null ? json : {}) as Record<string, unknown>;
  const day = QueueResponse.shape.day.safeParse(answer.day);
  const likesLeft = QueueResponse.shape.likesLeft.safeParse(answer.likesLeft);
  if (!day.success || !likesLeft.success || !Array.isArray(answer.entries)) return null;
  const positions: number[] = [];
  for (const entry of answer.entries.slice(0, QUEUE_PAGE)) {
    const position = QueueEntry.shape.position.safeParse(
      (entry as { position?: unknown } | null)?.position,
    );
    if (!position.success) return null;
    positions.push(position.data);
  }
  return { day: day.data, positions, likesLeft: likesLeft.data };
}

/** Sleeps until the moment, or until the run is stopped. */
async function until(run: Run, at: number): Promise<void> {
  for (let left = at - performance.now(); left > 0 && !run.stop; left = at - performance.now()) {
    await new Promise((done) => setTimeout(done, Math.min(left, 250)));
  }
}

async function stage(run: Run, rate: number, seconds: number): Promise<StageResult> {
  run.samples = [];
  run.parts = 0;
  run.held = 0;
  run.decided = { pages: 0, ended: 0, cards: 0, likes: 0, skipped: 0 };
  const visits: Promise<void>[] = [];
  const planned = Math.max(1, Math.round(rate * seconds));
  let dropped = 0;
  const start = performance.now();
  for (let i = 0; i < planned && !run.stop; i++) {
    await until(run, start + (i * 1000) / rate);
    if (run.stop) break;
    if (run.slots.free() === 0) {
      dropped += 1;
      continue;
    }
    visits.push(visit(run, run.visits));
    run.visits += 1;
  }
  await until(run, start + seconds * 1000);
  await Promise.all(visits);
  const elapsed = (performance.now() - start) / 1000;
  return {
    ...summarise(run.samples, elapsed),
    rate,
    planned,
    started: visits.length,
    dropped,
    parts: run.parts,
    held: run.held,
    decided: run.decided,
    pagesPerSecond: run.decided.pages / elapsed,
  };
}

/**
 * The chat's sockets (#349), opened round the accounts and each account's sessions, --concurrency
 * at a time, before the first stage; one that does not open stops the run.
 */
async function openSockets(run: Run, concurrency: number): Promise<void> {
  const url = new URL("/ws", run.base);
  url.protocol = run.base.protocol === "https:" ? "wss:" : "ws:";
  const { asked } = run.sockets;
  const tokenOf = (nth: number): string => {
    const account = run.accounts[nth % run.accounts.length];
    return account?.access[Math.floor(nth / run.accounts.length) % account.access.length] ?? "";
  };
  for (let from = 0; from < asked && !run.stop; from += concurrency) {
    const batch = Array.from({ length: Math.min(concurrency, asked - from) }, (_, i) => from + i);
    const failures = await Promise.all(
      batch.map((nth) => holdSocket(run, url, tokenOf(nth), nth + 1)),
    );
    const failure = failures.find((why) => why !== null);
    if (failure) stopForSocket(run, failure);
  }
}

/** A socket can close while another is opening. Keep the first guard that stopped the run. */
function stopForSocket(run: Run, why: string): void {
  if (run.stop?.status !== 2) run.stop = { why, status: 2 };
}

/**
 * One socket, held as a phone holds it with the chat shut: it signs in with its first frame,
 * sends its one resume naming no conversation, and answers every ping. Settles with null once
 * ready, or with why it did not open; once ready, its loss stops the run. Each frame is read
 * against the contract and counted when outside it, never printed: a frame may carry a person's
 * words. Of an error frame only its code is kept, which the contract holds to a list.
 */
function holdSocket(run: Run, url: URL, token: string, nth: number): Promise<string | null> {
  const sockets = run.sockets;
  const socket = new WebSocket(url, { headers: { "user-agent": "kuutti-load-smoke" } });
  sockets.all.push(socket);
  const name = `socket ${nth} of ${sockets.asked}`;
  return new Promise((settle) => {
    let opened = false;
    let ready = false;
    let over = false;
    let code = "";
    const end = (how: string) => {
      if (over || sockets.closing) return;
      over = true;
      clearTimeout(timer);
      const why = `${how}${code ? ` (${code})` : ""}`;
      if (!ready) {
        settle(`${name} did not open: ${why}`);
        return;
      }
      sockets.open -= 1;
      stopForSocket(run, `${name} was lost during the run: ${why}`);
    };
    const timer = setTimeout(
      () => end(`no ready within ${REQUEST_TIMEOUT_MS / 1000} s`),
      REQUEST_TIMEOUT_MS,
    );
    socket.addEventListener("open", () => {
      opened = true;
      send(socket, { type: "auth", token });
    });
    socket.addEventListener("message", (event) => {
      const frame = ServerFrame.safeParse(jsonOf(event.data));
      if (!frame.success) {
        sockets.outside += 1;
      } else if (frame.data.type === "ping") {
        send(socket, { type: "pong" });
      } else if (frame.data.type === "error") {
        code = frame.data.code;
      } else if (frame.data.type === "ready" && !ready && !over) {
        ready = true;
        sockets.open += 1;
        clearTimeout(timer);
        send(socket, { type: "resume", conversations: [] });
        settle(null);
      }
    });
    // Node's client fires an error alone, and no close, for a refused upgrade: either ends it.
    socket.addEventListener("error", () =>
      end(opened ? "its connection failed" : "its upgrade was refused, or its connection failed"),
    );
    socket.addEventListener("close", (event) => end(`closed with ${event.code}`));
  });
}

function send(socket: WebSocket, frame: ClientFrame): void {
  socket.send(JSON.stringify(frame));
}

/** A text frame's JSON, or null: a binary frame, or text that is no JSON, is outside the contract. */
function jsonOf(data: unknown): unknown {
  if (typeof data !== "string") return null;
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

/**
 * Every socket closed, before every return of a run that opened one. An open one's closing
 * handshake is awaited, so the API sees each go, for at most a request's timeout; one still
 * opening, or refused, is closed without the wait, for Node's client fires no close for it.
 */
async function closeSockets(sockets: Sockets): Promise<void> {
  sockets.closing = true;
  if (sockets.all.length === 0) return;
  const closed = sockets.all
    .filter((socket) => socket.readyState === WebSocket.OPEN)
    .map(
      (socket) =>
        new Promise<void>((done) => socket.addEventListener("close", () => done(), { once: true })),
    );
  for (const socket of sockets.all) socket.close(1000);
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all(closed),
    new Promise<void>((done) => {
      timer = setTimeout(done, REQUEST_TIMEOUT_MS);
    }),
  ]);
  clearTimeout(timer);
}

function ms(value: number | null): string {
  return value === null ? "-" : `${Math.round(value)} ms`;
}

function perSecond(value: number): string {
  return value.toFixed(1);
}

/**
 * The nearest directory at or above `dir` with a .git in it, a repository's or a work tree's
 * link to one (this repository works from several), or null.
 */
function workTreeOf(dir: string): string | null {
  for (let at = dir; ; at = dirname(at)) {
    if (existsSync(join(at, ".git"))) return at;
    if (dirname(at) === at) return null;
  }
}

type Sessions = {
  lines: string[];
  tokens: Array<{ line: number; token: string }>;
  /** The file says its sessions are synthetic people's (SYNTHETIC_LINE). */
  synthetic: boolean;
};

/** The sessions file, read and checked before anybody is asked anything. */
function readSessions(file: string, target: URL): Sessions | string {
  const path = resolve(file);
  const tree = workTreeOf(dirname(path));
  if (tree !== null) {
    return `the sessions file is inside the git work tree ${tree}; keep it outside every one, where git cannot take it`;
  }
  let mode: number;
  try {
    const resolvedTree = workTreeOf(dirname(realpathSync(path)));
    if (resolvedTree !== null)
      return `the sessions file is inside the git work tree ${resolvedTree}; keep it outside every one, where git cannot take it`;
    const stat = statSync(path);
    if (!stat.isFile()) return `${file} is not a file`;
    mode = stat.mode;
  } catch {
    return `no sessions file at ${file}`;
  }
  if ((mode & 0o077) !== 0) return `${file} can be read by others: chmod 600 it`;
  const lines = readFileSync(path, "utf8").split("\n");
  const tokens: Array<{ line: number; token: string }> = [];
  const seen = new Map<string, number>();
  let named: URL | null = null;
  let synthetic = false;
  for (const [line, text] of lines.entries()) {
    const token = text.trim();
    if (token === SYNTHETIC_LINE) synthetic = true;
    const api = TARGET_LINE.exec(token)?.[1];
    if (api !== undefined) {
      if (named !== null) return `line ${line + 1} of ${file} names a second API`;
      if (!URL.canParse(api)) return `line ${line + 1} of ${file} names no API`;
      named = new URL(api);
      continue;
    }
    if (token === "" || token.startsWith("#")) continue;
    // Never the line itself in a refusal: it may be a token with a character too many.
    if (!AuthRefreshRequest.shape.refreshToken.safeParse(token).success) {
      return `line ${line + 1} of ${file} is not a refresh token`;
    }
    // Keyed by the session's secret, the part before the dot: any two tokens of one session
    // presented end it (reuse, ADR-059), the same token twice among them.
    const family = token.slice(0, token.indexOf("."));
    const first = seen.get(family);
    if (first !== undefined) {
      return `line ${line + 1} of ${file} holds a token of the session of line ${first + 1}: two refresh tokens of one session presented end it (reuse, ADR-059)`;
    }
    seen.set(family, line);
    tokens.push({ line, token });
  }
  // An API answers another's token as it answers an ended one (session_revoked): read against
  // the wrong one, the file would lose every session.
  if (named === null) {
    return `${file} names no API: its first line is "# target <origin>" (docs/runbooks/capacity.md)`;
  }
  if (!sameApi(named, target)) {
    return `${file} holds sessions of ${named.host}, and the target is ${target.host}`;
  }
  if (tokens.length === 0) return `${file} holds no refresh token`;
  const most = synthetic ? CAP.synthetic : CAP.sessions;
  if (tokens.length > most) {
    return `${file} holds ${tokens.length} sessions; at most ${most}${synthetic ? " of synthetic people" : ""}`;
  }
  return { lines, tokens, synthetic };
}

/** Written whole and renamed into place, so a crash leaves the old file or the new one. */
function writeSessions(file: string, lines: string[]): void {
  const path = resolve(file);
  // A short, random sibling stays on the same filesystem. Exclusive creation
  // gives this call its own private inode; write through that descriptor.
  const next = join(dirname(path), `.kuutti-sessions-${randomUUID()}.tmp`);
  const descriptor = openSync(next, "wx", 0o600);
  try {
    writeFileSync(descriptor, lines.join("\n"));
    renameSync(next, path);
  } finally {
    try {
      closeSync(descriptor);
    } finally {
      // Remove at most this leaf: never traverse a substituted directory.
      rmSync(next, { force: true });
    }
  }
}

/** A staging fixture can store the hash, but the bearer itself stays in this process. */
async function stagingAccess(
  count: number,
  io: Io,
): Promise<{ tokens: string[]; accounts: Set<string> } | null> {
  const tokens = Array.from({ length: count }, () => randomBytes(32).toString("base64url"));
  const hashes = tokens.map((token) => createHash("sha256").update(token).digest("hex"));
  const accounts = new Set(loadAccountIds(hashes));
  for (const hash of hashes) io.hash(hash);
  io.log("After staging confirms the drivers, type ready and press Enter.");
  const reader = createInterface({ input: io.input, terminal: false, crlfDelay: Infinity });
  try {
    for await (const line of reader) return line === "ready" ? { tokens, accounts } : null;
  } catch {
    // A closed or broken input cannot confirm the handoff.
    return null;
  } finally {
    reader.close();
  }
  return null;
}

/**
 * Every session rotated once, the new refresh token written back before the next is asked for;
 * one the API refuses is commented out with the day, not deleted.
 */
async function refreshSessions(
  base: URL,
  file: string,
  read: Sessions,
  io: Io,
  now: Date,
): Promise<string[] | string> {
  const live: string[] = [];
  for (const { line, token } of read.tokens) {
    const answer = await ask(base, "/auth/refresh", {
      method: "POST",
      body: { refreshToken: token },
    });
    if (typeof answer === "string") return `/auth/refresh: ${answer}`;
    if (answer.status === 401) {
      read.lines[line] = `# ended ${now.toISOString().slice(0, 10)}: ${token}`;
      writeSessions(file, read.lines);
      io.log(
        `load-smoke: the session on line ${line + 1} has ended and is commented out; sign that person in again (capacity.md)`,
      );
      continue;
    }
    const tokens = SessionTokens.safeParse(answer.json);
    if (answer.status !== 200 || !tokens.success) {
      return `/auth/refresh answered ${answer.status} ${codeOf(answer.json)}`;
    }
    read.lines[line] = tokens.data.refreshToken;
    writeSessions(file, read.lines);
    live.push(tokens.data.accessToken);
  }
  if (live.length === 0) return "no session in the file is live: sign the test persons in again";
  return live;
}

/** A few signed-in probes at once on staging. Finish a batch before issuing the next. */
async function* probes(base: URL, path: string, tokens: string[], width: number) {
  for (let i = 0; i < tokens.length; i += width) {
    const batch = tokens.slice(i, i + width);
    yield* await Promise.all(
      batch.map(async (token) => ({ token, answer: await ask(base, path, { token }) })),
    );
  }
}

/** Group sessions by account, whose budget they share (ADR-026 §1). Account ids stay in this map. */
async function inspectSessions(
  base: URL,
  live: string[],
  io: Io,
  width: number,
  stagingAccounts?: ReadonlySet<string>,
): Promise<
  | {
      accounts: Account[];
      sessions: number;
      personLimit: number;
      photosMax: number;
      expiresAt: number;
    }
  | string
> {
  const byAccount = new Map<string, Account>();
  let personLimit = Number.POSITIVE_INFINITY;
  let expiresAt = Number.POSITIVE_INFINITY;
  for await (const { token: access, answer } of probes(base, "/auth/session", live, width)) {
    if (typeof answer === "string") return `/auth/session: ${answer}`;
    const session = SessionResponse.safeParse(answer.json);
    const budget = budgetOf(answer.headers);
    if (answer.status !== 200 || !session.success) {
      return `/auth/session answered ${answer.status} ${codeOf(answer.json)}`;
    }
    if (!budget) return "/auth/session sent no RateLimit-Limit: a budget unseen cannot be kept";
    if (stagingAccounts) {
      if (!stagingAccounts.has(session.data.accountId)) {
        return "a staging driver is outside this run's population";
      }
      // The staging job sets both expiries to the same instant, fifteen minutes from issue.
      expiresAt = Math.min(expiresAt, Date.parse(session.data.refreshExpiresAt));
    }
    personLimit = Math.min(personLimit, budget.limit);
    const account = byAccount.get(session.data.accountId) ?? {
      access: [],
      visits: 0,
      urlsLeft: URLS_PER_ACCOUNT,
      restUntil: 0,
      deciding: false,
      passing: false,
    };
    account.access.push(access);
    byAccount.set(session.data.accountId, account);
  }

  const accounts = [...byAccount.values()];
  if (stagingAccounts && accounts.length !== live.length) {
    return "staging drivers must each have a distinct account";
  }
  let photosMax = 0;
  const firstTokens = accounts.map((account) => account.access[0] ?? "");
  for await (const { answer } of probes(base, "/photos", firstTokens, width)) {
    if (typeof answer === "string") return `/photos: ${answer}`;
    const list = PhotoList.safeParse(answer.json);
    if (answer.status !== 200 || !list.success) {
      return `/photos answered ${answer.status} ${codeOf(answer.json)}`;
    }
    if (
      stagingAccounts &&
      (list.data.photos.length !== 2 ||
        list.data.photos.some((photo) => photo.state !== "approved"))
    ) {
      return "each staging driver must have exactly two approved photos";
    }
    photosMax = Math.max(photosMax, list.data.photos.length);
  }
  io.log(
    `load-smoke: ${live.length} session${live.length === 1 ? "" : "s"} of ${accounts.length} account${accounts.length === 1 ? "" : "s"}, each account's budget ${personLimit} a minute, up to ${photosMax} photos each`,
  );
  return { accounts, sessions: live.length, personLimit, photosMax, expiresAt };
}

/** The whole run: 0 when it ran (bent or not), 1 when refused before any load, 2 when a guard stopped it. */
async function execute(options: Options, io: Io, now: Date = new Date()): Promise<number> {
  const refuse = (why: string): number => {
    io.log(`load-smoke: ${why}`);
    return 1;
  };
  const base = options.target;
  const host = base.host;

  // Before anybody is asked anything: the file is the run's own.
  const read = options.sessions === undefined ? null : readSessions(options.sessions, base);
  if (typeof read === "string") return refuse(read);
  if (options.decide && !options.stagingDrivers && !read?.synthetic) {
    return refuse(
      `--decide is for synthetic people alone, and ${options.sessions} does not say its sessions are theirs: a decision writes the person's day, which for a test person is what the demo shows. A file of synthetic people says so in a line of its own, "${SYNTHETIC_LINE}" (docs/runbooks/capacity.md)`,
    );
  }

  const staging = options.stagingDrivers ? await stagingAccess(options.stagingDrivers, io) : null;
  if (options.stagingDrivers && !staging)
    return refuse("staging drivers not confirmed, no requests sent");

  const health = await ask(base, "/health");
  if (typeof health === "string") return refuse(`nothing answers at ${host} (${health})`);
  const status = HealthResponse.safeParse(health.json);
  if (!status.success) return refuse(`what answers at ${host} is not Kuutti's API`);
  if (health.status !== 200 || status.data.status !== "ok") {
    return refuse(
      `the API at ${host} is not ready: database ${status.data.db}, migrations ${status.data.migrations}`,
    );
  }
  const contract = await ask(base, "/openapi.json");
  // The contract is counted in this address's window like any other path (#630).
  if (typeof contract !== "string" && contract.status === 429) {
    return refuse(
      `the API at ${host} refused /openapi.json, this address's window spent: ask again in ${contract.headers.get("retry-after") ?? "?"} s; nothing was sent`,
    );
  }
  if (typeof contract === "string" || contract.status !== 200) {
    return refuse(
      `the API at ${host} does not serve /openapi.json, which production alone withholds (app.ts): nothing was sent`,
    );
  }
  const version = `${status.data.version} (${status.data.commit})`;
  io.log(`load-smoke: ${host} answers as Kuutti's API ${version}, and not as production`);
  // Each session is refreshed once before the first stage, a public request on the address's
  // window, which the plan below never sees: hundreds of them are refused here, not by a 429.
  const window = budgetOf(contract.headers);
  if (read && window && read.tokens.length > PLAN_SHARE * window.limit) {
    return refuse(
      `${read.tokens.length} sessions' opening refreshes are more than ${PLAN_SHARE * 100} % of this address's window of ${window.limit} a minute (ADR-026): at most ${Math.floor(PLAN_SHARE * window.limit)} sessions, or a rate-limit-per-minute of at least ${Math.ceil(read.tokens.length / PLAN_SHARE)} for the run (the maintainer's, ADR-026 §5); nothing was sent`,
    );
  }

  let people: Awaited<ReturnType<typeof inspectSessions>> = {
    accounts: [],
    sessions: 0,
    personLimit: 0,
    photosMax: 0,
    expiresAt: Number.POSITIVE_INFINITY,
  };
  let live = staging?.tokens;
  if (read && options.sessions) {
    const refreshed = await refreshSessions(base, options.sessions, read, io, now);
    if (typeof refreshed === "string") return refuse(refreshed);
    live = refreshed;
  }
  if (live) {
    const width = staging ? Math.min(options.concurrency, 4) : 1;
    people = await inspectSessions(base, live, io, width, staging?.accounts);
    if (typeof people === "string") return refuse(people);
  } else {
    io.log("load-smoke: no sessions: the public part of each visit alone");
  }
  const socketsMax = people.accounts.length * SOCKETS_PER_ACCOUNT;
  if (options.sockets > socketsMax) {
    return refuse(
      `${options.sockets} sockets is more than ${SOCKETS_PER_ACCOUNT} for each of the ${people.accounts.length} account${people.accounts.length === 1 ? "" : "s"} the sessions are of: at most ${socketsMax}. The API holds five an account and closes the oldest for a sixth, which must never be a persona's own phone; more test persons signed in lift it`,
    );
  }

  const counter = await ask(base, "/ponds/counter");
  if (typeof counter === "string") return refuse(`/ponds/counter: ${counter}`);
  const address = budgetOf(counter.headers);
  if (counter.status !== 200) {
    return refuse(`/ponds/counter answered ${counter.status} ${codeOf(counter.json)}`);
  }
  if (!address)
    return refuse("/ponds/counter sent no RateLimit-Limit: a budget unseen cannot be kept");
  const accounts = people.accounts.length;
  const plan = planOf(options, {
    addressLimit: address.limit,
    personLimit: people.personLimit,
    accounts,
    photosMax: people.photosMax,
  });
  const over = options.rates.filter((rate) => rate > plan.ceiling);
  if (over.length > 0) {
    return refuse(
      `${over.join(", ")} visits a second is more than the budgets allow: at most ${plan.ceiling.toFixed(2)} with ${accounts} account${accounts === 1 ? "" : "s"} under a limit of ${address.limit} a minute${options.sockets > 0 ? ` and ${options.sockets} upgrades on the address` : ""}, the plan taking ${PLAN_SHARE * 100} % of each window (ADR-026). More accounts (another test person signed in)${options.sockets > 0 ? ", fewer sockets" : ""}, or a rate-limit-per-minute of at least ${plan.neededLimit} for the run (the maintainer's, ADR-026 §5), lift it`,
    );
  }

  if (
    staging &&
    !(people.expiresAt > Date.now() + (options.stageSeconds * options.rates.length + 30) * 1000)
  ) {
    return refuse(
      "staging sessions need time for all stages plus 30 seconds; clean up and start a fresh run",
    );
  }
  const run: Run = {
    base,
    accounts: people.accounts,
    stagingAccounts: staging?.accounts,
    sockets: { asked: options.sockets, open: 0, outside: 0, all: [], closing: false },
    thumbEvery: plan.thumbEvery,
    queueEvery: plan.queueEvery,
    decide: options.decide,
    decided: { pages: 0, ended: 0, cards: 0, likes: 0, skipped: 0 },
    slots: slots(options.concurrency),
    anonymousRestUntil: 0,
    samples: [],
    parts: 0,
    held: 0,
    serverErrors: 0,
    stop: null,
    visits: 0,
  };
  // The photos screen's share is ADR-008's budget spread over the run, not the app's: say it.
  const urlsPerVisit = (people.photosMax / plan.thumbEvery).toFixed(2);
  const grid = accounts > 0 ? `1 in ${plan.thumbEvery} · ${urlsPerVisit}` : "-";
  io.log(
    `load-smoke: ${options.rates.length} stage${options.rates.length === 1 ? "" : "s"} of ${options.stageSeconds} s; the budgets allow ${plan.ceiling.toFixed(2)} visits a second${accounts > 0 ? `; the queue read on ${plan.queueEvery === 1 ? "every visit" : `one visit in ${plan.queueEvery}`}, under its ${options.decide ? "alarms, each read going through its cards, a like for the first and a pass for the rest" : "alarm"}; the photos screen on ${plan.thumbEvery === 1 ? "every visit" : `one visit in ${plan.thumbEvery}`}, ${urlsPerVisit} signed URLs a visit` : ""}`,
  );
  const socketNote = () =>
    options.sockets > 0
      ? `; ${run.sockets.open} of ${options.sockets} sockets open${run.sockets.outside > 0 ? `, ${run.sockets.outside} frames from them outside the contract` : ""}`
      : "";
  try {
    if (options.sockets > 0) {
      await openSockets(run, options.concurrency);
      if (run.stop?.status === 2) {
        io.log(`load-smoke: stopped before the first stage: ${run.stop.why}`);
        return 2;
      }
      io.log(
        `load-smoke: ${options.sockets} socket${options.sockets === 1 ? "" : "s"} open round ${accounts} account${accounts === 1 ? "" : "s"}, held idle through the run`,
      );
    }
    const results: StageResult[] = [];
    let end: { result: StageResult; why: string; bent: boolean } | null = null;
    for (const [i, rate] of options.rates.entries()) {
      io.log(
        `load-smoke: stage ${i + 1} of ${options.rates.length} from ${new Date().toISOString()}: ${rate} visits a second for ${options.stageSeconds} s`,
      );
      const result = await stage(run, rate, options.stageSeconds);
      io.log(
        `  ${result.started} visits, ${result.dropped} dropped, ${result.held} of ${result.parts} parts held back for a resting budget; ${result.requests} requests, ${perSecond(result.rps)} answered a second, ${result.urls} of them thumbnail URLs; p50 ${ms(result.p50)}, p95 ${ms(result.p95)}, p99 ${ms(result.p99)}, max ${ms(result.max)}; ${result.errors} errors, ${result.timeouts} timed out${socketNote()}`,
      );
      if (options.decide) {
        const { pages, ended, cards, likes, skipped } = result.decided;
        io.log(
          `  decided: ${pages} pages, ${perSecond(result.pagesPerSecond)} a second, the read's p95 ${ms(result.queueP95)}; ${cards} cards, ${likes} of them likes${ended > 0 ? `; ${ended} pages had no card, the queue at its end` : ""}${skipped > 0 ? `; ${skipped} reads skipped, the account's last page still being decided` : ""}`,
        );
        if (result.decided.prevented) {
          io.log(
            `  passed instead of liking: ${result.decided.prevented} first cards outside this run or without an account id`,
          );
        }
      }
      if (result.byRoute.length > 0) io.log(`  p95 by route: ${result.byRoute.join(", ")}`);
      if (result.problems.length > 0) io.log(`  not as expected: ${result.problems.join(", ")}`);
      results.push(result);
      if (run.stop?.status === 2) {
        io.log(`load-smoke: stopped: ${run.stop.why}. These numbers are not a measurement.`);
        return 2;
      }
      // The server's errors are the box's answer, whatever else the stage did; a stage that sent
      // less than its rate neither held nor bent there.
      const stopped = run.stop
        ? `${run.serverErrors} server errors or unanswered requests (the run stops sending at the third; what was in flight still finished)`
        : null;
      const short = stopped ? null : shortOf(result);
      const why = stopped ?? short ?? bendOf(result, options.stopP95);
      if (why) {
        end = { result, why, bent: short === null };
        break;
      }
    }

    const held = results.filter((result) => result !== end?.result).at(-1);
    const cell = (result: StageResult) => {
      const notes = [
        result.held > 0 ? `${result.held} parts held back` : "",
        result.timeouts > 0 ? `${result.timeouts} timed out` : "",
      ].filter(Boolean);
      return `${result.rate} · ${perSecond(result.rps)} · ${ms(result.p95).replace(" ms", "")}${notes.length > 0 ? ` (${notes.join(", ")})` : ""}`;
    };
    const verdict = !end
      ? `did not bend up to ${options.rates.at(-1)} visits a second`
      : end.bent
        ? `bent at ${end.result.rate}: ${end.why}`
        : `the stage at ${end.result.rate} is no measurement: ${end.why}`;
    io.log(
      `load-smoke: held ${held ? `at ${held.rate} visits a second` : "at no stage"}; ${verdict}`,
    );
    io.log("load-smoke: the row for docs/runbooks/capacity.md (the server's columns are yours):");
    const endCell = !end
      ? "-"
      : end.bent
        ? `${cell(end.result)} (${end.why})`
        : `not measured at ${end.result.rate} (${end.why})`;
    const socketCell = options.sockets > 0 ? `${run.sockets.open} of ${options.sockets}` : "-";
    // The walk's cell: how often a visit went through a page, then, of the last stage that held
    // (of the one that ended the run where none did), the pages a second and the read's p95.
    const walked = held ?? end?.result;
    const walkCell =
      options.decide && walked
        ? `1 in ${plan.queueEvery} · ${perSecond(walked.pagesPerSecond)} · ${ms(walked.queueP95).replace(" ms", "")}`
        : "-";
    io.log(
      `| ${now.toISOString().slice(0, 10)} | | ${version} | ${options.kind} | ${accounts} · ${people.sessions} · ${address.limit} | ${grid} | ${walkCell} | ${socketCell} | ${held ? cell(held) : "-"} | ${endCell} | | | | | |`,
    );
    return 0;
  } finally {
    await closeSockets(run.sockets);
  }
}

/** The command line, the refusals and the sums, then runs against a stand-in API on this computer. */
async function selfTest(): Promise<never> {
  const failures: string[] = [];
  let checks = 0;
  const expect = (what: string, got: unknown, want: unknown) => {
    checks += 1;
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      failures.push(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
    }
  };

  const outcome = (argv: string[], env: Record<string, string> = {}) => {
    try {
      const o = parseArgs(argv, env);
      return `${o.kind} ${o.target.origin} ${o.rates.join(",")} ${o.stageSeconds} ${o.concurrency} ${o.stopP95} ${o.sessions ?? "-"} ${o.sockets}${o.decide ? " decide" : ""}${o.stagingDrivers ? ` drivers ${o.stagingDrivers}` : ""}`;
    } catch (error) {
      return (error as Error).message;
    }
  };
  const local = "http://localhost:3000";
  // Built from its parts: a password written out in an address fails the secret scan.
  const credentialed = Object.assign(new URL(local), { username: "user", password: "secret" }).href;
  const neither = (host: string) =>
    `${host} is neither this computer nor staging (${STAGING}): the load smoke drives nothing else`;
  const confirm =
    "staging is the demo, and its address limit is the team's phones' too: add --confirm-staging once the run is announced (docs/runbooks/capacity.md)";
  const rates = (what: string) =>
    `--rates wants visits a second, each above 0 and at most 50, not ${what}`;
  const staging = ["--target", STAGING, "--confirm-staging"];
  const drivers = [...staging, "--decide", "--staging-drivers"];
  const driverFlags = "--staging-drivers requires staging, --confirm-staging and --decide";
  const driverRate =
    "--staging-drivers needs 50 accounts per visit a second at the highest rate to read a page every visit";
  const lines: Array<[string[], string, Record<string, string>?]> = [
    [[], `--target is required: http://localhost:3000, or ${STAGING} with --confirm-staging`],
    [["--target", local], `local ${local} 0.5 60 16 1000 - 0`],
    [
      ["--", "--target=http://127.0.0.1:3000", "--rates", "0.5, 1,2", "--stage", "30"],
      "local http://127.0.0.1:3000 0.5,1,2 30 16 1000 - 0",
    ],
    [
      ["--target", "http://[::1]:3000", "--concurrency=8", "--stop-p95", "800", "--sessions", "s"],
      "local http://[::1]:3000 0.5 60 8 800 s 0",
    ],
    [["--target", `${STAGING}/`, "--confirm-staging"], `staging ${STAGING} 0.5 60 16 1000 - 0`],
    [["--target", STAGING], confirm],
    [
      ["--target", local, "--confirm-staging"],
      "--confirm-staging is for staging; the target is this computer",
    ],
    [
      ["--target", "https://api.kuutti.app", "--confirm-staging"],
      "api.kuutti.app is production: the load smoke never runs there",
    ],
    [
      ["--target", "https://API.kuutti.app/"],
      "api.kuutti.app is production: the load smoke never runs there",
    ],
    [
      ["--target", "https://api.kumpa.fi", "--confirm-staging"],
      "api.kumpa.fi is production: the load smoke never runs there",
    ],
    [
      ["--target", "http://api.staging.kumpa.fi", "--confirm-staging"],
      neither("api.staging.kumpa.fi"),
    ],
    [["--target", "https://other.api.staging.kumpa.fi"], neither("other.api.staging.kumpa.fi")],
    // staging by the name it had first (ADR-072): one name, so a run's numbers are of one address
    [
      ["--target", "https://api.staging.kuutti.app", "--confirm-staging"],
      neither("api.staging.kuutti.app"),
    ],
    [["--target", "http://localhost.example.com:3000"], neither("localhost.example.com:3000")],
    [
      ["--target", `${STAGING}/health`, "--confirm-staging"],
      "--target is the API's origin alone, with no path",
    ],
    [
      ["--target", credentialed],
      "--target carries credentials; the load smoke takes none in an address",
    ],
    [["--target", "nonsense"], "--target is no address"],
    [["--target"], "--target takes a value"],
    [["--target", "--rates", "1"], "--target takes a value"],
    [["--target="], "--target takes a value"],
    [["--target", " "], "--target takes a value"],
    [["--target", local, "--target", local], "--target is given twice"],
    [
      ["--target", local, "--confirm-staging", "--confirm-staging"],
      "--confirm-staging is given twice",
    ],
    [["--target", local, "--confirm-staging=yes"], "--confirm-staging takes no value"],
    [["--self-test=1"], "--self-test takes no value"],
    [["--target", local, "--rates", "0"], rates("0")],
    [["--target", local, "--rates", "1,,2"], rates("nothing")],
    [["--target", local, "--rates", "50"], `local ${local} 50 60 16 1000 - 0`],
    [["--target", local, "--rates", "50.5"], rates("50.5")],
    [["--target", local, "--rates", "fast"], rates("fast")],
    [["--target", local, "--rates", "-1"], "--rates takes a value"],
    [
      ["--target", local, "--rates", "1,2,3,4,5,6,7,8,9", "--stage", "10"],
      "--rates names 9 stages; at most 8",
    ],
    [["--target", local, "--stage", "9"], "--stage wants a whole number from 10 to 300, not 9"],
    [
      ["--target", local, "--stage", "60.5"],
      "--stage wants a whole number from 10 to 300, not 60.5",
    ],
    [
      ["--target", local, "--rates", "1,2,3", "--stage", "300"],
      "the run would last 900 s; at most 600 (an access token lives fifteen minutes and is refreshed once, at the start)",
    ],
    [
      ["--target", local, "--concurrency", "65"],
      "--concurrency wants a whole number from 1 to 64, not 65",
    ],
    [
      ["--target", local, "--stop-p95", "fast"],
      "--stop-p95 wants a whole number from 50 to 10000, not fast",
    ],
    [["--target", local, "--sessions"], "--sessions takes a value"],
    [["--target", local, "--sessions", "s", "--sockets=4"], `local ${local} 0.5 60 16 1000 s 4`],
    [
      ["--target", local, "--sessions", "s", "--sockets", "200"],
      `local ${local} 0.5 60 16 1000 s 200`,
    ],
    [["--target", local, "--sessions", "s", "--sockets"], "--sockets takes a value"],
    [
      ["--target", local, "--sessions", "s", "--sockets", "0"],
      "--sockets wants a whole number from 1 to 200, not 0",
    ],
    [
      ["--target", local, "--sessions", "s", "--sockets", "201"],
      "--sockets wants a whole number from 1 to 200, not 201",
    ],
    [
      ["--target", local, "--sockets", "4"],
      "--sockets needs --sessions: a socket signs in with a session's access token",
    ],
    [
      ["--target", local, "--sessions", "s", "--decide"],
      `local ${local} 0.5 60 16 1000 s 0 decide`,
    ],
    [
      ["--target", local, "--decide"],
      "--decide needs --sessions: a card is decided by the person it was served to",
    ],
    [["--target", local, "--sessions", "s", "--decide=yes"], "--decide takes no value"],
    [["--target", local, "--sessions", "s", "--decide", "--decide"], "--decide is given twice"],
    [[...drivers, "50", "--rates=1"], `staging ${STAGING} 1 60 16 1000 - 0 decide drivers 50`],
    [
      [...drivers, "400", "--rates=1,8"],
      `staging ${STAGING} 1,8 60 16 1000 - 0 decide drivers 400`,
    ],
    [drivers, "--staging-drivers takes a value"],
    [[...drivers, "300", "--staging-drivers=300"], "--staging-drivers is given twice"],
    ...["49", "401", "50.5", "many"].map((count): [string[], string] => [
      [...drivers, count],
      `--staging-drivers wants a whole number from 50 to 400, not ${count}`,
    ]),
    [["--target", STAGING, "--decide", "--staging-drivers=50"], confirm],
    [["--target", local, "--decide", "--staging-drivers=50"], driverFlags],
    [[...staging, "--staging-drivers=50"], driverFlags],
    [[...staging, "--decide"], "on staging --decide requires --staging-drivers"],
    [[...staging, "--decide", "--sessions=s"], "on staging --decide requires --staging-drivers"],
    [[...drivers, "300", "--sessions=s"], "--staging-drivers cannot be combined with --sessions"],
    [[...drivers, "299", "--rates=6,1"], driverRate],
    [[...drivers, "400", "--rates=12"], driverRate],
    [["--target", local, "--verbose=1"], "unknown option --verbose"],
    [
      ["--target", local, "extra"],
      "unexpected argument: every option is named (--target, --sessions, --staging-drivers, --rates, --stage, --sockets, --concurrency, --stop-p95, --decide, --confirm-staging)",
    ],
    [
      ["--target", local],
      "APP_ENV is production: the load smoke never runs there",
      { APP_ENV: "production" },
    ],
    [[], "APP_ENV is production: the load smoke never runs there", { APP_ENV: "production" }],
    [
      ["--target", STAGING, "--confirm-staging"],
      "APP_ENV says development, and the target is staging",
      { APP_ENV: "development" },
    ],
    [
      ["--target", local],
      "APP_ENV says staging, and the target is this computer",
      { APP_ENV: "staging" },
    ],
    [["--target", local], `local ${local} 0.5 60 16 1000 - 0`, { APP_ENV: "test" }],
    [
      ["--target", STAGING, "--confirm-staging"],
      `staging ${STAGING} 0.5 60 16 1000 - 0`,
      { APP_ENV: "staging" },
    ],
    // Attacks (#380): each row tries what must be refused, and the row after it is its control.
    // attack: production on a port of its own is not production by name, and is driven
    [
      ["--target", "https://api.kuutti.app:8443"],
      "api.kuutti.app is production: the load smoke never runs there",
    ],
    // control: this computer on that port
    [["--target", "http://localhost:8443"], "local http://localhost:8443 0.5 60 16 1000 - 0"],
    // attack: another port of staging's host, which is not the API, is taken for staging
    [
      ["--target", "https://api.staging.kumpa.fi:8443", "--confirm-staging"],
      neither("api.staging.kumpa.fi:8443"),
    ],
    // control, of the row above and of the row below: staging with the port that is its own
    [
      ["--target", "https://api.staging.kumpa.fi:443", "--confirm-staging"],
      `staging ${STAGING} 0.5 60 16 1000 - 0`,
    ],
    // attack: a host whose name only begins with staging's is taken for staging
    [
      ["--target", "https://api.staging.kumpa.fi.example.org", "--confirm-staging"],
      neither("api.staging.kumpa.fi.example.org"),
    ],
    // attack: staging is driven on a confirmation that is mistyped
    [["--target", STAGING, "--confirm_staging"], "unknown option --confirm_staging"],
    // control: the confirmation as it is written
    [["--target", STAGING, "--confirm-staging"], `staging ${STAGING} 0.5 60 16 1000 - 0`],
    // attack: production's APP_ENV in capitals is not production, and the run goes ahead
    [
      ["--target", local],
      "APP_ENV says Production, and the target is this computer",
      { APP_ENV: "Production" },
    ],
    // control: a developer's APP_ENV
    [["--target", local], `local ${local} 0.5 60 16 1000 - 0`, { APP_ENV: "development" }],
    // attack: a rate past the cap, written in hexadecimal, is taken
    [["--target", local, "--rates", "0x33"], rates("0x33")],
    // control: the cap itself, written the same way
    [["--target", local, "--rates", "0x32"], `local ${local} 50 60 16 1000 - 0`],
    // attack: eight stages a second longer than the run may last are taken
    [
      ["--target", local, "--rates", "1,1,1,1,1,1,1,1", "--stage", "76"],
      "the run would last 608 s; at most 600 (an access token lives fifteen minutes and is refreshed once, at the start)",
    ],
    // control: eight stages of the longest the run may last
    [
      ["--target", local, "--rates", "1,1,1,1,1,1,1,1", "--stage", "75"],
      `local ${local} 1,1,1,1,1,1,1,1 75 16 1000 - 0`,
    ],
  ];
  for (const [argv, want, env] of lines)
    expect(`parseArgs ${JSON.stringify(argv)}`, outcome(argv, env), want);
  if (outcome(["--target", credentialed]).includes("secret")) {
    failures.push("a refusal printed the password of an address");
  }

  const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
  const unsorted = [30, 10, 20];
  const sums: Array<[string, number | null, number | null]> = [
    ["p95 of nothing", percentile([], 95), null],
    ["p50 of one", percentile([7], 50), 7],
    ["p99 of one", percentile([7], 99), 7],
    ["p50 of 1..100", percentile(hundred, 50), 50],
    ["p95 of 1..100", percentile(hundred, 95), 95],
    ["p99 of 1..100", percentile(hundred, 99), 99],
    ["p100 of 1..100", percentile(hundred, 100), 100],
    ["p95 of 1..20", percentile(hundred.slice(0, 20), 95), 19],
    ["p50 unsorted", percentile(unsorted, 50), 20],
    ["p95 of one slow in four", percentile([10, 10, 10, 1000], 95), 1000],
    ["p50 of one slow in four", percentile([10, 10, 10, 1000], 50), 10],
    [
      "p99.9 of 1..1000",
      percentile(
        Array.from({ length: 1000 }, (_, i) => i + 1),
        99.9,
      ),
      999,
    ],
  ];
  for (const [what, got, want] of sums) expect(what, got, want);
  expect("percentile leaves its input alone", unsorted, [30, 10, 20]);

  const shape = (plan: ReturnType<typeof planOf>) => [
    plan.thumbEvery,
    plan.queueEvery,
    plan.ceiling.toFixed(3),
    plan.neededLimit,
  ];
  // Public only: 0.25 public requests a visit, 40 % of 120 a minute: 48 / 15.
  expect(
    "plan without sessions",
    shape(
      planOf(
        { rates: [0.5], stageSeconds: 60, concurrency: 16, sockets: 0 },
        { addressLimit: 120, personLimit: 0, accounts: 0, photosMax: 0 },
      ),
    ),
    [1, 1, "3.200", 19],
  );
  // Seven accounts of six photos over 90 visits: the photos screen every second visit, the queue
  // on every one (8.6 reads a minute of each person against 40 % of the alarm's 30), 9.5
  // signed-in requests a visit; the accounts bind, 7 * 48 / 570 against (48 - 16) / 15 with the
  // sixteen in flight the address holds; one visit a second needs 81.4 a minute of each person,
  // / 0.4.
  expect(
    "plan with seven accounts",
    shape(
      planOf(
        { rates: [0.5, 1], stageSeconds: 60, concurrency: 16, sockets: 0 },
        { addressLimit: 120, personLimit: 120, accounts: 7, photosMax: 6 },
      ),
    ),
    [2, 1, "0.589", 204],
  );
  // The limit raised to 1000 for the run: 720 visits, the photos screen on every eleventh, the
  // queue on every fifth, since six visits a second would be 51.4 reads a minute of each person,
  // 5.84 signed-in requests a visit; the accounts bind, 7 * 400 / 350.2, and six visits a second
  // need 300.1 a minute of each person, / 0.4.
  expect(
    "plan with a raised limit",
    shape(
      planOf(
        { rates: [2, 4, 6], stageSeconds: 60, concurrency: 32, sockets: 0 },
        { addressLimit: 1000, personLimit: 1000, accounts: 7, photosMax: 6 },
      ),
    ),
    [11, 5, "7.996", 751],
  );
  // The same with four sockets for each of the seven accounts: their 28 upgrades stay on the
  // address, (400 - 32 - 28) / 15, which still does not bind.
  expect(
    "plan with a raised limit and sockets",
    shape(
      planOf(
        { rates: [2, 4, 6], stageSeconds: 60, concurrency: 32, sockets: 28 },
        { addressLimit: 1000, personLimit: 1000, accounts: 7, photosMax: 6 },
      ),
    ),
    [11, 5, "7.996", 751],
  );
  // Under the default limit the 28 upgrades take nearly all the address's share, (48 - 16 - 28) /
  // 15; one visit a second needs 81.4 a minute of each person, / 0.4.
  expect(
    "plan with sockets under the default limit",
    shape(
      planOf(
        { rates: [0.5, 1], stageSeconds: 60, concurrency: 16, sockets: 28 },
        { addressLimit: 120, personLimit: 120, accounts: 7, photosMax: 6 },
      ),
    ),
    [2, 1, "0.267", 204],
  );
  // Forty take more than all of it: nothing is allowed, and half a visit a second needs
  // (7.5 + 56) / 0.4.
  expect(
    "plan with more sockets than the address's share",
    shape(
      planOf(
        { rates: [0.5], stageSeconds: 60, concurrency: 16, sockets: 40 },
        { addressLimit: 120, personLimit: 120, accounts: 10, photosMax: 6 },
      ),
    ),
    [1, 1, "0.000", 159],
  );
  // One account without photos: the queue on every fifth visit, 6.2 requests a visit (the photos
  // screen's list on each) against its 40 % of 120, 48 / 372.
  expect(
    "plan of an account without photos",
    shape(
      planOf(
        { rates: [1], stageSeconds: 60, concurrency: 16, sockets: 0 },
        { addressLimit: 120, personLimit: 120, accounts: 1, photosMax: 0 },
      ),
    ),
    [1, 5, "0.129", 930],
  );
  // A run that decides, three hundred synthetic people: each is served a page on every visit at
  // six visits a second (1.2 pages a minute, 40 % of the alarm's 300 cards in ten minutes), 23
  // requests a visit (five, the read and its ten decisions, the photos screen's seven); the
  // address binds, (1200 - 32) / 15, and six visits a second need (90 + 32) / 0.4 of it.
  expect(
    "plan of a run that decides",
    shape(
      planOf(
        { rates: [1, 2, 4, 6], stageSeconds: 60, concurrency: 32, sockets: 0, decide: true },
        { addressLimit: 3000, personLimit: 3000, accounts: 300, photosMax: 6 },
      ),
    ),
    [1, 1, "77.867", 305],
  );
  // Fifty people are a walk a second: at one visit a second a page on every visit; 50 * 400 /
  // (23 * 60) of each person binds.
  expect(
    "plan of fifty people deciding at a visit a second",
    shape(
      planOf(
        { rates: [1], stageSeconds: 60, concurrency: 16, sockets: 0, decide: true },
        { addressLimit: 1000, personLimit: 1000, accounts: 50, photosMax: 6 },
      ),
    ),
    [1, 1, "14.493", 78],
  );
  // At two a second the same fifty would be served 480 cards in ten minutes each: a page on
  // every second visit, 17.5 requests a visit, 50 * 400 / (17.5 * 60).
  expect(
    "plan of fifty people deciding at two visits a second",
    shape(
      planOf(
        { rates: [1, 2], stageSeconds: 60, concurrency: 16, sockets: 0, decide: true },
        { addressLimit: 1000, personLimit: 1000, accounts: 50, photosMax: 6 },
      ),
    ),
    [1, 2, "19.048", 115],
  );
  // Three people at 2.1 visits a second would be served 4,200 cards in ten minutes each, 35
  // times the alarm's share exactly: a page on one visit in 35, and not in 36 for a hair of
  // binary arithmetic; the photos screen on every fifth, 5 + 11 / 35 + 7 / 5 requests a visit.
  expect(
    "plan of three people deciding at 2.1 visits a second",
    shape(
      planOf(
        { rates: [2.1], stageSeconds: 60, concurrency: 16, sockets: 0, decide: true },
        { addressLimit: 1000, personLimit: 1000, accounts: 3, photosMax: 6 },
      ),
    ),
    [5, 35, "2.979", 705],
  );
  // The same fifty deciding nothing read the queue on every visit: only the alarm on cards
  // spaces a run that decides.
  expect(
    "plan of fifty people who decide nothing",
    shape(
      planOf(
        { rates: [1, 2], stageSeconds: 60, concurrency: 16, sockets: 0 },
        { addressLimit: 1000, personLimit: 1000, accounts: 50, photosMax: 6 },
      ),
    ),
    [1, 1, "25.600", 115],
  );

  const outcomes: Array<[Route, number, string, Outcome]> = [
    [ROUTES.exchange, 401, "auth_code_used", "ok"],
    [ROUTES.exchange, 401, "unreadable", "unexpected"],
    [ROUTES.exchange, 200, "", "unexpected"],
    [ROUTES.gate, 200, "", "ok"],
    [ROUTES.gate, 401, "session_expired", "signed-out"],
    [ROUTES.counter, 401, "unauthenticated", "signed-out"],
    [ROUTES.counter, 429, "rate_limited", "limited"],
    [ROUTES.thumb, 429, "photo_budget_exceeded", "limited"],
    [ROUTES.gate, 503, "unreadable", "server"],
    [ROUTES.thumb, 404, "not_found", "unexpected"],
    [ROUTES.decision, 200, "", "ok"],
    [ROUTES.decision, 409, "your_turn_limit", "unexpected"],
    [ROUTES.decision, 404, "not_found", "unexpected"],
    [ROUTES.decision, 429, "like_budget_exceeded", "limited"],
  ];
  for (const [route, status, code, want] of outcomes) {
    expect(`outcomeOf ${route.name} ${status} ${code}`, outcomeOf(route, status, code), want);
  }
  expect(
    "codeOf an envelope",
    codeOf({ error: { code: "auth_code_used", message: "m", requestId: "r" } }),
    "auth_code_used",
  );
  expect("codeOf something else", codeOf({ token: "x" }), "unreadable");
  expect(
    "codeOf a code of another shape",
    codeOf({ error: { code: "Bearer abc", message: "m", requestId: "r" } }),
    "unreadable",
  );
  expect(
    "nobody's code has the exchange's shape",
    AuthExchangeRequest.safeParse(nobodysCode()).success,
    true,
  );

  const result = (over: Partial<StageResult>): StageResult => ({
    rate: 1,
    planned: 100,
    started: 100,
    dropped: 0,
    parts: 175,
    held: 0,
    requests: 500,
    errors: 0,
    timeouts: 0,
    urls: 0,
    rps: 8,
    p50: 20,
    p95: 100,
    p99: 200,
    max: 300,
    queueP95: null,
    byRoute: [],
    problems: [],
    decided: { pages: 0, ended: 0, cards: 0, likes: 0, skipped: 0 },
    pagesPerSecond: 0,
    ...over,
  });
  expect("a stage that holds", bendOf(result({}), 1000), null);
  expect("a stage at its p95", bendOf(result({ p95: 1000 }), 1000), null);
  expect("a slow stage", bendOf(result({ p95: 1000.6 }), 1000), "p95 1001 ms is over 1000");
  expect("a stage at 1 % errors", bendOf(result({ errors: 5 }), 1000), null);
  expect("a stage of errors", bendOf(result({ errors: 6 }), 1000), "6 of 500 answers were errors");
  expect(
    "a stage of dropped visits",
    bendOf(result({ dropped: 2 }), 1000),
    "2 of 100 visits were dropped: every request slot was busy",
  );
  expect("a stage that held a part back", shortOf(result({ held: 1 })), null);
  expect(
    "a stage that held parts back",
    shortOf(result({ held: 2 })),
    "2 of 175 parts of its visits were held back for a resting budget",
  );

  const sample = (route: Route, ms: number): Sample => ({
    route: route.name,
    ms,
    outcome: "ok",
    label: `${route.name} 200`,
  });
  // Nine quick answers, a timeout and a refused connection: the timeout is the p95, counted at
  // the timeout, and was not answered; the refused connection took no time.
  const summary = summarise(
    [
      ...Array.from({ length: 8 }, () => sample(ROUTES.gate, 10)),
      sample(ROUTES.thumb, 20),
      unanswered(ROUTES.thumb, "timeout"),
      unanswered(ROUTES.profile, "unreachable"),
    ],
    2,
  );
  expect(
    "a stage's summary",
    [
      summary.requests,
      summary.errors,
      summary.timeouts,
      summary.urls,
      summary.rps,
      summary.p50,
      summary.p95,
      summary.max,
      summary.queueP95,
    ],
    [11, 2, 1, 2, 4.5, 10, REQUEST_TIMEOUT_MS, REQUEST_TIMEOUT_MS, null],
  );
  expect(
    "the read's own p95",
    summarise([sample(ROUTES.queue, 400), sample(ROUTES.queue, 300), sample(ROUTES.gate, 900)], 1)
      .queueP95,
    400,
  );
  const cards = [{ position: 3 }, { position: 4, card: { displayName: "kept nowhere" } }];
  const read = { day: "2026-12-23", entries: cards, likesLeft: 2 };
  const pages: Array<[string, unknown, ReturnType<typeof pageOf>]> = [
    ["a page", read, { day: "2026-12-23", positions: [3, 4], likesLeft: 2 }],
    [
      "a queue at its end",
      { ...read, entries: [] },
      { day: "2026-12-23", positions: [], likesLeft: 2 },
    ],
    ["no queue", { ...read, entries: null }, null],
    ["a read with no day", { ...read, day: "today" }, null],
    ["a read with no likes left said", { ...read, likesLeft: undefined }, null],
    ["a read with likes below none", { ...read, likesLeft: -1 }, null],
    ["a card at no place", { ...read, entries: [{ position: 0 }] }, null],
    ["a card that is no card", { ...read, entries: [null] }, null],
    ["an answer that is no object", "cards", null],
    ["no answer", null, null],
  ];
  for (const [what, json, want] of pages) expect(`pageOf ${what}`, pageOf(json), want);
  expect(
    "pageOf more cards than a page",
    pageOf({ ...read, entries: Array.from({ length: 12 }, (_, i) => ({ position: i + 1 })) })
      ?.positions.length,
    QUEUE_PAGE,
  );
  expect("a stage's p95 by route", summary.byRoute, [
    "GET /gate 10 ms",
    "GET /photos/{id}/thumb 10000 ms",
    "GET /profile -",
  ]);
  expect("a stage's problems", summary.problems, [
    "GET /photos/{id}/thumb timeout ×1",
    "GET /profile unreachable ×1",
  ]);

  const api = (raw: string) => new URL(raw);
  const apis: Array<[string, string, boolean]> = [
    [STAGING, `${STAGING}/`, true],
    ["http://localhost:3000", "http://127.0.0.1:3000", true],
    ["http://[::1]:3000", "http://localhost:3000", true],
    ["http://localhost:3000", "http://localhost:3001", false],
    ["http://localhost:3000", STAGING, false],
    ["https://localhost:3000", "http://localhost:3000", false],
  ];
  for (const [a, b, want] of apis) expect(`sameApi ${a} ${b}`, sameApi(api(a), api(b)), want);

  sessionFileChecks(expect);
  const runs = await standInRuns(expect);
  for (const failure of failures) console.error(`✖ self-test: ${failure}`);
  if (failures.length > 0) process.exit(1);
  console.log(
    `✔ load-smoke self-test: ${checks} checks, ${lines.length} of them command lines, ${runs} runs against a stand-in`,
  );
  process.exit(0);
}

/** The atomic writer keeps unrelated entries intact and removes its own staging files. */
function sessionFileChecks(expect: (what: string, got: unknown, want: unknown) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "kuutti-session-files-"));
  try {
    const ordinary = join(dir, "ordinary");
    for (const lines of [
      ["# dummy header", "dummy first", ""],
      ["dummy second", "# comment"],
    ]) {
      writeSessions(ordinary, lines);
      expect(
        "session replacement preserves exact bytes",
        readFileSync(ordinary, "utf8"),
        lines.join("\n"),
      );
      expect("session replacement is owner-only", statSync(ordinary).mode & 0o777, 0o600);
      expect("session replacement leaves no staging entry", readdirSync(dir), ["ordinary"]);
    }
    for (const kind of ["regular", "symlink", "hardlink"] as const) {
      const caseDir = join(dir, kind);
      mkdirSync(caseDir);
      const file = join(caseDir, "sessions");
      const legacy = `${file}.${process.pid}.tmp`;
      const sentinel = join(caseDir, "sentinel");
      writeFileSync(sentinel, "dummy unrelated bytes");
      chmodSync(sentinel, 0o666);
      if (kind === "symlink") symlinkSync(sentinel, legacy);
      else if (kind === "hardlink") linkSync(sentinel, legacy);
      else {
        writeFileSync(legacy, "dummy unrelated bytes");
        chmodSync(legacy, 0o666);
      }
      writeSessions(file, ["dummy replacement"]);
      expect(
        `${kind}: unrelated content survives`,
        readFileSync(sentinel, "utf8"),
        "dummy unrelated bytes",
      );
      expect(`${kind}: old temporary entry survives`, existsSync(legacy), true);
      if (existsSync(legacy)) {
        expect(
          `${kind}: old temporary bytes survive`,
          readFileSync(legacy, "utf8"),
          "dummy unrelated bytes",
        );
      }
      expect(`${kind}: destination is a regular file`, lstatSync(file).isFile(), true);
      expect(`${kind}: destination is owner-only`, statSync(file).mode & 0o777, 0o600);
      expect(`${kind}: exact replacement bytes`, readFileSync(file, "utf8"), "dummy replacement");
    }
    const longName = join(dir, "s".repeat(246));
    writeSessions(longName, ["dummy long-name replacement"]);
    expect(
      "a long destination basename still works",
      readFileSync(longName, "utf8"),
      "dummy long-name replacement",
    );
    const previousUmask = process.umask(0);
    try {
      writeSessions(ordinary, ["dummy permissive-umask replacement"]);
      expect("a permissive umask keeps owner-only mode", statSync(ordinary).mode & 0o777, 0o600);
    } finally {
      process.umask(previousUmask);
    }
    const blocked = join(dir, "nonempty-directory");
    mkdirSync(blocked);
    writeFileSync(join(blocked, "sentinel"), "dummy preserved bytes");
    const entries = readdirSync(dir).sort();
    let failed = false;
    try {
      writeSessions(blocked, ["dummy replacement"]);
    } catch {
      failed = true;
    }
    expect("rename failure propagates", failed, true);
    expect(
      "rename failure preserves the destination",
      readFileSync(join(blocked, "sentinel"), "utf8"),
      "dummy preserved bytes",
    );
    expect("rename failure removes its staging entry", readdirSync(dir).sort(), entries);
    failed = false;
    try {
      writeSessions(join(dir, "missing-parent", "sessions"), ["dummy replacement"]);
    } catch {
      failed = true;
    }
    expect("creation failure propagates", failed, true);
    expect("creation failure leaves no staging entry", readdirSync(dir).sort(), entries);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Runs of execute against a stand-in API on 127.0.0.1, each guard by what it answers and what the
 * stand-in was asked: a whole run, the refusals before any load, the stops, the rests. Nothing
 * leaves this computer.
 */
async function standInRuns(
  expect: (what: string, got: unknown, want: unknown) => void,
): Promise<number> {
  const dir = mkdtempSync(join(tmpdir(), "kuutti-load-smoke-"));
  let runs = 0;
  const part = () => randomBytes(32).toString("base64url");
  /** A refresh token's shape (ADR-059): the session's secret, a dot, the part a refresh replaces. */
  const token = () => `${part()}.${part()}`;
  const sessionsFile = (name: string, text: string, mode = 0o600) => {
    const path = join(dir, name);
    writeFileSync(path, text);
    chmodSync(path, mode);
    return path;
  };
  const ours = (target: URL, ...lines: string[]) =>
    [`# target ${target.origin}`, ...lines, ""].join("\n");
  /** One run: its exit, what it printed, and the file it was given after it. */
  const drive = async (
    target: URL,
    sessions: string | undefined,
    over: Partial<Options> = {},
    input = Readable.from([]),
    hash: Io["hash"] = () => expect("unexpected staging handoff", true, false),
  ): Promise<{ status: number; out: string[]; printed: string }> => {
    runs += 1;
    const out: string[] = [];
    const status = await execute(
      {
        target,
        kind: "local",
        sessions,
        rates: [4],
        stageSeconds: 1,
        concurrency: 4,
        stopP95: 1000,
        sockets: 0,
        decide: false,
        ...over,
      },
      { log: (line) => out.push(line), hash, input },
    );
    return { status, out, printed: out.join("\n") };
  };
  const times = (seen: string[], route: string) => seen.filter((r) => r === route).length;
  try {
    // A whole run: one live session, a comment, one that has ended and is commented out.
    const live = token();
    const ended = token();
    const a = await standIn([live]);
    const fileA = sessionsFile("a", ours(a.url, live, "# a comment", ended));
    const runA = await drive(a.url, fileA);
    await a.close();
    const rotated = readFileSync(fileA, "utf8").split("\n");
    expect("a whole run's exit", runA.status, 0);
    expect(
      "the file after the run",
      [
        rotated.length,
        rotated[0],
        a.refresh.has(rotated[1] ?? ""),
        rotated[2],
        rotated[3] === `# ended ${new Date().toISOString().slice(0, 10)}: ${ended}`,
      ],
      [5, `# target ${a.url.origin}`, true, "# a comment", true],
    );
    expect("the file's mode after the run", statSync(fileA).mode & 0o777, 0o600);
    expect(
      "an ended session is named by its line",
      runA.out.includes(
        "load-smoke: the session on line 4 has ended and is commented out; sign that person in again (capacity.md)",
      ),
      true,
    );
    const secrets = [live, ended, ...a.refresh, ...a.access, a.accountId, ...a.photoIds];
    expect(
      "a token or an id in the output",
      secrets.filter((secret) => runA.printed.includes(secret)).length,
      0,
    );
    expect("the routes of a whole run", [...new Set(a.seen)].sort(), [
      "GET /auth/session",
      "GET /gate",
      "GET /health",
      "GET /onboarding",
      "GET /openapi.json",
      "GET /photos",
      "GET /photos/{id}/thumb",
      "GET /ponds/counter",
      "GET /profile",
      "GET /queue/today",
      "POST /auth/exchange",
      "POST /auth/refresh",
    ]);
    // Four visits, each with the photos screen (two photos, 4 * 2 / 60 rounds up to every visit):
    // the profile's list and the screen's own, after the one that counted the photos.
    expect(
      "the photo lists and URLs of a whole run",
      [times(a.seen, "GET /photos"), times(a.seen, "GET /photos/{id}/thumb")],
      [9, 8],
    );
    // One account at four visits a second would read the queue 240 times a minute, past its alarm:
    // on one visit in twenty, so once in these four.
    expect(
      "the queue's reads of a whole run",
      [
        times(a.seen, "GET /queue/today"),
        runA.out.some((line) =>
          line.includes("the queue read on one visit in 20, under its alarm"),
        ),
      ],
      [1, true],
    );
    expect(
      "the row of a whole run",
      runA.out.some((line) =>
        /^\| \d{4}-\d{2}-\d{2} \| \| 0\.0\.0-test \(abc1234\) \| local \| 1 · 1 · 60000 \| 1 in 1 · 2\.00 \| - \| - \| 4 · [\d.]+ · \d+ \| - \| /.test(
          line,
        ),
      ),
      true,
    );

    // Production withholds its contract: nothing past the two questions, the file untouched.
    const kept = token();
    const b = await standIn([kept], { production: true });
    const fileB = sessionsFile("b", ours(b.url, kept));
    expect("production's exit", (await drive(b.url, fileB)).status, 1);
    await b.close();
    expect("what production was asked", b.seen, ["GET /health", "GET /openapi.json"]);
    expect("the file production left", readFileSync(fileB, "utf8"), ours(b.url, kept));

    // The address's window spent on the contract (#630): refused with its wait, not as production.
    const w = await standIn([], {
      twist: (route) =>
        route === "GET /openapi.json"
          ? { status: 429, code: "rate_limited", retryAfter: 42, remaining: 0 }
          : undefined,
    });
    const runW = await drive(w.url, undefined);
    await w.close();
    expect(
      "a spent window's refusal",
      [runW.status, w.seen, runW.out],
      [
        1,
        ["GET /health", "GET /openapi.json"],
        [
          `load-smoke: the API at ${w.url.host} refused /openapi.json, this address's window spent: ask again in 42 s; nothing was sent`,
        ],
      ],
    );

    // What answers is not Kuutti's API: refused after the one question.
    const n = await standIn([], {
      twist: (route) =>
        route === "GET /health" ? { status: 200, json: { status: "ok" } } : undefined,
    });
    const runN = await drive(n.url, undefined);
    await n.close();
    expect(
      "a stranger's refusal",
      [runN.status, n.seen, runN.out],
      [1, ["GET /health"], [`load-smoke: what answers at ${n.url.host} is not Kuutti's API`]],
    );

    // A limit too small for the rate: refused once the address's budget is read, before a stage.
    const e = await standIn([token()], { twist: () => ({ limit: 10, remaining: 9 }) });
    const fileE = sessionsFile("e", ours(e.url, [...e.refresh][0] ?? ""));
    const runE = await drive(e.url, fileE);
    await e.close();
    expect("an over-budget run's exit", runE.status, 1);
    expect("what an over-budget run asked", e.seen, [
      "GET /health",
      "GET /openapi.json",
      "POST /auth/refresh",
      "GET /auth/session",
      "GET /photos",
      "GET /ponds/counter",
    ]);
    expect(
      "an over-budget run's refusal",
      [
        runE.out
          .at(-1)
          ?.startsWith(
            "load-smoke: 4 visits a second is more than the budgets allow: at most 0.00 with 1 account under a limit of 10 a minute",
          ),
        runE.out.some((line) => line.startsWith("load-smoke: stage")),
      ],
      [true, false],
    );

    // A 429 in the middle stops the run, and says its numbers are no measurement.
    const c = await standIn([token()], {
      twist: (route) => (route === "GET /gate" ? { status: 429, code: "rate_limited" } : undefined),
    });
    const fileC = sessionsFile("c", ours(c.url, [...c.refresh][0] ?? ""));
    const runC = await drive(c.url, fileC);
    await c.close();
    expect(
      "a refused run",
      [
        runC.status,
        runC.out.some((line) => line.startsWith("load-smoke: stopped: GET /gate 429 rate_limited")),
      ],
      [2, true],
    );

    // A session that ends during the run stops it at its first 401.
    const f = await standIn([token()], {
      twist: (route) =>
        route === "GET /profile" ? { status: 401, code: "session_expired" } : undefined,
    });
    const fileF = sessionsFile("f", ours(f.url, [...f.refresh][0] ?? ""));
    const runF = await drive(f.url, fileF);
    await f.close();
    expect(
      "a signed-out run",
      [
        runF.status,
        times(f.seen, "GET /profile"),
        runF.out.some((line) =>
          line.startsWith(
            "load-smoke: stopped: GET /profile 401 session_expired: a session ended during the run",
          ),
        ),
      ],
      [2, 1, true],
    );

    // Server errors: the run stops sending at the third, and the stage has bent there.
    const g = await standIn([token()], {
      twist: (route) => (route === "GET /gate" ? { status: 500, code: "internal" } : undefined),
    });
    const fileG = sessionsFile("g", ours(g.url, [...g.refresh][0] ?? ""));
    const runG = await drive(g.url, fileG, { rates: [8] });
    await g.close();
    expect(
      "a run of server errors",
      [
        runG.status,
        times(g.seen, "GET /gate") < 8,
        runG.out.some((line) =>
          /^load-smoke: held at no stage; bent at 8: \d+ server errors or unanswered requests \(the run stops sending at the third/.test(
            line,
          ),
        ),
      ],
      [0, true, true],
    );

    // The address's budget under half on a public answer rests the public parts for a window:
    // the stage sent less than its rate, and is no measurement.
    const h = await standIn([], {
      twist: (route) => (route === "POST /auth/exchange" ? { remaining: 10 } : undefined),
    });
    const runH = await drive(h.url, undefined, { rates: [8] });
    await h.close();
    expect(
      "a run whose address rests",
      [
        runH.status,
        times(h.seen, "GET /ponds/counter"),
        times(h.seen, "POST /auth/exchange"),
        runH.out.some((line) =>
          /^load-smoke: held at no stage; the stage at 8 is no measurement: \d+ of \d+ parts of its visits were held back/.test(
            line,
          ),
        ),
      ],
      [0, 1, 1, true],
    );

    // A person's budget under half rests that account: the same, and the row says so.
    const i = await standIn([token()], {
      twist: (route) => (route === "GET /onboarding" ? { remaining: 10 } : undefined),
    });
    const fileI = sessionsFile("i", ours(i.url, [...i.refresh][0] ?? ""));
    const runI = await drive(i.url, fileI);
    await i.close();
    expect(
      "a run whose person rests",
      [
        runI.status,
        times(i.seen, "GET /onboarding"),
        runI.out.some((line) => /\| - \| not measured at 4 \(\d+ of \d+ parts/.test(line)),
      ],
      [0, 1, true],
    );

    // A whole run holding four sockets on its one account: each signs in with a token the run
    // was given, resumes nothing, answers the ping, and is closed by the run before it returns.
    const held = await standIn([token()]);
    const fileHeld = sessionsFile("s1", ours(held.url, [...held.refresh][0] ?? ""));
    const runHeld = await drive(held.url, fileHeld, { sockets: 4 });
    const closedBeforeReturn = held.sockets.map((socket) => socket.closedWith);
    await held.close();
    expect(
      "a run with sockets: its exit and upgrades",
      [runHeld.status, times(held.seen, "GET /ws")],
      [0, 4],
    );
    expect(
      "a run with sockets: what each socket said, masked",
      held.sockets.map((socket) => [...socket.said, socket.masked]),
      Array.from({ length: 4 }, () => ["auth", "resume 0", "pong", true]),
    );
    expect(
      "a run with sockets: each closed before the run returned",
      closedBeforeReturn,
      [1000, 1000, 1000, 1000],
    );
    expect(
      "a run with sockets: what it printed",
      [
        runHeld.out.includes(
          "load-smoke: 4 sockets open round 1 account, held idle through the run",
        ),
        runHeld.out.some((line) => line.startsWith("  ") && line.endsWith("; 4 of 4 sockets open")),
        runHeld.out.some((line) =>
          /^\| .+ \| 1 · 1 · 60000 \| 1 in 1 · 2\.00 \| - \| 4 of 4 \| 4 · [\d.]+ · \d+ \| - \| /.test(
            line,
          ),
        ),
      ],
      [true, true, true],
    );

    // More sockets than four for each account the sessions are of: refused before any load.
    const many = await standIn([token()]);
    const fileMany = sessionsFile("s2", ours(many.url, [...many.refresh][0] ?? ""));
    const runMany = await drive(many.url, fileMany, { sockets: 5 });
    await many.close();
    expect(
      "too many sockets",
      [runMany.status, runMany.out.at(-1), many.seen],
      [
        1,
        "load-smoke: 5 sockets is more than 4 for each of the 1 account the sessions are of: at most 4. The API holds five an account and closes the oldest for a sixth, which must never be a persona's own phone; more test persons signed in lift it",
        [
          "GET /health",
          "GET /openapi.json",
          "POST /auth/refresh",
          "GET /auth/session",
          "GET /photos",
        ],
      ],
    );

    // A socket whose auth is refused: the run stops before the first stage, with the code alone.
    const unauthenticated = await standIn([token()], { socket: "refuse-auth" });
    const fileUnauthenticated = sessionsFile(
      "s3",
      ours(unauthenticated.url, [...unauthenticated.refresh][0] ?? ""),
    );
    const runUnauthenticated = await drive(unauthenticated.url, fileUnauthenticated, {
      sockets: 1,
    });
    await unauthenticated.close();
    expect(
      "a socket refused its auth",
      [
        runUnauthenticated.status,
        runUnauthenticated.out.at(-1),
        unauthenticated.sockets.map((socket) => [...socket.said, socket.closedWith]),
        unauthenticated.seen.includes("GET /onboarding"),
      ],
      [
        2,
        "load-smoke: stopped before the first stage: socket 1 of 1 did not open: closed with 1008 (unauthenticated)",
        [["auth", 1008]],
        false,
      ],
    );

    // An upgrade refused outright, as the address's limiter would: Node's client says no more.
    const limited = await standIn([token()], { socket: "refuse-upgrade" });
    const fileLimited = sessionsFile("s4", ours(limited.url, [...limited.refresh][0] ?? ""));
    const runLimited = await drive(limited.url, fileLimited, { sockets: 1 });
    await limited.close();
    expect(
      "a refused upgrade",
      [runLimited.status, runLimited.out.at(-1), times(limited.seen, "GET /ws")],
      [
        2,
        "load-smoke: stopped before the first stage: socket 1 of 1 did not open: its upgrade was refused, or its connection failed",
        1,
      ],
    );

    // A socket the server drops during the run stops it: no measurement, no row.
    const dropped = await standIn([token()], { socket: "drop" });
    const fileDropped = sessionsFile("s5", ours(dropped.url, [...dropped.refresh][0] ?? ""));
    const runDropped = await drive(dropped.url, fileDropped, { sockets: 1 });
    await dropped.close();
    expect(
      "a socket dropped during the run",
      [
        runDropped.status,
        runDropped.out.at(-1),
        runDropped.out.some((line) => line.startsWith("| ")),
      ],
      [
        2,
        "load-smoke: stopped: socket 1 of 1 was lost during the run: closed with 1006. These numbers are not a measurement.",
        false,
      ],
    );

    // Frames outside the contract are counted, and the run goes on.
    const stray = await standIn([token()], { socket: "outside" });
    const fileStray = sessionsFile("s6", ours(stray.url, [...stray.refresh][0] ?? ""));
    const runStray = await drive(stray.url, fileStray, { sockets: 1 });
    await stray.close();
    expect(
      "frames outside the contract",
      [
        runStray.status,
        runStray.out.some((line) =>
          line.endsWith("; 1 of 1 sockets open, 2 frames from them outside the contract"),
        ),
        stray.sockets.map((socket) => socket.said),
      ],
      [0, true, [["auth", "resume 0", "pong"]]],
    );
    const socketRuns = [runHeld, runMany, runUnauthenticated, runLimited, runDropped, runStray];
    const socketSecrets = [held, many, unauthenticated, limited, dropped, stray].flatMap((api) => [
      ...api.refresh,
      ...api.access,
      api.accountId,
      ...api.photoIds,
    ]);
    expect(
      "a token, an id or a frame in the output of the runs with sockets",
      [...socketSecrets, STRAY].filter((secret) =>
        socketRuns.some((run) => run.printed.includes(secret)),
      ).length,
      0,
    );

    // A whole run that decides (#686): its one read goes through the page, a like for the first
    // card and a pass for the nine after it, and the row says how often and how fast.
    const walked = await standIn([token()]);
    const synthetic = (api: { url: URL; refresh: Set<string> }, ...more: string[]) =>
      ours(api.url, SYNTHETIC_LINE, ...api.refresh, ...more);
    const runWalked = await drive(walked.url, sessionsFile("w1", synthetic(walked)), {
      decide: true,
    });
    await walked.close();
    expect(
      "a run that decides: its exit, its read and its decisions",
      [
        runWalked.status,
        times(walked.seen, ROUTES.queue.name),
        times(walked.seen, ROUTES.decision.name),
        walked.queue.decided,
      ],
      [0, 1, QUEUE_PAGE, ["1 like", ...[2, 3, 4, 5, 6, 7, 8, 9, 10].map((at) => `${at} pass`)]],
    );
    // One account at four visits a second would be served 24,000 cards in ten minutes: a page on
    // one visit in two hundred, the alarm on cards binding ten times sooner than the one on reads.
    expect(
      "a run that decides: what it printed",
      [
        runWalked.out.some((line) =>
          line.includes(
            "the queue read on one visit in 200, under its alarms, each read going through its cards, a like for the first and a pass for the rest",
          ),
        ),
        runWalked.out.some((line) =>
          /^ {2}decided: 1 pages, [\d.]+ a second, the read's p95 \d+ ms; 10 cards, 1 of them likes$/.test(
            line,
          ),
        ),
        runWalked.out.some((line) =>
          /^\| .+ \| 1 · 1 · 60000 \| 1 in 1 · 2\.00 \| 1 in 200 · [\d.]+ · \d+ \| - \| 4 · [\d.]+ · \d+ \| - \| /.test(
            line,
          ),
        ),
      ],
      [true, true, true],
    );
    expect(
      "a token, an id or a card in the output of a run that decides",
      [...walked.refresh, ...walked.access, walked.accountId, STRAY].filter((secret) =>
        runWalked.printed.includes(secret),
      ).length,
      0,
    );
    // The same run with no --decide reads the queue and decides nothing.
    const unwalked = await standIn([token()]);
    const runUnwalked = await drive(unwalked.url, sessionsFile("w2", synthetic(unwalked)));
    await unwalked.close();
    expect(
      "a run of synthetic people that decides nothing",
      [
        runUnwalked.status,
        times(unwalked.seen, ROUTES.decision.name),
        runUnwalked.out.some((line) => line.startsWith("  decided:")),
      ],
      [0, 0, false],
    );

    // Pages decided outside a stage, one account of the stand-in's each.
    const walker = (api: Awaited<ReturnType<typeof standIn>>) => {
      const run: Run = {
        base: api.url,
        accounts: [],
        sockets: { asked: 0, open: 0, outside: 0, all: [], closing: false },
        thumbEvery: 1,
        queueEvery: 1,
        decide: true,
        decided: { pages: 0, ended: 0, cards: 0, likes: 0, skipped: 0 },
        slots: slots(4),
        anonymousRestUntil: 0,
        samples: [],
        parts: 0,
        held: 0,
        serverErrors: 0,
        stop: null,
        visits: 0,
      };
      const access = api.grant();
      const account: Account = {
        access: [access],
        visits: 0,
        urlsLeft: 0,
        restUntil: 0,
        deciding: false,
        passing: false,
      };
      const problems = () =>
        run.samples.filter((taken) => taken.outcome !== "ok").map((taken) => taken.label);
      return { run, account, problems, page: () => decidePage(run, account, access) };
    };
    const refusedDecision = (nth: number, status: number, code: string) => ({
      twist: (route: string, asked: number) =>
        route === ROUTES.decision.name && asked === nth ? { status, code } : undefined,
    });
    const passes = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, i) => `${from + i} pass`);

    // Two pages in a row: the second read finds no card left and is served the next ten, and each
    // page's first card is liked.
    const two = await standIn([]);
    const twoPages = walker(two);
    await twoPages.page();
    await twoPages.page();
    await two.close();
    expect(
      "two pages",
      [twoPages.run.decided, two.queue.decided, twoPages.problems()],
      [
        { pages: 2, ended: 0, cards: 20, likes: 2, skipped: 0 },
        ["1 like", ...passes(2, 10), "11 like", ...passes(12, 20)],
        [],
      ],
    );

    // The day's likes used up: the next page is passed whole, and no like is sent to be refused.
    const spent = await standIn([], { queue: { likes: 1 } });
    const spentPages = walker(spent);
    await spentPages.page();
    await spentPages.page();
    await spent.close();
    expect(
      "a page with no like left",
      [spentPages.run.decided.likes, spent.queue.decided.slice(9, 12), spentPages.run.stop],
      [1, ["10 pass", "11 pass", "12 pass"], null],
    );

    // A like refused (conversations waiting on the person's turn): the card is passed, so the
    // page is decided whole, and the account likes nobody from then on.
    const turn = await standIn([], refusedDecision(0, 409, "your_turn_limit"));
    const turnPages = walker(turn);
    await turnPages.page();
    await turnPages.page();
    await turn.close();
    expect(
      "a refused like",
      [turnPages.run.decided, turn.queue.decided, turnPages.problems(), turnPages.account.passing],
      [
        { pages: 2, ended: 0, cards: 20, likes: 0, skipped: 0 },
        passes(1, 20),
        [`${ROUTES.decision.name} 409 your_turn_limit`],
        true,
      ],
    );

    // A pass refused (the card gone): the page is left there, and the next read is served what
    // is left of it, with no walk.
    const gone = await standIn([], refusedDecision(3, 404, "not_found"));
    const gonePages = walker(gone);
    await gonePages.page();
    const afterLeaving = [...gone.queue.decided];
    await gonePages.page();
    await gone.close();
    expect(
      "a refused pass",
      [afterLeaving, gone.queue.decided.slice(3), gonePages.run.decided, gonePages.problems()],
      [
        ["1 like", "2 pass", "3 pass"],
        ["4 like", ...passes(5, 10)],
        { pages: 2, ended: 0, cards: 10, likes: 2, skipped: 0 },
        [`${ROUTES.decision.name} 404 not_found`],
      ],
    );

    // The day ended between the read and its decisions, at midnight in Finland: the like and the
    // pass after it are refused, and nothing more is asked of that page.
    const midnight = await standIn([], {
      twist: (route) =>
        route === ROUTES.decision.name ? { status: 409, code: "day_ended" } : undefined,
    });
    const midnightPage = walker(midnight);
    await midnightPage.page();
    await midnight.close();
    expect(
      "a page whose day ended",
      [times(midnight.seen, ROUTES.decision.name), midnightPage.run.decided.cards],
      [2, 0],
    );

    // A read that would overlap the account's last page is skipped, and counted.
    const busy = await standIn([]);
    const busyPages = walker(busy);
    await Promise.all([busyPages.page(), busyPages.page()]);
    await busy.close();
    expect(
      "a read while the last page is being decided",
      [busyPages.run.decided, times(busy.seen, ROUTES.queue.name), busyPages.account.deciding],
      [{ pages: 1, ended: 0, cards: 10, likes: 1, skipped: 1 }, 1, false],
    );

    // No queue (matching not open for the person, or a profile not complete): no page, said so.
    const closed = await standIn([], { queue: { closed: true } });
    const closedPage = walker(closed);
    await closedPage.page();
    await closed.close();
    expect(
      "a read with no queue",
      [closedPage.run.decided.pages, closed.seen, closedPage.problems()],
      [0, [ROUTES.queue.name], [`${ROUTES.queue.name} 200 with no queue to decide`]],
    );

    // A pool of three: the page after them has no card, the queue at its end.
    const small = await standIn([], { queue: { pool: 3 } });
    const smallPages = walker(small);
    await smallPages.page();
    await smallPages.page();
    await small.close();
    expect(
      "the queue's end",
      [smallPages.run.decided, smallPages.problems()],
      [{ pages: 2, ended: 1, cards: 3, likes: 1, skipped: 0 }, []],
    );

    // A read nobody answers as expected decides nothing.
    const broken = await standIn([], {
      twist: (route) =>
        route === ROUTES.queue.name ? { status: 500, code: "internal" } : undefined,
    });
    const brokenPage = walker(broken);
    await brokenPage.page();
    await broken.close();
    expect(
      "a read answered with an error",
      [brokenPage.run.decided.pages, broken.seen, brokenPage.run.serverErrors],
      [0, [ROUTES.queue.name], 1],
    );

    // A 429 on a decision stops the whole run, as on any route: nothing after it is sent.
    const over = await standIn([token()], refusedDecision(1, 429, "rate_limited"));
    const runOver = await drive(over.url, sessionsFile("w3", synthetic(over)), { decide: true });
    await over.close();
    expect(
      "a decision refused with a 429",
      [
        runOver.status,
        runOver.out
          .at(-1)
          ?.startsWith(
            `load-smoke: stopped: ${ROUTES.decision.name} 429 rate_limited: a budget the run keeps under half is spent`,
          ),
        times(over.seen, ROUTES.decision.name),
        runOver.out.some((line) => line.startsWith("| ")),
      ],
      [2, true, 2, false],
    );

    // --decide without the line that says whose the sessions are: refused before anybody is
    // asked, whatever else the file says in a comment.
    const persona = await standIn([token()]);
    const unmarked: Array<[string, string]> = [
      ["no line", ours(persona.url, ...persona.refresh)],
      [
        "a comment that is not the line",
        ours(persona.url, `${SYNTHETIC_LINE} of staging`, ...persona.refresh),
      ],
    ];
    for (const [what, text] of unmarked) {
      const file = sessionsFile("w4", text);
      const run = await drive(persona.url, file, { decide: true });
      expect(
        `--decide and ${what}: refused`,
        [
          run.status,
          run.out.length,
          run.out[0]?.includes(
            `--decide is for synthetic people alone, and ${file} does not say its sessions are theirs`,
          ),
          readFileSync(file, "utf8") === text,
        ],
        [1, 1, true, true],
      );
    }
    await persona.close();
    expect("what --decide without the line asked", persona.seen, []);

    // The operator copies hashes only. The stand-in accepts a bearer only when it matches one.
    const stagingRun = async (
      input: Readable,
      behaviour: Parameters<typeof standIn>[1] = {},
      actors: "distinct" | "duplicate" | "outside" = "distinct",
    ) => {
      const drivers = new Map<string, string>();
      let population: string[] = [];
      const api = await standIn([], { candidate: () => population.at(-1), ...behaviour, drivers });
      const hashes: string[] = [];
      const run = await drive(
        api.url,
        undefined,
        { kind: "staging", stagingDrivers: 50, rates: [1], decide: true },
        input,
        (hash) => {
          hashes.push(hash);
          if (hashes.length !== 50) return;
          population = loadAccountIds(hashes);
          for (const [i, digest] of hashes.entries()) {
            const id = population[actors === "duplicate" ? 0 : i];
            if (id) drivers.set(digest, actors === "outside" && i === 49 ? api.accountId : id);
          }
        },
      );
      await api.close();
      expect(
        "only distinct SHA-256 digests on stdout",
        [hashes.length, drivers.size, hashes.every((hash) => /^[0-9a-f]{64}$/.test(hash))],
        [50, 50, true],
      );
      const sensitive = [
        ...api.access,
        api.accountId,
        ...population,
        ...api.photoIds,
        ...hashes,
        STRAY,
      ];
      expect(
        "no staging token, id or digest in the report",
        sensitive.some((value) => run.printed.includes(value)),
        false,
      );
      expect("no staging refresh", times(api.seen, "POST /auth/refresh"), 0);
      return { ...run, seen: api.seen, accessCount: api.access.size, decisions: api.queue.decided };
    };
    const ready = () => Readable.from(["ready\n"]);
    const staged = await stagingRun(ready());
    expect(
      "staging drivers are all checked before a complete page is decided",
      [
        staged.status,
        staged.out[0],
        staged.accessCount,
        staged.seen.slice(0, 2),
        times(staged.seen, "GET /auth/session"),
        times(staged.seen, "GET /photos"),
        times(staged.seen, ROUTES.queue.name),
        times(staged.seen, ROUTES.decision.name),
        staged.printed.includes("| staging | 50 · 50 · 60000 | 1 in 1 · 2.00 | 1 in 1 ·"),
      ],
      [
        0,
        "After staging confirms the drivers, type ready and press Enter.",
        50,
        ["GET /health", "GET /openapi.json"],
        50,
        52,
        1,
        10,
        true,
      ],
    );
    expect("only the first staging card gets a like", staged.decisions, [
      "1 like",
      ...passes(2, 10),
    ]);
    for (const candidate of [() => undefined, () => randomUUID()]) {
      const protectedCard = await stagingRun(ready(), { candidate });
      expect(
        "a staging card without a known fixture id gets a pass",
        [
          protectedCard.status,
          protectedCard.decisions,
          protectedCard.printed.includes("passed instead of liking: 1 "),
        ],
        [0, passes(1, 10), true],
      );
    }
    const brokenInput = Readable.from(
      (async function* () {
        yield "rea";
        throw new Error("read failed");
      })(),
    );
    for (const input of [Readable.from([]), Readable.from(["no\nready\n"]), brokenInput]) {
      const refused = await stagingRun(input);
      expect("no confirmation, no traffic", [refused.status, refused.seen], [1, []]);
    }
    const degraded = await stagingRun(ready(), { production: true });
    expect(
      "no bearer without the contract",
      [degraded.status, degraded.seen],
      [1, ["GET /health", "GET /openapi.json"]],
    );
    const endedDriver = await stagingRun(ready(), {
      twist: (route, n) =>
        route === "GET /auth/session" && n === 49
          ? { status: 401, code: "session_expired" }
          : undefined,
    });
    expect(
      "one expired staging driver refuses the entire run",
      [endedDriver.status, endedDriver.out.at(-1), endedDriver.seen.at(-1)],
      [1, "load-smoke: /auth/session answered 401 session_expired", "GET /auth/session"],
    );
    const duplicate = await stagingRun(ready(), {}, "duplicate");
    expect(
      "duplicate staging accounts refused",
      [duplicate.status, duplicate.out.at(-1), duplicate.seen.at(-1)],
      [1, "load-smoke: staging drivers must each have a distinct account", "GET /auth/session"],
    );
    const outside = await stagingRun(ready(), {}, "outside");
    expect(
      "even one staging driver outside the run is refused",
      [outside.status, outside.out.at(-1), outside.seen.at(-1)],
      [1, "load-smoke: a staging driver is outside this run's population", "GET /auth/session"],
    );
    for (const photoIssue of ["missing", "pending"] as const) {
      const incomplete = await stagingRun(ready(), { photoIssue });
      expect(
        `staging drivers with a ${photoIssue} photo refused`,
        [incomplete.status, incomplete.out.at(-1), incomplete.seen.at(-1)],
        [1, "load-smoke: each staging driver must have exactly two approved photos", "GET /photos"],
      );
    }
    const tight = await stagingRun(ready(), { twist: () => ({ limit: 10, remaining: 9 }) });
    expect(
      "staging still checks its plan",
      [tight.status, tight.seen.at(-1)],
      [1, "GET /ponds/counter"],
    );
    const stale = await stagingRun(ready(), { shortSession: true });
    expect(
      "even one driver too close to expiry prevents the first visit",
      [stale.status, stale.out.at(-1), stale.seen.at(-1)],
      [
        1,
        "load-smoke: staging sessions need time for all stages plus 30 seconds; clean up and start a fresh run",
        "GET /ponds/counter",
      ],
    );

    // Four hundred synthetic people at most, fifty of anybody else.
    const caps = await standIn([]);
    const fileOf = (count: number, ...first: string[]) =>
      sessionsFile(
        `c${count}${first.length}`,
        ours(caps.url, ...first, ...Array.from({ length: count }, token)),
      );
    expect(
      "401 synthetic sessions",
      readSessions(fileOf(401, SYNTHETIC_LINE), caps.url),
      `${join(dir, "c4011")} holds 401 sessions; at most 400 of synthetic people`,
    );
    expect(
      "400 synthetic sessions",
      typeof readSessions(fileOf(400, SYNTHETIC_LINE), caps.url),
      "object",
    );
    expect(
      "51 sessions",
      readSessions(fileOf(51), caps.url),
      `${join(dir, "c510")} holds 51 sessions; at most 50`,
    );
    const fifty = readSessions(fileOf(50), caps.url);
    expect(
      "50 sessions",
      typeof fifty === "string" ? fifty : [fifty.tokens.length, fifty.synthetic],
      [50, false],
    );
    await caps.close();

    // The opening refreshes are the address's: three of them against a window of five are more
    // than its 40 %, refused before any is sent; two are not.
    const narrow = (tokens: string[]) =>
      standIn(tokens, {
        twist: (route) => (route === "GET /openapi.json" ? { limit: 5 } : undefined),
      });
    const three = await narrow([token(), token(), token()]);
    const fileThree = sessionsFile("w5", synthetic(three));
    const runThree = await drive(three.url, fileThree, { decide: true });
    await three.close();
    expect(
      "more opening refreshes than the address's share",
      [runThree.status, runThree.out.at(-1), three.seen],
      [
        1,
        "load-smoke: 3 sessions' opening refreshes are more than 40 % of this address's window of 5 a minute (ADR-026): at most 2 sessions, or a rate-limit-per-minute of at least 8 for the run (the maintainer's, ADR-026 §5); nothing was sent",
        ["GET /health", "GET /openapi.json"],
      ],
    );
    const pair = await narrow([token(), token()]);
    const runPair = await drive(pair.url, sessionsFile("w6", synthetic(pair)), { decide: true });
    await pair.close();
    expect(
      "opening refreshes within the address's share",
      [runPair.status, times(pair.seen, "POST /auth/refresh")],
      [0, 2],
    );

    // Refused before anybody is asked: each file a run must not take.
    const idle = await standIn([]);
    const one = token();
    const tree = join(dir, "tree");
    mkdirSync(join(tree, "sub"), { recursive: true });
    writeFileSync(join(tree, ".git"), "gitdir: elsewhere\n");
    const refusals: Array<[string, string, string]> = [
      [
        "a file others can read",
        sessionsFile("d", ours(idle.url, one), 0o644),
        "can be read by others: chmod 600 it",
      ],
      [
        "a token twice",
        sessionsFile("j", ours(idle.url, one, one)),
        "holds a token of the session of line 2: two refresh tokens of one session presented end it (reuse, ADR-059)",
      ],
      [
        "two tokens of one session",
        sessionsFile("j2", ours(idle.url, one, `${one.slice(0, 43)}.${part()}`)),
        "holds a token of the session of line 2: two refresh tokens of one session presented end it (reuse, ADR-059)",
      ],
      [
        "a line that is no token",
        sessionsFile("k", ours(idle.url, "not-a-token")),
        "is not a refresh token",
      ],
      [
        "a token of the shape before ADR-059, one part",
        sessionsFile("k2", ours(idle.url, part())),
        "is not a refresh token",
      ],
      [
        "another API's file",
        sessionsFile("o", ["# target http://127.0.0.1:1", one, ""].join("\n")),
        `holds sessions of 127.0.0.1:1, and the target is ${idle.url.host}`,
      ],
      [
        "a file without its API",
        sessionsFile("p", `${one}\n`),
        'names no API: its first line is "# target <origin>" (docs/runbooks/capacity.md)',
      ],
      [
        "a file in this checkout",
        join(ROOT, "load-sessions"),
        `inside the git work tree ${ROOT}; keep it outside every one, where git cannot take it`,
      ],
      [
        "a file in another work tree",
        join(tree, "sub", "sessions"),
        `inside the git work tree ${tree}; keep it outside every one, where git cannot take it`,
      ],
    ];
    for (const [what, file, refusal] of refusals) {
      const before = existsSync(file) ? readFileSync(file, "utf8") : null;
      const run = await drive(idle.url, file);
      expect(
        `${what}: refused`,
        [run.status, run.out.length, run.out[0]?.endsWith(refusal)],
        [1, 1, true],
      );
      expect(`${what}: the file`, existsSync(file) ? readFileSync(file, "utf8") : null, before);
    }
    // Attacks on the file (#380): each expectation tries a file that must be refused (it is read as
    // a refusal, a string), and the one after it is its control (it is read as sessions).
    const read = (file: string, target: URL = idle.url) => typeof readSessions(file, target);
    const linked = join(dir, "linked-sessions");
    const linkedTarget = join(tree, "sessions");
    writeFileSync(linkedTarget, ours(idle.url, one), { mode: 0o600 });
    symlinkSync(linkedTarget, linked);
    expect("a link into another work tree", read(linked), "string");
    // attack: a file its owner's group can read is taken
    expect(
      "a file a group can read",
      read(sessionsFile("g", ours(idle.url, one), 0o640)),
      "string",
    );
    // control: the same file, its owner's alone
    expect("that file, its owner's alone", read(sessionsFile("g2", ours(idle.url, one))), "object");
    // attack: sessions of the API on the port beside the target's are sent to the target
    const beside = new URL(`http://127.0.0.1:${Number(idle.url.port) - 1}`);
    expect("the API on the port beside", read(sessionsFile("q", ours(beside, one))), "string");
    // control: this computer's API by another of its names, on the target's port
    const named = new URL(`http://localhost:${idle.url.port}`);
    expect("this API by another name", read(sessionsFile("q2", ours(named, one))), "object");
    await idle.close();
    expect("what the refused files asked", idle.seen, []);
    return runs;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

type Twist = {
  status?: number;
  code?: string;
  json?: unknown;
  limit?: number;
  remaining?: number;
  retryAfter?: number;
};
/**
 * How the stand-in's socket misbehaves: it refuses the upgrade (as the address's limiter would),
 * refuses the auth, drops every connection at the first visit's signed-in part, or says two
 * things outside the contract before its ready.
 */
type SocketTwist = "refuse-upgrade" | "refuse-auth" | "drop" | "outside";

/**
 * Kuutti's API as far as a run asks it: every answer from the contract, the budgets roomy, unless
 * a twist answers a route (by template, and how many times it was asked before) otherwise. Its
 * socket is RFC 6455 by hand (the root has no WebSocket server, and needs none): the handshake,
 * masked frames in, unmasked frames out, the closing handshake; no fragments, no extensions.
 */
async function standIn(
  refreshTokens: string[],
  behaviour: {
    production?: boolean;
    /** A staging job receives the access hashes only, one for each synthetic account. */
    drivers?: Map<string, string>;
    candidate?: () => string | undefined;
    shortSession?: boolean;
    photoIssue?: "missing" | "pending";
    twist?: (route: string, nth: number) => Twist | undefined;
    socket?: SocketTwist;
    /** Its queue: how many people the pool holds (no end by default), the day's likes, or none. */
    queue?: { pool?: number; likes?: number; closed?: boolean };
  } = {},
) {
  const refresh = new Set(refreshTokens);
  const access = new Set<string>();
  const accountId = randomUUID();
  const photos = [0, 1].map((position) => ({
    id: randomUUID(),
    blurhash: "LEHV6nWB",
    width: 1600,
    height: 1200,
    state: behaviour.photoIssue === "pending" && position === 1 ? "pending" : "approved",
    rejectionReason: null,
    appealable: false,
    position,
    createdAt: "2026-10-01T00:00:00.000Z",
  }));
  if (behaviour.photoIssue === "missing") photos.pop();
  const later = "2026-12-31T00:00:00.000Z";
  // The one account's day: the places served and not yet decided, and what was decided, in order.
  const queue = {
    day: "2026-12-23",
    served: 0,
    undecided: [] as number[],
    likesLeft: behaviour.queue?.likes ?? 10,
    decided: [] as string[],
  };
  const seen: string[] = [];
  /** Each socket: what its client said, in order, whether every frame came masked, how it closed. */
  const sockets: Array<{ said: string[]; masked: boolean; closedWith: number | null }> = [];
  const upgraded = new Set<Duplex>();
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { pathname } = new URL(req.url ?? "/", "http://stand-in");
    const route = `${req.method} ${pathname}`
      .replace(/^GET \/photos\/[^/]+\/thumb$/, "GET /photos/{id}/thumb")
      .replace(/^PUT \/queue\/[^/]+\/entries\/[^/]+\/decision$/, ROUTES.decision.name);
    const twist = behaviour.twist?.(route, seen.filter((r) => r === route).length);
    seen.push(route);
    if (behaviour.socket === "drop" && route === "GET /onboarding") {
      for (const socket of upgraded) socket.destroy();
    }
    const answer = (status: number, json: unknown) => {
      res.writeHead(status, {
        "content-type": "application/json",
        "ratelimit-limit": String(twist?.limit ?? 60_000),
        "ratelimit-remaining": String(twist?.remaining ?? 59_990),
        ...(twist?.retryAfter === undefined ? {} : { "retry-after": String(twist.retryAfter) }),
      });
      res.end(JSON.stringify(json));
    };
    const refused = (status: number, code: string) =>
      answer(status, { error: { code, message: "refused", requestId: "stand-in" } });
    const bearer = req.headers.authorization?.replace(/^Bearer /, "") ?? "";
    if (twist?.status !== undefined) {
      return twist.json === undefined
        ? refused(twist.status, twist.code ?? "internal")
        : answer(twist.status, twist.json);
    }
    if (route === "GET /health") {
      return answer(200, {
        status: "ok",
        version: "0.0.0-test",
        commit: "abc1234",
        builtAt: later,
        source: "https://github.com/kuutti-ry/kumpa-app",
        db: "ok",
        migrations: "current",
      });
    }
    if (route === "GET /openapi.json") {
      return behaviour.production ? refused(404, "not_found") : answer(200, { openapi: "3.1.0" });
    }
    if (route === "GET /ponds/counter") return answer(200, {});
    if (route === "POST /auth/exchange") return refused(401, "auth_code_used");
    if (route === "POST /auth/refresh") {
      const presented = (JSON.parse(body) as { refreshToken?: string }).refreshToken ?? "";
      if (!refresh.delete(presented)) return refused(401, "session_revoked");
      const family = presented.split(".")[0] ?? "";
      const next = {
        access: randomBytes(32).toString("base64url"),
        refresh: `${family}.${randomBytes(32).toString("base64url")}`,
      };
      refresh.add(next.refresh);
      access.add(next.access);
      return answer(200, {
        sessionId: randomUUID(),
        accessToken: next.access,
        accessExpiresAt: later,
        refreshToken: next.refresh,
        refreshExpiresAt: later,
      });
    }
    const driver = behaviour.drivers?.get(createHash("sha256").update(bearer).digest("hex"));
    if (driver && /^[a-zA-Z0-9_-]{43}$/.test(bearer)) access.add(bearer);
    if (!access.has(bearer)) return refused(401, "unauthenticated");
    if (route === "GET /auth/session") {
      const short = behaviour.shortSession && seen.indexOf(route) === seen.length - 1;
      return answer(200, {
        sessionId: randomUUID(),
        accountId: driver ?? accountId,
        platform: "ios",
        createdAt: later,
        refreshExpiresAt: driver
          ? new Date(Date.now() + (short ? 10 : 900) * 1000).toISOString()
          : later,
      });
    }
    if (route === "GET /photos")
      return answer(200, { photos, maxPhotos: 6, tips: [], fishSpecies: null });
    if (route === "GET /photos/{id}/thumb") {
      return answer(200, {
        url: "https://media.example/thumb",
        variant: "thumb",
        expiresAt: later,
      });
    }
    const budgets = () => ({ fishToSend: false, likesLeft: queue.likesLeft, yourTurn: 0 });
    if (route === "GET /queue/today") {
      if (behaviour.queue?.closed) {
        return answer(200, { day: queue.day, entries: null, ...budgets(), likesLeft: 0 });
      }
      // The walk: with no card left, the next people of the pool, a page of them.
      const left = (behaviour.queue?.pool ?? Number.POSITIVE_INFINITY) - queue.served;
      const more = queue.undecided.length === 0 ? Math.min(QUEUE_PAGE, left) : 0;
      for (let i = 0; i < more; i++) {
        queue.served += 1;
        queue.undecided.push(queue.served);
      }
      // A card as far as a run reads one, its place; the name is there to be found in no output.
      const entries = queue.undecided.map((position) => ({
        position,
        card: { displayName: STRAY, accountId: behaviour.candidate?.() },
      }));
      return answer(200, { day: queue.day, entries, ...budgets() });
    }
    if (route === ROUTES.decision.name) {
      const [, , day, , place] = pathname.split("/");
      const position = Number(place);
      const said = QueueDecisionUpdate.safeParse(jsonOf(body));
      if (!said.success) return refused(400, "validation_failed");
      if (day !== queue.day) return refused(409, "day_ended");
      if (!queue.undecided.includes(position)) return refused(404, "not_found");
      const like = said.data.decision === "like";
      if (like && queue.likesLeft === 0) return refused(429, "like_budget_exceeded");
      if (like) queue.likesLeft -= 1;
      queue.undecided.splice(queue.undecided.indexOf(position), 1);
      queue.decided.push(`${position} ${said.data.decision}`);
      return answer(200, QueueDecisionAnswer.parse({ match: null, ...budgets() }));
    }
    if (["GET /onboarding", "GET /gate", "GET /profile"].includes(route)) {
      return answer(200, {});
    }
    return refused(404, "not_found");
  });
  server.on("upgrade", (req, socket: Duplex) => {
    seen.push(`GET ${new URL(req.url ?? "/", "http://stand-in").pathname}`);
    upgraded.add(socket);
    socket.on("close", () => upgraded.delete(socket));
    // A connection the client or the stand-in tore down: nothing to answer.
    socket.on("error", () => undefined);
    if (behaviour.socket === "refuse-upgrade") {
      socket.end(
        "HTTP/1.1 429 Too Many Requests\r\ncontent-length: 0\r\nconnection: close\r\n\r\n",
      );
      return;
    }
    const accept = createHash("sha1")
      .update(`${req.headers["sec-websocket-key"]}${WS_GUID}`)
      .digest("base64");
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: ${accept}\r\n\r\n`,
    );
    const record = { said: [] as string[], masked: true, closedWith: null as number | null };
    sockets.push(record);
    let closing = false;
    const say = (frame: unknown) =>
      socket.write(
        wsFrame(0x1, Buffer.from(typeof frame === "string" ? frame : JSON.stringify(frame))),
      );
    const close = (code: number) => {
      if (closing) return;
      closing = true;
      const payload = Buffer.alloc(2);
      payload.writeUInt16BE(code);
      socket.write(wsFrame(0x8, payload));
    };
    let buffered = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      for (let frame = wsRead(buffered); frame; frame = wsRead(buffered)) {
        buffered = buffered.subarray(frame.size);
        record.masked &&= frame.masked;
        if (frame.opcode === 0x8) {
          record.closedWith = frame.payload.length >= 2 ? frame.payload.readUInt16BE(0) : 1005;
          close(record.closedWith);
          socket.end();
          return;
        }
        if (frame.opcode !== 0x1) continue;
        const said = ClientFrame.safeParse(jsonOf(frame.payload.toString("utf8")));
        if (!said.success) {
          record.said.push("outside");
          say({ type: "error", code: "bad_frame" });
          close(1008);
        } else if (said.data.type === "auth") {
          const known = access.has(said.data.token);
          record.said.push(known ? "auth" : "auth with a token nobody was given");
          if (behaviour.socket === "outside") {
            say({ type: "hello", note: STRAY });
            say(`no JSON ${STRAY}`);
          }
          if (!known || behaviour.socket === "refuse-auth") {
            say({ type: "error", code: "unauthenticated" });
            close(1008);
          } else {
            say({ type: "ready" });
          }
        } else if (said.data.type === "resume") {
          record.said.push(`resume ${said.data.conversations.length}`);
          say({ type: "ping" });
        } else {
          record.said.push(said.data.type);
        }
      }
    });
  });
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  const { port } = server.address() as AddressInfo;
  return {
    url: new URL(`http://127.0.0.1:${port}`),
    seen,
    refresh,
    access,
    accountId,
    photoIds: photos.map((photo) => photo.id),
    sockets,
    queue,
    /** An access token of the account's, as a refresh would give one. */
    grant: () => {
      const token = randomBytes(32).toString("base64url");
      access.add(token);
      return token;
    },
    close: () =>
      new Promise<void>((closed) => {
        // An upgraded connection is no longer the HTTP server's to close, and would hold it open.
        for (const socket of upgraded) socket.destroy();
        server.closeAllConnections();
        server.close(() => closed());
      }),
  };
}

// Every frame of a run, either way, is under 126 bytes: its length is the second byte's seven
// bits, and the stand-in reads and writes no longer one.

/** A whole frame of the stand-in's, unmasked as a server's are. */
function wsFrame(opcode: number, payload: Buffer): Buffer {
  return Buffer.concat([Buffer.from([0x80 | opcode, payload.length]), payload]);
}

/** The first whole frame in what a client sent, unmasked, or null until it has all arrived. */
function wsRead(
  buffer: Buffer,
): { opcode: number; masked: boolean; payload: Buffer; size: number } | null {
  const first = buffer[0];
  const second = buffer[1];
  if (first === undefined || second === undefined) return null;
  const masked = (second & 0x80) !== 0;
  const length = second & 0x7f;
  const size = 2 + (masked ? 4 : 0) + length;
  if (buffer.length < size) return null;
  const mask = buffer.subarray(2, 6);
  const payload = Buffer.from(buffer.subarray(size - length, size));
  if (masked) {
    for (let i = 0; i < payload.length; i++) payload[i] = (payload[i] ?? 0) ^ (mask[i % 4] ?? 0);
  }
  return { opcode: first & 0x0f, masked, payload, size };
}
