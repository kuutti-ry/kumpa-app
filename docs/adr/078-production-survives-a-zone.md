# ADR-078: Production's database has a standby in a second zone

- Status: proposed (#741, on the maintainer's word of 2026-12-02 in chat to build §1, §4 and §5; declared in `infra/` as written here and applied nowhere yet: staging takes §4 and §5 at the merge, production takes all three at the next tag, and §1 at the maintenance window after it; none of the three paths has been tried or timed; the budget of §2 and accepting this record are the maintainer's)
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

2. **It costs about 30 USD a month at list price** (the instance from 0.037 to 0.074 USD an hour, gp3 from 0.137 to 0.274 USD per GB-month; #741's figures of 2026-11-21). Staging and production then come to about 147 to 152 USD a month, at ADR-049 §3's budget of 150 and past its alert at 80 %, so an ordinary month mails. The budget is not changed here; raising it is the maintainer's.

3. **Point-in-time recovery stays at 35 days, and the restore drill stays owed (#191).** The standby repeats a mistaken delete or a bad migration within the same commit. It answers a lost host, never lost data.

4. **The network has a second public subnet, in the second zone, and it stays empty.** It costs nothing. When the first zone is out, the box is rebuilt there: `envs/<env>` hands `modules/compute` `module.network.public_second_subnet_id` and the apply replaces the instance (`infra/README.md`, Backups and rebuilding the box). The rebuild itself is still the one by hand.

5. **A box whose operating system hangs is rebooted by an alarm.** `kuutti-<env>-instance-rebooted` watches EC2's instance status check alone, reboots the box after three failed minutes and mails. It is a second alarm beside `-instance-status-check-failed`, because that one counts a stopped box as failing and a stopped box must not be started by a reboot. The action runs once, on the way into ALARM. A failure of the host under the box stays EC2's automatic recovery's.

6. **One box (TD-3 kept).** No second box, no load balancer, no Auto Scaling group, and nothing of the API's in-process state moves.

## Consequences

- A lost database host, or the first zone, costs the app the time of a failover, one to two minutes by AWS's own figure, instead of an in-place recovery. Operating-system maintenance goes to the standby first. An engine upgrade still takes both down in the Sunday window.
- Turning Multi-AZ on does not stop the database: RDS takes a snapshot of the primary and builds the standby from it, and writes are slower while it catches up. `apply_immediately` is off, so the change waits for the first Sunday window after production's apply.
- After a failover the primary is in the second zone and the box in the first. They talk across zones until the next failover or a reboot with failover; nothing needs to be put back.
- The reboot alarm does nothing for the failure staging has had twice, a box whose system is up and whose API is not (#77): EC2's check stayed green both times. The probe and the memory alarm still only mail.
- A first zone that goes down still takes the box, and the app stays down until the box is rebuilt in the second. This record makes that rebuild possible, not automatic.
- Each new path is tried once and timed, as #741 asks: the reboot (on staging), the failover (`aws rds reboot-db-instance --force-failover` on production, watched from a phone: the conversation resumes, an acknowledged message is still there, a send repeated under its `clientId` appears once, a new message arrives), and a rebuild into the second subnet (on staging, with #191's drill). Their times go on #741.

## Open, and whose

- **The budget** (§2): the maintainer's.
- **How long the app may be down at the opening**: the maintainer's, on #741. It decides whether the box gets more than §4 and §5.
- **Whether the apply role may create an alarm with an EC2 action.** The first such alarm in an account has CloudWatch make a service-linked role; the apply role may create service-linked roles (`infra/bootstrap`). Staging's apply at the merge is the test, and a refusal there is fixed before any tag.
- **Whether the reboot alarm can fire during a first boot.** The security review of the change (2026-12-02) could not confirm what EC2's instance check reports while a new box is still initialising. Three failing minutes there would reboot it under the Dokploy installer, which first boot does not run again. The rebuild trial on staging watches `-instance-rebooted` for it; a failing datapoint there gives the alarm a longer wait before this reaches a rebuild that matters.
- **The mail says "rebooted" whether or not the action ran.** In the staging trial the alarm's history is read for the action's result (`aws cloudwatch describe-alarm-history`).

## Left out on purpose, and what would make it needed

- **An Auto Scaling group of one that replaces the box**, in either zone, with the Elastic IP claimed at boot: the engineer's recommendation for the box, and the right shape if the box must come back without the maintainer. It needs a box that boots into service with no Dokploy owner, no two-factor enrolment and no key made by hand, which is the open Dokploy versus Kamal question, and a health signal from the box itself that does not replace a healthy box in a loop. It is needed if #191's drill, or the rebuild of §4, takes longer than the app may be down.
- **A second box as a warm standby**, about 35 USD a month more (#741, option 5): it buys minutes over a replacement at a price every month, and has the same prerequisite.
- **Two boxes behind a load balancer** (#741, option 6): departs from TD-3 for little availability over a replacement.
- **Multi-AZ on staging**: staging holds no real person, and its outage costs nobody but the testers.
- **Another region, or copies of the backups elsewhere**: #741 left a whole region's failure out, and so does this.

## History

- 2026-11-21: #741 opened, on an outside engineer's suggestion that production have some redundancy.
- 2026-12-02: the engineer's review of #741; the maintainer's word in chat to build §1, §4 and §5. Declared as written here. The security review of the diff found nothing that widens reach or enters state, and named the two open points on the reboot alarm.
