# Who has access to what

Which systems run Kumpa, who may administer each of them, whether their sign-in is protected by a second factor, and where to read what they did (#192). `custody.md` is its companion: where each credential lives and how it is recovered. `rotation.md` replaces a key, and `incident.md` is for the day something is wrong.

The repository is public, so this page names roles and GitHub logins, never an address, a phone or a device. For the same reason it does not say which login lacks a second factor: where the system does not require one, the column reads *each person's own setting*, and a date joins it once every login there is confirmed. Until then the maintainer keeps the list.

Read from the live accounts on **2026-12-25**, and again on **2026-12-26**, the day the keys these systems use were replaced (`rotation.md`, Carried out); AWS once more on **2026-12-27**. Read them again when somebody joins or leaves, and at the yearly custody review (next: 2027-08).

## The people

| role | GitHub login | what the role is |
|---|---|---|
| Maintainer | `superseacat` | administers every system below, and alone approves a production deploy |
| Backups | `OlliKiljunen`, `hilalnurgercek` | can keep Kumpa running without the maintainer; each may start a production deploy, which then waits for the maintainer's approval (ADR-049 §7) |
| Organisation owner | `juusohe` | an owner of the GitHub organisation, and nothing else on this page |
| Contributors | the team `contributors` | write access to the repository; what that lets a person do is in `custody.md`, Rules |
| Moderators and admins of the panel | not listed here | see The panel |

## The systems

*Invited* means that the person has not accepted yet, so cannot sign in there yet.

| system | what its administrator reaches | administrators | second factor |
|---|---|---|---|
| GitHub organisation `kuutti-ry` | the code and what runs from it; no person's data | owners: the maintainer, both backups, `juusohe` | required by the organisation; nobody without one (2026-12-26) |
| Production deploys (`deploy-button.yml`, `prod`) | what production runs | start: the maintainer and both backups (`OlliKiljunen` has, [on 2026-12-26](https://github.com/kuutti-ry/kumpa-app/actions/runs/51980204630)); approve: the maintainer | GitHub's |
| AWS, root | the whole account | the maintainer and `OlliKiljunen`, each with a second factor of their own | on (2026-12-26) |
| AWS, Identity Center | **people's data**, at the levels `Operate` and `AdministratorAccess` (ADR-001, Admin access) | the maintainer, `OlliKiljunen`; `hilalnurgercek`'s login is made with that person present (`aws-account-setup.md` §5) | asked at every sign-in; on for both logins (2026-12-26) |
| Dokploy, staging | test persons only | the maintainer, `OlliKiljunen`; `hilalnurgercek` invited | on for both active logins (2026-12-26) |
| Expo organisation `kuutti` | the app's builds and updates, and the keys to both stores (`custody.md`) | the association's owner login, the maintainer, both backups | on for all four logins (2026-12-26) |
| Google Workspace | **people's data**: what members and authorities write to the association | the maintainer, `OlliKiljunen` | enforced for administrators |
| Google Cloud (`kuutti-play`, `kumpa-app`) | the service accounts for Google Play and Android's push | the maintainer, both backups | on for all three, on their Google accounts (2026-12-26) |
| Google Play Console | the app on Google Play | the maintainer (account owner), both backups | on for all three, on their Google accounts (2026-12-26) |
| App Store Connect | the app on Apple's side | the maintainer (Account Holder), both backups; each with their own Apple Account | required by Apple of every user |
| Sentry organisation `kuutti-ry` | error reports | the maintainer; the plan has one login | on (2026-12-26) |

Production has had no Dokploy since 2026-12-25: its API runs on a server that AWS replaces by itself (ADR-079), reached through AWS alone, so who may touch it is the two AWS rows. Telia has no portal and no login: a change goes by mail from the technical contact (`custody.md`). The domain at Zoner has a row in `custody.md`. The npm organisation `kuutti-ry`, which publishes the login kit, has not been read for this page.

### The panel

Moderators and admins sign in with bank identification, every time. Who they are is on the panel's **Staff** screen, for admins: the role, when and by whom it was given, and the last sign-in. The maintainer gives and removes a role from the command line, never from the panel (`infra/README.md`; ADR-006 §5). Every role given, changed or taken away is a row in the panel's audit log, with who did it, by the identity they gave the command as their own; a role given before #192 landed has none.

## Where to read what was done

| system | where | who can read it | how long it is kept |
|---|---|---|---|
| GitHub | the organisation's Settings, Logs, Audit log | owners | 180 days |
| Production deploys | the runs of `deploy-button.yml` under Actions: who started one and who approved it | everybody | a run's log 90 days |
| AWS, changes | CloudTrail, Event history, in the region where the change was made (`eu-central-1`; `us-east-1` for global services) | every level | 90 days, management events only |
| AWS, shells on a box | CloudWatch log group `/kuutti/ssm-sessions`: everything typed and printed; a port forward leaves only its start, in the event history | `AdministratorAccess` | 90 days |
| Google Workspace | the Admin console: Reporting, Audit and investigation, Admin log events | super admins | 6 months |
| Google Cloud | Logs Explorer, `logName:"cloudaudit.googleapis.com"` | owners of the project | 400 days |
| Google Play | Play Console: the developer account, Activity log | users with access to the account | not stated by Google |
| Sentry | Settings, Audit Log | the owner | not stated by Sentry |
| The panel | its **Audit log** screen: every photo, account and conversation opened, every decision, and every staff role given, changed or taken away, with who and when | the panel's admins | five years, then deleted (ADR-076) |
| Expo | none on our plan: the audit log is Enterprise's. The build list says who started each build | – | – |
| Dokploy (staging) | none in our edition: the audit log is Enterprise's. A deploy by the button is in GitHub's record; a change made by hand in Dokploy is in none | – | – |
| App Store Connect | none found in Apple's help | – | – |

## Giving access

1. The maintainer decides, and gives the least that does the job. For AWS that is the group `admins` with its three levels, `Read` by default.
2. Everybody has a login of their own. None is shared, and nobody signs in as somebody else.
3. The second factor comes with the first sign-in, before anything is done there. In Google Workspace it comes before the person joins the administrators, for whom it is enforced at once.
4. Whoever may start a production deploy is a name in `deploy-button.yml` (`DEPLOYERS`), added by pull request.
5. The row above changes in the same week.

## Taking it away

The same day, by an administrator of each system, in this order:

1. **GitHub:** remove the person from the organisation, and from `DEPLOYERS` by pull request.
2. **AWS:** Identity Center: disable the user, then delete their active sessions. A level already open lasts until its session ends, eight hours at most.
3. **Dokploy** (staging): remove the user and every API key they made.
4. **Expo, Google Cloud, Google Play, App Store Connect, Sentry:** remove the member.
5. **Google Workspace:** remove the administrator's role, then suspend the account.
6. **The panel:** `moderator -- revoke <hetu_hmac> --as <your identity id>` (`infra/README.md`); it ends their sessions at once and leaves a row in the audit log. Whoever runs it needs no role, but an identity in that environment; `incident.md` (a member of staff) says what to do without one.
7. **The keys they could read:** `rotation.md`, When someone with write access leaves.
8. The rows above, and `custody.md` where the person held something.

If a device is lost or a login may be in somebody else's hands, start with `SECURITY.md`, Maintainer accounts, and `incident.md`.

## Reading it again

GitHub answers from the command line, for an owner:

```sh
gh api 'orgs/kuutti-ry/members?role=admin' --jq '.[].login'
gh api 'orgs/kuutti-ry/members?filter=2fa_disabled' --jq length   # 0
gh api repos/kuutti-ry/kumpa-app/environments/prod --jq '.protection_rules[].reviewers[]?.reviewer.login'
```

The others are read in their consoles: Dokploy, Settings, Users; Expo, Members; Google Admin, the user's Security page; Google Cloud, IAM; Play Console, Users and permissions; App Store Connect, Users and Access; Sentry, Members; AWS, IAM Identity Center, Groups, `admins`.

## Open

- [ ] A second factor confirmed for every login above, with the date in its row (#192). On for every login that exists; left are the two of `hilalnurgercek` below.
- [ ] The confidentiality undertaking for everybody who reaches people's data, the panel's moderators included: its text is not written yet (#192).
- [ ] `hilalnurgercek`'s invitation to staging's Dokploy accepted, and their AWS login made. `OlliKiljunen` has both since 2026-12-26.
- [ ] Each backup signed in to production's app with their bank once, so that they can name themselves when they take a staff role away (`moderator -- revoke … --as`).
- [ ] AWS's event history ends at 90 days. Keeping it longer needs a CloudTrail trail, which costs storage; the maintainer's choice.
