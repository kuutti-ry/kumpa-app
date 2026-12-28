import { BricolageGrotesque_700Bold } from "@expo-google-fonts/bricolage-grotesque/700Bold";
import { DMSans_400Regular } from "@expo-google-fonts/dm-sans/400Regular";
import { DMSans_500Medium } from "@expo-google-fonts/dm-sans/500Medium";
import { DMSans_600SemiBold } from "@expo-google-fonts/dm-sans/600SemiBold";
import { DMSans_700Bold } from "@expo-google-fonts/dm-sans/700Bold";
import { useFonts } from "expo-font";

/**
 * The wireframe's two typefaces (the maintainer, 27/12/2026; ADR-052):
 * Bricolage Grotesque draws the headings and DM Sans everything else. Both are
 * free (OFL) and come from npm with the app's code, so they load as the app
 * starts and need no native build. Each weight is a family of its own, named
 * here and in tailwind.config.js (`font-sans`, `font-medium`, `font-semibold`,
 * `font-bold`, `font-heading`): a phone picks a file by its family's name, and
 * Android thickens a letter once more when a weight is asked of a bold file.
 * One import per face, never a package's root, which pulls in every weight.
 */
export const FACES = {
  BricolageGrotesque_700Bold,
  DMSans_400Regular,
  DMSans_500Medium,
  DMSans_600SemiBold,
  DMSans_700Bold,
};

/**
 * Whether the app can be drawn: once the faces are in, or once they failed,
 * when it goes on in the phone's own font rather than not at all. The splash
 * screen stays up until the router has something to show.
 */
export function useAppFonts(): boolean {
  const [loaded, error] = useFonts(FACES);
  return loaded || error !== null;
}
