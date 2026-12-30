import { run } from "./cli.ts";

// The command line of cli.ts, which says what it takes. An error is one line:
// no stack, and never the signer.
try {
  await run(process.argv.slice(2), {
    env: process.env,
    say: (line) => console.log(line),
    now: () => new Date(),
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
