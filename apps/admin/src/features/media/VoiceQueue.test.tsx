import { I18nProvider } from "@kuutti/i18n/react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../../i18n.ts";
import { setTokenSource } from "../../lib/api.ts";
import { held, json, network, on, sentTo, settled } from "../../test/network.ts";
import { VoiceQueue } from "./VoiceQueue.tsx";

// The voice answers a person listens to (ADR-086 §4): what the check was
// unsure of, the recording fetched on a press and never before, a decision
// that waits for the listening, and what a refusal or a dead network says.

const QUEUE = "/admin/voices/queue";
const URL_OF = /^\/admin\/voices\/[^/]+\/url$/;
const DECISION = /^\/admin\/voices\/[^/]+\/decision$/;
const voice = (n: number) => `0b1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a${n.toString(16).padStart(2, "0")}`;
const item = (n: number, extra: Record<string, unknown> = {}) => ({
  voiceId: voice(n),
  accountId: `${(160 + n).toString(16)}1c1c4e-9a8e-4a0b-9c3a-0c8d1e2f3a4b`,
  question: "worst_joke",
  durationMs: 12_400,
  createdAt: "2026-12-29T10:00:00.000Z",
  doubts: ["contact_details", "unclear"],
  ...extra,
});
const queueOf = (items: unknown[], total = items.length) =>
  on("GET", QUEUE, () => json({ items, total }));
const LINK = "https://media.test/media/k/voice.wav?Signature=s";
const link = on("GET", URL_OF, () => json({ url: LINK, expiresAt: "2030-01-01T00:00:00.000Z" }));
const failure = (status: number, code: string) =>
  json({ error: { code, message: "x", requestId: "r" } }, status);

function show() {
  render(
    <I18nProvider i18n={i18n}>
      <MemoryRouter>
        <VoiceQueue />
      </MemoryRouter>
    </I18nProvider>,
  );
}
const player = () => screen.findByLabelText(/^The voice answer to: /);
const listen = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "Listen" }));
  const audio = await player();
  fireEvent.playing(audio);
  return audio;
};

beforeEach(() => setTokenSource(() => "t".repeat(43)));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the voice answers' queue", () => {
  it("lists each with its question, its length, its owner's page and what the check was unsure of, and fetches no recording", async () => {
    const calls = network([
      queueOf(
        [item(1), item(2, { question: "sunday", durationMs: 1000, doubts: ["not_checked"] })],
        7,
      ),
    ]);
    show();
    expect(
      await screen.findByRole("heading", { level: 3, name: "My worst joke" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "My ideal Sunday" })).toBeInTheDocument();
    expect(screen.getByText(/^12 seconds · Recorded /)).toBeInTheDocument();
    expect(screen.getByText(/^1 second · Recorded /)).toBeInTheDocument();
    expect(
      screen.getByText("May say how to reach somebody: a number, an address or a service"),
    ).toBeInTheDocument();
    expect(screen.getByText("Part of it not clear, or without words")).toBeInTheDocument();
    expect(screen.getByText("The automatic check did not run")).toBeInTheDocument();
    expect(screen.getByText(/^7 /)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Account a11c1c4e" })).toHaveAttribute(
      "href",
      `/accounts/${item(1).accountId}`,
    );
    expect(sentTo(calls, "GET", URL_OF)).toHaveLength(0);
  });

  it("plays a recording on a press, in a player named by its question that takes the focus, and only then lets it be approved", async () => {
    const calls = network([
      queueOf([item(1)]),
      link,
      on("POST", DECISION, () =>
        json({ voiceId: voice(1), state: "approved", rejectionReason: null }),
      ),
    ]);
    show();
    const button = await screen.findByRole("button", { name: "Listen" });
    expect(button).toHaveAccessibleDescription("My worst joke");
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
    expect(screen.getByText("Listen to it before you approve it.")).toBeInTheDocument();
    fireEvent.click(button);
    const audio = await player();
    expect(audio).toHaveAttribute("src", LINK);
    expect(audio).toHaveAttribute("controls");
    expect(audio).toHaveAttribute("controlslist", "nodownload");
    await waitFor(() => expect(audio).toHaveFocus());
    // Fetched, and not yet heard.
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
    fireEvent.playing(audio);
    expect(screen.queryByText("Listen to it before you approve it.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    const said = await screen.findByText("Approved");
    await waitFor(() => expect(said).toHaveFocus());
    const [sent] = sentTo(calls, "POST", DECISION);
    expect(await sent?.clone().json()).toEqual({ decision: "approve" });
  });

  it("refuses with a reason chosen on purpose, which can be left without deciding", async () => {
    const calls = network([
      queueOf([item(1)]),
      on("POST", DECISION, () =>
        json({ voiceId: voice(1), state: "rejected", rejectionReason: "hateful" }),
      ),
    ]);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Reject…" }));
    const confirm = screen.getByRole("button", { name: "Reject this recording" });
    expect(confirm).toBeDisabled();
    fireEvent.submit(confirm.closest("form") as HTMLFormElement);
    const reason = screen.getByRole("combobox", { name: "Reason the person is told" });
    expect(
      within(reason)
        .getAllByRole("option")
        .slice(1)
        .map((o) => o.textContent),
    ).toEqual([
      "Contact details",
      "Hateful or degrading",
      "Sexual content",
      "Threat or violence",
      "Not the person's own voice",
      "Nothing to hear",
      "Other",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Reject…" }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "hateful" } });
    fireEvent.click(screen.getByRole("button", { name: "Reject this recording" }));
    await screen.findByText("Rejected");
    const sent = sentTo(calls, "POST", DECISION);
    expect(sent).toHaveLength(1);
    expect(await sent[0]?.clone().json()).toEqual({ decision: "reject", reason: "hateful" });
  });

  it.each([
    ["refused", () => failure(404, "not_found")],
    ["outside the contract", () => json({ url: "no link" })],
  ])(
    "says the recording could not be loaded when its link is %s, and offers it again",
    async (_, answer) => {
      network([queueOf([item(1)]), on("GET", URL_OF, answer)]);
      show();
      fireEvent.click(await screen.findByRole("button", { name: "Listen" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "The recording could not be loaded.",
      );
      expect(screen.getByRole("button", { name: "Listen" })).toBeInTheDocument();
    },
  );

  it("says so too when the file behind the link does not play", async () => {
    network([queueOf([item(1)]), link]);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Listen" }));
    fireEvent.error(await player());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The recording could not be loaded.",
    );
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
  });

  it("one press is one listening, however often it is pressed while the link is on its way", async () => {
    const answer = held();
    const calls = network([queueOf([item(1)]), on("GET", URL_OF, () => answer.promise)]);
    show();
    const button = await screen.findByRole("button", { name: "Listen" });
    fireEvent.click(button);
    fireEvent.click(button);
    await settled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(sentTo(calls, "GET", URL_OF)).toHaveLength(1);
  });

  it("says a decision was not saved, takes one at a time, and leaves a refused role to the shell", async () => {
    const answers = [() => failure(500, "internal_error"), () => failure(403, "admin_forbidden")];
    const calls = network([
      queueOf([item(1)]),
      link,
      on("POST", DECISION, () => (answers.shift() ?? (() => failure(500, "x")))()),
    ]);
    show();
    await listen();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The decision was not saved");
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    await waitFor(() => expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(sentTo(calls, "POST", DECISION)).toHaveLength(2);
  });

  it("says a queue that cannot be read, and reads it again on Refresh", async () => {
    let broken = true;
    network([
      on("GET", QUEUE, () =>
        broken ? failure(500, "internal_error") : json({ items: [], total: 0 }),
      ),
    ]);
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not be loaded.");
    broken = false;
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.queryByRole("listitem")).toBeNull();
  });
});
