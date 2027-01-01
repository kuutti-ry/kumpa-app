import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderHook } from "@testing-library/react-native";
import { parseTokenSets } from "./contrast";

// The hard shadow the wireframe's buttons stand on: the ink of the --stroke token,
// offset down and right, with no blur, as React Native's own boxShadow. And any
// token as a colour, for what takes no class: the shooting star's metal.

let mockInk: unknown;
/** The set the root view carries, by its variables' names. */
let mockSet: Record<string, string> = {};
jest.mock("nativewind", () => ({
  ...jest.requireActual("nativewind"),
  useUnstableNativeVariable: (name: string) => (name === "--stroke" ? mockInk : mockSet[name]),
}));

const shadowOf = async (offset: { x: number; y: number }) => {
  const { useHardShadow } = jest.requireActual<typeof import("./shadow")>("./shadow");
  const { result } = await renderHook(() => useHardShadow(offset));
  return result.current;
};

describe("useHardShadow", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("draws the stroke's ink, offset down and right, with no blur", async () => {
    mockInk = [222, "40%", "14%"];
    expect(await shadowOf({ x: 3, y: 4 })).toEqual({
      boxShadow: "3px 4px 0px 0px hsl(222, 40%, 14%)",
    });
  });

  it("reads the token whether NativeWind hands it over in parts or as text", async () => {
    mockInk = "245 30% 16%";
    expect(await shadowOf({ x: 5, y: 6 })).toEqual({
      boxShadow: "5px 6px 0px 0px hsl(245, 30%, 16%)",
    });
  });

  it.each([
    ["missing", undefined],
    ["not a colour", "6px"],
    ["of the wrong kind", 6],
  ])("draws no shadow where the token is %s", async (_what, ink) => {
    mockInk = ink;
    expect(await shadowOf({ x: 3, y: 4 })).toEqual({});
  });

  it("names the CSS variable itself on the web, where NativeWind's hook reads nothing", async () => {
    mockInk = undefined;
    let style: unknown;
    await jest.isolateModulesAsync(async () => {
      // The module reads the platform once, from its own registry's React Native.
      const isolated = jest.requireActual<typeof import("react-native")>("react-native");
      jest.replaceProperty(isolated.Platform, "OS", "web");
      style = await shadowOf({ x: 5, y: 6 });
    });
    expect(style).toEqual({ boxShadow: "5px 6px 0px 0px hsl(var(--stroke))" });
  });
});

describe("useTokenColour", () => {
  const SETS = parseTokenSets(readFileSync(resolve(__dirname, "tokens.css"), "utf8"));
  const colourOf = async (token: `--${string}`) => {
    const { useTokenColour } = jest.requireActual<typeof import("./shadow")>("./shadow");
    const { result } = await renderHook(() => useTokenColour(token));
    return result.current;
  };
  afterEach(() => {
    mockSet = {};
    jest.restoreAllMocks();
  });

  it.each([
    [":root", "hsl(225, 9%, 68%)", "hsl(220, 20%, 98%)"],
    [".dark:root", "hsl(225, 9%, 68%)", "hsl(220, 20%, 98%)"],
    [".look-kumpa", "hsl(225, 9%, 68%)", "hsl(220, 20%, 98%)"],
    [".look-kumpa-dark", "hsl(225, 9%, 68%)", "hsl(220, 20%, 98%)"],
    // One colour, so that the star's button is plain.
    [".high-contrast", "hsl(0, 0%, 100%)", "hsl(0, 0%, 100%)"],
    [".high-contrast-dark", "hsl(0, 0%, 0%)", "hsl(0, 0%, 0%)"],
  ])("gives the metal and its light as %s has them", async (name, silver, shine) => {
    mockSet = Object.fromEntries(
      Object.entries(SETS[name] ?? {}).map(([token, value]) => [`--${token}`, value]),
    );
    expect(await colourOf("--silver")).toBe(silver);
    expect(await colourOf("--silver-shine")).toBe(shine);
  });

  it("gives nothing for a token no set has, so that nothing is drawn in a wrong colour", async () => {
    mockSet = { "--silver": "225 9% 68%" };
    expect(await colourOf("--silver-shine")).toBeUndefined();
  });

  it("names the variable it was asked for on the web", async () => {
    let colour: unknown;
    await jest.isolateModulesAsync(async () => {
      const isolated = jest.requireActual<typeof import("react-native")>("react-native");
      jest.replaceProperty(isolated.Platform, "OS", "web");
      colour = await colourOf("--silver");
    });
    expect(colour).toBe("hsl(var(--silver))");
  });
});
