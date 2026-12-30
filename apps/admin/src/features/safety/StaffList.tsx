import { formatDateTime } from "@kuutti/i18n";
import { useT } from "@kuutti/i18n/react";
import { STAFF_NICKNAME_MAX, StaffNickname, StaffList as StaffPage } from "@kuutti/schema";
import { Pencil } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { Link } from "react-router";
import { Alert } from "../../components/ui/alert.tsx";
import { Badge } from "../../components/ui/badge.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Card, CardContent } from "../../components/ui/card.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Label } from "../../components/ui/label.tsx";
import { Loading } from "../../components/ui/spinner.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/table.tsx";
import { api } from "../../lib/api.ts";
import { Dialog } from "../../lib/dialog.tsx";
import { RefreshButton } from "../../lib/refresh-button.tsx";
import { ScreenTitle } from "../../lib/screen-title.tsx";
import { useList } from "../../lib/use-list.ts";
import { short } from "../../lib/utils.ts";
import { type Refusals, useSend } from "./use-send.ts";

// Who holds a role (#310), for every member of staff since #929: the nickname
// staff gave them, the role and the account id. An admin also reads the
// identity, when and by whom the role was granted and the last sign-in to the
// panel, for checking the access policy (#192) against what is true. The API
// says whose nickname the reader may set, and refuses the rest. Granting and
// revoking stay the maintainer's tool (ADR-006 §5). English only (TD-17).

export function StaffList() {
  const { t, locale } = useT();
  const { state, reload, update } = useList({
    fetchPage: () => api.GET("/admin/staff"),
    parse: (data) => {
      const { items } = StaffPage.parse(data);
      return { items, total: items.length };
    },
    what: "staff",
  });
  // The API gives the record to an admin alone, and then of everybody.
  const records = state.kind === "ready" && state.items.some((m) => m.record);
  return (
    <section aria-labelledby="staff-title" className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ScreenTitle id="staff-title">{t("admin.staff.title")}</ScreenTitle>
        <RefreshButton onClick={() => void reload()}>{t("admin.staff.refresh")}</RefreshButton>
      </div>
      {state.kind === "loading" && <Loading>{t("load.loading")}</Loading>}
      {state.kind === "error" && <Alert>{t("admin.loadFailed")}</Alert>}
      {state.kind === "ready" && (
        <Card>
          <CardContent>
            <Table aria-labelledby="staff-title">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t("admin.staff.col.nickname")}</TableHead>
                  <TableHead scope="col">{t("admin.staff.col.role")}</TableHead>
                  <TableHead scope="col">{t("admin.staff.col.account")}</TableHead>
                  {records && (
                    <>
                      <TableHead scope="col">{t("admin.staff.col.lastSignIn")}</TableHead>
                      <TableHead scope="col">{t("admin.staff.col.granted")}</TableHead>
                      <TableHead scope="col">{t("admin.staff.col.by")}</TableHead>
                      <TableHead scope="col">{t("admin.staff.col.identity")}</TableHead>
                    </>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {state.items.map((m, index) => (
                  // Two members without an account can match in every field a moderator reads: the place breaks the tie.
                  <TableRow key={`${index}-${m.accountId}`}>
                    <TableCell className="min-w-44 whitespace-normal">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        {m.nickname && <span className="wrap-anywhere">{m.nickname}</span>}
                        {m.self && <Badge variant="outline">{t("admin.staff.you")}</Badge>}
                        {m.nameable && m.accountId && (
                          <Nickname
                            accountId={m.accountId}
                            nickname={m.nickname}
                            onSaved={(nickname) =>
                              update((items) =>
                                items.map((item) =>
                                  item.accountId === m.accountId ? { ...item, nickname } : item,
                                ),
                              )
                            }
                          />
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary">{m.role}</Badge>
                    </TableCell>
                    <TableCell>
                      {m.accountId ? (
                        <Link className="target" to={`/accounts/${m.accountId}`}>
                          <code>{m.accountId}</code>
                        </Link>
                      ) : (
                        "–"
                      )}
                    </TableCell>
                    {m.record && (
                      <>
                        <TableCell>
                          {m.record.lastSignInAt
                            ? formatDateTime(locale, new Date(m.record.lastSignInAt))
                            : t("admin.staff.never")}
                        </TableCell>
                        <TableCell>
                          {formatDateTime(locale, new Date(m.record.grantedAt))}
                        </TableCell>
                        <TableCell>{m.record.grantedBy}</TableCell>
                        <TableCell>
                          <code>{m.record.identityId}</code>
                        </TableCell>
                      </>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </section>
  );
}

const REFUSALS: Refusals = {
  codes: { not_found: "admin.staff.error.not_found" },
  failed: "admin.staff.error.failed",
};

type Named = {
  accountId: string;
  nickname: string | null;
  onSaved: (nickname: string | null) => void;
};

/** The button beside a nickname the reader may set, and its step. Its name says whose, so the rows tell apart. */
function Nickname(props: Named) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const title = t("admin.staff.editOf", { who: props.nickname ?? short(props.accountId) });
  return (
    <>
      <Button variant="outline" aria-label={title} onClick={() => setOpen(true)}>
        <Pencil aria-hidden="true" />
        {t("admin.staff.edit")}
      </Button>
      {open && <NicknameStep {...props} title={title} onClose={() => setOpen(false)} />}
    </>
  );
}

/** One field; emptied, it clears the nickname. */
function NicknameStep({
  accountId,
  nickname,
  onSaved,
  title,
  onClose,
}: Named & { title: string; onClose: () => void }) {
  const { t } = useT();
  const field = useId();
  const [value, setValue] = useState(nickname ?? "");
  // A 403 is the shell's to say (#302): the step closes with no words of its own.
  const { sending, refused, send, cancel } = useSend({
    answer: StaffNickname,
    refusals: REFUSALS,
    onShell: onClose,
    onCancel: onClose,
    onDone: async (kept) => {
      onSaved(kept.nickname);
      onClose();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void send(() =>
      api.POST("/admin/staff/{id}/nickname", {
        params: { path: { id: accountId } },
        body: { nickname: value.trim() || null },
      }),
    );
  };
  return (
    <Dialog title={title} onClose={cancel}>
      <form className="grid gap-4" onSubmit={submit}>
        {refused && <Alert>{t(refused)}</Alert>}
        <div className="grid gap-2">
          <Label htmlFor={field}>{t("admin.staff.col.nickname")}</Label>
          <Input
            id={field}
            value={value}
            maxLength={STAFF_NICKNAME_MAX}
            autoComplete="off"
            onChange={(event) => setValue(event.target.value)}
          />
        </div>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" aria-busy={sending || undefined}>
            {t("admin.staff.save")}
          </Button>
          <Button variant="outline" aria-disabled={sending || undefined} onClick={cancel}>
            {t("admin.staff.cancel")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
