import { defineConfig } from "vitest/config";

// No network beyond this computer: the "phone" of the tests asks a server the
// test itself starts, and the certificates come from openssl, through
// infra/scripts/updates-keys.sh, as the real ones do.
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    environment: "node",
    // RSA keys of 4,096 bits, made by openssl, take seconds on a busy runner.
    hookTimeout: 120_000,
    testTimeout: 60_000,
    // `pnpm test:coverage`.
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // main.ts is cli.ts's process: test/whole-way.test.ts starts it as CI does,
      // where v8 does not count it.
      exclude: ["src/**/*.test.ts", "src/main.ts"],
      reporter: ["text", "json-summary"],
      // ADR-021's floor, at what the package reached when it was written (#906).
      thresholds: { branches: 100, lines: 100, functions: 100, statements: 100 },
    },
  },
});
