import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { hslChannelsToRgb, parseTokenSets } from "@/theme/contrast";
import { LOOK_CLASS } from "@/theme/looks";
import { expo } from "../../app.json";

// The launch picture is drawn by the phone before any of the app's code, from
// colours written out in app.json. They were the old look's for a day after the
// pages had changed, and every start began with a flash of them.
const SETS = parseTokenSets(readFileSync(resolve(__dirname, "tokens.css"), "utf8"));
const ground = (set: string): string => {
  const rgb = hslChannelsToRgb(SETS[`.${set}`]?.background ?? "");
  if (!rgb) throw new Error(`.${set} has no background`);
  return `#${rgb
    .map((channel) =>
      Math.round(channel * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`.toUpperCase();
};
type Launch = { backgroundColor: string; dark: { backgroundColor: string } };
const launch = expo.plugins.find(
  (plugin) => Array.isArray(plugin) && plugin[0] === "expo-splash-screen",
)?.[1] as Launch;

it("starts on the ground of the app's own pages, light and dark", () => {
  expect([launch.backgroundColor, launch.dark.backgroundColor]).toEqual([
    ground(LOOK_CLASS.light),
    ground(LOOK_CLASS.dark),
  ]);
});
