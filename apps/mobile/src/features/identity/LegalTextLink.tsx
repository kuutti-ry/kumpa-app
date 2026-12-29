import { type LegalTextKind, legalLinkPath } from "@kuutti/i18n";
import ExternalLink from "lucide-react-native/icons/external-link";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { apiBaseUrl } from "@/lib/api-url";
import { useT } from "@/lib/locale";
import { openBrowser } from "./browser";
import { bundledVersion, consentLocale } from "./onboarding/client";

/**
 * A legal text as a link to it on the website (#208, ADR-010 §4, §26). The
 * terms and the privacy notice open as they stand there today, in the app's
 * language: what a person agrees to is that text, whichever build the app is.
 * The sensitive answers' consent is worded in the app, so its link names the
 * version this build has and opens at that version's anchor, which CI holds to the site
 * (`pnpm check:legal-versions`). The link is the API's `/legal/<page>`, which
 * sends the browser on to the site, so where the texts are published can
 * change without a build of the app (amendment of 2026-11-17). The browser
 * opens the public site, never a page of the product (rule 8), as the
 * source-code offer does; on an iPhone it is Safari's sheet inside the app,
 * since these texts are read while registering (`browser.ts`, ADR-080).
 */
export function LegalTextLink({ kind }: { kind: LegalTextKind }) {
  const { t, locale } = useT();
  const path = legalLinkPath(
    kind,
    kind === "special_category"
      ? { version: bundledVersion(kind) }
      : { locale: consentLocale(locale) },
  );
  const label =
    kind === "terms"
      ? t("signIn.agree.useLink")
      : kind === "privacy"
        ? t("signIn.agree.noticeLink")
        : t("onboarding.consents.fullText", { version: bundledVersion(kind) });
  return (
    <Button
      variant="ghost"
      accessibilityRole="link"
      accessibilityLabel={label}
      className="self-start px-0"
      // A text that cannot be opened says nothing: the link is there to press again.
      onPress={() => void openBrowser(`${apiBaseUrl()}${path}`).catch(() => undefined)}
    >
      <Text className="shrink underline">{label}</Text>
      <Icon as={ExternalLink} size={16} />
    </Button>
  );
}
