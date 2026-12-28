import { View } from "react-native";
import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { LegalTextLink } from "./LegalTextLink";

/**
 * The terms and the privacy notice as a person accepts them (#681, ADR-010
 * §22): the rules in one line, that an account that breaks them may go, what
 * the press accepts, and the two texts as links, at the versions this app
 * carries, where their summaries were. It is shown before the bank, after the
 * questions, and on onboarding's welcome step when the acceptances did not land
 * or a wording changed since. The caller draws the page round it, with its
 * title, why the login comes now and the button.
 */
export function TermsOfUse() {
  const { t } = useT();
  return (
    <>
      {(["signIn.agree.rules", "signIn.agree.removal"] as const).map((line) => (
        <Text key={line} variant="muted" className="text-option">
          {t(line)}
        </Text>
      ))}
      <View>
        <LegalTextLink kind="terms" label={t("signIn.agree.useLink")} />
        <LegalTextLink kind="privacy" label={t("signIn.agree.noticeLink")} />
      </View>
    </>
  );
}

/** What pressing "Agree and continue" accepts: over the button (`StepFrame`'s `note`), so that nobody presses it with this out of sight. */
export function AcceptLine() {
  const { t } = useT();
  return (
    <Text variant="muted" className="text-option">
      {t("signIn.agree.accept")}
    </Text>
  );
}
