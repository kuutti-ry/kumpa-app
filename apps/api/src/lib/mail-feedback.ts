import { setTimeout as pause } from "node:timers/promises";
import { DeleteMessageCommand, ReceiveMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import type { Queryable } from "@kuutti/db";
import { z } from "zod";
import type { Config } from "./config.ts";
import type { Logger } from "./logger.ts";
import { suppressHash } from "./mail-suppression.ts";

// Only EventBridge may write this queue. The original SES event (headers,
// addresses and all) stops at the input transformer in mail-feedback.tf.
const Feedback = z.strictObject({
  kind: z.enum(["Bounce", "Complaint"]),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
});

export async function receiveFeedback(
  db: Queryable,
  logger: Logger,
  client: Pick<SQSClient, "send">,
  queue: string,
  signal: AbortSignal,
): Promise<void> {
  const { Messages } = await client.send(
    new ReceiveMessageCommand({ QueueUrl: queue, WaitTimeSeconds: 20, MaxNumberOfMessages: 10 }),
    { abortSignal: signal },
  );
  for (const { Body, ReceiptHandle } of Messages ?? []) {
    let message: unknown;
    try {
      message = JSON.parse(Body ?? "");
    } catch {
      message = null;
    }
    const event = Feedback.safeParse(message);
    if (!event.success || !ReceiptHandle) {
      // Leave malformed messages for investigation and the backlog alarm.
      logger.error("invalid mail feedback");
      continue;
    }
    // A crash between commit and acknowledgement, or a duplicate from SQS,
    // just repeats the same insert. Never acknowledge a failed database write.
    await suppressHash(db, event.data.hash);
    await client.send(new DeleteMessageCommand({ QueueUrl: queue, ReceiptHandle }), {
      abortSignal: signal,
    });
    logger.info({ kind: event.data.kind }, "mail suppressed");
  }
}

/** Long poll independently of the nightly jobs, even if sending has been switched off. */
export function startMailFeedback(config: Config, db: Queryable, logger: Logger) {
  const queue = config.MAIL_FEEDBACK_QUEUE_URL;
  if (!queue) return;
  const client = new SQSClient({
    region: config.S3_REGION,
    requestHandler: { connectionTimeout: 2_000, requestTimeout: 25_000 },
  });
  const controller = new AbortController();
  const { signal } = controller;
  const run = async () => {
    while (!signal.aborted) {
      try {
        await receiveFeedback(db, logger, client, queue, signal);
      } catch {
        if (signal.aborted) break;
        // No SDK error, receipt handle, hash or queue body in a log.
        logger.error("mail feedback failed");
        await pause(5_000, undefined, { signal }).catch(() => undefined);
      }
    }
  };
  const stopped = run().finally(() => client.destroy());
  return () => {
    controller.abort();
    return stopped;
  };
}
