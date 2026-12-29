import { I18nProvider } from "@kuutti/i18n/react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { i18n } from "../../i18n.ts";
import { setTokenSource, setUnauthorizedHandler } from "../../lib/api.ts";
import { attack } from "../../test/attack.ts";
import { held, json, network, on, sentTo, settled } from "../../test/network.ts";
import { VoiceQueue } from "./VoiceQueue.tsx";

// Attacks on the voice answers' queue (ADR-086 §4), the ones the photo queue's
// pile found worth trying (PhotoQueue.attack.test.tsx): a decision about what
// nobody heard, two decisions for one press, and one item's answer on another.

const QUEUE = "/admin/voices/queue";
const LINK = /^\/admin\/voices\/[^/]+\/url$/;
const DECISION = /^\/admin\/voices\/[^/]+\/decision$/;
const voice = (n: number) => `0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a0${n}`;
const item = (n: number) => ({
  voiceId: voice(n),
  accountId: `${n}f1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b`,
  question: n === 1 ? "worst_joke" : "my_dialect",
  durationMs: 4200,
  doubts: ["not_checked"],
  createdAt: "2026-12-29T12:00:00.000Z",
});
const queueOf = (...items: unknown[]) => json({ items, total: items.length });
const link = () =>
  json({ url: "https://media.test/v/voice.wav?s=1", expiresAt: "2030-01-01T00:00:00.000Z" });
const decided = (n: number, state: "approved" | "rejected") =>
  json({ voiceId: voice(n), state, rejectionReason: state === "rejected" ? "hateful" : null });
const failure = (code: string, status: number) =>
  json({ error: { code, message: "x", requestId: "r" } }, status);

const itemOf = (n: number) =>
  screen
    .getByRole("heading", { name: n === 1 ? "My worst joke" : "A word in my dialect" })
    .closest("li") as HTMLElement;
const settle = async () => {
  for (let turn = 0; turn < 3; turn++) await settled();
};
const press = (row: HTMLElement, name: string) =>
  fireEvent.click(within(row).getByRole("button", { name }));
/** Listens to one: the link, and the browser saying that it plays. */
async function listen(n: number) {
  press(itemOf(n), "Listen");
  fireEvent.playing(await within(itemOf(n)).findByLabelText(/^The voice answer to/));
}
async function show() {
  render(
    <I18nProvider i18n={i18n}>
      <MemoryRouter>
        <VoiceQueue />
      </MemoryRouter>
    </I18nProvider>,
  );
  await screen.findAllByRole("button", { name: "Listen" });
}

let ended = 0;
beforeEach(() => {
  ended = 0;
  setTokenSource(() => "t".repeat(43));
  setUnauthorizedHandler(() => {
    ended += 1;
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setUnauthorizedHandler(() => undefined);
});

/** Approve pressed with the recording not heard, on its way, not to be had, unplayable, or playing. */
async function approved(sound: "never asked" | "loading" | "failed" | "broken" | "playing") {
  const never = held();
  const sent = network([
    on("GET", QUEUE, () => queueOf(item(1))),
    on("GET", LINK, () => {
      if (sound === "loading") return never.promise;
      return sound === "failed" ? failure("internal_error", 500) : link();
    }),
    on("POST", DECISION, () => decided(1, "approved")),
  ]);
  await show();
  if (sound === "playing") await listen(1);
  else if (sound !== "never asked") {
    press(itemOf(1), "Listen");
    await settle();
    if (sound === "broken") {
      fireEvent.error(await within(itemOf(1)).findByLabelText(/^The voice answer to/));
    }
  }
  press(itemOf(1), "Approve");
  await settle();
  return sentTo(sent, "POST", DECISION).length;
}

for (const [how, sound] of [
  ["nobody asked to hear", "never asked"],
  ["whose link is still on its way", "loading"],
  ["whose link was refused", "failed"],
  ["the browser could not play", "broken"],
] as const) {
  attack(`VoiceQueue: Approve goes out for a recording ${how}`, {
    attempt: () => approved(sound),
    control: () => approved("playing"),
    succeeds: (decisions) => expect(decisions).toBeGreaterThan(0),
  });
}

/** One heard, the other approved. */
async function approvedBeside(heard: 1 | 2) {
  const sent = network([
    on("GET", QUEUE, () => queueOf(item(1), item(2))),
    on("GET", LINK, link),
    on("POST", DECISION, () => decided(2, "approved")),
  ]);
  await show();
  await listen(heard);
  press(itemOf(2), "Approve");
  await settle();
  return sentTo(sent, "POST", DECISION).length;
}

attack("VoiceQueue: hearing one recording lets another be approved", {
  attempt: () => approvedBeside(1),
  control: () => approvedBeside(2),
  succeeds: (decisions) => expect(decisions).toBeGreaterThan(0),
});

/** Approve pressed, and pressed again: while the first is out, or after it came back failed. */
async function approvedTwice(firstFailedBefore: boolean) {
  const first = held();
  let posts = 0;
  const sent = network([
    on("GET", QUEUE, () => queueOf(item(1))),
    on("GET", LINK, link),
    on("POST", DECISION, () => (posts++ === 0 ? first.promise : decided(1, "approved"))),
  ]);
  await show();
  await listen(1);
  press(itemOf(1), "Approve");
  if (firstFailedBefore) {
    first.answer(failure("internal_error", 500));
    await screen.findByRole("alert");
  }
  press(itemOf(1), "Approve");
  await settle();
  return sentTo(sent, "POST", DECISION).length;
}

attack("VoiceQueue: Approve pressed again while the first decision is out sends a second one", {
  attempt: () => approvedTwice(false),
  control: () => approvedTwice(true),
  succeeds: (decisions) => expect(decisions).toBeGreaterThan(1),
});

/** Listen pressed twice: on one recording, or once on each of two. Every link is an audit row. */
async function listenedTwice(recordings: 1 | 2) {
  const never = held();
  const sent = network([
    on("GET", QUEUE, () => queueOf(...[item(1), item(2)].slice(0, recordings))),
    on("GET", LINK, () => never.promise),
  ]);
  await show();
  press(itemOf(1), "Listen");
  press(itemOf(recordings), "Listen");
  await settle();
  return sentTo(sent, "GET", LINK).length;
}

attack("VoiceQueue: Listen pressed twice on one recording asks for two links", {
  attempt: () => listenedTwice(1),
  control: () => listenedTwice(2),
  succeeds: (links) => expect(links).toBeGreaterThan(1),
});

// rules/admin.md: a 401 ends the session, wherever it is found out.
async function refused(where: "the decision" | "the link", status: number) {
  const refusal = () => failure(status === 401 ? "session_revoked" : "admin_forbidden", status);
  network([
    on("GET", QUEUE, () => queueOf(item(1))),
    on("GET", LINK, where === "the link" ? refusal : link),
    on("POST", DECISION, refusal),
  ]);
  await show();
  if (where === "the link") press(itemOf(1), "Listen");
  else {
    await listen(1);
    press(itemOf(1), "Approve");
  }
  await settle();
  return ended;
}

for (const where of ["the decision", "the link"] as const) {
  attack(`VoiceQueue: a 401 on ${where} leaves the session going`, {
    attempt: () => refused(where, 401),
    control: () => refused(where, 403),
    succeeds: (endings) => expect(endings).toBe(0),
  });
}

/** One's approval fails while the other's rejection form is open. */
async function failedBeside(failing: 1 | 2) {
  const other = failing === 1 ? 2 : 1;
  network([
    on("GET", QUEUE, () => queueOf(item(1), item(2))),
    on("GET", LINK, link),
    on("POST", DECISION, () => failure("internal_error", 500)),
  ]);
  await show();
  await listen(failing);
  press(itemOf(other), "Reject…");
  press(itemOf(failing), "Approve");
  await settle();
  return within(itemOf(2)).queryByRole("alert") !== null;
}

attack("VoiceQueue: one recording's failed decision is said on another, whose form is open", {
  attempt: () => failedBeside(1),
  control: () => failedBeside(2),
  succeeds: (saidOnSecond) => expect(saidOnSecond).toBe(true),
});
