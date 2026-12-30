import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { askForOut } from "./phone.ts";
import { daysLeft, openSigner } from "./signature.ts";
import { signAgain, signExport } from "./update.ts";

/**
 * What the workflows run (ADR-088 §4 and §7), with Node alone:
 *
 *   node packages/signed-updates/src/main.ts sign  --from <export> --out <folder> --address <url> --root <crt>
 *   node packages/signed-updates/src/main.ts again --update <name> --from <history/name> --out <folder> --address <url> --root <crt>
 *   node packages/signed-updates/src/main.ts ask   --out <folder> --address <url> --root <crt>
 *   node packages/signed-updates/src/main.ts days
 *
 * `sign`, `again` and `days` read the signer, its certificate and its private
 * key, from UPDATES_SIGNER, which is never printed.
 */
const USAGE =
  "usage: main.ts sign|again|ask|days [--update <name>] [--from <dir>] [--out <dir>] [--address <url>] [--root <crt>]";
/** Long enough for a person to issue another before phones refuse this one. */
const DAYS_TO_RENEW = 60;

export async function run(
  argv: string[],
  { env, say, now }: { env: NodeJS.ProcessEnv; say: (line: string) => void; now: () => Date },
): Promise<void> {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      update: { type: "string" },
      from: { type: "string" },
      out: { type: "string" },
      address: { type: "string" },
      root: { type: "string" },
    },
  });
  const given = (name: keyof typeof values): string => {
    const value = values[name];
    if (!value) throw new Error(`--${name} is missing; ${USAGE}`);
    return value;
  };
  const secret = (): string => {
    if (!env.UPDATES_SIGNER)
      throw new Error("UPDATES_SIGNER is not set (docs/runbooks/rotation.md)");
    return env.UPDATES_SIGNER;
  };

  const [command] = positionals;
  if (command === "days") {
    const days = daysLeft(secret(), now());
    say(`the signer has ${days} days left`);
    if (days < DAYS_TO_RENEW) {
      throw new Error(
        `renew the signer: in ${days} days phones refuse every update (docs/runbooks/rotation.md)`,
      );
    }
    return;
  }
  if (command === "ask") {
    const root = readFileSync(given("root"), "utf8");
    for (const line of await askForOut(given("out"), { root, address: given("address") }))
      say(line);
    return;
  }
  if (command !== "sign" && command !== "again") throw new Error(USAGE);
  const root = readFileSync(given("root"), "utf8");
  const at = now();
  const signing = { signer: openSigner(root, secret(), at), address: given("address"), now: at };
  const { name, runtimes } =
    command === "sign"
      ? signExport(given("from"), given("out"), signing)
      : signAgain(given("update"), given("from"), given("out"), root, signing);
  say(name);
  for (const [platform, runtime] of Object.entries(runtimes)) say(`${platform} ${runtime}`);
}
