import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { contrastRatio, hslChannelsToRgb, parseTokenSets } from "@/theme/contrast";
import { LOOK_CLASS, PRESS_FILL } from "@/theme/looks";

const SETS = parseTokenSets(readFileSync(resolve(__dirname, "tokens.css"), "utf8"));

type Rgb = [number, number, number];

const rgbOf = (selector: string, token: string): Rgb => {
  const value = SETS[selector]?.[token];
  const rgb = value === undefined ? null : hslChannelsToRgb(value);
  if (!rgb) throw new Error(`${selector} has no ${token}`);
  return rgb;
};

/** A tint laid over a ground, as a screen composites it, channel by channel. */
const over = (ground: Rgb, tint: Rgb, alpha: number): Rgb =>
  ground.map((channel, at) => alpha * (tint[at] ?? 0) + (1 - alpha) * channel) as Rgb;

describe("PRESS_FILL", () => {
  it("fills with the ink at a tenth when pressed, and never with the loud accent", () => {
    // What the contrast below is held at: a change of the alpha changes it.
    expect(PRESS_FILL.split(" ")).toEqual(["active:bg-foreground/10"]);
  });

  it("adds a twentieth of the ink under the pointer on the web", () => {
    jest.isolateModules(() => {
      const { Platform } = jest.requireActual<typeof import("react-native")>("react-native");
      jest
        .spyOn(Platform, "select")
        .mockImplementation(
          ((spec: Record<string, unknown>) => spec.web) as typeof Platform.select,
        );
      const web = jest.requireActual<typeof import("@/theme/looks")>("@/theme/looks");
      expect(web.PRESS_FILL.split(" ")).toEqual([
        "active:bg-foreground/10",
        "hover:bg-foreground/5",
      ]);
    });
  });
});

// A pressed row's words keep their colour on its ground tinted with the ink:
// Kumpa's sets at 4.5:1 and the high-contrast pair, which wins over them, at
// 7:1, on the screen and on a card, unpressed, hovered and pressed.
describe("the words on a pressed row", () => {
  const kumpa = Object.values(LOOK_CLASS).map((set) => `.${set}`);
  const cases = [
    ...kumpa.map((selector) => [selector, 4.5] as const),
    [".high-contrast", 7] as const,
    [".high-contrast-dark", 7] as const,
  ];

  it("covers Kumpa's light and dark sets, which tokens.css defines", () => {
    expect(kumpa).toEqual([".look-kumpa", ".look-kumpa-dark"]);
    for (const selector of kumpa) expect(SETS[selector]).toBeDefined();
  });

  it.each(cases)("read in %s at %s:1", (selector, floor) => {
    const ink = rgbOf(selector, "foreground");
    const failures = (["background", "card"] as const).flatMap((groundToken) =>
      [0, 0.05, 0.1].flatMap((alpha) => {
        const ground = over(rgbOf(selector, groundToken), ink, alpha);
        return (["foreground", "muted-foreground"] as const)
          .map((word) => [word, groundToken, alpha, contrastRatio(rgbOf(selector, word), ground)])
          .filter(([, , , ratio]) => (ratio as number) < floor);
      }),
    );
    expect(failures).toEqual([]);
  });
});
