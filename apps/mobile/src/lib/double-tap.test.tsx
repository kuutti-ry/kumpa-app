import { fireEvent, screen } from "@testing-library/react-native";
import { useState } from "react";
import { StepFoot, StepFrame } from "@/components/step-frame";
import { renderWithTheme } from "@/test/render";

// The rest of the suite presses faster than a finger and has a stand-in
// (jest.setup.js); this is the real one.
jest.unmock("@/lib/double-tap");

const ACCEPT = "Agree and continue";
const accepted = jest.fn();

/** Two pages whose buttons stand at the same place, as the walk's last question and the terms do. */
function Pages() {
  const [page, setPage] = useState(1);
  const next = () => setPage(2);
  return page === 1 ? (
    <StepFrame
      title="About you"
      foot={
        <StepFoot
          onward={{ label: "Save and continue", onPress: next }}
          others={[{ label: "Continue without this", onPress: next }]}
        />
      }
    />
  ) : (
    <StepFrame
      title="Accept terms of use"
      foot={
        <StepFoot
          onward={{ label: ACCEPT, onPress: accepted }}
          others={[{ label: "Not now", onPress: accepted }]}
        />
      }
    />
  );
}

/** The touch's clock, which only goes on: each test begins long after the one before. */
let now = 0;
const tapAt = (name: string, timestamp: number) =>
  fireEvent.press(screen.getByRole("button", { name }), { nativeEvent: { timestamp } });

beforeEach(async () => {
  now += 60_000;
  accepted.mockClear();
  await renderWithTheme(<Pages />);
});

describe("a double tap", () => {
  it.each([
    ["the way on", "Save and continue", ACCEPT],
    ["a link under the button", "Continue without this", ACCEPT],
    ["the other way at the foot", "Save and continue", "Not now"],
  ])(
    "goes one page on by %s, and presses nothing of the page it opens",
    async (_way, first, second) => {
      await tapAt(first, now);
      await tapAt(second, now + 180);
      await tapAt(second, now + 499);
      expect(accepted).not.toHaveBeenCalled();
      await tapAt(second, now + 500);
      expect(accepted).toHaveBeenCalledTimes(1);
    },
  );

  it("is told by the touches alone: a press without a time, a screen reader's, always counts", async () => {
    await fireEvent(screen.getByRole("button", { name: "Save and continue" }), "press");
    await fireEvent(screen.getByRole("button", { name: ACCEPT }), "press");
    expect(accepted).toHaveBeenCalledTimes(1);
  });

  it("is not seen in a clock that reads less than it did", async () => {
    await tapAt("Save and continue", now);
    await tapAt(ACCEPT, now - 30_000);
    expect(accepted).toHaveBeenCalledTimes(1);
  });
});
