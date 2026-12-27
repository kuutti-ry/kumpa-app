import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { usePhotoDescriptionSettings } from "./photo-descriptions";

/**
 * Whether a number is asked with a minus and a plus rather than on a slider
 * (#861): for a person who has the photo descriptions shown (the maintainer,
 * 24/12/2026: "enable non slider buttons to adjust height and ages on photo
 * description, otherwise slider"), and, the agent's reading of the same line,
 * for anybody with a screen reader running, whatever the setting says: each
 * press is then a button with its own name. Both stay on the phone.
 */
export function usePlainButtons(): boolean {
  const { settings } = usePhotoDescriptionSettings();
  const [reader, setReader] = useState(false);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((on) => {
      if (live) setReader(on);
    });
    const subscription = AccessibilityInfo.addEventListener("screenReaderChanged", setReader);
    return () => {
      live = false;
      subscription.remove();
    };
  }, []);
  return settings.shown || reader;
}
