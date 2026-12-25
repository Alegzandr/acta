/** What the agents may do with an entry, set by the person alone, and what they did (ADR 0018, 5). */
import { Check, Clock, type LucideIcon, TriangleAlert, User, X } from "lucide-react";
import { useState } from "react";
import { shortId } from "../../core/model.ts";
import {
  FIELD_VALUE_MAX,
  hasSecret,
  isFromBackup,
  requestHosts,
  SITES_MAX,
  siteLabel,
  USES,
  VAULT_ASKS,
  type VaultAccess,
  type VaultActivityLine,
  type VaultEntry,
  type VaultOutcome,
  type VaultUse,
} from "../../core/vault/model.ts";
import { namesOf, shownName } from "../../core/vault/names.ts";
import type { Key, Translate } from "../../shared/i18n/index.ts";
import { clockTime, dateText, dayTitle } from "../../shared/i18n/time.ts";
import { useApp } from "../context.ts";
import { usePaged, useQuery } from "../data.ts";
import {
  Button,
  Checkbox,
  FieldNote,
  FieldRow,
  Fields,
  IconButton,
  Region,
  Segmented,
  Timeline,
  type TimelineDay,
  tip,
} from "../design/index.ts";
import { useTitles } from "../titles.ts";
import { changeAccess } from "./changes.ts";
import { ValueEditor } from "./editors.tsx";
import { nameOfUse, recordName, sessionName, vaultAsks, whoAsks } from "./requests.ts";
import { problem } from "./results.ts";
import { levelName } from "./rows.ts";
import { vaultCall } from "./state.ts";

const NAMES_SHOWN = 8;
const FLAGS = { sign_in: "signIn", http: "http", run: "run" } as const satisfies Record<VaultUse, keyof VaultAccess>;

/** What a use still needs of the entry, in words. */
function needs(entry: VaultEntry, use: VaultUse): Key | null {
  const { kind, sites, secrets } = entry;
  if (use === "sign_in") return sites.length > 0 && hasSecret(entry, "password") ? null : "vault.use.signin_needs";
  if (use === "run") return null;
  const hasHost = requestHosts(entry).length > 0;
  if (kind === "certificate") return hasHost && hasSecret(entry, "file") ? null : "vault.use.http_cert_needs";
  return hasHost && secrets.length > 0 ? null : "vault.use.http_needs";
}

export function Access({ entry }: { entry: VaultEntry }) {
  const { t, toast } = useApp();
  const trees = useQuery("records.trees", null).data ?? [];
  const { kind, access, level } = entry;
  const uses = USES[kind];
  const change = (patch: Partial<VaultAccess>) =>
    void changeAccess(entry, { ...access, ...patch }).then((result) => {
      const wrong = problem(t, result);
      if (wrong) toast(wrong, "error");
    });
  const title = t("vault.section.access");
  if (uses.length === 0) {
    return (
      <Region title={title}>
        <FieldNote>{t("vault.kind_hint.note")}</FieldNote>
      </Region>
    );
  }
  if (isFromBackup(entry)) {
    return (
      <Region title={title}>
        <FieldNote>{t("vault.access.backup")}</FieldNote>
      </Region>
    );
  }
  const place = levelName(level, trees);
  const allowed = uses.filter((use) => access[FLAGS[use]]);
  const hint = !access.on
    ? t("vault.access.off_hint")
    : allowed.length === 0
      ? t("vault.uses.none_hint")
      : allowed.includes("run")
        ? t("vault.access.on_hint_run")
        : level.projectId === null || place === null
          ? t("vault.access.on_hint_all")
          : t("vault.access.on_hint", { level: place });
  // What a prompt can call a value by, so that nobody writes the value.
  const names = namesOf(entry).map((one) => `${shortId("vaultEntry", entry.id)}.${shownName(entry, one)}`);
  const refs =
    names.slice(0, NAMES_SHOWN).join(", ") + (names.length > NAMES_SHOWN ? ` +${names.length - NAMES_SHOWN}` : "");
  const asks = allowed.some((use) => use !== "run");
  return (
    <Region title={title}>
      <Fields>
        <FieldRow label={t("vault.access.label")} open>
          <span>
            <Segmented
              label={t("vault.access.label")}
              value={access.on ? "on" : "off"}
              options={(["off", "on"] as const).map((value) => ({ value, label: t(`vault.access.${value}`) }))}
              onChange={(value) => change({ on: value === "on" })}
            />
          </span>
          <FieldNote>{hint}</FieldNote>
        </FieldRow>
        {access.on && (
          <FieldRow label={t("vault.uses.label")} open>
            {uses.map((use) => (
              <Use key={use} entry={entry} use={use} onChange={change} />
            ))}
            {allowed.some((use) => use !== "sign_in") && names.length > 0 && (
              <FieldNote>{t("vault.names", { refs })}</FieldNote>
            )}
          </FieldRow>
        )}
        {access.on && asks && (
          <FieldRow label={t("vault.ask.label")} open>
            <span>
              <Segmented
                label={t("vault.ask.label")}
                value={access.ask}
                options={VAULT_ASKS.map((value) => ({
                  value,
                  label: t(value === "session" ? "vault.ask.session" : "vault.ask.each"),
                }))}
                onChange={(ask) => change({ ask })}
              />
            </span>
            {access.ask === "session" && <FieldNote>{t("vault.ask.hint")}</FieldNote>}
            {access.run && <FieldNote>{t("vault.ask.run_always")}</FieldNote>}
          </FieldRow>
        )}
        <AllowedNow entry={entry} />
      </Fields>
    </Region>
  );
}

type UseProps = { entry: VaultEntry; use: VaultUse; onChange: (patch: Partial<VaultAccess>) => void };
function Use({ entry, use, onChange }: UseProps) {
  const { t } = useApp();
  const { kind, access } = entry;
  const on = access[FLAGS[use]];
  const missing = needs(entry, use);
  const words: Record<VaultUse, Key> = {
    sign_in: "vault.use.signin",
    http: kind === "certificate" ? "vault.use.http_cert" : "vault.use.http",
    run: "vault.use.run",
  };
  const runHint: Key =
    kind === "server" || kind === "database" || kind === "env" ? `vault.kind_hint.${kind}` : "vault.use.run_hint";
  return (
    <>
      <Checkbox checked={on} onChange={(next) => onChange({ [FLAGS[use]]: next })}>
        {t(words[use])}
      </Checkbox>
      {/* It can be chosen first: it holds once the entry has what it needs. */}
      {on && missing && <FieldNote tone="warning">{t(missing)}</FieldNote>}
      {use === "http" && on && <Hosts entry={entry} onChange={onChange} />}
      {use === "run" && <FieldNote>{t(runHint)}</FieldNote>}
    </>
  );
}

/** Where requests may go: the entry's own sites, or a list of their own. */
function Hosts({ entry, onChange }: Omit<UseProps, "use">) {
  const { t } = useApp();
  const [adding, setAdding] = useState(false);
  const { httpHosts } = entry.access;
  const hosts = requestHosts(entry);
  if (httpHosts === null) {
    return (
      <span className="a-field-line">
        <span className="a-truncate a-quiet">
          {hosts.length > 0
            ? `${t("vault.hosts", { hosts: hosts.map(siteLabel).join(", ") })}. ${t("vault.hosts_same")}.`
            : t("vault.host_https_only")}
        </span>
        <Button variant="ghost" compact onClick={() => onChange({ httpHosts: hosts })}>
          {t("vault.hosts_change")}
        </Button>
      </span>
    );
  }
  return (
    <>
      <span className="a-quiet">{t("vault.hosts_label")}</span>
      {hosts.map((site) => (
        <span key={site} className="a-field-line">
          <span className="a-truncate">{siteLabel(site)}</span>
          <IconButton
            icon={X}
            compact
            label={t("vault.remove_site")}
            onClick={() => onChange({ httpHosts: hosts.filter((one) => one !== site) })}
          />
        </span>
      ))}
      {adding && (
        <ValueEditor
          another
          label={t("vault.add_site")}
          value=""
          placeholder={t("vault.site_placeholder")}
          max={FIELD_VALUE_MAX}
          onSave={async (text) => {
            const wrong = /^\s*http:/i.test(text) ? t("vault.host_https_only") : null;
            const access = { ...entry.access, httpHosts: [...hosts, text] };
            return wrong ?? problem(t, await changeAccess(entry, access), { invalid: "vault.site_invalid" });
          }}
          onClose={() => setAdding(false)}
        />
      )}
      <span>
        {!adding && hosts.length < SITES_MAX && (
          <Button variant="ghost" compact onClick={() => setAdding(true)}>
            {t("vault.add_site")}
          </Button>
        )}
        <Button variant="ghost" compact onClick={() => onChange({ httpHosts: null })}>
          {t("vault.hosts_reset")}
        </Button>
      </span>
    </>
  );
}

/** What was allowed for a whole session: taking it back is not undone, or it would allow without asking. */
function AllowedNow({ entry }: { entry: VaultEntry }) {
  const { t } = useApp();
  const titleOf = useTitles();
  const here = vaultAsks.use().allowed.filter((one) => one.entry === entry.id);
  if (here.length === 0) return null;
  return (
    <FieldRow label={t("vault.allowed_now.label")} open>
      {here.map((one) => {
        const text = t("vault.allowed_now", { who: whoAsks(t, one, titleOf), use: nameOfUse(t, one.use) });
        return (
          <span key={one.id} className="a-field-line">
            <span className="a-truncate" {...tip(text)}>
              {text}
            </span>
            <Button variant="ghost" compact onClick={() => void vaultCall("revoke", { id: one.id })}>
              {t("vault.revoke")}
            </Button>
          </span>
        );
      })}
    </FieldRow>
  );
}

const PAGE = 20;

/** Every request made for it and every change of its access, the newest first. */
export function Activity({ entry }: { entry: VaultEntry }) {
  const { t, preferences } = useApp();
  const [pages, setPages] = useState(1);
  const { data } = usePaged("vault.activity", { id: entry.id, limit: PAGE }, pages);
  if (!data) return null;
  const { items, total } = data;
  const days: TimelineDay[] = [];
  for (const line of items) {
    const label = dayTitle(preferences.language, line.at);
    const time = clockTime(line.at);
    const shown = {
      ...{ id: line.uuid, kind: "event" as const, time, text: activityText(t, line), glyph: glyphOf(line) },
      fullTime: t("time.datetime", { date: dateText(preferences.language, new Date(line.at)), time }),
    };
    const last = days.at(-1);
    if (last?.label === label) last.entries.push(shown);
    else days.push({ label, entries: [shown] });
  }
  return (
    <Region title={t("vault.section.activity")} count={total || undefined}>
      {total === 0 ? <p className="a-quiet">{t("vault.act.empty")}</p> : <Timeline days={days} onMenu={() => {}} />}
      {total > items.length && (
        <Button variant="ghost" compact onClick={() => setPages(pages + 1)}>
          {t("common.show_more")}
        </Button>
      )}
    </Region>
  );
}

const CHANGES = ["access_on", "access_off", "uses_changed", "ask_changed", "hosts_changed", "unknown"] as const;
const isChange = (action: string): action is (typeof CHANGES)[number] =>
  (CHANGES as readonly string[]).includes(action);

/** "Sign in to github.com. Allowed for the session, Claude 1 on T-42 Embed the terminal". */
export function activityText(t: Translate, line: VaultActivityLine): string {
  const { action, outcome, target, actor, instance, record } = line;
  if (isChange(action)) return t(`vault.act.${action}`);
  const did = {
    sign_in: target ? t("vault.act.signin", { site: target }) : t("vault.act.signin_unknown"),
    http: target ?? "",
    run: t("vault.act.run", { command: target ?? "" }),
  }[action];
  const session = actor === "human" ? "" : sessionName(t, actor, instance);
  const letter = record && { project: "P", epic: "E", topic: "T" }[record.kind];
  const who = record
    ? t("vault.who", { session, record: recordName(t, `${letter}-${record.id}`, record.title) })
    : session;
  return `${did}. ${t(`vault.out.${outcome ?? "unknown"}`)}, ${who}`;
}

type Glyph = { icon: LucideIcon; tone?: "success" | "warning" };
const ALLOWED: Glyph = { icon: Check, tone: "success" };
const WARNING: Glyph = { icon: TriangleAlert, tone: "warning" };
const GLYPHS: Record<VaultOutcome, Glyph> = {
  ...{ allowed: ALLOWED, allowed_session: ALLOWED, allowed_earlier: ALLOWED },
  ...{ denied: { icon: X }, timed_out: { icon: Clock }, cancelled: { icon: Clock } },
  ...{ wrong_site: WARNING, refused: WARNING, failed: WARNING, unconfirmed: WARNING, unknown: { icon: Clock } },
};
const glyphOf = ({ action, outcome }: VaultActivityLine): Glyph =>
  isChange(action) ? { icon: User } : GLYPHS[outcome ?? "unknown"];
