# Inviting a friend

<!-- draws
apps/mobile/src/lib/one-link.ts
apps/mobile/app/+native-intent.ts
apps/mobile/src/features/notifications/Notices.tsx
apps/api/src/rewards/routes.ts
apps/api/src/rewards/invitations.ts
apps/api/src/rewards/repo.ts
apps/api/src/rewards/link.ts
apps/api/src/rewards/ledger.ts
apps/api/src/jobs/invitation-count.ts
apps/api/src/jobs/pool.ts
-->

The app has no invitation codes for now (the maintainer, 01/01/2027; [ADR-044](../adr/044-invitations.md) §14): nobody can make, share or type one in it. The API, the database and the night's count are as they were, so an invitation a friend used before then still counts, and a build of the app from before still makes and takes codes. What is left is the link somebody sent earlier, and the night that counts.

## Part 1: a link sent earlier

```mermaid
flowchart TB
  accTitle: Inviting a friend, part 1: a link sent earlier
  accDescr: Somebody taps the link of an invitation made before the app stopped making them. On a phone that has Kumpa the link opens it at its start, and the code is not kept. Otherwise the link sends a phone to its store, and anything else to the website.
  subgraph other["The friend"]
    s1{"Taps the link: does the phone hand it to Kumpa?"}
  end
  subgraph app["The app"]
    s2(["Opens at its start, and keeps nothing of the link"])
  end
  subgraph api["The API"]
    s3{"Which phone asks?"}
    s4(["Sends an iPhone or iPad to the App Store"])
    s5(["Sends an Android phone to Play"])
    s6(["Sends anything else, or a phone whose store is not out yet, to the website, kumpa.fi"])
  end
  s1 -->|"yes"| s2
  s1 -->|"no, the browser opens it"| s3
  s3 -->|"iPhone or iPad"| s4
  s3 -->|"Android"| s5
  s3 -->|"anything else"| s6
```

### Steps

1. The friend taps the link in a message. A phone that has Kumpa, and has checked with the link's address that such links are Kumpa's, hands the link to Kumpa: 2. Any other phone, and a computer, opens it in the browser: 3.
2. Kumpa opens at its start: the first screen for somebody signed out, home for somebody signed in. The code is not read, kept or sent, and nothing says that there was one.
3. The API looks at which phone asks, by the request's User-Agent alone. The code is never looked up, and nothing is kept. iPhone or iPad: 4. Android: 5. Anything else: 6.
4. The App Store, or the website, kumpa.fi, while the store's listing is not out (#193).
5. Play, the code with it as the install referrer, which the app does not ask for; or kumpa.fi while the listing is not out.
6. kumpa.fi, whose page has both stores.

## Part 2: the night counts it

```mermaid
flowchart TB
  accTitle: Inviting a friend, part 2: the night counts it
  accDescr: The first night the friend’s profile is complete, the invitation counts. The inviter gets a notice. A friend who earns stars also gets a notice. The app spends stars from invitations after the regular allowance runs out.
  subgraph person["The person"]
    s12["Chooses Got it, and the notice leaves home"]
    s14(["The app uses stars from invitations after the regular allowance runs out"])
  end
  subgraph app["The app"]
    s10["Shows the person, on home under Notices: A friend used your invitation, with what it earned"]
    s11["Shows the friend, while invitation_reward gives them a star: Your invitation reward"]
  end
  subgraph other["The other person"]
    s7["Finishes their profile"]
    s13["Chooses Got it"]
    s15(["The friend uses stars the same way"])
  end
  subgraph night["The night's jobs"]
    s8{{"Waits for the first night the friend's profile is complete"}}
    s9["Counts the invitation once and awards stars according to invitation_reward"]
  end
  s7 --> s8
  s8 --> s9
  s9 --> s10
  s10 --> s12
  s12 --> s14
  s9 --> s11
  s11 --> s13
  s13 --> s15
```

### Steps

Only an invitation whose code a friend used comes this far.

7. The friend finishes their profile: every step onboarding asks, with approved photos and the current consents ([Onboarding](onboarding.md), [Photos](photos.md)).
8. The night's jobs wait for the first night the friend's profile and onboarding are complete, by the test People uses, whether or not matching has opened. The count runs as a batch at night, so its moment tells the person neither which friend it was nor how far the friend got. A friend suspended or banned is not complete while it stands, so their invitation waits.
9. The night counts the invitation once: the person earns the stars `invitation_reward` gives the inviter that night, and the friend the stars it gives the friend. An invitation whose inviter deleted their account before it counted still counts, for the friend alone: they get their stars and their notice, and nothing tells them the inviter left. A friend who deletes their account before this night takes the invitation they used with them, uncounted. Then 10 for the person and 11 for the friend.
10. On the person's home screen, under "Notices", the app says "A friend used your invitation": "Somebody you invited has finished their profile." and what it earned, or "Thank you for inviting them." when it earned nothing; never who ([Notifications and notices](notifications.md)). There is no push.
11. A friend who earns a star sees "Your invitation reward" and "The invitation earned you a star." The notice leaves out the inviter’s name. There is no push.
12. The person chooses "Got it", and the notice leaves home.
13. The friend chooses "Got it".
14. The app shows no count of them while it has no Invitations. Once the person has used the regular `fish_budget` for `fish_window_days`, the next star comes from this balance automatically. Sending it still uses one of the day’s likes. Changing the decision that day returns the star. Liking someone back uses no star. See [People](queue.md).
15. The same rules apply to the friend’s stars.

## Where it lives

- Screens: none of its own. [one-link.ts](../../apps/mobile/src/lib/one-link.ts) takes a link home, fed by [+native-intent.ts](../../apps/mobile/app/+native-intent.ts); home's notices are the notifications slice's [Notices.tsx](../../apps/mobile/src/features/notifications/Notices.tsx)
- API: `GET /invitations`, `POST /invitations`, `DELETE /invitations/{id}` and `POST /invitations/redeem` in the rewards slice ([routes.ts](../../apps/api/src/rewards/routes.ts), [invitations.ts](../../apps/api/src/rewards/invitations.ts), [repo.ts](../../apps/api/src/rewards/repo.ts), [README](../../apps/api/src/rewards/README.md)); the one link, `GET /i/{code}`, in [link.ts](../../apps/api/src/rewards/link.ts), and the two files that make its address Kumpa's on a phone, in the identity slice's [links.ts](../../apps/api/src/identity/links.ts); whether a profile is complete in the jobs' [pool.ts](../../apps/api/src/jobs/pool.ts); the night's count, [invitation-count.ts](../../apps/api/src/jobs/invitation-count.ts), run by [boot.ts](../../apps/api/src/boot.ts); the notices in [notifications.ts](../../apps/api/src/notifications/notifications.ts); spending what was earned in [ledger.ts](../../apps/api/src/rewards/ledger.ts), called by the matching slice's decisions in [queue.ts](../../apps/api/src/matching/queue.ts)
- Config: `invitation_reward`, `invitations_open`, `invitation_tries_per_day`, `fish_budget` and `like_budget_balanced` in `matching_config` (defaults in [seed.ts](../../packages/db/src/seed.ts)); the stores' addresses are the API's configuration, unset until each listing is out; a phone hands the link to Kumpa only where the API serves that platform's file, which is configuration too (`docs/runbooks/devices.md`, Verified links), and until then every tap takes the browser's way (3)
- Spec: [earned.feature](../../features/matching/earned.feature) (spending what was earned); the invitations' scenarios in [erasure.feature](../../features/identity/erasure.feature); the routes, the link and the night's count have ordinary tests
- Maestro: a tap on the link has no flow yet ([ADR-074](../adr/074-the-links-the-app-takes.md), Left out on purpose)
- ADRs: [ADR-044](../adr/044-invitations.md), [ADR-074](../adr/074-the-links-the-app-takes.md) §4, [ADR-060](../adr/060-no-waiting-at-the-pond.md) §7, [ADR-032](../adr/032-notification-choices-and-notices.md), [ADR-039](../adr/039-the-fish.md), [ADR-036](../adr/036-the-days-likes.md)
- Rules: the register's [Invitations and rewards](../decisions.md#invitations-and-rewards) and [Likes and fish](../decisions.md#likes-and-fish) rows.

## History

- 2026-10-22 (#107, PR #417): a person whose profile is complete makes an invitation, shares its code and withdraws an open one in Settings › Invitations; the friend types the code once in onboarding or in Settings; the night counts it and the person earns what `invitation_reward` says, with a notice on home.
- 2026-10-22 (#418, PR #422): the consents move before the bank login, so the code step comes first in onboarding and counts no number in "Step x of n".
- 2026-10-30 (#511, PR #516): Invitations becomes a row of Settings' one list.
- 2026-10-31 (#500, PR #555): a person may invite once their profile is complete, as asked when Invitations is read, and an invitation counts the first night the friend's profile is complete, with no gate's count before it.
- 2026-11-03 (#503, PR #579): an invitation earns fish alone, for the person and now for the friend too, each told by a notice on home, and the friend is told beforehand what the code earns them; earned likes go; an inviter who deleted their account before the count still leaves the friend their fish.
- 2026-11-04 (#581, PR #590): Invitations loses its opening line and its count of friends who finished; its button is "Create an invitation".
- 2026-11-07 (#574, PR #642): the shared message carries one link with the code, which sends a phone to its store and anything else to the website.
- 2026-11-16 (#700, PR #701): the invitation's message and the line under the code name the app Kumpa.
- 2026-11-17 (#208): the website the link sends a computer to, or a phone whose store is not out, is kumpa.fi, the site's home since that day.
- 2026-11-17 (#184, PR #723): on a phone that has Kumpa the link opens it, and its code waits in the code's field; on Android the code comes with an install from the link too. Nothing uses it but the friend's own tap.
- 2026-11-19 (#681): the name and the other first questions move before the bank login, so the code step is onboarding's first after the bank and goes on to what the card shows of the home or the ages.
- 2026-12-25 (#55): the code screen explains when to save the code, and both friends see their rewards as flowers.
- 2026-12-26 (#863): everything is asked before the bank login, so the code step comes on the first walk after it, behind "Identity verified" and what the card shows of the home, and the photos follow it; the field shows the code's shape while it is empty.
- 2026-12-28 (the designers' notes): the code is asked right after "Identity verified", since what the card shows of the home is asked with the postal code, before the bank.
- 2026-12-29 (#911): the privacy notice's or the terms' version before is enough for a code while it still counts.
- 2026-12-29 (#911): a code needs the terms and the privacy notice in force, the newest on the website, and no version before them.
- 2027-01-01 (#973): the app stops making, sharing and taking codes for now: onboarding asks for none, Settings has no Invitations, and a link only opens the app. The API and the night are as they were.
- 2027-01-01 (#975): what an invitation earns is called a star, where it was a flower; the rule is the same.
