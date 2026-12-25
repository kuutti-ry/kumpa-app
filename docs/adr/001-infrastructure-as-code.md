# ADR-001: Infrastructure as code with OpenTofu

- Status: proposed (built in `infra/` and applied to staging, and to production on 2026-10-24, ADR-049; accepting it is the maintainer's), amended 2026-09-13 (#6: admin access through IAM Identity Center), 2026-09-17 and 2026-09-18 (the domain; the placeholder page), 2026-09-28 (the site moved to a repository of its own) 2026-10-03 (#110: the organisation renamed), 2026-11-16 (#697: the second domain `kumpa.fi`, its zone adopted), 2026-11-18 (#726: the misspelling `kunpa.fi`, registered at Zoner, its zone created in code), 2026-12-25 (#192: three levels of access for people, and more than one person) and by ADR-083 on 2026-12-25 (CI: staging has an apply role and a boundary of its own, #25; see History)
- Date: 2026-09-12
- Follows: TD-4 (single-vendor AWS, eu-central-1), TD-19 (RDS, SSM, instance role)

## Context

Every runtime dependency except Telia, Expo and GitHub is an AWS resource in one account in eu-central-1. The stack is small (one EC2 instance, one RDS instance, S3, CloudFront, SES, IAM, CloudWatch) but several of its resources are security-relevant: security groups, IAM roles, bucket policies, and the CloudFront signing configuration.

Four things make codifying it worth the effort at this size:

1. The single box is a single point of failure. Recovery should be an apply plus a snapshot restore, not archaeology.
2. The repository is public and AGPL. Infrastructure that can be read and reviewed is part of the transparency the project claims.
3. Ownership transfers to the association later. Code transfers; console clicks do not.
4. Infrastructure changes get the same pull request review as application changes, which matters most for exactly the security-relevant resources listed above.

## Decision

**OpenTofu**, with the AWS provider, state in S3 with native locking.

Layout:

```
infra/
  bootstrap/        state bucket, GitHub OIDC provider, CI roles, budget and billing alarm. Run once, locally.
  modules/
    network/        VPC, subnets, route tables, security groups, DB subnet group
    data/           RDS instance, parameter group, backups
    compute/        EC2, EBS, Elastic IP, instance profile and role, user_data
    media/          S3 buckets, CloudFront, OAC, cache and origin request policies, ACM
    email/          not built: the SES identity is the domain's, bootstrap/mail.tf (ADR-043 §5)
    observability/  log groups, alarms
  envs/
    staging/ prod/
  github/           repository settings, branch protection, environments
```

State: one S3 bucket, one key per environment, versioned and encrypted, `use_lockfile = true`. DynamoDB locking is deprecated and is not used.

CI: GitHub Actions assumes an AWS role by OIDC. `tofu plan` runs on every pull request and posts the plan. Apply to staging happens on merge to `main`; apply to production requires approval through a GitHub environment protection rule.

Three roles (two until ADR-083). The plan role has `ReadOnlyAccess` minus data: it is explicitly denied `kms:Decrypt` (so it cannot read SecureString parameters under the default key), Secrets Manager reads, CloudWatch log reads, `s3:GetObject` outside the state bucket and, since ADR-066, the values of the CloudFront key value stores, because it is assumable from any pull request. Staging applies with an allow-list of its own (ADR-083). Production's apply role has `PowerUserAccess` plus scoped IAM, and can only create or modify roles that carry a permissions boundary shaped like `PowerUserAccess`, so it cannot mint a role more powerful than itself.

### Out of scope, deliberately

- **Dokploy's own configuration.** No provider exists. Terraform provisions the box and `user_data` installs Dokploy; the applications, domains and preview settings inside it are configured separately and backed up from `/etc/dokploy`. This is the one manual step in the recovery path, and it is an argument in the open Dokploy versus Kamal question (Kamal keeps deploy configuration in the repository, so apply plus deploy rebuilds everything from source).
- **Secret values.** Secret parameters are not declared as resources. The AWS provider stores a SecureString's decrypted value in state on every refresh, and `ignore_changes` only suppresses the diff, so a placeholder-plus-ignore pattern would put the value into state after the first refresh. Secrets are created once with the CLI and referenced by path in IAM policies; only non-secret parameters live in code. Write-only attributes (`value_wo`, OpenTofu 1.11+) are the fallback if a secret ever has to be managed in code.
- EAS and Expo configuration, Apple and Google store setup, the Telia contract, and creation of the AWS account itself.

### State hygiene

The state file is a secret store and is treated as one: versioning, encryption, public access blocked, access limited to the CI roles and the maintainer.

RDS uses `manage_master_user_password = true` so the master password is generated and held by AWS in Secrets Manager and never appears in state. This is the reason Secrets Manager appears here despite being listed as "not adopted" in the infrastructure rules: it is used by RDS, not by the application, which continues to read its own secrets from SSM Parameter Store.

### Admin access for the bootstrap apply

Added 2026-09-13 (#6). The one human identity in the account is an **IAM Identity Center** user for the maintainer with a single `AdministratorAccess` permission set; the CLI gets short-lived credentials through `aws configure sso`. No IAM user and no long-lived access key exist, which is what the "no static keys anywhere" rule requires. The cost is that Identity Center needs AWS Organizations, so enabling it makes this account the management account of a one-account organisation, and creating an organisation expires the USD 100 sign-up credits (AWS Free Tier FAQ); the credits are worth less than never holding a static key. When the account later moves under an organisation owned by the association, that organisation and its Identity Center instance are deleted first, the invitation is accepted, and admin access is re-created on the association's side. Everything under `infra/` survives that move unchanged; only the human login is rebuilt. The fallback, if Identity Center cannot be enabled, is one IAM user with MFA and console-issued session credentials, still with no access key.

Added 2026-12-25 (#192). A second person of the association gets a login, so that no work on AWS waits for one, and what a login may do is in code from then on: `infra/bootstrap/people.tf`. The Identity Center group `admins` has three levels, and a person picks one per profile (`infra/scripts/aws-login`) or per console sign-in:

| level | session | may | may not |
|---|---|---|---|
| `Read`, the default | 8 hours | look at every resource, the API's logs, the event history and the state files | change anything; read a secret, a photo, the waiting list, a backup, the record of a shell or what a command on a box printed |
| `Operate` | 4 hours | also open a shell on a box, send it a command, stop, start or restart a box, restart a database, take a snapshot of one, change staging's load-test address set, read the website's app and its access logs | change rights, names or logins in AWS, write a secret in Parameter Store, delete a resource |
| `AdministratorAccess` | 1 hour | everything | |

- `Read` is the default so that a terminal, or an agent working in it, that names no profile can change nothing. It is `ReadOnlyAccess` with explicit denies, because that policy alone reads every SecureString and every photo.
- `Operate` is no smaller trust than `AdministratorAccess` where people's data is concerned: a shell on a box is root there, the box's role reads that environment's secrets and may delete its photos, and the database's password is among those secrets. What it keeps out of a slip's reach is AWS itself: rights, resources and the secrets' values.
- Everybody in the group has all three. The levels guard against a mistake, and against a stolen set of one level's credentials; not against a colleague, nor against a stolen sign-in, which opens all three until it is revoked. A person who should have less gets a group of their own when there is one.
- Who is in the group is by hand, in Identity Center, and in no public file. So are the permission set `AdministratorAccess` and the group's hold on it: the bootstrap's own apply runs under it, and a mistake or a revert in code would leave root as the only way in.
- CI's apply roles may not touch Identity Center, nor may a role that production's makes: it is denied to the one and kept out of the boundary of the other. Both could until this, since `PowerUserAccess` leaves out IAM and not this; staging's allow-list never named it.

### The domain

Added 2026-09-17. The project domain `kuutti.app` is registered through Route 53 in this account, so it transfers with the account (TD-4) and needs no second vendor. Registration is a purchase with registrant contact details and is done in the console, the same exception as creating the account. Route 53 creates the hosted zone at registration; the bootstrap adopts it with an import block instead of creating a second zone, whose name servers the registration would not point at. This is the one sanctioned import of a console-created resource. Records are declared by the environment that owns their target.

Added 2026-09-18. The placeholder page for `kuutti.app` (`site/`, no build step) is served by Amplify Hosting connected to this repository, which deploys on every push to `main` that touches `site/`. The Amplify app is created in the console, the second sanctioned console resource: connecting Amplify to GitHub is an installation of the Amplify GitHub App, a browser consent no provider can perform, and the alternative the provider offers, a personal access token stored in state, is what this ADR forbids. Amplify also writes the certificate-validation and alias records for the domain into the zone; they stay unmanaged, like the registration itself. The app holds no IAM role and no data, and is deleted with one call when a real site replaces it.

Retired 2026-09-28: the site has a repository of its own, `kuutti-ry/kuutti-app-site`, and the Amplify app serving `kuutti.app` is connected to that one under the same exception (`infra/README.md`, "The website"); `site/` and `amplify.yml` are gone from this repository.

Added 2026-11-16 (#697). A second domain, `kumpa.fi`, is registered through Route 53 in this account in the same way, and the bootstrap adopts the zone its registration created, also with an import block. That makes it the second sanctioned import of a zone. The same site is served there by the Amplify app under the same exception, and Amplify's records in that zone stay unmanaged. The domain is a secondary domain of the association's Google Workspace. On 2026-11-16 its MX, Google's verification and its SPF were made with the CLI for Gmail's activation and then imported, as kuutti.app's Google records were by #450 (ADR-043 §5). From then on they change in code, and a record that comes from outside, like Google's DKIM key, is declared and never clicked. The zone's DMARC and CAA were declared in code from the start.

Added 2026-11-18 (#726). A third domain, `kunpa.fi`, the misspelling of `kumpa.fi` with an n, was registered on 2026-11-17 at Zoner, a Finnish registrar, and not through Route 53. It is the one registration outside this account: it does not move with the account (TD-4) and has a row of its own in `docs/runbooks/custody.md`. No registration made its zone, so the bootstrap creates it, the first zone that is created in code and not imported, and the zone's four name servers are entered at Zoner by hand, a step no provider performs, like the purchase itself. The Amplify app answers for the name with a redirect to `kumpa.fi` under the same exception, and its records in that zone stay unmanaged; the zone's other records say that the name has no mail. Whether the registration moves to Route 53 is the maintainer's; nothing here depends on where the name is registered.

### GitHub OIDC trust, specific to this repository

`kuutti-app` was created after 15 July 2026, so it uses GitHub's immutable subject claims. The subject is `repo:kuutti-ry@<owner_id>/kuutti-app@<repo_id>:...`, not the name-based form shown in most documentation and examples. Trust policies therefore condition on the `repository_id` and `repository_owner_id` claims, which are stable and survive renames, rather than pattern-matching the name inside `sub`. A policy copied from an older example will fail to assume with an unhelpful error.

Added 2026-10-03. The organisation was renamed from `kuutti-fi` to `kuutti-ry` on that day (#110). Both IDs stayed, so the trust policies and the roles needed no change and nothing was applied; the name inside `sub` is the only part of a token that differs.

## Consequences

- Bootstrap is the only click-ops: create the AWS account, enable MFA, convert to a paid plan, then run `infra/bootstrap` locally with local state and migrate the state into the bucket it just created.
- Everything after that is written as code from the first resource. Resources are not created in the console and imported later.
- Module rollout follows the milestones: network, compute, data, IAM and the CI role in M1; media and delivery in M3 when photos exist; email in M5.
- A contributor can read the whole infrastructure without an AWS login.

## Alternatives considered

**Terraform.** Functionally equivalent and the provider ecosystem is the same. Rejected on licensing: the Business Source Licence permits this use, but for a public, association-owned, AGPL project OpenTofu under MPL-2.0 avoids the question entirely and costs nothing. Migration between the two remains possible in either direction.

**AWS CDK in TypeScript.** Genuinely attractive for a TypeScript monorepo: same language, same repository, real types. Rejected because it compiles to CloudFormation and inherits its failure modes, in particular stacks that wedge in `UPDATE_ROLLBACK_FAILED`, slow applies, and stack-level coupling. For a solo operator whose single box cannot afford to be stuck, an explicit plan and per-resource state are worth more than language consistency.

**CloudFormation directly.** Its historical advantages (day-one support for new services, StackSets, Service Catalog) do not apply to a single-account stack of long-established services. Its changesets are also a weaker review artefact than a plan.

**No IaC, console plus a runbook.** Cheapest today and the usual choice at this size. Rejected for the four reasons in the context section, of which transfer to the association and reviewability of security-relevant resources are the ones that do not go away.

## History

- 2026-12-25 (#192): people sign in to AWS at one of three levels, declared in `infra/bootstrap/people.tf`, and there may be more than one of them (Admin access, the paragraph of that day). Production's apply role and the boundary of the roles it makes are denied Identity Center.
- 2026-12-25 (#25, ADR-083): the apply role was one for both environments, and staging has no reviewer. Staging now applies as `kuutti-ci-apply-staging`, an allow-list of writes on staging alone, its box under `kuutti-boundary-staging`; the apply role described above, `kuutti-ci-apply`, is production's. The account-wide Session Manager preferences moved from staging to the bootstrap.
- 2026-11-18 (#726): the zone of `kunpa.fi`, the misspelling of `kumpa.fi`, created in `infra/bootstrap/dns.tf` with records that say it has no mail (The domain, the paragraph of that day). The name is registered at Zoner, whose own forwarding has no certificate for it, so the Amplify app answers for it.
- 2026-11-16 (#697): the zone of `kumpa.fi` and its Google Workspace records adopted in `infra/bootstrap/dns.tf` (The domain, the paragraph of that day). The records were made with the CLI that morning, ahead of the code, for Gmail's activation.
- 2026-10-24 (#397): the layout's `email/` module was never built. Mail's SES identity belongs to the domain, so it went to `bootstrap/mail.tf` with #385 (ADR-043 §5). The modules that came later, `admin` (ADR-025) and `research` (ADR-029), and the deployment they make are in `infra/README.md`'s layout and in `docs/architecture/`.
