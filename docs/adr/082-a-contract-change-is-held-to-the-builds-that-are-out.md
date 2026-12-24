# ADR-082: A change to the contract is held to the app builds that are out

- Status: accepted 2026-12-24 (#745 and #560, built as written here on the maintainer's two answers of 2026-12-23 in chat: the baseline is the `main` a change merges into, and the check refuses with a way through; accepted as written on his word of 2026-12-24 in chat, after #807 had merged; the job runs on every pull request and the ruleset does not require it, which is his to decide, Open 1)
- Date: 2026-12-23
- Follows: TD-2 (the zod contracts are the one description of what crosses between the app and the API, and EAS is the update channel, so a phone runs the JavaScript of the commit its build or its last update was cut from), ADR-003 (the types across the boundary are generated from the route contracts into `apps/api/openapi.json`; its consequence on installed builds, and its History of 2026-11-26, which left this check unchosen), ADR-021 (tests at every level, each shown able to fail), ADR-047 (the `Still-true:` line of a commit message, whose kind the `Contract-break:` line is), ADR-070 (staging follows `main` at every merge, and nothing of a pull request runs before it merges), CLAUDE.md's Git section (squash merges; the ruleset is never the agent's to touch); issues #745 and #560, pull requests #734, #746 and #760

## Context

A build on a phone is older than the API it talks to. A store build runs the JavaScript it was built with, and later the last update its channel served; either way it reads every answer and writes every request with the contracts of its own commit. Staging's API follows `main` at every merge (ADR-070) and production's follows a release tag, so the API moves on and the build does not.

That broke once. The first store builds were of 0.127.0, cut from `main` as it was on 2026-11-18. The next day #734 made Later a list: it took the star's route away and added `later` to the answer of a card decision. The builds of 0.127.0 read that answer with a strict contract, which threw on the key after the API had already recorded the decision, so every Like, Pass and Later said that it had not gone through (#745). #746 answered such a build in its old shape, and #760 made the app a tolerant reader: since 2026-11-26 it leaves out a key it does not know (ADR-003). A check in CI was one of the things #745 left open that day, and was not chosen.

On 2026-12-23 the maintainer asked for it in chat: staging and production stay in step as far as they can, so that work against staging never breaks production backwards. The same day's reviewers' lock (#560, pull request #803, not merged as this is written) makes the reason sharper: it lets a store's reviewer point a production build at staging's API, where that build's JavaScript meets whatever `main` has become.

Nothing held a pull request to this. `schema-drift` holds the document to the code, and the app's and the API's tests run both sides at one commit: each side agrees with the other as they are now, and nothing compares now with before.

## Decision

1. **One check, in CI on every pull request.** `pnpm check:contract` (`scripts/check-contract.ts`, plain Node, no dependency) compares `apps/api/openapi.json` of a change with the baseline's and names what a build of the baseline cannot live with: the route or the component, the key, what changed, and whether it breaks what the app reads or what it sends. CI's job `contract` runs it on every pull request, and the lint job runs its own cases.

2. **The baseline is the `main` a change merges into** (the maintainer's answer of 2026-12-23). In CI that is the pull request's merge commit against its first parent; on a laptop it is where the branch left `origin/main`, with `--base` for another commit. Held at every merge, each `main` is still served by every `main` after it, so a build cut from any `main` since the check began can live with every later API, but for a break let through by its line (point 7) and for what the document cannot show (Consequences). Nothing is kept by hand: no list of builds, no stored copy of a build's contract.

3. **What it refuses in what the app reads**: the 2xx bodies, the one envelope of every refusal, and the frames the API sends on the chat socket. A key that is gone or no longer in every answer; a value of another type, or null where none was; a new value of an enum; a new kind in a union, the kinds told apart by the key that has one fixed word in each; a limit that lets through more (a text's or a list's length, a number's least or most); a format or a pattern that is gone or another; a new status of success or a redirect; a body that is gone or comes in another form. A key that only came in some answers is refused too when it goes: its name would be free for another shape, which no later step could see. A refusal under a status the route did not have is held to `ErrorResponse`, since a build reads every refusal as that.

4. **What it refuses in what the app sends**: parameters, request bodies, and the frames the app sends on the socket. A route that is gone, or that asks for a session it did not; a field, a parameter or a body that is required now; a field or a parameter that is no longer taken; a value of an enum or a kind that is no longer taken; a limit that lets through less; a format or a pattern that is new or another.

5. **What passes.** A new route, a new status of refusal in the envelope, a field or a parameter a build may leave out, a request that takes more, an answer that may say less. A key added to an answer passes, because a build leaves it out (ADR-003); the baseline's own tree says whether its build does. For a baseline without `apps/mobile/src/lib/answer.ts`, a key that is in every answer of a strict contract is refused, as #734's `later` would have been, and one that is in some answers is a note that refuses nothing, since the document cannot say that it goes only to a build that asks for it, as #746's does. The same shape written another way is no change: null in 3.0's way or 3.1's, a component under another name, a path's own name for one of its places.

6. **The chat socket's frames are in the document.** `ServerFrame` and `ClientFrame` are no route's body, so `apps/api/src/chat/routes.ts` registers them as components by name, as the export's document is (#237), and the check holds the first as what the app reads and the second as what it sends. A new kind of frame from the API is refused like any new kind in a union, as ADR-003 names it. A build does not fail on one: it drops a frame it cannot read, so the risk is a screen that waits for something an older build never hears, and the line of point 7 is the way through where that is fine. The API closes the socket on a frame of the app's that it cannot read.

7. **It refuses, with a way through** (the maintainer's answer of 2026-12-23). The job fails on a finding. A break that is meant passes when a commit message of the change carries a line of its own, `Contract-break: <METHOD /path, or the component> <why, and on whose word>`, one line for each route or component. A line that does not say why excuses nothing, and a line that names something the change leaves whole is said as a note. The squash keeps every commit's message, so `git log --grep '^Contract-break:'` on `main` lists what was broken on purpose and why.

8. **The moderation panel's routes are left out.** The panel is deployed with the API it talks to (ADR-003), so no build of it is older than its API. Every path under `/admin/` is skipped.

9. **The ruleset is the maintainer's.** The job runs on every pull request and is not one of the fourteen checks the ruleset requires. Until he adds it there, a red `contract` is seen on the pull request and blocks no merge by itself.

## Consequences

- A pull request that changes what a build reads or sends meets a red job that says where. The three ways on are ADR-003's: keep the old shape beside the new one, answer the new one only to a build that asks for it, or say with the line that the break is meant and on whose word.
- Replayed step by step over `main` from 2026-10-24 to 2026-12-23 (`a4574373`), the check reads 196 merges that touched the document. 162 changed only its version or its wording, 12 changed the contract and pass, and 22 are refused, with 79 findings: 18 keys gone that a build requires, 16 lists that may be longer, 12 routes gone, 10 keys new in every answer for a build that fails on one, 9 enums with a new value, 4 numbers that may be larger, 3 new kinds, 3 patterns, 3 values no longer taken and 1 key no longer in every answer. Read one by one, each is a break for a build of the merge before it. Twenty of the 22 are older than the first store build. The other two are #734, which is #745's break, and #746, which repaired it by taking `later` out of every answer again: a finding of its own, and the kind the line is for. Since the tolerant reader, none of 19 merges has changed the contract.
- Against the contract of 0.127.0 itself (`--base ddc565cb`), #734 is refused for the star's route and for `later`, and #746 leaves `later` a note and the star's route refused, which the maintainer's decision of 2026-11-18 on #681 would have carried as its line.
- The document is written by a generator. Where 3.0 and 3.1 write one shape in two ways (null, a list of one value, a number's open end), the check reads both as one, so a generator that changes its spelling changes nothing here. Another way of writing a shape, one the check does not know, reads as a changed shape and shows as findings on the pull request that brings it; a keyword the check does not read at all is silent, as said below.
- Dependabot cannot write the line. A dependency bump that the check refuses waits for a person, which is right for a bump that changes the contract.
- What the check cannot see: a field that means something else under the same name and type; a status or an error code sent in a new case; what a build reads by code of its own and not by its contract, such as the photo descriptions `apps/mobile/src/features/chat/known.ts` leaves out; answers' headers; the data of a push, which no route answers and the document does not carry (`packages/schema/src/notifications.ts`); a keyword of JSON Schema the document does not use today (`not`, `prefixItems`, `if`); and whatever a route does that its contract does not say.
- Builds older than the check are not protected by it, and neither is a build without the tolerant reader once `main` has one: a key added to every answer passes today and would still fail a build of 0.127.0. Those builds are served by #746's care until they are gone.

## Left out on purpose, and what would make it needed

- **A list of the builds that are out, each held by its own contract.** It is what #745 first described: `main` against the newest store build. It needs a file kept by hand at every build, or the stores' own records read in CI, and it is wrong on the day it is forgotten. It would be needed if a build older than the check has to be kept working through a change the step-by-step baseline lets pass.
- **A run on `main` after the merge.** A red check there refuses nothing, and the pull request already compared the same two documents wherever the branch was current.
- **A rule against merging a contract change while a store reviews a build**, #745's other open point. The check names such a change; whether it waits is a decision about a pull request, not something a script knows.
- **Whether one regular expression takes everything another does.** Any change of a pattern the reader holds is a finding.
- **Running an old build's bundle against the new API.** It is the real test and needs every build's bundle kept and a harness to drive it. It would be worth its cost after a break that the document could not show.

## Open, the maintainer's

1. Whether `contract` joins the ruleset's required checks, as the fifteenth. Until then it informs and refuses nothing by itself.
2. Done on 2026-12-24. The maintainer accepted this record as written, in chat (History).

## Alternatives considered

- **The last release tag as the baseline.** Production's API follows tags, but the builds in people's hands and in a store's review are cut from `main` between tags, and staging's API moves at every merge.
- **Report and do not refuse.** A comment on the pull request would have been read or not on 2026-11-19; a refusal that one line lifts costs a meant break very little and an unmeant one a look.
- **An OpenAPI diff tool.** A new dependency whose idea of a breaking change is a server's and a generic client's. It knows nothing of a reader that leaves keys out, of a strict contract on an answer, of kinds told apart by a fixed word or of the socket's frames, and the repository's checkers are plain Node that CI runs without an install.
- **Comparing the zod contracts themselves.** That needs both commits' code loaded side by side. The document is the contracts written out, and `schema-drift` already holds it to them.

## History

- 2026-12-23: written with the pull request that adds the check.
- 2026-12-24: accepted as written, on the maintainer's word of this day in chat: "Accept it", his answer to whether the record stands as it is written, given after #807 had merged. No point changes. Open 1 is still his: the ruleset required its fourteen checks that day, and `contract` was not one of them.
