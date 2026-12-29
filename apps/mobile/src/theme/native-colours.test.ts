import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { hslChannelsToRgb, parseTokenSets } from "@/theme/contrast";
import { LOOK_CLASS } from "@/theme/looks";
import { expo } from "../../app.json";

// What the phone draws without any of the app's code takes its colours from
// app.json, where they are written out: the launch picture's grounds, and the
// colour Android gives a push's small icon. They were the old look's for a day
// after the pages had changed, and every start began with a flash of them.
const SETS = parseTokenSets(readFileSync(resolve(__dirname, "tokens.css"), "utf8"));
const hex = (set: string, token: string): string => {
  const rgb = hslChannelsToRgb(SETS[`.${set}`]?.[token] ?? "");
  if (!rgb) throw new Error(`.${set} has no ${token}`);
  return `#${rgb
    .map((channel) =>
      Math.round(channel * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`.toUpperCase();
};
const settingsOf = (name: string): unknown =>
  expo.plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === name)?.[1];

it("starts on the ground of the app's own pages, light and dark", () => {
  expect(settingsOf("expo-splash-screen")).toMatchObject({
    backgroundColor: hex(LOOK_CLASS.light, "background"),
    dark: { backgroundColor: hex(LOOK_CLASS.dark, "background") },
  });
});

// Android takes one colour for both themes, and the look's primary is one in both.
it.each([LOOK_CLASS.light, LOOK_CLASS.dark])("gives a push's icon the primary of .%s", (set) => {
  expect(settingsOf("expo-notifications")).toMatchObject({ color: hex(set, "primary") });
});
