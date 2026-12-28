import { screen } from "@testing-library/react-native";
import { type HostNode, hiddenNodes } from "@/test/a11y";
import { renderWithTheme } from "@/test/render";
import { Opening } from "./Opening";

// The designers' opening screen (#802): the mark over the name, alone while the
// phone reads whether somebody is signed in, and with a line under the name
// while the sign-in the bank sent back is under way.

const heard = () => screen.queryAllByText(/./).map((node) => node.props.children);

it("is the name as a heading, under a mark no screen reader stops at", async () => {
  await renderWithTheme(<Opening />);
  expect(screen.getByRole("heading", { name: "Kumpa" })).toBeTruthy();
  expect(heard()).toEqual(["Kumpa"]);
  expect(hiddenNodes(screen.toJSON() as HostNode).length).toBeGreaterThan(0);
});

it("says what is under way below the name, politely, where it changes", async () => {
  const words = "Signing you in…";
  await renderWithTheme(<Opening>{words}</Opening>);
  expect(heard()).toEqual(["Kumpa", words]);
  expect(screen.getByText(words).props.accessibilityLiveRegion).toBe("polite");
});
