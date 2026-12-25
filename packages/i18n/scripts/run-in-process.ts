import { resolve } from "node:path";
import { vi } from "vitest";

// In-process command tests capture all file writes in memory.
const disk = vi.hoisted(() => ({
  files: new Map<string, string>(),
  written: new Map<string, string>(),
  made: [] as string[],
}));

vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  const missing = (path: string) =>
    Object.assign(new Error(`ENOENT: no such file or directory, open '${path}'`), {
      code: "ENOENT",
    });
  const under = (dir: string) =>
    [...disk.files.keys()].filter((path) => path.startsWith(`${dir}/`));
  const fake = {
    ...real,
    readFileSync: (path: unknown) => {
      const value = disk.files.get(String(path));
      if (value === undefined) throw missing(String(path));
      return value;
    },
    writeFileSync: (path: unknown, data: unknown) => {
      disk.written.set(String(path), String(data));
      disk.files.set(String(path), String(data));
    },
    mkdirSync: (path: unknown) => {
      disk.made.push(String(path));
    },
    readdirSync: (dir: unknown) => {
      const entries = under(String(dir)).map(
        (path) => path.slice(String(dir).length + 1).split("/")[0] as string,
      );
      if (entries.length === 0) throw missing(String(dir));
      return [...new Set(entries)].sort();
    },
    statSync: (path: unknown) => ({ isDirectory: () => under(String(path)).length > 0 }),
  };
  return { ...fake, default: fake };
});

export const ROOT = resolve(import.meta.dirname, "..");
export const REPO = resolve(ROOT, "..", "..");
export const MESSAGES = resolve(ROOT, "messages.yaml");

class Exit extends Error {
  constructor(readonly code: number | undefined) {
    super(`process.exit(${code})`);
  }
}

const SCRIPTS = {
  "build.ts": () => import("./build.ts"),
  "check.ts": () => import("./check.ts"),
  "check-ui-strings.ts": () => import("./check-ui-strings.ts"),
  "check-legal-versions.ts": () => import("./check-legal-versions.ts"),
};

type Run = { code: number | undefined; out: string[]; err: string[] };

/** Runs a command line as `node scripts/<script> ...args` would, and says what it printed and how it ended. */
export async function run(
  script: keyof typeof SCRIPTS,
  args: string[] = [],
  env: { GITHUB_ACTIONS?: string } = {},
): Promise<Run> {
  vi.resetModules();
  const result: Run = { code: 0, out: [], err: [] };
  const argv = process.argv;
  const actions = process.env.GITHUB_ACTIONS;
  process.argv = [process.execPath, resolve(ROOT, "scripts", script), ...args];
  process.env.GITHUB_ACTIONS = env.GITHUB_ACTIONS ?? "false";
  const spies = [
    vi.spyOn(console, "log").mockImplementation((...parts: unknown[]) => {
      result.out.push(parts.join(" "));
    }),
    vi.spyOn(console, "error").mockImplementation((...parts: unknown[]) => {
      result.err.push(parts.join(" "));
    }),
    vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
      throw new Exit(code);
    }) as never),
  ];
  try {
    await SCRIPTS[script]();
    result.code = Number(process.exitCode ?? 0);
  } catch (error) {
    if (!(error instanceof Exit)) throw error;
    result.code = error.code;
  } finally {
    for (const spy of spies) spy.mockRestore();
    process.exitCode = undefined;
    process.argv = argv;
    process.env.GITHUB_ACTIONS = actions;
  }
  return result;
}

// Vitest refuses to export a hoisted variable where it is declared.
export { disk };
