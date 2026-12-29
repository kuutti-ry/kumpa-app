import { useState } from "react";
import { Linking } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { updateApp } from "@/lib/app-update";
import { isProduction } from "@/lib/environment";
import { useT } from "@/lib/locale";

// shortcut: outside production the team installs builds from the EAS builds
// page; production has no link until the app is in the stores (#193), and
// says in words to install the newest version.
const INSTALL_PAGE = "https://expo.dev/accounts/kuutti/projects/kuutti/builds";

/**
 * The way on for an app older than its API (#581, #911): a press fetches the
 * newest update and restarts into it, and where this build has none, a new
 * install is the way, said in words.
 */
export function UpdateApp() {
  const { t } = useT();
  const [update, setUpdate] = useState<"idle" | "busy" | "none">("idle");

  const run = async () => {
    setUpdate("busy");
    // On "restarting" the app is gone before anything renders again.
    if ((await updateApp()) === "none") setUpdate("none");
  };

  if (update !== "none") {
    return (
      <Button disabled={update === "busy"} onPress={() => void run()}>
        {update === "busy" ? t("load.updating") : t("load.update")}
      </Button>
    );
  }
  return (
    <>
      <Text accessibilityLiveRegion="polite" className="text-center">
        {t("load.noUpdate")}
      </Text>
      {!isProduction() && (
        <Button variant="outline" onPress={() => void Linking.openURL(INSTALL_PAGE)}>
          {t("load.install")}
        </Button>
      )}
    </>
  );
}
