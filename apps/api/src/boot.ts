import { resolve } from "node:path";
import { createPool, migrate, type Pool } from "@kuutti/db";
import { discoverProvider, type ProviderMetadata } from "@kuutti-ry/tunnistus-oidc";
import { type App, createApp } from "./app.ts";
import { archiveJob, createLive, type Live } from "./chat/index.ts";
import {
  brokerOptionsFromConfig,
  type IdentityBroker,
  OidcBroker,
  sweepAdminSessions,
  sweepSessions,
  teliaKeyIds,
} from "./identity/index.ts";
import { invitationCountJob } from "./jobs/invitation-count.ts";
import type { NightlyJob } from "./jobs/nightly.ts";
import { ensureFirstSnapshot, pondCounterJob } from "./jobs/pond-counter.ts";
import { type Config, developmentOrTest } from "./lib/config.ts";
import type { Logger } from "./lib/logger.ts";
import { mailerFor } from "./lib/mail.ts";
import { pusherFor } from "./lib/push.ts";
import { initSentry, sentryReporter } from "./lib/sentry.ts";
import { pruneQueueDays } from "./matching/index.ts";
import {
  createMediaDeps,
  prunePhotoAccess,
  pruneVoiceAccess,
  queueAllSpeech,
  rejectUnreviewedPhotos,
  rejectUnreviewedVoices,
  sweepOrphanedObjects,
  sweepPendingPhotos,
  sweepPendingVoices,
} from "./media/index.ts";
import { createPush, mailInactive, type Push, unsubscribeBase } from "./notifications/index.ts";
import {
  auditBoundary,
  endSuspensions,
  pruneAuditLog,
  prunePhotoCheckNotes,
  pruneReports,
  type StaffMailDeps,
} from "./safety/index.ts";

export type BootOptions = {
  config: Config;
  logger: Logger;
  /** The broker's discovery document; tests hand in a stub or the Telia double's, never the network. */
  discover?: (issuer: string) => Promise<ProviderMetadata>;
  /** The bank-login broker from its options; tests hand in one over the Telia double's fetch. */
  createBroker?: (options: Parameters<typeof OidcBroker.create>[0]) => Promise<IdentityBroker>;
};

export type Booted = {
  app: App;
  pool: Pool;
  jobs: NightlyJob[];
  live: Live;
  /** The pushes in flight, which index.ts's shutdown waits for (#102). */
  push: Push;
  /** The panel's mail to staff (#929), which index.ts looks after every minute; none where MAIL is off. */
  staffMail?: StaffMailDeps;
};

/**
 * Everything between a validated configuration and a server that may listen:
 * error reporting, the bank's discovery, the pool and its migrations, media,
 * the app and the nightly jobs. index.ts is the
 * process around it (the configuration's exit, the server, the signals), so
 * every step here runs in a test against a real database.
 */
export async function boot({
  config,
  logger,
  discover = discoverProvider,
  createBroker = (options) => OidcBroker.create(options),
}: BootOptions): Promise<Booted> {
  // Error reporting is on exactly when a DSN is configured (#11).
  const reporting = initSentry(config);
  logger.info({ reporting, environment: config.APP_ENV }, "error reporting");
  if (reporting && config.SENTRY_SELF_TEST) {
    sentryReporter()(new Error("Sentry self-test: the API booted with SENTRY_SELF_TEST=true"), {
      requestId: "self-test",
    });
    logger.warn("Sentry self-test event sent; unset SENTRY_SELF_TEST and redeploy");
  }

  // Bank identification (#32): the broker's endpoints and keys come from its
  // discovery document, read here so that a wrong issuer, a broker outage or a
  // misconfigured environment is a failed boot on staging and production, and
  // a warning locally, never a failed login later. The kit's discovery refuses
  // a document on Telia's host without private_key_jwt, the only client
  // authentication Telia offers (guide 2.6), and the kit's client a Telia
  // issuer without the level to ask for (Traficom 213/2023 S) or a key under
  // 2048 bits (guide 2.1.1).
  let broker: IdentityBroker | undefined;
  if (config.OIDC_ISSUER) {
    // The step that failed names the cause in the local warning: the error's
    // own message is redacted from every line (lib/logger.ts), and a fixed
    // name of ours carries nothing a configuration or a broker wrote (#235).
    // "configuration" is our own parameters, keys read included; "broker" is
    // making the client, which also refuses a Telia issuer without our keys.
    let stage: "discovery" | "configuration" | "broker" = "discovery";
    try {
      const provider = await discover(config.OIDC_ISSUER);
      // The key ids below read our keys, which a mis-pasted PEM fails.
      stage = "configuration";
      logger.info(
        {
          issuer: provider.issuer,
          authorizationEndpoint: provider.authorization_endpoint,
          tokenEndpoint: provider.token_endpoint,
          jwksUri: provider.jwks_uri,
          acrValues: config.OIDC_ACR_VALUES ?? null,
          // The kids (RFC 7638 thumbprints) of our two keys: what the JWKs
          // given to Telia must carry. Public values.
          keys: teliaKeyIds(config),
        },
        "bank identification",
      );
      const options = brokerOptionsFromConfig(config);
      if (options && config.HETU_HMAC_KEY) {
        stage = "broker";
        broker = await createBroker(options);
      } else {
        // Half a configuration is a misnamed parameter, not a choice: a
        // deployed box must not boot healthy with the login answering 503.
        throw new Error(
          "bank identification off: OIDC_CLIENT_ID, OIDC_REDIRECT_URI or HETU_HMAC_KEY is not set",
        );
      }
    } catch (error) {
      if (developmentOrTest(config.APP_ENV)) {
        logger.warn(
          { err: error, stage },
          "bank identification unavailable; is the mock IdP running?",
        );
      } else {
        throw error;
      }
    }
  } else {
    logger.warn("bank identification off: OIDC_ISSUER is not set");
  }

  const pool = createPool({
    connectionString: config.databaseUrl,
    max: config.DB_POOL_MAX,
    applicationName: `kuutti-api-${config.APP_ENV}`,
  });
  // An idle client the server drops (an RDS reboot or failover) is reported
  // here; pg-pool discards it and connects again on demand. Without a listener
  // the event is an uncaught exception and the process exits. The code and the
  // error's class only: the error carries its client, connection parameters
  // included, and its message is redacted from every line (lib/logger.ts, #235).
  // The class, not `name`: pg's DatabaseError names itself after the protocol
  // message, "error", where its class says it came from the server.
  pool.on("error", (error: Error & { code?: string }) => {
    logger.error(
      { code: error.code, type: error.constructor.name },
      "idle database client dropped",
    );
  });

  // Migrations run before the server listens, under the advisory lock (rule 10).
  const migration = await migrate(pool, resolve(config.MIGRATIONS_DIR));
  logger.info(migration, "migrations");
  // The audit table's role boundary (#49, ADR-006) is set by the maintainer,
  // not by a migration: a deployed box says so at every boot until it is.
  const audit = await auditBoundary(pool);
  if (!audit.enforced && (config.APP_ENV === "staging" || config.APP_ENV === "production")) {
    logger.warn(audit, "audit boundary not enforced: run infra/scripts/db-audit-owner.sh");
  } else {
    logger.info(audit, "audit boundary");
  }

  // Photos (#48): the bucket and the URL signer, or nothing and the photo
  // routes answer 503. A deployed environment with MEDIA_URL_BASE but no key
  // fails here rather than serving photos nobody can open; the private key
  // itself never appears in the log line (keyPairId is the public half's id).
  const media = createMediaDeps(config);
  if (media.setup.mode === "off" && !developmentOrTest(config.APP_ENV)) {
    logger.warn(media.setup, "photos off: media delivery is not configured (infra/modules/media)");
  } else {
    logger.info(media.setup, "media");
  }

  // The chat's sockets (#349): the app serves them, index.ts feeds them from the listener.
  const live = createLive({
    db: pool,
    logger,
    socketsPerAccount: config.WS_SOCKETS_PER_ACCOUNT,
  });
  // Mail (#385, ADR-043): SES on AWS, the log locally, none where MAIL is off.
  const mailer = mailerFor(config, logger);
  logger.info({ mail: config.MAIL }, "mail");
  // Push (#102, ADR-055 §8): Expo, the log locally, none where PUSH is off.
  const pusher = pusherFor(config, logger);
  logger.info({ push: config.PUSH, authenticated: Boolean(config.EXPO_ACCESS_TOKEN) }, "push");
  // App Attest (ADR-069 §5): what an iPhone's sign-in is asked for here, and
  // the team an attestation is held to; with no team, none is read.
  logger.info({ ios: config.IOS_ATTESTATION, team: config.IOS_TEAM_ID }, "app attestation");
  // The process's one push (#102, ADR-055): the app's message and match
  // pushes and the queue's, asking the same live registry who is in the app.
  const unsubscribe = unsubscribeBase(config);
  const push = createPush({
    db: pool,
    logger,
    now: () => new Date(),
    ...(pusher ? { pusher } : {}),
    // An announcement's email goes with its push (ADR-068 §5), with its
    // one-click unsubscribe (#196).
    ...(mailer ? { mailer } : {}),
    ...(unsubscribe ? { unsubscribe } : {}),
    online: (accountId) => live.online(accountId),
  });
  const app = createApp({
    live,
    push,
    config,
    logger,
    db: pool,
    ...(reporting ? { report: sentryReporter() } : {}),
    ...(broker ? { broker } : {}),
    ...(media.deps ? { media: media.deps } : {}),
    ...(mailer ? { mailer } : {}),
    ...(pusher ? { pusher } : {}),
  });
  // Nightly housekeeping inside the process (rules/api.md): ended sessions and
  // stale login attempts (#35).
  const now = () => new Date();
  const counter = { db: pool, logger, now };
  const jobs: NightlyJob[] = [
    { name: "sweep-sessions", run: () => sweepSessions({ db: pool, now }) },
    { name: "sweep-admin-sessions", run: () => sweepAdminSessions({ db: pool, now }) },
    // Suspensions past their day end (#307, ADR-024 §5), before the counter,
    // so a person let back in is counted the same night.
    { name: "end-suspensions", run: async () => ({ ended: await endSuspensions(pool, now()) }) },
    // The day's figures (#54): taken once a day, served all day.
    pondCounterJob(counter),
    // The invitations whose redeemer's profile is complete tonight (#107, ADR-044 §7).
    invitationCountJob({ db: pool, logger, now }),
    // Queue days keep a year (#502, ADR-062 §13), their entries and relaxations with them.
    { name: "prune-queue-days", run: async () => ({ pruned: await pruneQueueDays(pool, now()) }) },
    // A photo nobody decided in photo_queue_reject_days is rejected as not reviewed (#376),
    // wherever there is a queue, Rekognition or none.
    { name: "reject-unreviewed-photos", run: () => rejectUnreviewedPhotos({ db: pool, now }) },
    // A voice answer nobody listened to in as many days, the same (ADR-086 §4).
    { name: "reject-unreviewed-voices", run: () => rejectUnreviewedVoices({ db: pool, now }) },
    // The photo check's notes keep twelve months (#253).
    {
      name: "prune-photo-check-notes",
      run: async () => ({ pruned: await prunePhotoCheckNotes(pool, now()) }),
    },
    // The fetch log of signed photo URLs keeps a year (#688, ADR-008 History 16/11/2026).
    {
      name: "prune-photo-access",
      run: async () => ({ pruned: await prunePhotoAccess(pool, now()) }),
    },
    // And the log of links to voice answers (ADR-086 §5).
    {
      name: "prune-voice-access",
      run: async () => ({ pruned: await pruneVoiceAccess(pool, now()) }),
    },
    // Reports keep twelve months from filing, whoever was erased meanwhile (#84, ADR-030 §8),
    // and the photos of erased senders their copies held go with them (#351).
    {
      name: "prune-reports",
      run: () =>
        pruneReports(
          { db: pool, logger, ...(media.deps ? { store: media.deps.store } : {}) },
          now(),
        ),
    },
    // The staff-action log keeps five years (#714, ADR-076, ADR-006 §6, TD-7): the
    // database's own function deletes what is older, by the database's clock.
    { name: "prune-audit-log", run: async () => ({ pruned: await pruneAuditLog(pool) }) },
    // Conversations silent for silent_match_archive_days are put away (#348, TD-13).
    archiveJob({ db: pool, logger, now }),
  ];
  // What the clock sends goes in one SES attempt even on an ambiguous network
  // failure, so an SDK retry cannot send a second copy.
  const onceMailer = mailer && mailerFor(config, logger, 1);
  // A reminder needs one-click unsubscribe.
  if (onceMailer && unsubscribe) {
    jobs.push({
      name: "inactivity-mail",
      run: () => mailInactive({ db: pool, now, logger, mailer: onceMailer, unsubscribe }),
    });
  }
  // Photos the automatic check missed get one more look (#49); none without a moderator.
  const mediaDeps = media.deps;
  const moderator = mediaDeps?.moderator;
  if (mediaDeps && moderator) {
    jobs.push({
      name: "moderate-pending-photos",
      run: () => sweepPendingPhotos({ db: pool, logger, now, moderator, store: mediaDeps.store }),
    });
  }
  // Voice answers whose check a restart cut short (ADR-086 §3).
  if (mediaDeps) {
    const speech = mediaDeps.speech ?? queueAllSpeech();
    jobs.push({
      name: "check-pending-voices",
      run: () => sweepPendingVoices({ db: pool, logger, now, speech, store: mediaDeps.store }),
    });
  }
  // Last, the objects under media/ a day old or more that no photo and no voice answer names
  // (#636, ADR-007): what a failed delete or a crash between an upload's puts and its row left.
  if (mediaDeps) {
    jobs.push({
      name: "sweep-orphaned-objects",
      run: () => sweepOrphanedObjects({ db: pool, store: mediaDeps.store, logger }, now()),
    });
  }
  // A database with no figures yet gets its first ones now, so the public route has a day to serve.
  // Logged, never thrown, like a nightly job: the counter is not worth a boot, and the night tries again.
  await ensureFirstSnapshot(counter).catch((err: unknown) =>
    logger.error({ job: "pond-counter", err }, "first pond counter failed"),
  );

  return {
    app,
    pool,
    jobs,
    live,
    push,
    ...(onceMailer
      ? {
          staffMail: { db: pool, logger, mailer: onceMailer, now, panel: config.ADMIN_APP_URL },
        }
      : {}),
  };
}
