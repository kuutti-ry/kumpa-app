import { Text } from "@/components/ui/text";
import { useT } from "@/lib/locale";
import { LegalTextLink } from "./LegalTextLink";

export type LegalKind = "terms" | "privacy";

/**
 * The terms of use or the privacy policy under their row in Settings (#287,
 * #511): a short summary, and the text itself as a link to the website (#208),
 * where the newest one is; nothing here is filled by the translator
 * (rules/i18n.md).
 */
export function LegalSummary({ kind }: { kind: LegalKind }) {
  const { t } = useT();
  return (
    <>
      <Text>{t(kind === "terms" ? "legal.terms.summary" : "legal.privacy.summary")}</Text>
      <LegalTextLink kind={kind} />
    </>
  );
}
