# ADR-078: Production's database has a standby in a second zone

- Status: proposed (#741, production Multi-AZ and both reboot alarms live on 2026-12-25, 175 USD budget proposed, trials and acceptance open)
- Date: 2026-12-02
- Follows: TD-19 (one database instance per environment in one zone: departed from here for production, see Context), TD-4 (one vendor, one region, the association's budget), TD-3 (one box: kept), ADR-001 (the single box is a single point of failure, so recovery is an apply and a restore), ADR-046 (production has no swap), ADR-049 §3 (the budget), ADR-031 §9 (the chat's listener), #741, #191

## Context

Production is one box and one database, and until this record both were in the region's first availability zone. #741 lists what breaks and what happens then. Three rows of its table had no answer that did not wait for the maintainer:

- **The first zone goes down.** The box and the database go with it. The database cannot move, and no box can be built in the second zone, because the network has no public subnet there.
- **The database's host fails, or its operating system is patched.** A single-zone instance is recovered in place, and the app is down for as long as that takes.
- **The box's operating system hangs.** The status-check alarm mails, and nothing reboots the box until somebody reads the mail.

The database is the one part a rebuild cannot recreate: the box is stateless, and its image, its configuration and its parameters come back from code and from a backup. TD-19 chose a single zone for the database when the app had no opening date. An outside engineer's review of #741 on 2026-12-02 recommended the standby for the database and, for the box, an Auto Scaling group of one that replaces it by itself; the maintainer took the first now and left the second for after the opening (Left out).

The API already survives a database that changes hosts. A failover breaks every open connection: the pool opens new ones on the next query, and the chat's listener reconnects with a backoff of one to thirty seconds and closes every socket, so the phones reconnect and resume from Postgres (ADR-031 §9). A message whose acknowledgement was lost is sent again under the same `clientId` and answered with the stored one.

## Decision

1. **Production's database is a Multi-AZ instance.** RDS keeps a synchronous standby in the subnet group's second zone and moves the endpoint's name to it when the primary's host or zone fails. The API's configuration does not change: it names the endpoint (`db-host`). `modules/data` takes `multi_az`, off by default, and `envs/prod` turns it on. Staging stays single-zone.

2. **It costs about 30 USD a month at list price** (the instance from 0.037 to 0.074 USD an hour, gp3 from 0.137 to 0.274 USD per GB-month; #741's figures of 2026-11-21). Staging and production then come to about 147 to 152 USD a month, at ADR-049 §3's budget of 150 and past its alert at 80 %, so an ordinary month mails. On 2026-12-25 the maintainer proposed 175 USD a month before credits and VAT. The current 150 USD alert budget is unchanged.

3. **Point-in-time recovery stays at 35 days, and the restore drill stays owed (#191).** The standby repeats a mistaken delete or a bad migration within the same commit. It answers a lost host, never lost data.

4. **The second public subnet gives the API another zone.** The current box uses the first. [ADR-079](079-the-box-replaces-itself.md) gives automatic replacement both subnets.

5. **A box whose operating system hangs is rebooted by an alarm.** `kuutti-<env>-instance-rebooted` watches EC2's instance status check alone, reboots the box after three failed minutes and mails. It is a second alarm beside `-instance-status-check-failed`, because that one counts a stopped box as failing and a stopped box must not be started by a reboot. The action runs once, on the way into ALARM. A failure of the host under the box stays EC2's automatic recovery's.

6. **One serving API (TD-3).** Keep the current server until the staging trial. ADR-079 adds a group of one at cutover.

## Consequences

- A lost database host costs the database the time of a [failover](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.MultiAZ.Failover.html), typically one to two minutes. Losing the API's zone also takes the server down. The phone's recovery time includes both. Operating-system maintenance goes to the standby first. An engine upgrade still takes both down in the Sunday window.
- The default maintenance window applies to future changes. On 2026-12-25 the maintainer requested immediate activation of the sole pending change, Multi-AZ.
- After a failover the primary is in the second zone and the box in the first. They talk across zones until the next failover or a reboot with failover; nothing needs to be put back.
- The reboot alarm does nothing for the failure staging has had twice, a box whose system is up and whose API is not (#77): EC2's check stayed green both times. The probe and the memory alarm still only mail.
- The second subnet gives the API somewhere to run. Until [ADR-079](079-the-box-replaces-itself.md) is activated, a lost server still needs the maintainer. On 2026-12-25 the maintainer required recovery without a manual rebuild.
- Record separate [recovery trials](../runbooks/incident.md#recovery-trials-for-741) on #741. Test the reboot on staging, fail over production's database once the standby is available, and time a server loss on staging. Only a replacement that restores service without the operator meets the server requirement. Keep #191's data restore separate.

## Open, and whose

- **The budget** (§2). The association still needs to approve the 175 USD proposal.
- **How long the app may be down at the opening**: the maintainer's, on #741. It decides whether starting a replacement is fast enough.
- **Whether the reboot alarm can fire during a first boot.** The security review of the change (2026-12-02) could not confirm what EC2's instance check reports while a new box is still initialising. Three failing minutes there would reboot it under the Dokploy installer, which first boot does not run again. A first boot on staging while §5 is in use watches `-instance-rebooted` for it; a failing datapoint there gives the alarm a longer wait before this reaches a rebuild that matters.
- **The mail says "rebooted" whether or not the action ran.** In the staging trial the alarm's history is read for the action's result (`aws cloudwatch describe-alarm-history`).

## Left out on purpose, and what would make it needed

- **Server automation** is in ADR-079. The maintainer chose the single-server option and direct startup on 2026-12-25.
- **A second box as a warm standby**, about 35 USD a month more (#741, option 5): it buys minutes over a replacement at a price every month, and has the same prerequisite.
- **Two boxes behind a load balancer** (#741, option 6): departs from TD-3 for little availability over a replacement.
- **Multi-AZ on staging**: staging holds no real person, and its outage costs nobody but the testers.
- **Another region, or copies of the backups elsewhere**: #741 left a whole region's failure out, and so does this.

## History

- 2026-11-21: #741 opened, on an outside engineer's suggestion that production have some redundancy.
- 2026-12-02: the engineer's review of #741; the maintainer's word in chat to build §1, §4 and §5. Declared as written here. The security review of the diff found nothing that widens reach or enters state, and named the two open points on the reboot alarm.
- 2026-12-02 and 2026-12-24: [staging](https://github.com/kuutti-ry/kumpa-app/issues/741#issuecomment-8005544583) and [production](https://github.com/kuutti-ry/kumpa-app/issues/741#issuecomment-8037704073) applied §4 and §5. Both applies could create the alarm. ADR-083 §4 reserves subsequent changes to this alarm on staging for the maintainer.
- 2026-12-25: after the [production apply](https://github.com/kuutti-ry/kumpa-app/actions/runs/51642179162), both alarms were OK with the EC2 action enabled on the running instance. Staging had no reboot action in its alarm history. RDS began the conversion at 17:46:52 UTC and reported it finished at 17:57:06 UTC, 10 minutes 14 seconds later. Production was available with Multi-AZ on, primary eu-central-1a, secondary eu-central-1b and no pending settings. Public health samples reported database OK and current migrations. Conversion time measures provisioning, not a failover. Staging stays single-zone.
