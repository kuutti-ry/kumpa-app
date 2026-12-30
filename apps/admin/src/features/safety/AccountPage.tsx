import { formatDateTime, type PlainMessageKey, voiceQuestion } from "@kuutti/i18n";
import { useT } from "@kuutti/i18n/react";
import {
  AdminAccount,
  type AdminAccountPhoto,
  CaseList,
  PHOTOS_FOR_COMPLETENESS,
  readCaseNumber,
  type SanctionEntry,
  SanctionList,
  type VoiceAnswer,
} from "@kuutti/schema";
import { Image, Search } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { Alert } from "../../components/ui/alert.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Card, CardContent, CardTitle } from "../../components/ui/card.tsx";
import { DescriptionList } from "../../components/ui/description-list.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Label } from "../../components/ui/label.tsx";
import { Loading } from "../../components/ui/spinner.tsx";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/table.tsx";
import { api } from "../../lib/api.ts";
import { ScreenTitle } from "../../lib/screen-title.tsx";
import { short } from "../../lib/utils.ts";
import { Listen } from "../media/index.ts";
import { AuditDetail } from "./audit-detail.tsx";
import { usePhotoOnRequest } from "./photo-on-request.ts";
import { KIND_WORDS, Sanctions } from "./Sanctions.tsx";
import { useStatusFocus } from "./status-focus.ts";
import { TakeDown, TakeDownVoice } from "./TakeDown.tsx";

// A person's page in the panel (#306): one account by its id, or by the case
// number of a sanction on it (#929), never a search. Every open is an audit
// row on the API's side (account.view), so the page asks once per id,
// StrictMode's second effect run included; a photo is fetched only when the moderator asks to see it (#253), one
// photo.view row per look, and an approved one can be taken down (#477,
// TakeDown.tsx). An erased account shows its deletion date and nothing
// else. The sanctions and their actions are #308's (Sanctions.tsx); after
// one, or a take-down, the page is read again in place, which is another
// look and another account.view row. English only (TD-17); keyboard first.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The page of a sanction's person, at that sanction: its case number is the address's fragment. */
const caseAt = (accountId: string, number: string) => `/accounts/${accountId}#${number}`;

type Lookup =
  | { kind: "idle" }
  | { kind: "asking" }
  | { kind: "refused"; why: PlainMessageKey }
  | { kind: "several"; number: string; items: CaseList["items"] };

/**
 * The way to a page: an account id, or the case number a person quotes from
 * their sanction's statement (#929), typed or pasted, and nothing else to
 * search by.
 */
export function AccountLookup() {
  const { t, locale } = useT();
  const navigate = useNavigate();
  const [typed, setTyped] = useState("");
  const [lookup, setLookup] = useState<Lookup>({ kind: "idle" });
  // An answer to a number since changed, or that comes once the screen is left, opens nothing.
  const latest = useRef(0);
  useEffect(
    () => () => {
      latest.current += 1;
    },
    [],
  );
  const refuse = (why: PlainMessageKey) => setLookup({ kind: "refused", why });
  const invalid = lookup.kind === "refused" && lookup.why !== "admin.loadFailed";

  const openCase = async (number: string) => {
    const request = ++latest.current;
    setLookup({ kind: "asking" });
    try {
      const { data, response } = await api.GET("/admin/cases/{number}", {
        params: { path: { number } },
      });
      if (request !== latest.current) return;
      // A 403 is the shell's to say (#302).
      if (response.status === 403) return setLookup({ kind: "idle" });
      if (response.status === 404) return refuse("admin.account.noCase");
      const { items } = CaseList.parse(data);
      const [only, another] = items;
      if (only && !another) return navigate(caseAt(only.accountId, number));
      setLookup({ kind: "several", number, items });
    } catch (error) {
      if (request !== latest.current) return;
      console.error("case lookup failed", error);
      refuse("admin.loadFailed");
    }
  };

  const open = (event: FormEvent) => {
    event.preventDefault();
    if (lookup.kind === "asking") return;
    const value = typed.trim();
    if (UUID.test(value)) return navigate(`/accounts/${value.toLowerCase()}`);
    const number = readCaseNumber(value);
    if (!number) return refuse("admin.account.notAnId");
    void openCase(number);
  };
  return (
    <section aria-labelledby="lookup-title" className="space-y-6">
      <ScreenTitle id="lookup-title">{t("admin.account.lookupTitle")}</ScreenTitle>
      <Card className="max-w-2xl">
        <CardContent>
          <form className="grid gap-4" onSubmit={open}>
            {lookup.kind === "refused" && <Alert>{t(lookup.why)}</Alert>}
            <div className="grid gap-2">
              <Label htmlFor="lookup-id">{t("admin.account.id")}</Label>
              <div className="flex flex-col gap-3 sm:flex-row">
                <Input
                  id="lookup-id"
                  value={typed}
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono"
                  aria-invalid={invalid || undefined}
                  onChange={(event) => {
                    latest.current += 1;
                    setTyped(event.target.value);
                    setLookup({ kind: "idle" });
                  }}
                />
                <Button type="submit" aria-busy={lookup.kind === "asking" || undefined}>
                  <Search aria-hidden="true" />
                  {t("admin.account.open")}
                </Button>
              </div>
            </div>
          </form>
          <div role="status" className="empty:sr-only">
            {lookup.kind === "several" && (
              <>
                <p>{t("admin.account.cases")}</p>
                <ul>
                  {lookup.items.map((item) => (
                    <li key={item.id}>
                      <Link className="target" to={caseAt(item.accountId, lookup.number)}>
                        {t(KIND_WORDS[item.kind])} ·{" "}
                        {formatDateTime(locale, new Date(item.createdAt))}
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </CardContent>
      </Card>
    </section>
  );
}

type State =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "missing" }
  | { kind: "forbidden" }
  | { kind: "ready"; page: AdminAccount; sanctions: SanctionEntry[] | null | undefined };

export function AccountPage() {
  const { id = "" } = useParams();
  const { hash } = useLocation();
  return <AccountContents key={id} id={id} caseNumber={readCaseNumber(hash)} />;
}

function AccountContents({ id, caseNumber }: { id: string; caseNumber: string | null }) {
  const { t, locale } = useT();
  const [state, setState] = useState<State>({ kind: "loading" });
  const when = (at: string | null) => (at ? formatDateTime(locale, new Date(at)) : "–");

  const latest = useRef(0);
  const read = useCallback(
    async (showPage?: (state: State) => void): Promise<State> => {
      try {
        const { data, response } = await api.GET("/admin/accounts/{id}", {
          params: { path: { id } },
        });
        // A 403 is the shell's to say (#302).
        if (response.status === 403) return { kind: "forbidden" };
        if (response.status === 404 || response.status === 400) return { kind: "missing" };
        if (!data) return { kind: "error" };
        const page = AdminAccount.parse(data);
        // An erased account shows nothing more, so nothing more is asked for.
        if (page.state === "deleted") return { kind: "ready", page, sanctions: [] };
        // Show the person while their separate history loads.
        showPage?.({ kind: "ready", page, sanctions: undefined });
        // The sanctions come from their own route (#307); a failure there leaves the rest of the page.
        const listed = await api
          .GET("/admin/accounts/{id}/sanctions", { params: { path: { id } } })
          .catch(() => null);
        if (listed?.response.status === 403) return { kind: "forbidden" };
        const parsed = SanctionList.safeParse(listed?.data);
        const sanctions = parsed.success ? parsed.data.items : null;
        return { kind: "ready", page, sanctions };
      } catch (error) {
        console.error("account page load failed", error);
        return { kind: "error" };
      }
    },
    [id],
  );

  const load = useCallback(async () => {
    const request = ++latest.current;
    const land = (next: State) => {
      if (request === latest.current) setState(next);
    };
    setState({ kind: "loading" });
    land(await read(land));
  }, [read]);

  // After a sanction (#308): read again without the loading step, so the
  // page and the focus stay where they are. Only a page read in full
  // replaces it: a failure keeps what is shown and the line that says what
  // was done, so nobody applies it twice; a refusal there is the shell's.
  const refresh = useCallback(async () => {
    const request = ++latest.current;
    const next = await read();
    if (request === latest.current && next.kind === "ready") setState(next);
  }, [read]);

  // Each open is an account.view row: once per id, though StrictMode runs the effect twice.
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (opened.current === id) return;
    opened.current = id;
    void load();
  }, [id, load]);

  // A take-down (#477) is said in the photos' status line, and the focus goes
  // there: the button that opened the step goes with the change.
  const [photoDone, setPhotoDone] = useState("");
  const photoStatus = useStatusFocus(photoDone);
  const takenDown = useCallback(async () => {
    setPhotoDone(t("admin.takeDown.done"));
    await refresh();
  }, [refresh, t]);

  const [voiceDone, setVoiceDone] = useState("");
  const voiceStatus = useStatusFocus(voiceDone);

  const title = t("admin.account.title", { account: short(id) });
  if (state.kind !== "ready") {
    return (
      <section aria-labelledby="account-title" className="space-y-6">
        <ScreenTitle id="account-title">{title}</ScreenTitle>
        {state.kind === "loading" && <Loading>{t("load.loading")}</Loading>}
        {state.kind === "error" && <Alert>{t("admin.loadFailed")}</Alert>}
        {state.kind === "missing" && (
          <p className="text-muted-foreground">{t("admin.account.missing")}</p>
        )}
      </section>
    );
  }
  const { page, sanctions } = state;
  // A take-down that leaves fewer approved photos in sight than a complete
  // profile needs takes the person out of everyone's queue, and their own
  // (#477). One its owner keeps back counts for nothing, so taking it down
  // changes nothing of that.
  const inSight = page.photos.filter((photo) => photo.state === "approved" && !photo.hidden).length;
  if (page.state === "deleted") {
    return (
      <section aria-labelledby="account-title" className="space-y-6">
        <ScreenTitle id="account-title">{title}</ScreenTitle>
        {/* The whole id, for copying, close under the heading. */}
        <p className="-mt-4 text-sm text-muted-foreground">
          <code>{page.id}</code>
        </p>
        <Card>
          <CardContent>
            <CardTitle>{t("admin.account.standingTitle")}</CardTitle>
            <DescriptionList>
              <dt>{t("admin.account.state")}</dt>
              <dd>{page.state}</dd>
              <dt>{t("admin.account.deleted")}</dt>
              <dd>{when(page.deletedAt)}</dd>
            </DescriptionList>
          </CardContent>
        </Card>
      </section>
    );
  }
  return (
    <section aria-labelledby="account-title" className="space-y-6">
      <ScreenTitle id="account-title">{title}</ScreenTitle>
      {/* The whole id, for copying, close under the heading. */}
      <p className="-mt-4 text-sm text-muted-foreground">
        <code>{page.id}</code>
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardContent>
            <CardTitle>{t("admin.account.standingTitle")}</CardTitle>
            <DescriptionList>
              <dt>{t("admin.account.state")}</dt>
              <dd>
                {page.state} · {when(page.stateChangedAt)}
              </dd>
              <dt>{t("admin.account.standing")}</dt>
              <dd>
                {page.standing} · {when(page.standingChangedAt)}
                {page.suspensionEndsAt &&
                  ` · ${t("admin.account.until", { time: when(page.suspensionEndsAt) })}`}
              </dd>
              <dt>{t("admin.account.registered")}</dt>
              <dd>{when(page.registeredAt)}</dd>
            </DescriptionList>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <CardTitle>{t("admin.account.profileTitle")}</CardTitle>
            {page.profile ? (
              <DescriptionList>
                <dt>{t("admin.account.name")}</dt>
                <dd>{page.profile.displayName}</dd>
                <dt>{t("admin.account.age")}</dt>
                <dd>{page.age ?? "–"}</dd>
                <dt>{t("admin.account.gender")}</dt>
                <dd>{page.gender ?? "–"}</dd>
                <dt>{t("admin.account.bio")}</dt>
                <dd>{page.profile.bio ?? "–"}</dd>
                {page.profile.prompts.map((p) => (
                  <div key={p.key}>
                    <dt>
                      <code>{p.key}</code>
                    </dt>
                    <dd>{p.answer}</dd>
                  </div>
                ))}
                {Object.entries(page.profile.fields).map(([key, value]) => (
                  <div key={key}>
                    <dt>
                      <code>{key}</code>
                    </dt>
                    <dd>{Array.isArray(value) ? value.join(", ") : String(value)}</dd>
                  </div>
                ))}
              </DescriptionList>
            ) : (
              <p className="text-muted-foreground">{t("admin.account.noProfile")}</p>
            )}
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardContent>
          <CardTitle>{t("admin.account.photosTitle")}</CardTitle>
          <p ref={photoStatus} role="status" tabIndex={-1} className="font-medium empty:sr-only">
            {photoDone}
          </p>
          {page.photos.length === 0 ? (
            <p className="text-muted-foreground">{t("admin.account.none")}</p>
          ) : (
            <ul className="grid grid-cols-1 gap-4 items-start sm:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]">
              {page.photos.map((photo) => (
                <PersonPhoto
                  key={photo.id}
                  photo={photo}
                  leavesTooFew={!photo.hidden && inSight <= PHOTOS_FOR_COMPLETENESS}
                  onTakeDownOpen={() => setPhotoDone("")}
                  onTakenDown={takenDown}
                />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <CardTitle>{t("admin.account.voiceTitle")}</CardTitle>
          <p ref={voiceStatus} role="status" tabIndex={-1} className="font-medium empty:sr-only">
            {voiceDone}
          </p>
          {page.voice ? (
            <PersonVoice
              key={page.voice.id}
              voice={page.voice}
              onTakeDownOpen={() => setVoiceDone("")}
              onTakenDown={async () => {
                setVoiceDone(t("admin.takeDown.done"));
                await refresh();
              }}
            />
          ) : (
            <p className="text-muted-foreground">{t("admin.account.none")}</p>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardContent className="gap-4">
          <CardTitle>{t("admin.account.sanctionsTitle")}</CardTitle>
          <Sanctions
            accountId={page.id}
            items={sanctions}
            caseNumber={caseNumber}
            onChanged={refresh}
          />
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <CardTitle>{t("admin.account.feedbackTitle")}</CardTitle>
          {page.feedback.length === 0 ? (
            <p className="text-muted-foreground">{t("admin.account.none")}</p>
          ) : (
            <ul className="grid gap-2">
              {page.feedback.map((f) => (
                <li key={`${f.at}-${f.kind}`} className="space-y-1 rounded-lg border px-3 py-2">
                  <p className="text-muted-foreground">
                    <strong className="text-foreground">{f.kind}</strong> · {when(f.at)}
                    {f.handledAt && ` · ${t("admin.account.handled", { time: when(f.handledAt) })}`}
                  </p>
                  <p className="whitespace-pre-wrap wrap-anywhere">{f.text}</p>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardContent>
          <CardTitle id="account-audit-title">{t("admin.account.auditTitle")}</CardTitle>
          {page.audit.length === 0 ? (
            <p className="text-muted-foreground">{t("admin.account.none")}</p>
          ) : (
            <Table aria-labelledby="account-audit-title" className="[&_td]:align-top">
              <TableCaption>{t("admin.account.auditCaption")}</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t("admin.account.col.when")}</TableHead>
                  <TableHead scope="col">{t("admin.account.col.who")}</TableHead>
                  <TableHead scope="col">{t("admin.account.col.what")}</TableHead>
                  <TableHead scope="col">{t("admin.account.col.detail")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.audit.map((row) => (
                  <TableRow key={`${row.at}-${row.action}-${row.subjectId}`}>
                    <TableCell>{when(row.at)}</TableCell>
                    <TableCell>
                      {/* No person: a shadow ban an automatic rule applied (#105). */}
                      {row.actorIdentityId === null ? (
                        t("admin.audit.actorAutomatic")
                      ) : (
                        <code>{short(row.actorIdentityId)}</code>
                      )}
                    </TableCell>
                    <TableCell>{row.action}</TableCell>
                    <TableCell className="min-w-48 whitespace-normal">
                      <AuditDetail detail={row.detail} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

/** The voice answer (ADR-086 §4), played only when asked, each time a `voice.listen` row; an approved one with its take-down. */
function PersonVoice({
  voice,
  onTakeDownOpen,
  onTakenDown,
}: {
  voice: VoiceAnswer;
  onTakeDownOpen: () => void;
  onTakenDown: () => Promise<void>;
}) {
  const { t, locale } = useT();
  const line = useId();
  return (
    <div className="flex flex-col gap-3">
      <div id={line}>
        <p>{voiceQuestion(t, voice.question)}</p>
        <p className="text-muted-foreground">
          {voice.state}
          {voice.rejectionReason && ` · ${voice.rejectionReason}`}
          {` · ${t("admin.voices.length", { seconds: Math.floor(voice.durationMs / 1000) })}`}
          {` · ${formatDateTime(locale, new Date(voice.createdAt))}`}
        </p>
      </div>
      <Listen
        question={voice.question}
        describedBy={line}
        request={() => api.GET("/admin/voices/{id}/url", { params: { path: { id: voice.id } } })}
      />
      {voice.state === "approved" && (
        <TakeDownVoice
          voiceId={voice.id}
          describedBy={line}
          onOpen={onTakeDownOpen}
          onDone={onTakenDown}
        />
      )}
    </div>
  );
}

/**
 * One photo, hidden until asked (photo-on-request.ts): its card variant, as
 * others see it; an approved one with its take-down (#477).
 */
function PersonPhoto({
  photo,
  leavesTooFew,
  onTakeDownOpen,
  onTakenDown,
}: {
  photo: AdminAccountPhoto;
  leavesTooFew: boolean;
  onTakeDownOpen: () => void;
  onTakenDown: () => Promise<void>;
}) {
  const { t, locale } = useT();
  const line = useId();
  const { url, failed, pending, show, picture } = usePhotoOnRequest(() =>
    api.GET("/admin/photos/{id}/card", { params: { path: { id: photo.id } } }),
  );
  const uploaded = formatDateTime(locale, new Date(photo.uploadedAt));
  return (
    <li className="flex flex-col gap-3 rounded-lg border p-3">
      <p id={line} className="text-muted-foreground">
        {photo.state}
        {photo.rejectionReason && ` · ${photo.rejectionReason}`}
        {photo.hidden && ` · ${t("admin.account.photoHidden")}`} · {uploaded}
      </p>
      {url ? (
        <img
          ref={picture}
          tabIndex={-1}
          src={url}
          alt={t("admin.account.image", { state: photo.state, time: uploaded })}
          width={240}
          height={320}
          className="h-auto w-full max-w-60 rounded-md"
        />
      ) : (
        <>
          {failed && <Alert>{t("admin.account.photoFailed")}</Alert>}
          <Button
            variant="outline"
            className="self-start"
            aria-describedby={line}
            aria-busy={pending || undefined}
            onClick={() => void show()}
          >
            <Image aria-hidden="true" />
            {t("admin.showPhoto")}
          </Button>
        </>
      )}
      {photo.state === "approved" && (
        <TakeDown
          photoId={photo.id}
          describedBy={line}
          leavesTooFew={leavesTooFew}
          onOpen={onTakeDownOpen}
          onDone={onTakenDown}
        />
      )}
    </li>
  );
}
