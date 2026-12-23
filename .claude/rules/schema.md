---
paths:
  - "packages/schema/**"
---

# Shared schema (zod) rules

Consult `https://zod.dev/llms.txt`. This package is the single source of contracts: route inputs and outputs.

- Every route contract is a zod schema exported from here and used by the API, the mobile app, and the admin panel. No app keeps its own copy.
- Schemas are strict: unknown keys rejected on input, explicit `.max()` on strings and arrays, enums for closed sets, branded ids where confusion is possible (`PhotoId` is the one today).
- Response schemas never include like counts (a person's own likes left today aside, #524), exposure counts, desirability metrics, `hetu_hmac`, or another user's `account_id` beyond what the card needs.
- Gender counts in any export schema apply the k >= 10 suppression rule. The pond counter's number and bands apply the same floor (`POND_COUNTER_K_MIN`).
- A change to a contract is held to the app builds that are out (ADR-082, #745): `pnpm check:contract`, CI's `contract` job, compares the regenerated `apps/api/openapi.json` with the `main` the change merges into and refuses what a build of that `main` cannot read or send: a route, a key or a value of an enum gone, another type, a new value of an enum or a new kind of frame in what the app reads, a field required now in what it sends. Keep the old shape beside the new one, or answer the new one only to a build that asks for it (#746). A break that is meant says so in a commit message, on a line of its own: `Contract-break: <METHOD /path, or the component> <why, and on whose word>`.
- Keep this package dependency-free apart from zod; React Native imports it.
