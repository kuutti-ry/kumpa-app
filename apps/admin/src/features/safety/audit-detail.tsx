import { useT } from "@kuutti/i18n/react";
import { type AdminAuditRow, StaffRoleChange } from "@kuutti/schema";

/**
 * An audit row's detail as key and value (#309); nothing when it has none. A
 * staff role given, changed or taken away is said in words (#192): no other
 * row's `from` and `to` are roles, so the detail's shape tells it.
 */
export function AuditDetail({ detail }: { detail: AdminAuditRow["detail"] }) {
  const { t } = useT();
  const { from, to } = StaffRoleChange.safeParse(detail).data ?? {};
  if (from && to) return t("admin.audit.roleChanged", { from, to });
  if (to) return t("admin.audit.roleGiven", { role: to });
  if (from) return t("admin.audit.roleTakenAway", { role: from });
  const entries = Object.entries(detail ?? {});
  if (entries.length === 0) return null;
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-2 [&_dd]:wrap-anywhere [&_dt]:text-muted-foreground [&>div]:contents">
      {entries.map(([key, value]) => (
        <div key={key}>
          <dt>
            <code>{key}</code>
          </dt>
          <dd>{value === null ? "–" : String(value)}</dd>
        </div>
      ))}
    </dl>
  );
}
