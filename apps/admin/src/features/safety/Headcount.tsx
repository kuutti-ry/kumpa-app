import { formatDate, type PlainMessageKey } from "@kuutti/i18n";
import { useT } from "@kuutti/i18n/react";
import { AdminHeadcount } from "@kuutti/schema";
import { Alert } from "../../components/ui/alert.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card.tsx";
import { Loading } from "../../components/ui/spinner.tsx";
import { Table, TableBody, TableCell, TableHead, TableRow } from "../../components/ui/table.tsx";
import { api } from "../../lib/api.ts";
import { useList } from "../../lib/use-list.ts";

// How many people there are and whom they seek (#929, ADR-013 §22), on the
// front page of an admin alone. The API holds the three counts back until each
// is large enough, and this only says so. It loads with the front page and its
// refresh, never with the panel's own looks. English only (TD-17).

const SEEKS: ReadonlyArray<{ band: "women" | "men" | "everyone"; label: PlainMessageKey }> = [
  { band: "women", label: "admin.overview.people.women" },
  { band: "men", label: "admin.overview.people.men" },
  { band: "everyone", label: "admin.overview.people.everyone" },
];

export function Headcount() {
  const { t, locale } = useT();
  // One answer, read through the hook every screen loads by, as a list of one.
  const { state } = useList({
    fetchPage: () => api.GET("/admin/headcount"),
    parse: (data) => ({ items: [AdminHeadcount.parse(data)], total: 1 }),
    what: "headcount",
  });
  const people = state.kind === "ready" ? state.items[0] : undefined;
  const row = (label: PlainMessageKey, count: number) => (
    <TableRow key={label}>
      <TableHead scope="row" className="font-normal text-foreground">
        {t(label)}
      </TableHead>
      <TableCell className="text-end tabular-nums">{count}</TableCell>
    </TableRow>
  );

  // A role taken away since the front page loaded is the shell's to say (#302).
  if (state.kind === "forbidden") return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle id="people-title">{t("admin.overview.people.title")}</CardTitle>
      </CardHeader>
      <CardContent>
        {state.kind === "loading" && <Loading>{t("load.loading")}</Loading>}
        {state.kind === "error" && <Alert>{t("admin.loadFailed")}</Alert>}
        {people && (
          <>
            <Table aria-labelledby="people-title">
              <TableBody>
                {row("admin.overview.people.accounts", people.accounts)}
                {row("admin.overview.people.finished", people.finished)}
              </TableBody>
            </Table>
            <h4 id="people-seek-title" className="font-semibold">
              {t("admin.overview.people.seek")}
            </h4>
            {people.seeks ? (
              <>
                <Table aria-labelledby="people-seek-title">
                  <TableBody>
                    {SEEKS.map(({ band, label }) => people.seeks && row(label, people.seeks[band]))}
                  </TableBody>
                </Table>
                <p className="text-muted-foreground">
                  {t("admin.overview.people.counted", {
                    day: formatDate(locale, new Date(`${people.seeks.day}T12:00:00Z`)),
                  })}
                </p>
              </>
            ) : (
              <p className="text-muted-foreground">
                {t("admin.overview.people.tooFew", { k: people.k })}
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
