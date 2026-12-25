# ADR-079: The box replaces itself

- Status: accepted for single-server production replacement (#741, 2026-12-25). Activation requires separate protected infrastructure runs.
- Date: 2026-12-02
- Follows: ADR-078 (the database standby and two public subnets, amends §6 at cutover), TD-3 (one serving API), TD-4 (budget), TD-19 (parameter store and instance role), ADR-001 (recovery), ADR-046 (no production swap), ADR-048 and ADR-054 (Dokploy owner and backups), ADR-031 §9 (chat), ADR-070 (deployment), ADR-083 (staging boundary), #741, #191

## Context

A lost server used to require restoring Dokploy, enrolling the owner and deploying with fresh keys. The maintainer chose to wait for a new server to boot, provided it can come back without a person. Keep the existing service until staging demonstrates this. The [rollout](../../infra/README.md#automatic-api-replacement-741) targets one production server. Staging remains on Dokploy. Check the applied phase before resuming releases.

## Decision

1. **Production uses one running API.** One Auto Scaling group has minimum, desired and maximum one, EC2 health checks, both public subnets and best-effort placement. It can replace the server in either zone. It need not move back when the first zone recovers. Keep a reviewed Ubuntu arm64 AMI, the environment's instance type, encrypted root disk, IMDSv2 and the current application role. No swap on the replacement.

2. **Boot from the approved digest.** A systemd timer retries setup, reads a non-secret image approval and mode from the environment's SSM prefix and runs the public arm64 image directly under Docker on loopback. It checks the digest syntax and image compatibility label before stopping anything. The application reads its own configuration under its existing role. No backup read, owner login, deployment key or secret in user data. The old service remains available for rollback during the trial.

3. **One process may serve.** A dedicated PostgreSQL session holds an advisory lock, checks it by keeping that session alive every two seconds and times out idle sessions after ten. The new owner waits at least five seconds. The old owner rejects work on an expired five-second heartbeat, closes sockets and exits on detected loss. Only the owner accepts traffic, listens for chat changes or schedules jobs. Another session lock covers the nightly batch. It prevents overlap, without promising that an interrupted job completes or runs exactly once.

4. **Keep the Elastic IP and names.** After a successful local readiness check, the new owner checks IMDSv2 and associates the environment's allocation with its tagged interface if needed. The [role](../../infra/modules/failover/main.tf) can associate only that allocation and a tagged interface. A compromised process with the role can disrupt routing within that scope. Staging's separate boundary needs the maintainer's bootstrap apply. DNS and CloudFront stay in place. Caddy proxies HTTP and WebSocket traffic, obtains certificates with HTTP-01 and keeps keys on the encrypted volume. The existing CloudFront challenge path forwards Host over HTTP. Dokploy's UI leaves service at handover.

5. **Keep the health signals separate.** A loopback-only HEAD checks the process even if RDS is down. Docker restarts dead processes and the host timer retries unhealthy ones. GET /health measures readiness. A shared dependency outage must never recycle the fleet. EC2 replaces a lost host. Process, memory, credit and outside alarms still need a responder. A wedged installer, lost egress or failed certificate can outlast an EC2 check.

6. **Deploy what CI approved.** Build waits for attestation. The button verifies a main build. The protected rollout serialises deployments, uses a scoped OIDC session, checks parameter versions, waits for fresh metrics for the exact digest and checks the public commit and database. A failed verification restores the previous approval if still owned. Confirm the old service actually returns. Migrations must remain compatible with rollback.

7. **An optional warm standby uses the same election.** With `capacity=warm` one group of one runs in each zone. An unelected API refuses public traffic and never starts jobs. Deploy the passive server first, stop on a leadership change and verify both approvals. Losing a zone still leaves a contender. Only one owner claims the address. Both machines can read application secrets. This configuration is available for rehearsal, and production stays on `single`.

## Consequences

- #741 estimates both environments at 147–152 USD per month before credits and VAT with Multi-AZ and a single production API. A permanent second production host would bring that estimate to 182–187 USD. Allow for metrics, traffic and temporary overlap during cutover. The proposed budget is 175 USD. The current alert budget stays at 150 USD.
- Phone outage includes detection, capacity, cloud-init, package and image downloads, secrets, database recovery, leadership, IP movement, certificate issuance and reconnection. A controlled staging replacement cannot predict production failure detection or client recovery time. Repeated fresh boots risk [certificate limits](https://letsencrypt.org/docs/rate-limits/#new-certificates-per-exact-set-of-identifiers). A healthy host can still be isolated from clients while it reaches RDS. The external probe alerts in that case.
- Chat reconnects and resumes by sequence. Retrying a send retains its client ID. As with a restart, transient limits, presence and push intervals reset. Measure these in the [trials](../runbooks/incident.md#recovery-trials-for-741), including the visible gap on phones. A restore from backup (#191) is a separate exercise.

## History

- 2026-12-02: the outside engineer proposed a group of one on #741. The maintainer asked for a design.
- 2026-12-23: merged as a proposal.
- 2026-12-25: the maintainer chose direct startup, automatic replacement in either zone, a staging trial first and one running production API. The database standby is live. The production target pins the reviewed boot image and AMI. The optional warm path stays disabled.
