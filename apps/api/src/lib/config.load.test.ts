import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// loadConfig on a deployed box (TD-19, #7): the parameters under the
// environment's prefix, read through the instance role. Only non-secrets
// may be overridden. The SDK client is replaced: no request
// leaves the test, and what it was asked is read back.
const ssm = vi.hoisted(() => ({
  clients: [] as unknown[],
  paths: [] as string[],
  parameters: {} as Record<string, { Name: string; Value: string }[]>,
}));
vi.mock("@aws-sdk/client-ssm", () => ({
  SSMClient: class {
    constructor(config: unknown) {
      ssm.clients.push(config);
    }
    async send(command: { input: { Path: string } }) {
      ssm.paths.push(command.input.Path);
      return { Parameters: ssm.parameters[command.input.Path] ?? [] };
    }
  },
  GetParametersByPathCommand: class {
    constructor(readonly input: unknown) {}
  },
}));

// The setup file has loaded config.ts with the real SDK already (harness): load it anew.
let loadConfig: typeof import("./config.ts").loadConfig;
beforeAll(async () => {
  vi.resetModules();
  ({ loadConfig } = await import("./config.ts"));
});

const parameters = (prefix: string, values: Record<string, string>) =>
  Object.entries(values).map(([leaf, Value]) => ({ Name: `${prefix}${leaf}`, Value }));

const database = {
  "db-host": "db.internal",
  "db-name": "kuutti",
  "db-user": "kuutti_app",
  "db-app-password": "placeholder-not-a-secret",
};

// The composed URL by its parts: a connection string with a password in the
// source, placeholder or not, is what the secret scan is there to refuse.
function urlParts(databaseUrl: string) {
  const url = new URL(databaseUrl);
  return {
    user: url.username,
    password: url.password,
    host: url.host,
    database: url.pathname.slice(1),
    sslmode: url.searchParams.get("sslmode"),
  };
}

beforeEach(() => {
  ssm.clients.length = 0;
  ssm.paths.length = 0;
  ssm.parameters = {};
  vi.stubEnv("AWS_REGION", "eu-north-1");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("loadConfig", () => {
  it("reads nothing from a parameter store in development or test", async () => {
    for (const APP_ENV of [undefined, "development", "test"]) {
      const config = await loadConfig({ APP_ENV, DATABASE_URL: "postgres://localhost/kuutti" });
      expect(config.databaseUrl).toBe("postgres://localhost/kuutti");
    }
    expect(ssm.clients).toEqual([]);
  });

  it.each([
    ["staging", "/kuutti/staging/"],
    ["production", "/kuutti/prod/"],
  ])(
    "on %s reads %s through a client of the configured region, and composes the database from it",
    async (APP_ENV, prefix) => {
      ssm.parameters[prefix] = parameters(prefix, {
        ...database,
        "admin-app-url": "https://admin.kuutti.app",
      });
      const config = await loadConfig({ APP_ENV });
      expect(ssm.paths).toEqual([prefix]);
      expect(ssm.clients).toEqual([{ region: "eu-north-1" }]);
      expect(config.APP_ENV).toBe(APP_ENV);
      expect(urlParts(config.databaseUrl)).toEqual({
        user: "kuutti_app",
        password: "placeholder-not-a-secret",
        host: "db.internal:5432",
        database: "kuutti",
        sslmode: "require",
      });
    },
  );

  it.each(["staging", "production"])(
    "on %s refuses credentials in the environment before opening SSM, naming only the key",
    async (APP_ENV) => {
      for (const key of [
        "DATABASE_URL",
        "DB_APP_PASSWORD",
        "HETU_HMAC_KEY",
        "TELIA_SIGNING_KEY",
        "TELIA_ENCRYPTION_KEY",
        "CLOUDFRONT_SIGNING_KEY",
        "S3_ACCESS_KEY",
        "S3_SECRET_KEY",
        "EXPO_ACCESS_TOKEN",
        "ORIGIN_SECRET",
        "REVIEW_PASSWORD",
        "AWS_ACCESS_KEY_ID",
        "AWS_SECRET_ACCESS_KEY",
        "AWS_SESSION_TOKEN",
      ]) {
        await expect(loadConfig({ APP_ENV, [key]: "never-print-this" })).rejects.toMatchObject({
          name: "ConfigError",
          issues: [`${key}: remove credentials from the deployed environment`],
        });
      }
      expect(ssm.clients).toEqual([]);
    },
  );

  it("refuses both valid and blank overrides of a key in the store", async () => {
    ssm.parameters["/kuutti/staging/"] = parameters("/kuutti/staging/", {
      ...database,
      "hetu-hmac-key": "ab".repeat(32),
    });
    for (const HETU_HMAC_KEY of ["cd".repeat(32), ""]) {
      await expect(loadConfig({ APP_ENV: "staging", HETU_HMAC_KEY })).rejects.toThrow(
        /^Invalid configuration: HETU_HMAC_KEY: remove credentials from the deployed environment$/,
      );
    }
    const config = await loadConfig({ APP_ENV: "staging" });
    expect(config.HETU_HMAC_KEY).toBe("ab".repeat(32));
  });

  it("lets the process override non-secret settings in the parameter store", async () => {
    ssm.parameters["/kuutti/staging/"] = parameters("/kuutti/staging/", {
      ...database,
      "log-level": "debug",
    });
    const config = await loadConfig({ APP_ENV: "staging", LOG_LEVEL: "warn" });
    expect(config.LOG_LEVEL).toBe("warn");
  });

  it("a prefix given by name is read in any environment", async () => {
    ssm.parameters["/kuutti/sandbox/"] = parameters("/kuutti/sandbox/", database);
    const config = await loadConfig({
      APP_ENV: "development",
      SSM_PARAMETER_PREFIX: "/kuutti/sandbox/",
    });
    expect(ssm.paths).toEqual(["/kuutti/sandbox/"]);
    expect(config.databaseUrl).toContain("@db.internal:5432/kuutti");
  });

  it("reads the process environment when given nothing", async () => {
    vi.stubEnv("APP_ENV", "test");
    vi.stubEnv("DATABASE_URL", "postgres://localhost/from-the-environment");
    vi.stubEnv("SSM_PARAMETER_PREFIX", undefined);
    const config = await loadConfig();
    expect(config.databaseUrl).toBe("postgres://localhost/from-the-environment");
    expect(ssm.clients).toEqual([]);
  });
});
