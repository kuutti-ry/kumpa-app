import { act, fireEvent, screen } from "@testing-library/react-native";
import { useState } from "react";
import { renderWithTheme } from "@/test/render";
import { DecisionBar, StarButton } from "./DecisionBar";
import { DECISION_ICONS } from "./faceButtons";
import type { QueueCard } from "./useQueue";

// A double tap on a decision (the maintainer, 01/01/2027): what comes under the
// finger next, another button or the next person, is not decided by its second
// tap. What each button does otherwise is QueueScreen.test.tsx's.
jest.unmock("@/lib/double-tap");

const CARD = { day: "2027-01-01", entry: { position: 2, decision: null } } as unknown as QueueCard;
const chosen = jest.fn();

/** The star over the three, or the two in their place while it stands, as the queue has them. */
function Card() {
  const [stands, setStands] = useState(true);
  const takeBack = () => setStands(false);
  return (
    <>
      <StarButton
        sent={stands}
        busy={false}
        anchor={null}
        onPress={stands ? takeBack : () => chosen("fish")}
      />
      <DecisionBar
        card={CARD}
        busy={false}
        left={false}
        oneHanded={false}
        icons={DECISION_ICONS.kuutti}
        anchor={null}
        onClear={() => undefined}
        onChoose={(_, decision) => chosen(decision)}
        onTakeBack={stands ? takeBack : undefined}
      />
    </>
  );
}

/** The touch's clock, which only goes on: each test begins long after the one before. */
let now = 0;
const tapAt = (name: string, timestamp: number) =>
  act(async () => {
    fireEvent.press(screen.getByRole("button", { name }), { nativeEvent: { timestamp } });
  });

beforeEach(async () => {
  now += 60_000;
  chosen.mockClear();
  await renderWithTheme(<Card />);
});

describe("a double tap on a decision", () => {
  it.each([
    ["Take it back", "Pass"],
    ["Take it back", "Later"],
    ["Shoot a star", "Shoot a star"],
  ])("on %s does not press %s, which came under the finger", async (first, second) => {
    await tapAt(first, now);
    await tapAt(second, now + 180);
    await tapAt(second, now + 499);
    expect(chosen).not.toHaveBeenCalled();
    await tapAt(second, now + 500);
    expect(chosen).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["Keep it", "fish", []],
    ["Like", "like", ["Take it back"]],
    ["Later", "skip", ["Take it back"]],
    ["Pass", "pass", ["Take it back"]],
  ])("on %s decides on one person", async (name, decision, before) => {
    for (const each of before) await tapAt(each, now - 10_000);
    await tapAt(name, now);
    await tapAt(name, now + 180);
    expect(chosen.mock.calls).toEqual([[decision]]);
  });
});
