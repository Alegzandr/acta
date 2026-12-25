/** A vault entry, read and edited in place: beside the list, or as a page of its own. */
import { Copy, Ellipsis, Plus, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { shortId } from "../../core/model.ts";
import {
  customFields,
  defaultPort,
  ENGINES,
  FIELD_VALUE_MAX,
  fieldsMax,
  isFromBackup,
  PROPS,
  PROTOCOLS,
  type Prop,
  PUBLIC_KEY_MAX,
  prop,
  SITES_MAX,
  siteLabel,
  TEMPLATES,
  TITLE_MAX,
  USERNAME_MAX,
  VAULT_KINDS,
  type VaultEntry,
  type VaultField,
} from "../../core/vault/model.ts";
import type { Key } from "../../shared/i18n/index.ts";
import { dateText } from "../../shared/i18n/time.ts";
import { iconOf } from "../commands/icons.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { call, useQuery } from "../data.ts";
import {
  Badge,
  Button,
  Fact,
  FieldRow,
  Fields,
  IconButton,
  Notice,
  Reader,
  Segmented,
  Select,
  tip,
  useStrings,
} from "../design/index.ts";
import { created } from "../steps.ts";
import { pushUndo } from "../undo.ts";
import { Access, Activity } from "./access.tsx";
import { ask, useAsked } from "./asks.ts";
import { edit } from "./changes.ts";
import { FieldDialog, focus, ValueEditor } from "./editors.tsx";
import { useEntryActions } from "./entry-actions.ts";
import { FileDrop } from "./files.tsx";
import { KIND_ICONS } from "./kind-icons.ts";
import { useVaultDoor } from "./provider.tsx";
import { problem, useAlive } from "./results.ts";
import {
  CERTIFICATE_KEYS,
  certificateText,
  expiry,
  isHostName,
  isPort,
  KIND_KEYS,
  levelName,
  missingProps,
  PROP_KEYS,
  TITLE_KEYS,
} from "./rows.ts";
import { Secrets } from "./secrets.tsx";
import { useVault, vaultCall } from "./state.ts";
import { useVaultFiles } from "./use-files.tsx";
import { type MenuAction, useMenu } from "./use-menu.tsx";

const ENGINE_NAMES: Record<(typeof ENGINES)[number], string> = {
  postgresql: "PostgreSQL",
  mysql: "MySQL",
  sqlserver: "SQL Server",
  oracle: "Oracle",
  mongodb: "MongoDB",
};
const PROTOCOL_NAMES = { ssh: "SSH", rdp: "RDP" };

interface ReaderProps {
  entry: VaultEntry;
  onDeleted?: () => void;
  /** The entry just made was given up before anything was typed: it is gone. */
  onDiscarded?: () => void;
  /** Beside a list, whose own commands are those of the entry; on its page, the reader's. */
  beside?: boolean;
}

/** Mount it with the entry's id as key: nothing typed or shown goes from one entry to the next. */
export function EntryReader({ entry, onDeleted, onDiscarded, beside }: ReaderProps) {
  const { t, preferences, toast } = useApp();
  const door = useVaultDoor();
  const trees = useQuery("records.trees", null).data ?? [];
  const [menu, openMenu] = useMenu();
  const box = useRef<HTMLDivElement>(null);
  /** Just made: nothing to undo but the entry itself. */
  const [isNew, setIsNew] = useState(false);
  const [titleOpen, setTitleOpen] = useState(false);
  /** Where the keyboard goes once the title is kept: on to the first field of a new entry, else back to it. */
  const [then, setThen] = useState<"field" | "title" | null>(null);

  const { id, title, kind } = entry;
  const actionsFor = useEntryActions({ ask: (of, what) => ask(of.id, what), onDeleted, keylessDelete: !beside });
  const { menu: actions, commands } = actionsFor(entry);
  useCommands(beside ? {} : commands);
  useAsked(id, box, {
    new() {
      setIsNew(true);
      setTitleOpen(true);
    },
    rename: () => setTitleOpen(true),
  });

  const saveTitle = async (text: string) => {
    if (!text.trim()) return t("vault.title_required");
    const write = () => call("vault.update", { id, patch: { title: text } });
    return problem(t, await (isNew ? write() : edit(entry, write)));
  };
  const closeTitle = async (by: "enter" | "escape" | "leaving") => {
    if (isNew) {
      setIsNew(false);
      if (by === "escape") {
        const gone = await call("vault.discard", { id });
        if ("ok" in gone && gone.ok) return onDiscarded?.();
      }
      pushUndo(created(entry.level.projectId, { kind: "vaultEntry", id }));
    }
    setTitleOpen(false);
    setThen(by === "leaving" ? null : isNew && by === "enter" ? "field" : "title");
  };
  const takesFile = kind === "certificate";
  const files = useVaultFiles(entry);
  const reader = (
    <Reader
      title={
        titleOpen ? (
          <ValueEditor
            label={t("vault.col.title")}
            value={title}
            placeholder={t(TITLE_KEYS[kind])}
            max={TITLE_MAX}
            onSave={saveTitle}
            onClose={(by) => void closeTitle(by)}
          />
        ) : (
          <button
            type="button"
            className="a-field-edit"
            ref={then === "title" ? focus : undefined}
            onClick={() => setTitleOpen(true)}
          >
            {title}
          </button>
        )
      }
      facts={
        <>
          <Fact
            icon={KIND_ICONS[kind]}
            tooltip={t("vault.prop.kind")}
            onEdit={(at) =>
              openMenu(
                at,
                t("vault.prop.kind"),
                VAULT_KINDS.map((one) => ({
                  label: t(KIND_KEYS[one]),
                  checked: one === kind,
                  run: () =>
                    void edit(entry, () => call("vault.update", { id, patch: { kind: one } })).then((result) => {
                      const wrong = problem(t, result);
                      if (wrong) toast(wrong, "error");
                    }),
                })),
              )
            }
          >
            {t(KIND_KEYS[kind])}
          </Fact>
          <Fact label={t("vault.prop.level")} onEdit={() => commands["vault.move"]?.run()}>
            {levelName(entry.level, trees) ?? t("contact.level.all")}
          </Fact>
          <Fact>
            {t("vault.meta", {
              id: shortId("vaultEntry", id),
              date: dateText(preferences.language, new Date(entry.createdAt)),
            })}
          </Fact>
        </>
      }
      actions={
        <IconButton
          icon={Ellipsis}
          label={t("common.more")}
          onClick={(e) => openMenu(e.currentTarget, title, actions)}
        />
      }
      notice={isFromBackup(entry) && <FromBackup />}
    >
      <PublicFields entry={entry} start={then === "field"} />
      <Secrets entry={entry} start={then === "field"} files={files} reader={box} />
      <Access entry={entry} />
      <Activity entry={entry} />
      {menu}
      {files.dialog}
    </Reader>
  );
  return (
    <div ref={box}>
      {takesFile && !isFromBackup(entry) ? (
        <FileDrop onFile={(file) => door.unlock(() => void files.take(() => window.acta.vaultDrop(id, file)))}>
          {reader}
        </FileDrop>
      ) : (
        reader
      )}
    </div>
  );
}

/** Its values wait for what opens the backup they came with. */
function FromBackup() {
  const { t } = useApp();
  const door = useVaultDoor();
  return (
    <Notice
      actions={
        <Button compact onClick={() => door.ask("foreign")}>
          {t("vault.unlock_ellipsis")}
        </Button>
      }
    >
      {t("vault.locked_foreign")}
    </Notice>
  );
}

function CopyValue({ text }: { text: string }) {
  const t = useStrings();
  return <IconButton icon={Copy} compact label={t("vault.copy")} onClick={() => window.acta.copyText(text)} />;
}

/** The public field a new entry goes on with after its title. The other kinds start with a sealed one. */
const FIRST_FIELD: Partial<Record<VaultEntry["kind"], string>> = {
  login: "username",
  server: "host",
  database: "host",
};

function PublicFields({ entry, start }: { entry: VaultEntry; start: boolean }) {
  const { t, toast, preferences } = useApp();
  const { language } = preferences;
  const door = useVaultDoor();
  const alive = useAlive();
  const [menu, openMenu] = useMenu();
  /** The row being typed in: "username", "sites", a prop's name or a field's uuid. */
  const [editing, setEditing] = useState<string | null>(null);
  /** The row last left by a key, which keeps the keyboard. */
  const [left, setLeft] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ renamed?: VaultField } | null>(null);
  const first = FIRST_FIELD[entry.kind];
  useEffect(() => {
    if (start && first) setEditing(first);
  }, [start, first]);

  const { id, kind, sites, username } = entry;
  const template = TEMPLATES[kind];
  const customs = customFields(entry);
  const full = customs.length >= fieldsMax(kind);
  const props = [
    ...template.props,
    ...PROPS.filter((name) => !template.props.includes(name) && (prop(entry, name) || editing === name)),
  ];
  const protocol = prop(entry, "protocol")?.value ?? "ssh";
  const engine = prop(entry, "engine")?.value ?? "postgresql";

  const say = (wrong: string | null) => wrong && toast(wrong, "error");
  const saveUsername = async (text: string) =>
    problem(t, await edit(entry, () => call("vault.update", { id, patch: { username: text } })));
  const saveSites = async (next: string[]) =>
    problem(t, await edit(entry, () => call("vault.update", { id, patch: { sites: next } })), {
      invalid: "vault.site_invalid",
    });
  const saveProp = async (name: Prop, text: string) => {
    const value = text.trim();
    if (value && name === "host" && !isHostName(value)) return t("vault.host_invalid");
    if (value && name === "port" && !isPort(value)) return t("vault.port_invalid");
    return problem(t, await edit(entry, () => call("vault.setProp", { id, name, value })));
  };

  /** A row whose value a press edits. */
  const row = (args: {
    key: string;
    label: string;
    value: string | null;
    empty?: string;
    placeholder?: string;
    max: number;
    onSave: (value: string) => Promise<string | null>;
    actions?: ReactNode;
  }) => {
    const { key, label, value, empty = t("vault.not_set"), placeholder, max, onSave, actions } = args;
    const open = editing === key;
    return (
      <FieldRow
        key={key}
        label={label}
        mono={value !== null || open}
        open={open}
        actions={
          !open && (
            <>
              {value && <CopyValue text={value} />}
              {actions}
            </>
          )
        }
      >
        {open ? (
          <ValueEditor
            label={label}
            value={value ?? ""}
            placeholder={placeholder}
            max={max}
            onSave={onSave}
            onClose={(by) => {
              setLeft(by === "leaving" ? null : key);
              setEditing((now) => (now === key ? null : now));
            }}
          />
        ) : (
          <button
            type="button"
            className="a-field-edit"
            data-empty={value ? undefined : ""}
            aria-label={t("common.pair", { label, value: value || empty })}
            ref={left === key ? focus : undefined}
            onClick={() => setEditing(key)}
          >
            {value || empty}
          </button>
        )}
      </FieldRow>
    );
  };

  const propRow = (name: Prop) => {
    const label = t(PROP_KEYS[name]);
    if (name === "protocol") {
      return (
        <FieldRow key={name} label={label}>
          <Segmented
            label={label}
            value={protocol}
            options={PROTOCOLS.map((value) => ({
              value: value as string,
              label: value === "other" ? t("vault.protocol.other") : PROTOCOL_NAMES[value],
            }))}
            onChange={(value) => void saveProp(name, value).then(say)}
          />
        </FieldRow>
      );
    }
    if (name === "engine") {
      return (
        <FieldRow key={name} label={label}>
          <Select
            label={label}
            value={ENGINE_NAMES[engine as (typeof ENGINES)[number]] ?? engine}
            onOpen={(at) =>
              openMenu(
                at,
                label,
                ENGINES.map((one) => ({
                  label: ENGINE_NAMES[one],
                  checked: one === engine,
                  run: () => void saveProp(name, one).then(say),
                })),
              )
            }
          />
        </FieldRow>
      );
    }
    const port =
      name === "port"
        ? defaultPort(kind, prop(entry, kind === "database" ? "engine" : "protocol")?.value ?? null)
        : null;
    return row({
      key: name,
      label,
      value: prop(entry, name)?.value ?? null,
      empty: port === null ? undefined : String(port),
      placeholder: name === "host" ? t("vault.host_placeholder") : undefined,
      max: name === "ssh_public_key" ? PUBLIC_KEY_MAX : FIELD_VALUE_MAX,
      onSave: (text) => saveProp(name, text),
    });
  };

  const fieldMenu = (field: VaultField): MenuAction[] => [
    {
      label: t(kind === "env" ? "vault.rename_variable" : "vault.rename_field"),
      icon: iconOf("rename"),
      run: () => setDialog({ renamed: field }),
    },
    {
      label: t("vault.make_secret"),
      icon: iconOf("vault.lock"),
      run: () =>
        door.unlock(() => {
          if (!alive.current) return;
          void edit(entry, () => vaultCall("makeSecret", { id, uuid: field.uuid })).then((r) => say(problem(t, r)));
        }),
    },
    "line",
    {
      ...{
        label: t(kind === "env" ? "vault.delete_variable" : "vault.delete_field"),
        icon: iconOf("delete"),
        danger: true,
      },
      run: () =>
        void edit(entry, () => call("vault.deleteField", { id, uuid: field.uuid })).then((r) => say(problem(t, r))),
    },
  ];

  const certificate = Object.entries(CERTIFICATE_KEYS) as [keyof typeof CERTIFICATE_KEYS, Key][];
  const hosts = kind === "certificate";
  const sitesLabel = t(hosts ? "vault.prop.hosts" : "vault.prop.sites");
  const showSites = sites.length > 0 || editing === "sites" || (template.sites && !hosts);
  const missing: [string, string][] = missingProps(entry)
    .filter((name) => name !== editing)
    .map((name) => [name, t(PROP_KEYS[name])]);
  if (hosts && !showSites) missing.unshift(["sites", sitesLabel]);

  return (
    <>
      <Fields>
        {(template.username || username) &&
          row({
            key: "username",
            label: t("vault.prop.username"),
            value: username,
            max: USERNAME_MAX,
            onSave: saveUsername,
          })}
        {props.map(propRow)}
        {certificate.map(([name, label]) => {
          const value = prop(entry, name)?.value;
          if (!value) return null;
          const text = certificateText(t, language, name, value);
          const ends = name === "@valid_until" ? expiry(t, language, Number(value)) : null;
          const copied = !name.startsWith("@valid") && name !== "@file_type";
          return (
            <FieldRow
              key={name}
              label={t(label)}
              mono={name === "@serial" || name === "@fingerprint"}
              actions={copied && <CopyValue text={value} />}
            >
              <span {...(copied ? tip(value) : {})}>{text}</span> {ends && <Badge tone={ends.tone}>{ends.left}</Badge>}
            </FieldRow>
          );
        })}
        {showSites && (
          <FieldRow label={sitesLabel} open>
            {sites.map((site) => (
              <span key={site} className="a-field-line">
                <span className="a-truncate">{siteLabel(site)}</span>
                <CopyValue text={site} />
                <IconButton
                  icon={X}
                  compact
                  label={t("vault.remove_site")}
                  onClick={() => void saveSites(sites.filter((one) => one !== site)).then(say)}
                />
              </span>
            ))}
            {editing === "sites" ? (
              <ValueEditor
                another
                label={t("vault.add_site")}
                value=""
                placeholder={t("vault.site_placeholder")}
                max={FIELD_VALUE_MAX}
                onSave={(text) => saveSites([...sites, text])}
                onClose={(by) => {
                  setLeft(by === "leaving" ? null : "sites");
                  setEditing((now) => (now === "sites" ? null : now));
                }}
              />
            ) : (
              sites.length < SITES_MAX && (
                <span>
                  <Button
                    variant="ghost"
                    compact
                    icon={Plus}
                    ref={left === "sites" ? focus : undefined}
                    onClick={() => setEditing("sites")}
                  >
                    {t("vault.add_site")}
                  </Button>
                </span>
              )
            )}
          </FieldRow>
        )}
        {customs
          .filter(({ secret }) => !secret)
          .map((field) =>
            row({
              key: field.uuid,
              label: field.name,
              value: field.value,
              max: FIELD_VALUE_MAX,
              onSave: async (value) =>
                problem(t, await edit(entry, () => call("vault.updateField", { id, uuid: field.uuid, value }))),
              actions: (
                <IconButton
                  icon={Ellipsis}
                  compact
                  label={t("common.more")}
                  onClick={(e) => openMenu(e.currentTarget, field.name, fieldMenu(field))}
                />
              ),
            }),
          )}
      </Fields>
      {kind !== "env" && (
        <div className="a-field-line">
          <span>
            {missing.map(([key, label]) => (
              <Button key={key} variant="ghost" compact icon={Plus} onClick={() => setEditing(key)}>
                {label}
              </Button>
            ))}
            <Button
              variant="ghost"
              compact
              icon={Plus}
              disabled={full}
              title={full ? t("vault.field_limit") : undefined}
              onClick={() => setDialog({})}
            >
              {t("vault.add.field")}
            </Button>
          </span>
        </div>
      )}
      {menu}
      {dialog && <AddField entry={entry} renamed={dialog.renamed} secret={false} onClose={() => setDialog(null)} />}
    </>
  );
}

/** Adds or renames a field; a secret one waits for the vault. */
export function AddField(props: {
  entry: VaultEntry;
  renamed?: { uuid: string; name: string };
  secret: boolean;
  onClose: () => void;
}) {
  const { entry, renamed, secret, onClose } = props;
  const { t, toast } = useApp();
  const door = useVaultDoor();
  const alive = useAlive();
  const { id } = entry;
  /** A second press while the first is written. */
  const adding = useRef(false);
  return (
    <FieldDialog
      entry={entry}
      renamed={renamed}
      secret={secret}
      unlocked={useVault().unlocked}
      onClose={onClose}
      onSave={async (field) => {
        if (field.secret && !renamed) {
          door.unlock(async () => {
            if (!alive.current || adding.current) return;
            adding.current = true;
            const added = await edit(entry, () =>
              vaultCall("addSecretField", { id, name: field.name, value: field.value }),
            );
            adding.current = false;
            const wrong = problem(t, added);
            if (wrong) toast(wrong, "error");
            else onClose();
          });
          return null;
        }
        const wrong = problem(
          t,
          await edit<unknown>(entry, async () =>
            renamed
              ? call("vault.updateField", { id, uuid: renamed.uuid, name: field.name })
              : call("vault.addField", { id, name: field.name, value: field.value }),
          ),
        );
        if (!wrong) onClose();
        return wrong;
      }}
    />
  );
}
