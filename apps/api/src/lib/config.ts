import { z } from "zod";
import { TRUSTED_PROXIES, type TrustedProxy } from "./rate-limit.ts";
import { loadSsmParameters } from "./ssm.ts";

const AppEnv = z.enum(["development", "test", "staging", "production"]);

/**
 * Every configuration value the process reads, validated once at boot. A
 * missing or invalid key fails the start, never a request. Secrets come from
 * SSM in deployed environments (TD-19); locally the runtime reads .env through
 * node's --env-file, and tooling never touches that file (rule 9).
 */
const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_ENV: AppEnv.default("development"),
  // Docker sets API_FAILOVER only on the supervised API host.
  API_FAILOVER: z.enum(["off", "standby", "on"]).default("off"),
  // SSM's api-mode applies to both the supervised and legacy API.
  API_MODE: z.enum(["standby", "on"]).optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal", "silent"]).default("info"),
  APP_VERSION: z.string().min(1).default("0.0.0-dev"),
  GIT_COMMIT: z.string().min(1).optional(),
  BUILT_AT: z.string().min(1).optional(),

  // Either the full URL, or the parts the SSM parameters carry (#7).
  DATABASE_URL: z.string().min(1).optional(),
  DB_HOST: z.string().min(1).optional(),
  DB_PORT: z.coerce.number().int().min(1).max(65535).default(5432),
  DB_NAME: z.string().min(1).optional(),
  DB_USER: z.string().min(1).optional(),
  DB_APP_PASSWORD: z.string().min(1).optional(),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
  // RDS certificates chain to Amazon's private RDS roots, which no system
  // store carries; the image ships the eu-central-1 bundle (certs/) and sets
  // this path, so a composed URL verifies the server's certificate and name.
  // Unset means a local Postgres: sslmode=require, no verification.
  DB_SSL_ROOT_CERT: z.string().min(1).optional(),
  MIGRATIONS_DIR: z.string().min(1).default("../../packages/db/drizzle"),

  CORS_ALLOWED_ORIGINS: z.string().optional(),

  // Object storage: the compose S3 stand-in locally (env.example), S3 through the instance role on AWS.
  S3_ENDPOINT: z.string().min(1).optional(),
  S3_REGION: z.string().min(1).default("eu-central-1"),
  S3_BUCKET: z.string().min(1).default("kuutti-media"),
  S3_ACCESS_KEY: z.string().min(1).optional(),
  S3_SECRET_KEY: z.string().min(1).optional(),
  S3_FORCE_PATH_STYLE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  // Photo delivery (#48, TD-8, ADR-005): the distribution's origin
  // (https://api.<env>.kuutti.app; objects are signed under /media/), the id
  // of our CloudFront public key, and the private half from
  // /kuutti/<env>/cloudfront-signing-key. All three or none: with them URLs
  // are CloudFront signed URLs; without them a developer's stand-in presigns its
  // own, and a deployed environment has no photos (media/wiring.ts).
  // https only: a signed URL over plain HTTP would hand the picture and its
  // signature to the network, and no CloudFront distribution speaks HTTP to us.
  MEDIA_URL_BASE: z.url({ protocol: /^https$/ }).optional(),
  CLOUDFRONT_KEY_PAIR_ID: z
    .string()
    .regex(/^[A-Z0-9]{13,20}$/, "a CloudFront public key id")
    .optional(),
  CLOUDFRONT_SIGNING_KEY: z.string().min(1).optional(),
  // sharp runs this many uploads at once; above it the upload answers 503
  // (rules/api.md Media). Defaults to the vCPU count; tests set 1.
  IMAGE_CONCURRENCY: z.coerce.number().int().min(1).max(64).optional(),
  // Photo moderation (#49, ADR-006): rekognition through the instance role on
  // AWS (the SSM parameter `moderation`), queue everywhere else, which sends
  // every photo to a person and approves nothing by itself. The voice answers'
  // check follows the same switch (ADR-086 §3): Transcribe or a person.
  MODERATION: z.enum(["rekognition", "queue"]).default("queue"),
  // Mail (#385, ADR-043): ses through the instance role on AWS (the SSM
  // parameter `mail`); log on a developer's machine and in tests, which writes
  // the message to the log so its code can be typed; off sends nothing. Unset,
  // it is log in development and test and off everywhere else.
  MAIL: z.enum(["ses", "log", "off"]).optional(),
  // The regional SQS URL and SES configuration set share a name (ADR-084).
  MAIL_FEEDBACK_QUEUE_URL: z
    .string()
    .regex(/^https:\/\/sqs\.eu-central-1\.amazonaws\.com\/\d{12}\/kuutti-(prod|staging)-mail$/)
    .optional(),
  // The sender of every message: the SES identity kumpa.fi since 24/12/2026
  // (infra/bootstrap/mail.tf; ADR-072 §7, the mail's part of the switch). The
  // instance role may still send as noreply@kuutti.app, the sender before it,
  // until that name retires (ADR-072 §8).
  MAIL_FROM: z.string().min(1).default("Kumpa <noreply@kumpa.fi>"),
  // Push (#102, ADR-055 §8): expo through Expo's push service (the SSM
  // parameter `push`); log on a developer's machine and in tests, which writes
  // the kind of each push to the log and sends nothing; off sends nothing.
  // Unset, it is log in development and test and off everywhere else.
  PUSH: z.enum(["expo", "log", "off"]).optional(),
  // Expo's enhanced push security (EAS), once the maintainer switches it on:
  // the SecureString /kuutti/<env>/expo-access-token, never a resource (ADR-001).
  EXPO_ACCESS_TOKEN: z.string().trim().min(1).optional(),
  // Where a staff bank login returns to (#49): the moderation panel's origin,
  // which is also on the CORS allowlist. Vite's dev server by default.
  ADMIN_APP_URL: z.url().default("http://localhost:5173"),

  // Bank identification (M2, docs/vendors/telia.md): the mock IdP locally, the
  // Telia broker on staging and production. The issuer's endpoints and keys come
  // from discovery at boot, never from configuration: Telia rotates its keys on
  // its own schedule and nothing is pinned (rules/api.md).
  OIDC_ISSUER: z.url().optional(),
  OIDC_CLIENT_ID: z.string().min(1).optional(),
  OIDC_REDIRECT_URI: z.url().optional(),
  // acr_values of the signed request object, mandatory under Traficom 213/2023 S:
  // loa2 in production, loatest2 in Telia's pre-production; the mock accepts any.
  // Trimmed, so a file-loaded parameter's newline is no level and a blank one
  // is refused here rather than read as "no level".
  OIDC_ACR_VALUES: z.string().trim().min(1).optional(),
  // Our two RSA private keys (PEM), from /kuutti/<env>/telia-signing-key and
  // /kuutti/<env>/telia-encryption-key: the first signs request objects and
  // client assertions, the second decrypts the ID token Telia encrypts to us.
  // Optional until the exchange lands (#33); never logged, never in .env.example.
  TELIA_SIGNING_KEY: z.string().min(1).optional(),
  TELIA_ENCRYPTION_KEY: z.string().min(1).optional(),
  // Verified links (#36): the release keystore's SHA-256 fingerprints (comma
  // separated, colon form as `eas credentials` prints them) for
  // /.well-known/assetlinks.json, and the Apple team id for the AASA. Public
  // values; unset means the file answers 404 and the return uses the scheme.
  // Set, that platform's bank login returns on the https link, /auth/return
  // on the host of OIDC_REDIRECT_URI (#184, ADR-074 §2).
  ANDROID_CERT_FINGERPRINTS: z
    .string()
    .regex(
      /^[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){31}(\s*,\s*[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){31})*$/,
      "comma-separated SHA-256 fingerprints with colons",
    )
    .optional(),
  IOS_TEAM_ID: z
    .string()
    .regex(/^[A-Z0-9]{10}$/, "ten characters")
    .optional(),
  // App Attest (ADR-069 §5). With the team id set, an attestation an iPhone
  // sends at its exchange is verified; `required` also refuses an iPhone's
  // exchange that carries none; `off` reads nothing of it, neither an
  // attestation nor the assertion a session with a key owes at a refresh: the
  // way out, without a deploy, when assertions fail for a reason that is no
  // attack. Unset reads as optional.
  IOS_ATTESTATION: z.enum(["off", "optional", "required"]).optional(),
  // The stores' listings for the one link (#574, rewards/link.ts): public
  // values, unset until each listing is out (#193), the website meanwhile.
  APP_STORE_URL: z.url({ protocol: /^https$/ }).optional(),
  PLAY_STORE_URL: z.url({ protocol: /^https$/ }).optional(),
  // Apple's provider token for campaign links (#653): public, every campaign
  // link shows it, and App Store Connect generates it only once the app has
  // analytics. Unset, a channel's iPhone goes to the store untagged.
  APP_STORE_PROVIDER_TOKEN: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{1,40}$/, "letters and digits")
    .optional(),
  // The key of HMAC-SHA256(hetu), 32 bytes as hex, from /kuutti/<env>/hetu-hmac-key
  // (rule 2: fetched at boot, never rotated, one offline copy). Without it the
  // auth routes answer 503; the login never runs with a key from anywhere else.
  // Trimmed first: a parameter loaded from a file (`--value file://…`) carries
  // the file's trailing newline, and the box must not refuse to boot over it.
  HETU_HMAC_KEY: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{64}$/i, "32 bytes as hex")
    .optional(),
  // Error reporting (#11). A DSN is public by design: /kuutti/<env>/sentry-dsn
  // is a plain String parameter. Unset means the SDK stays off.
  SENTRY_DSN: z.url().optional(),
  // Set to "true" for one deploy to prove the Sentry wiring end to end: the
  // process reports a single marked error at boot and carries on (#11). Not a
  // route: nothing outside the box can trigger it (security checklist, no
  // debug routes outside development).
  SENTRY_SELF_TEST: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  // AGPL-3.0 section 13 (#16): whoever runs a modified version as a service owes
  // its users the corresponding source. /health offers this URL with the running
  // commit, and the app and the admin panel show both. A fork that deploys
  // changes sets it to its own repository; https only, because it is a link
  // people are asked to follow.
  SOURCE_URL: z.url({ protocol: /^https$/ }).default("https://github.com/kuutti-ry/kumpa-app"),
  BODY_LIMIT_BYTES: z.coerce.number().int().min(1024).default(1_048_576),
  // Requests a minute per client address, and per person once a guard has
  // admitted the request (ADR-026 §5); SSM rate-limit-per-minute.
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).optional(),
  // Requests a minute per client address across the sign-in doors, the two
  // starts, with an IPv6 client counted by its /56 (ADR-026 §4-5); SSM
  // sign-in-rate-limit-per-minute.
  SIGN_IN_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).optional(),
  // The chat's socket (#349, ADR-031 §9): open sockets per account (the next
  // closes the oldest), the first frame's deadline, the ping's interval and
  // the pong's wait. Operational settings, not product rules, so not
  // matching_config; SSM ws-sockets-per-account and so on.
  WS_SOCKETS_PER_ACCOUNT: z.coerce.number().int().min(1).max(50).default(5),
  WS_AUTH_TIMEOUT_MS: z.coerce.number().int().min(100).max(60_000).default(5_000),
  WS_PING_INTERVAL_MS: z.coerce.number().int().min(1_000).max(300_000).default(30_000),
  WS_PONG_TIMEOUT_MS: z.coerce.number().int().min(100).max(60_000).default(10_000),
  // Whose word the rate limiter takes for the client address (#52, F19,
  // lib/rate-limit.ts). Unset: the socket in development and test, Traefik on
  // a deployed box. /kuutti/<env>/trusted-proxy says cloudfront only once the
  // box can tell Kuutti's distribution from anybody's, which admitting
  // CloudFront alone (cloudfront_only_ingress) does not (#198).
  TRUSTED_PROXY: z.enum(TRUSTED_PROXIES).optional(),
  // How the box tells Kuutti's distribution from anybody's (ADR-066): the
  // value its CloudFront Function sends as x-kuutti-origin, from the
  // SecureString /kuutti/<env>/origin-secret, written by hand and never a
  // resource (ADR-001). Two values separated by a space while one replaces
  // the other. Required with TRUSTED_PROXY=cloudfront (parseConfig).
  ORIGIN_SECRET: z.string().trim().optional(),
  // The reviewers' password (#560, ADR-081): what a store's reviewer types at
  // the lock of the app's signed-out screens, from the SecureString
  // /kuutti/<env>/review-password, written by hand and never a resource
  // (ADR-001). Two values separated by a space while one replaces the other.
  // Unset, this environment has no such way in and the route answers 404.
  REVIEW_PASSWORD: z.string().trim().optional(),
  SSM_PARAMETER_PREFIX: z.string().min(1).optional(),
});

/**
 * env.example's reviewers' password: the one a developer's machine and the
 * flows' emulators hold, so the lock's path can be walked there
 * (apps/mobile/e2e/flows/reviewers-lock.yaml). It is in the repository, so it
 * is no password anywhere else (parseConfig).
 */
export const REVIEW_PASSWORD_PLACEHOLDER = "development-only-reviewers-password";

/** Requests a minute per address and per person where SSM says nothing (ADR-026 §5). */
const RATE_LIMIT_DEFAULT = 120;
/**
 * Production's doors are tight; elsewhere looser (ADR-026 §5): a laptop's demo
 * reset signs many personas in from one address, and staging keeps sixty on
 * the maintainer's word (ADR-026 History, #198).
 */
const SIGN_IN_RATE_LIMIT_DEFAULT = { production: 10, other: 60 } as const;

export type AppEnv = z.infer<typeof AppEnv>;

/** A developer's machine or a test: the only places the placeholders and the log outlets may run (rule 2, ADR-043 §4, ADR-055 §8). */
export function developmentOrTest(appEnv: AppEnv): boolean {
  return appEnv === "development" || appEnv === "test";
}

export type Config = Omit<
  z.infer<typeof Env>,
  | "RATE_LIMIT_PER_MINUTE"
  | "SIGN_IN_RATE_LIMIT_PER_MINUTE"
  | "TRUSTED_PROXY"
  | "MAIL"
  | "PUSH"
  | "IOS_ATTESTATION"
> & {
  RATE_LIMIT_PER_MINUTE: number;
  SIGN_IN_RATE_LIMIT_PER_MINUTE: number;
  TRUSTED_PROXY: TrustedProxy;
  /** ORIGIN_SECRET's values, none when it is unset (lib/origin-proof.ts). */
  originSecrets: readonly string[];
  /** REVIEW_PASSWORD's values, none when it is unset (identity/review.ts). */
  reviewPasswords: readonly string[];
  MAIL: "ses" | "log" | "off";
  PUSH: "expo" | "log" | "off";
  /** What is asked of an iPhone (ADR-069 §5): nothing read, an attestation verified when it comes, or one required; optional when unset. */
  IOS_ATTESTATION: "off" | "optional" | "required";
  databaseUrl: string;
  corsAllowedOrigins: ReadonlySet<string>;
};

export class ConfigError extends Error {
  constructor(
    readonly missing: string[],
    readonly issues: string[],
  ) {
    super(`Invalid configuration: ${issues.join("; ")}`);
    this.name = "ConfigError";
  }
}

/** A held secret's values (lib/held-secret.ts): one, or two separated by white space while one replaces the other. */
const heldValues = (raw: string | undefined): string[] =>
  (raw ?? "").split(/\s+/).filter((value) => value !== "");

/** At most two values, each long enough that guessing it is no plan. */
const wellHeld = (values: readonly string[]): boolean =>
  values.length <= 2 && values.every((value) => value.length >= 32);

export function parseConfig(raw: Record<string, string | undefined>): Config {
  const result = Env.safeParse(raw);
  if (!result.success) {
    const missing = result.error.issues
      .filter((i) => i.code === "invalid_type" && i.input === undefined)
      .map((i) => i.path.join("."));
    const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new ConfigError(missing, issues);
  }
  const env = result.data;
  if (env.API_MODE === "on" && env.API_FAILOVER === "off") {
    throw new ConfigError([], ["API_MODE: legacy API disabled during failover"]);
  }
  if (env.API_MODE === "standby" && env.API_FAILOVER === "on") {
    throw new ConfigError([], ["API_MODE: election disabled during standby"]);
  }
  const databaseUrl = env.DATABASE_URL ?? composeDatabaseUrl(env);
  if (!databaseUrl) {
    throw new ConfigError(
      ["DATABASE_URL"],
      ["DATABASE_URL: set it, or set DB_HOST, DB_NAME, DB_USER and DB_APP_PASSWORD"],
    );
  }
  // env.example's all-zero key is for the mock IdP only; a deployed process
  // that sees it has an env file where SSM should be (rule 2).
  if (
    env.HETU_HMAC_KEY !== undefined &&
    /^0+$/.test(env.HETU_HMAC_KEY) &&
    !developmentOrTest(env.APP_ENV)
  ) {
    throw new ConfigError([], ["HETU_HMAC_KEY: the development placeholder is not a key"]);
  }
  // The staff login's return address (#49): a production box without the
  // admin-app-url parameter would send a live one-time code to localhost.
  if (env.APP_ENV === "production" && !env.ADMIN_APP_URL.startsWith("https://")) {
    throw new ConfigError(
      ["ADMIN_APP_URL"],
      ["ADMIN_APP_URL: production needs the panel's https address (SSM admin-app-url)"],
    );
  }
  // A browser origin the production API answers is the panel's or the site's
  // https host; a developer's http://localhost belongs to staging only.
  if (env.APP_ENV === "production") {
    const plain = [...allowedOrigins(env)].filter((o) => !o.startsWith("https://"));
    if (plain.length > 0) {
      throw new ConfigError([], ["CORS_ALLOWED_ORIGINS: production allows https origins only"]);
    }
  }
  const rateLimit = env.RATE_LIMIT_PER_MINUTE ?? RATE_LIMIT_DEFAULT;
  const signInRateLimit =
    env.SIGN_IN_RATE_LIMIT_PER_MINUTE ??
    (env.APP_ENV === "production"
      ? SIGN_IN_RATE_LIMIT_DEFAULT.production
      : SIGN_IN_RATE_LIMIT_DEFAULT.other);
  // Development and test never ask for an attestation: simulators, the demo
  // tools and the flows sign in there with none. And an environment that asks
  // for one must be able to hold it to the team's App ID (ADR-069 §5).
  if (env.IOS_ATTESTATION === "required") {
    if (env.APP_ENV !== "staging" && env.APP_ENV !== "production") {
      throw new ConfigError(
        ["IOS_ATTESTATION"],
        [`IOS_ATTESTATION: required is for staging and production, not ${env.APP_ENV}`],
      );
    }
    if (!env.IOS_TEAM_ID) {
      throw new ConfigError(
        ["IOS_TEAM_ID"],
        ["IOS_TEAM_ID: an attestation is held to the team's App ID (ADR-069)"],
      );
    }
  }
  // A deployed log is no place for a confirmation code (ADR-043 §4).
  if (env.MAIL === "log" && !developmentOrTest(env.APP_ENV)) {
    throw new ConfigError(["MAIL"], [`MAIL: log is for development and test, not ${env.APP_ENV}`]);
  }
  if (
    env.MAIL_FEEDBACK_QUEUE_URL &&
    (developmentOrTest(env.APP_ENV) ||
      !env.MAIL_FEEDBACK_QUEUE_URL.endsWith(
        env.APP_ENV === "production" ? "/kuutti-prod-mail" : "/kuutti-staging-mail",
      ))
  ) {
    throw new ConfigError([], ["MAIL_FEEDBACK_QUEUE_URL: wrong environment"]);
  }
  const mail = env.MAIL ?? (developmentOrTest(env.APP_ENV) ? "log" : "off");
  // As mail's: a deployed environment sends through Expo or not at all (ADR-055 §8).
  if (env.PUSH === "log" && !developmentOrTest(env.APP_ENV)) {
    throw new ConfigError(["PUSH"], [`PUSH: log is for development and test, not ${env.APP_ENV}`]);
  }
  // Production sends only with Expo's access token, so that nobody holding a
  // stored token can send to its people's phones (ADR-055 §8).
  if (env.PUSH === "expo" && env.APP_ENV === "production" && !env.EXPO_ACCESS_TOKEN) {
    throw new ConfigError(
      ["EXPO_ACCESS_TOKEN"],
      ["EXPO_ACCESS_TOKEN: production sends pushes only with Expo's access token"],
    );
  }
  const push = env.PUSH ?? (developmentOrTest(env.APP_ENV) ? "log" : "off");
  const trustedProxy: TrustedProxy =
    env.TRUSTED_PROXY ?? (developmentOrTest(env.APP_ENV) ? "none" : "traefik");
  const originSecrets = heldValues(env.ORIGIN_SECRET);
  if (!wellHeld(originSecrets)) {
    throw new ConfigError(
      [],
      ["ORIGIN_SECRET: one value of at least 32 characters, or two separated by a space (ADR-066)"],
    );
  }
  // Long, since the lock is all that stands between a store build and the
  // test environment's people (ADR-081 §3): nothing a person would guess.
  const reviewPasswords = heldValues(env.REVIEW_PASSWORD);
  if (!wellHeld(reviewPasswords)) {
    throw new ConfigError(
      [],
      [
        "REVIEW_PASSWORD: one value of at least 32 characters, or two separated by a space (ADR-081)",
      ],
    );
  }
  // As the all-zero key above: a deployed process that holds the template's
  // value has an env file where SSM should be, and a password anybody can read.
  if (reviewPasswords.includes(REVIEW_PASSWORD_PLACEHOLDER) && !developmentOrTest(env.APP_ENV)) {
    throw new ConfigError([], ["REVIEW_PASSWORD: the development placeholder is not a password"]);
  }
  // CloudFront's servers are every distribution's (ADR-008, History): with no
  // secret, no request could prove it came through Kuutti's, and the limiter
  // would put everybody in the one bucket of no address.
  if (trustedProxy === "cloudfront" && originSecrets.length === 0) {
    throw new ConfigError(
      ["ORIGIN_SECRET"],
      [
        "ORIGIN_SECRET: trusted-proxy cloudfront needs origin-secret, the proof of Kuutti's distribution (ADR-066)",
      ],
    );
  }
  return {
    ...env,
    RATE_LIMIT_PER_MINUTE: rateLimit,
    SIGN_IN_RATE_LIMIT_PER_MINUTE: signInRateLimit,
    TRUSTED_PROXY: trustedProxy,
    originSecrets,
    reviewPasswords,
    MAIL: mail,
    PUSH: push,
    IOS_ATTESTATION: env.IOS_ATTESTATION ?? "optional",
    databaseUrl,
    corsAllowedOrigins: allowedOrigins(env),
  };
}

/** From the SSM-shaped parts (#7). */
function composeDatabaseUrl(env: z.infer<typeof Env>): string | undefined {
  if (!env.DB_HOST || !env.DB_NAME || !env.DB_USER || !env.DB_APP_PASSWORD) return undefined;
  // pg treats sslmode=require as encrypt-and-verify since 8.16; with the RDS
  // bundle that verification can succeed, and verify-full also pins the host.
  const ssl = env.DB_SSL_ROOT_CERT
    ? `sslmode=verify-full&sslrootcert=${encodeURIComponent(env.DB_SSL_ROOT_CERT)}`
    : "sslmode=require";
  return `postgres://${encodeURIComponent(env.DB_USER)}:${encodeURIComponent(env.DB_APP_PASSWORD)}@${env.DB_HOST}:${env.DB_PORT}/${env.DB_NAME}?${ssl}`;
}

/**
 * Browser origins are refused unless named here (rule 8: no product web
 * surface). Development allows the Metro web target and the admin SPA's Vite
 * server; deployed environments name exactly the admin SPA and the public
 * site.
 */
function allowedOrigins(env: z.infer<typeof Env>): ReadonlySet<string> {
  if (env.CORS_ALLOWED_ORIGINS !== undefined) {
    return new Set(
      env.CORS_ALLOWED_ORIGINS.split(",")
        .map((o) => o.trim())
        .filter((o) => o.length > 0),
    );
  }
  return developmentOrTest(env.APP_ENV)
    ? new Set(["http://localhost:8081", "http://localhost:5173"])
    : new Set();
}

// TD-19, #809. A credential in Dokploy would also be in its backups. Refuse
// it even if SSM holds no such parameter, before the SDK picks credentials.
const DEPLOYED_CREDENTIALS = [
  "DATABASE_URL",
  "DB_APP_PASSWORD",
  "S3_ACCESS_KEY",
  "S3_SECRET_KEY",
  "CLOUDFRONT_SIGNING_KEY",
  "EXPO_ACCESS_TOKEN",
  "TELIA_SIGNING_KEY",
  "TELIA_ENCRYPTION_KEY",
  "HETU_HMAC_KEY",
  "ORIGIN_SECRET",
  "REVIEW_PASSWORD",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
];

/** The process may override non-secret settings, such as the log level. */
export async function loadConfig(
  raw: Record<string, string | undefined> = process.env,
): Promise<Config> {
  const appEnv = raw.APP_ENV ?? "development";
  const deployed = appEnv === "staging" || appEnv === "production";
  if (deployed) {
    const issues = DEPLOYED_CREDENTIALS.filter((key) => raw[key] !== undefined).map(
      (key) => `${key}: remove credentials from the deployed environment`,
    );
    if (issues.length > 0) throw new ConfigError([], issues);
  }
  const prefix = raw.SSM_PARAMETER_PREFIX ?? (deployed ? ssmPrefix(appEnv) : undefined);
  const fromSsm = prefix ? await loadSsmParameters(prefix) : {};
  return parseConfig({ ...fromSsm, ...raw });
}

/**
 * Parameter prefix for a deployed environment. The infrastructure names its
 * environments staging and prod (#7), so production reads /kuutti/prod/.
 */
export function ssmPrefix(appEnv: string): string {
  return `/kuutti/${appEnv === "production" ? "prod" : appEnv}/`;
}
