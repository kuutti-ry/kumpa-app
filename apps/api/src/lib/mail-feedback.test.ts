import { SESv2Client, type SendEmailCommand } from "@aws-sdk/client-sesv2";
import {
  DeleteMessageCommand,
  type Message,
  ReceiveMessageCommand,
  SQSClient,
} from "@aws-sdk/client-sqs";
import { afterEach, expect, vi } from "vitest";
import { interleaved } from "../test/chat.ts";
import { captureLogger, test, testConfig } from "../test/harness.ts";
import { mailerFor } from "./mail.ts";
import { receiveFeedback, startMailFeedback } from "./mail-feedback.ts";
import { addressHash, isMailSuppressed } from "./mail-suppression.ts";

const queue = "https://sqs.eu-central-1.amazonaws.com/123456789012/kuutti-staging-mail";
const address = "Example+quiet@example.test";
const hash = addressHash(address);
const event = (kind: string, receipt = "opaque-receipt"): Message => ({
  Body: JSON.stringify({ kind, hash }),
  ReceiptHandle: receipt,
});
const signal = new AbortController().signal;

function answering(messages?: Message[]) {
  const commands: (ReceiveMessageCommand | DeleteMessageCommand)[] = [];
  const client = {
    send: async (command: ReceiveMessageCommand | DeleteMessageCommand) => {
      commands.push(command);
      return command instanceof ReceiveMessageCommand ? { Messages: messages } : {};
    },
  } as unknown as SQSClient;
  return { client, commands };
}

afterEach(() => {
  vi.restoreAllMocks();
});

test("deployed SES uses its environment's feedback set and one digest per envelope", async () => {
  const { logger, lines } = await captureLogger();
  const config = { APP_ENV: "staging", MAIL: "ses" };
  expect(mailerFor(testConfig(config), logger)).toBeUndefined();
  expect(lines().map((l) => l.msg)).toContain("mail disabled until feedback is configured");
  for (const url of [
    queue.replace("staging", "prod"),
    queue.replace("https:", "http:"),
    `${queue}/other`,
    queue.replace("amazonaws.com", "example.test"),
  ]) {
    expect(() => testConfig({ ...config, MAIL_FEEDBACK_QUEUE_URL: url })).toThrow(
      "MAIL_FEEDBACK_QUEUE_URL",
    );
  }
  expect(() => testConfig({ MAIL_FEEDBACK_QUEUE_URL: queue })).toThrow("wrong environment");
  const sent: SendEmailCommand[] = [];
  const attempts: number[] = [];
  vi.spyOn(SESv2Client.prototype, "send").mockImplementation(async function (
    this: SESv2Client,
    command: unknown,
  ) {
    attempts.push(await this.config.maxAttempts());
    sent.push(command as SendEmailCommand);
    return {};
  } as never);
  for (const env of ["staging", "production"]) {
    const name = env === "staging" ? "staging" : "prod";
    const mailer = mailerFor(
      testConfig({
        ...config,
        APP_ENV: env,
        ADMIN_APP_URL: "https://admin.example.test",
        MAIL_FEEDBACK_QUEUE_URL: queue.replace("staging", name),
      }),
      logger,
      1,
    );
    await mailer?.send({ to: address, text: "test", subject: "test" });
    expect(sent.at(-1)?.input).toMatchObject({
      ConfigurationSetName: `kuutti-${name}-mail`,
      Destination: { ToAddresses: [address] },
      EmailTags: [{ Name: "suppression", Value: addressHash(address.toLowerCase()) }],
    });
  }
  expect(attempts).toEqual([1, 1]);
});

for (const kind of ["Bounce", "Complaint"]) {
  test(`a ${kind} suppresses the case-folded address once, even on redelivery`, async ({ ctx }) => {
    const { logger, lines } = await captureLogger();
    const { client, commands } = answering([event(kind, "first"), event(kind, "second")]);
    await receiveFeedback(ctx.client, logger, client, queue, signal);
    expect(commands[0]).toBeInstanceOf(ReceiveMessageCommand);
    expect(commands.map((c) => c.input)).toEqual([
      { QueueUrl: queue, WaitTimeSeconds: 20, MaxNumberOfMessages: 10 },
      { QueueUrl: queue, ReceiptHandle: "first" },
      { QueueUrl: queue, ReceiptHandle: "second" },
    ]);
    expect(commands[1]).toBeInstanceOf(DeleteMessageCommand);
    expect(await isMailSuppressed(ctx.client, address.toUpperCase())).toBe(true);
    expect(await isMailSuppressed(ctx.client, "Example@example.test")).toBe(false);
    expect(
      (await ctx.client.query("SELECT * FROM mail_suppression WHERE address_hash = $1", [hash]))
        .rows,
    ).toEqual([{ address_hash: hash }]);
    expect(lines().map((l) => l.kind)).toEqual([kind, kind]);
    expect(JSON.stringify(lines())).not.toMatch(
      new RegExp(`${hash}|example.test|first|second`, "i"),
    );
  });
}

test("no receipt is acknowledged before the hash is durable", async ({ ctx }) => {
  const { logger } = await captureLogger();
  const { client, commands } = answering([event("Complaint")]);
  const db = interleaved(ctx.client, /INSERT INTO mail_suppression/, async () => {
    throw new Error("offline");
  });
  await expect(receiveFeedback(db, logger, client, queue, signal)).rejects.toThrow("offline");
  expect(commands).toHaveLength(1);
  expect(await isMailSuppressed(ctx.client, address)).toBe(false);
  await receiveFeedback(ctx.client, logger, client, queue, signal);
  expect(await isMailSuppressed(ctx.client, address)).toBe(true);
  expect(commands.at(-1)).toBeInstanceOf(DeleteMessageCommand);
});

test("rejects malformed, extraneous and unrelated feedback without logging or acknowledging it", async ({
  ctx,
}) => {
  const { logger, lines } = await captureLogger();
  const bad = [
    {},
    { Body: address },
    { Body: event("Bounce").Body },
    event("Delivery"),
    ...[
      { kind: "Complaint", hash, address },
      { kind: "Bounce", hash: address },
      { kind: "Bounce", hash: hash.slice(1) },
      { kind: "Bounce", hash: `${hash}0` },
      { kind: "Bounce", hash: "z".repeat(64) },
    ].map((item) => ({ Body: JSON.stringify(item), ReceiptHandle: "opaque-receipt" })),
  ];
  const { client, commands } = answering(bad);
  await receiveFeedback(ctx.client, logger, client, queue, signal);
  expect(commands).toHaveLength(1);
  expect(await isMailSuppressed(ctx.client, address)).toBe(false);
  expect(lines().map((l) => l.msg)).toEqual(bad.map(() => "invalid mail feedback"));
  expect(JSON.stringify(lines())).not.toMatch(
    new RegExp(`${hash}|example.test|opaque-receipt`, "i"),
  );
  await receiveFeedback(ctx.client, logger, answering().client, queue, signal);
  expect(lines()).toHaveLength(bad.length);
});

test("the poller skips an unset queue, survives errors and stops without leaking SDK details", async ({
  ctx,
}) => {
  const { logger, lines } = await captureLogger();
  expect(startMailFeedback(testConfig(), ctx.client, logger)).toBeUndefined();
  const send = vi.spyOn(SQSClient.prototype, "send").mockRejectedValue(new Error(address));
  const stop = startMailFeedback(
    testConfig({ APP_ENV: "staging", MAIL: "off", MAIL_FEEDBACK_QUEUE_URL: queue }),
    ctx.client,
    logger,
  );
  await Promise.resolve();
  await Promise.resolve();
  await stop?.();
  expect(send).toHaveBeenCalledTimes(1);
  expect(lines().map((l) => l.msg)).toEqual(["mail feedback failed"]);
  expect(JSON.stringify(lines())).not.toContain(address);
});

test("shutdown cancels a long poll without a spurious error", async ({ ctx }) => {
  const { logger, lines } = await captureLogger();
  const send = vi
    .spyOn(SQSClient.prototype, "send")
    .mockImplementation(
      ((_cmd: unknown, options: { abortSignal: AbortSignal }) =>
        new Promise((_, reject) =>
          options.abortSignal.addEventListener("abort", () => reject(new Error("aborted"))),
        )) as never,
    );
  const stop = startMailFeedback(
    testConfig({ APP_ENV: "staging", MAIL_FEEDBACK_QUEUE_URL: queue }),
    ctx.client,
    logger,
  );
  await stop?.();
  expect(send).toHaveBeenCalledTimes(1);
  expect(lines()).toEqual([]);
});
