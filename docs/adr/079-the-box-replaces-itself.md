# ADR-079: The box replaces itself

- Status: proposed (#741; a design only: nothing of it is declared in `infra/` or built; §3 waits on Dokploy versus Kamal, which is the maintainer's, and the whole on how long the app may be down and on #191's drill; accepting it is the maintainer's)
- Date: 2026-12-02
- Follows: ADR-078 (the standby database, the second public subnet and the reboot alarm, which this builds on and whose §6 it would change), TD-3 (one box serving: kept), TD-4 (the budget), TD-19 (the parameter store and the instance role), ADR-001 (recovery should be an apply and a restore), ADR-046 (no swap in production), ADR-048 and ADR-054 (Dokploy's owner, and who may read its backup), ADR-031 §9 (the chat's listener), #741, #191

## Context

After ADR-078 the database survives its host and its zone by itself. The box does not. A box that is lost, or whose zone is out, comes back through `infra/README.md`'s rebuild: an apply, the Dokploy backup fetched through a link the maintainer presigns, the owner's password, two-factor authentication turned on again, new keys, `dokploy-setup.sh`. That takes the maintainer and has never been timed.

An outside engineer's review of #741 (2026-12-02) recommended, for the box, an Auto Scaling group that keeps one API serving and replaces it on demand in either zone, the Elastic IP reused instead of a load balancer, and no second host running all month. The review names its own prerequisite: a replacement must boot the approved image, fetch its configuration from the parameter store and serve the existing names without the lost host, a Dokploy owner login or a manual certificate step, and the group does not provide that. The maintainer left this part for after the opening (ADR-078, Left out) and asked for it as a draft.

This record is that draft: the shape, and what has to be decided before any of it is built.

## Decision (proposed)

1. **An Auto Scaling group of exactly one** (minimum, maximum and desired 1) over ADR-078's two public subnets. Its launch template is today's box: the environment's instance type, arm64 Ubuntu, IMDSv2 with a hop limit of 2, the encrypted root volume, the same instance role and security group, and no swap in production (ADR-046). `aws_instance.api` goes; nothing serves beside the one box (TD-3).

2. **The new box takes the Elastic IP at boot.** The instance role may associate that one allocation and nothing else. No load balancer, no DNS change, and CloudFront's origin name keeps pointing where it does. With a group of one the old box is terminated by the group, so the handover needs no fence of its own beyond the order: the new box claims the address only once its API answers on the box itself.

3. **A new box serves without anybody.** It boots the image the last deploy approved, named by a parameter under `/kuutti/<env>/`, reads its configuration from the same prefix as today, and needs no owner, no two-factor enrolment and no key made by hand. **How is open, and it is the Dokploy versus Kamal question** (Open, below): Dokploy's configuration lives on the box and comes back only from a backup the box is forbidden to read (ADR-054).

4. **A certificate without a manual step.** A box that holds the address can answer HTTP-01 for its names, so a fresh certificate per boot works, until Let's Encrypt's limit of five identical certificates a week meets a box that is replaced in a loop. Either the certificates are kept off the box, which makes a second secret store to protect, or the limit is accepted and a loop is what §5 prevents. Open.

5. **Two health signals, kept apart.** The group replaces on EC2's status checks, and on a signal from the box itself: a timer on the box asks the API on the loopback address and reports the instance unhealthy only after several failed minutes, never during the first boot's grace period, and never for a failure that is the database's, so that an RDS failover does not replace a healthy box. The outside probe of `/health` stays what it is, an alert. ADR-078 §5's reboot alarm goes: the group's replacement takes its place.

6. **The nightly jobs take one lock.** The night's run holds a Postgres advisory lock for its length, so two API processes alive at once during a handover cannot both run it. Today only the pond counter locks.

7. **Deploys name the image, and the box follows.** `deploy.yml` today tells Dokploy on the box. With a box that may be new at any time, the approved image is recorded where a booting box reads it (§3), and a deploy updates the running box by the same path a boot takes.

8. **The alarms follow the group.** The alarms keyed on an instance id (status check, CPU credits) are keyed on the group, and the memory push names the group, so a replacement does not leave them watching a terminated box.

9. **Chat stays as it is.** LISTEN/NOTIFY, no Redis, no sticky sessions. A replacement is a restart to the phones: they reconnect, resume from their last sequence, and repeat a send under its `clientId`. The in-process state (rate limits, push intervals, presence) is forgotten as at any restart, which the `shortcut:` comments already accept.

## Consequences

- No monthly cost: the group, the template and the address are free, and no second box runs. The API is down while the replacement boots; how long is unmeasured, and is the number this record is judged by.
- A running warm standby in the other zone, about 35 USD a month more (182 to 187 USD for both environments on #741's figures), is bought only if the measured replacement misses the outage the association accepts.
- The rebuild by hand in `infra/README.md` and its Dokploy steps are replaced, not added to. ADR-001's "one manual island" ends or shrinks, depending on §3.
- The role gains a right over the address. A compromised container on the box could move the address to another instance carrying the same role, which is itself; nothing wider.
- Until it is built, ADR-078 stands as written, its reboot alarm included.

## Open, and whose

- **Dokploy versus Kamal, or neither** (§3, §7): the maintainer's. Three ways a new box could serve without anybody: Dokploy restored at boot from its backup, which needs ADR-054 reversed for a box that reads every certificate key and the owner's record; Kamal, which deploys an image to a host from CI and keeps nothing on the box; or no deploy tool on the box, a first-boot script that runs the image and Traefik from the parameter store. The agent's reading: the third is the least machinery for one image on one box, and the first undoes a security decision to keep a tool.
- **How long the app may be down**: the maintainer's, on #741. It decides between this and the warm standby.
- **The certificate** (§4): after §3, since Kamal and Traefik each have their own answer.
- **Whether `/health` can tell the database's failure from the box's** (§5): to be read from the code before the timer is written.
- **The numbers**: #191's drill, ADR-078's three trials, then a timed replacement on staging: the conversation resumes, an acknowledged message is still there, a repeated send appears once, a new message arrives.

## Left out on purpose, and what would make it needed

- **A load balancer in front of the group**: about 25 USD a month for one target. Needed only with two boxes serving, which departs from TD-3.
- **Route 53 failover records between two boxes**: #741's option 5, the warm standby; see Consequences.
- **Moving the in-process state into Postgres**: needed only with two boxes serving at once.

## History

- 2026-12-02: the outside engineer's review of #741; the maintainer took the database's half (ADR-078) and asked for this half as a draft. Written as a design; nothing built.
- 2026-12-23: merged as a design on the maintainer's word in chat, still proposed and still unbuilt; the opening has not moved what it waits on.
