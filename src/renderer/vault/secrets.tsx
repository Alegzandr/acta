/**
 * The sealed values of an entry. One is shown at a time, for 15 s at most, and
 * none stays here after a lock, a change of entry or a second press.
 */
import { Copy, Ellipsis, Eye, EyeOff, Plus } from "lucide-react";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { shortId } from "../../core/model.ts";
import {
  customFields,
  fieldsMax,
  fileOf,
  hasSecret,
  type SecretField,
  TEMPLATES,
  type VaultEntry,
} from "../../core/vault/model.ts";
import { sizeText } from "../../shared/i18n/size.ts";
import type { EnvPreview, Revealed } from "../../shared/vault.ts";
import { iconOf } from "../commands/icons.ts";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import { Button, Confirm, FieldRow, Fields, IconButton, Region, tip } from "../design/index.ts";
import { useAsked } from "./asks.ts";
import { edit } from "./changes.ts";
import { EnvDialog, focus, Generator, SecretEditor } from "./editors.tsx";
import { AddField } from "./entry.tsx";
import { SourceNotice, useTrashSource } from "./files.tsx";
import { useVaultDoor } from "./provider.tsx";
import { problem, useAlive, useSeconds } from "./results.ts";
import { codeGroups, fileProblem, missingSecrets, type SecretRow, secretKey, secretRef, secretRows } from "./rows.ts";
import { useVault, vaultCall, vaultState } from "./state.ts";
import type { VaultFiles } from "./use-files.tsx";
import { type MenuAction, useMenu } from "./use-menu.tsx";

const SHOWN_MS = 15_000;
const BULLETS = "••••••••••••";
const LONG: readonly string[] = ["private_key", "note", "file"];

/** Copies a value from the main process to the clipboard: it never comes here. */
export function useCopySecret(): (id: number, field: SecretField) => void {
  const { t, toast } = useApp();
  const door = useVaultDoor();
  const alive = useAlive();
  return (id, field) =>
    door.unlock(async () => {
      if (!alive.current) return;
      const result = await vaultCall("copy", { id, field });
      if ("ok" in result && result.ok) return;
      toast(problem(t, result) ?? t("vault.copy_failed"), "error");
    });
}

function ClearsIn({ until }: { until: number }) {
  const { t } = useApp();
  const seconds = useSeconds(until);
  return <span className="a-quiet">{t("vault.clears_in", { n: seconds })}</span>;
}

/** What is on screen of the vault, and the one way for it to leave. */
function useReveal(id: number, onDamaged: (field: SecretField) => void) {
  const { t, toast } = useApp();
  const { unlocked } = useVault();
  const [shown, setShown] = useState<{ field: SecretField; value: Revealed; at: number } | null>(null);
  // An answer that comes after the value was hidden is dropped.
  const turn = useRef(0);
  const hide = useCallback(() => {
    turn.current++;
    setShown(null);
  }, []);
  useEffect(() => {
    if (!unlocked) hide();
  }, [unlocked, hide]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    // Whoever looks at the screen then may not be the person who asked.
    window.addEventListener("blur", hide);
    window.addEventListener("keydown", onKey, true);
    return () => {
      turn.current++;
      window.removeEventListener("blur", hide);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [hide]);

  const read = async (field: SecretField, again: boolean) => {
    const mine = again ? turn.current : ++turn.current;
    const result = await vaultCall("reveal", { id, field, again });
    if (mine !== turn.current || !vaultState().unlocked) return;
    if ("ok" in result) return result.ok ? setShown({ field, value: result.ok, at: Date.now() }) : hide();
    hide();
    if (result.error.code === "secret_damaged") onDamaged(field);
    else toast(problem(t, result) ?? "", "error");
  };
  return { shown: unlocked ? shown : null, hide, read };
}

/** The value on screen, until its time is up. A one-time code is read again as it turns. */
function Shown(props: { value: Revealed; at: number; onHide: () => void; onTurn: () => void }) {
  const { value, at } = props;
  const { t } = useApp();
  const latest = useRef(props);
  latest.current = props;
  useEffect(() => {
    const timer = setTimeout(() => latest.current.onHide(), SHOWN_MS);
    return () => clearTimeout(timer);
  }, []);
  const isCode = value.secondsLeft !== null;
  useEffect(() => {
    if (value.secondsLeft === null) return;
    const timer = setTimeout(() => latest.current.onTurn(), at + value.secondsLeft * 1_000 - Date.now());
    return () => clearTimeout(timer);
  }, [value, at]);
  if (!isCode) return <span className="a-field-text">{value.text}</span>;
  return (
    <span className="a-field-text">
      {codeGroups(value.text)}{" "}
      <CodeLeft until={at + (value.secondsLeft ?? 0) * 1_000} label={(n) => t("vault.totp_left", { n })} />
    </span>
  );
}

function CodeLeft({ until, label }: { until: number; label: (n: number) => string }) {
  return <span className="a-quiet">{label(useSeconds(until))}</span>;
}

interface Editing {
  field: SecretField;
  /** What the generator made: only the editor's Save replaces the value. */
  made: string;
  /** The text it holds now, for a note: it is corrected, not typed again. */
  kept: string;
  /** Another each time it opens: never named after what it holds. */
  turn: number;
}

type Open =
  | { what: "add" }
  | { what: "rename" | "unseal"; uuid: string; name: string }
  | { what: "generate"; field: SecretField }
  | { what: "env"; preview: EnvPreview };

interface SecretsProps {
  entry: VaultEntry;
  /** A new entry whose title was just typed, for the kinds that begin with a sealed field. */
  start: boolean;
  files: VaultFiles;
  /** What is on screen of the entry. */
  reader: RefObject<HTMLElement | null>;
}

export function Secrets({ entry, start, files, reader }: SecretsProps) {
  const { t, toast, preferences } = useApp();
  const { unlocked, copied } = useVault();
  const door = useVaultDoor();
  const alive = useAlive();
  const copySecret = useCopySecret();
  const [menu, openMenu] = useMenu();
  const [editing, setEditing] = useState<Editing | null>(null);
  /** Whose editor was just closed: its row takes the keyboard. */
  const [left, setLeft] = useState<SecretField | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [damaged, setDamaged] = useState<ReadonlySet<SecretField>>(new Set());
  const { shown, hide, read } = useReveal(entry.id, (field) => setDamaged((now) => new Set(now).add(field)));

  // What replaced a damaged value, or came back by an undo, is tried again.
  const { updatedAt } = entry;
  // biome-ignore lint/correctness/useExhaustiveDependencies: at each change of the entry
  useEffect(() => setDamaged(new Set()), [updatedAt]);

  // A lock takes with it what was being typed.
  useEffect(() => {
    if (unlocked) return;
    setEditing(null);
    setOpen(null);
  }, [unlocked]);

  const { id, kind } = entry;
  const file = fileOf(entry);
  const turns = useRef(0);
  const openEditor = useCallback((field: SecretField, { made = "", kept = "" } = {}) => {
    turns.current++;
    setLeft(null);
    setEditing({ field, made, kept, turn: turns.current });
  }, []);
  const first = TEMPLATES[kind].props.length > 0 || TEMPLATES[kind].username ? null : secretRows(entry)[0]?.field;
  useEffect(() => {
    // Never a question for the master password that nobody asked for. A file is chosen, not typed.
    if (start && first && first !== "file" && vaultState().unlocked) openEditor(first);
  }, [start, first, openEditor]);
  const variables = kind === "env";
  const title = t(variables ? "vault.section.variables" : "vault.section.secrets");
  const full = customFields(entry).length >= fieldsMax(kind);
  const trashSource = useTrashSource();
  const say = (wrong: string | null) => wrong && toast(wrong, "error");
  const unlockedHere = (then: () => void) => door.unlock(() => alive.current && then());

  const rows = secretRows(entry);
  if (editing && !rows.some(({ field }) => field === editing.field)) {
    rows.push({ field: editing.field, custom: null, set: false });
  }

  const save = async (field: SecretField, value: string) => {
    const wrong = problem(
      t,
      await edit(entry, () => vaultCall("setSecret", { id, field, value })),
      field === "totp" ? { invalid: "vault.totp_invalid" } : {},
    );
    if (!wrong) hide();
    return wrong;
  };
  const change = (field: SecretField) =>
    unlockedHere(async () => {
      hide();
      if (field !== "note" || !hasSecret(entry, field)) return openEditor(field);
      const now = await vaultCall("reveal", { id, field, again: false });
      if (!alive.current || !vaultState().unlocked) return;
      const kept = "ok" in now ? now.ok?.text : undefined;
      // One that cannot be read is written over, or not at all.
      if (kept === undefined && !("error" in now && now.error.code === "secret_damaged")) {
        return say(problem(t, now));
      }
      openEditor(field, { kept });
    });
  const generates = (field: SecretField) => field === "password" && TEMPLATES[kind].generated;
  const labelOf = ({ field, custom }: SecretRow) => custom?.name ?? t(secretKey(kind, field));

  const fileMenu: MenuAction[] = [
    {
      label: t(file || hasSecret(entry, "file") ? "vault.file.replace" : "vault.file.choose"),
      icon: iconOf("vault.file_choose"),
      run: files.choose,
    },
    ...(file ? [{ label: t("vault.file.save_as"), icon: iconOf("file.save_as"), run: files.save }] : []),
    "line",
    { label: t("vault.file.remove"), icon: iconOf("delete"), danger: true, run: files.remove },
  ];
  const setKey = (from: "pasteKey" | "chooseKey") => {
    hide();
    files.setKey(from, () => openEditor("passphrase"));
  };
  /** A certificate's key comes and goes with its file. */
  const ofFile = (field: SecretField) =>
    field === "private_key" && file?.type === "pem_pair" && !hasSecret(entry, "file");

  const rowMenu = ({ field, custom, set }: SecretRow): MenuAction[] => {
    if (field === "file") return fileMenu;
    const actions: MenuAction[] =
      field === "private_key"
        ? [
            { label: t("vault.key.paste"), icon: iconOf("edit.paste"), run: () => setKey("pasteKey") },
            { label: t("vault.file.choose"), icon: iconOf("vault.file_choose"), run: () => setKey("chooseKey") },
          ]
        : [
            {
              label: t(set ? "vault.change_ellipsis" : "vault.set_ellipsis"),
              icon: iconOf("edit"),
              run: () => change(field),
            },
          ];
    if (generates(field)) {
      actions.push({
        label: t("vault.generate_ellipsis"),
        icon: iconOf("vault.generate"),
        run: () => unlockedHere(() => setOpen({ what: "generate", field })),
      });
    }
    if (custom) {
      actions.push(
        {
          label: t(variables ? "vault.rename_variable" : "vault.rename_field"),
          icon: iconOf("rename"),
          run: () => setOpen({ what: "rename", ...custom }),
        },
        {
          label: t("vault.make_readable"),
          icon: iconOf("overview"),
          run: () => unlockedHere(() => setOpen({ what: "unseal", ...custom })),
        },
        "line",
        {
          ...{
            label: t(variables ? "vault.delete_variable" : "vault.delete_field"),
            icon: iconOf("delete"),
            danger: true,
          },
          run: () =>
            void edit(entry, () => call("vault.deleteField", { id, uuid: custom.uuid })).then((r) =>
              say(problem(t, r)),
            ),
        },
      );
    } else if (set) {
      actions.push("line", {
        ...{ label: t("vault.clear_value"), icon: iconOf("edit.cut"), danger: true },
        run: () => unlockedHere(() => void save(field, "").then(say)),
      });
    }
    return actions;
  };

  const readEnv = (from: "readEnv" | "importEnv") =>
    unlockedHere(async () => {
      const result = await vaultCall(from, { id });
      if (!alive.current) return;
      if (!("ok" in result)) return say(problem(t, result));
      const found = result.ok;
      if (!found) return;
      if ("problem" in found) return say(fileProblem(t, found, "env"));
      if (found.variables.length + found.reserved.length === 0) toast(t("vault.env.none"));
      else setOpen({ what: "env", preview: found });
    });

  const reveal = (field: SecretField) => unlockedHere(() => void read(field, false));
  const { main } = TEMPLATES[kind];
  useAsked(id, reader, {
    reveal: () => main && reveal(main),
    generate: () => unlockedHere(() => setOpen({ what: "generate", field: "password" })),
    password: () => vaultState().unlocked && openEditor("password"),
    env_paste: () => readEnv("readEnv"),
    env_import: () => readEnv("importEnv"),
    file: files.choose,
  });

  const addMenu = (at: HTMLElement) => {
    if (variables) return setOpen({ what: "add" });
    openMenu(at, t("vault.add_secret_field"), [
      ...missingSecrets(entry).map((field) => ({ label: t(secretKey(kind, field)), run: () => change(field) })),
      {
        label: t("vault.add_custom_field"),
        icon: iconOf("topic.new"),
        disabled: full,
        run: () => setOpen({ what: "add" }),
      },
    ]);
  };

  const row = (secret: SecretRow) => {
    const { field, set } = secret;
    const label = labelOf(secret);
    const tooltip = t("vault.field_ref_tip", { ref: `${shortId("vaultEntry", id)}.${secretRef(kind, secret)}` });
    if (editing?.field === field) {
      return (
        <FieldRow key={field} label={label} tooltip={tooltip} open>
          <SecretEditor
            key={editing.turn}
            made={editing.made}
            kept={editing.kept}
            label={label}
            placeholder={field === "totp" ? t("vault.totp_placeholder") : undefined}
            long={LONG.includes(field)}
            readable={field === "note"}
            onGenerate={generates(field) ? () => setOpen({ what: "generate", field }) : undefined}
            onSave={(value) => save(field, value)}
            onClose={() => {
              setEditing(null);
              setLeft(field);
            }}
          />
        </FieldRow>
      );
    }
    const more = !ofFile(field) && (
      <IconButton
        icon={Ellipsis}
        compact
        label={t("common.pair", { label, value: t("common.more") })}
        ref={set && left === field ? focus : undefined}
        onClick={(e) => openMenu(e.currentTarget, label, rowMenu(secret))}
      />
    );
    if (field === "file" && !file && !set) {
      return (
        <FieldRow
          key={field}
          label={label}
          tooltip={tooltip}
          actions={
            <Button variant="ghost" compact ref={start ? focus : undefined} onClick={files.choose}>
              {t("vault.file.choose")}
            </Button>
          }
        >
          <span className="a-quiet">{t("vault.file.none")}</span>
        </FieldRow>
      );
    }
    if (field === "private_key" && !set) {
      return (
        <FieldRow
          key={field}
          label={label}
          tooltip={tooltip}
          actions={
            <>
              <Button variant="ghost" compact onClick={() => setKey("pasteKey")}>
                {t("vault.key.paste")}
              </Button>
              <Button variant="ghost" compact onClick={() => setKey("chooseKey")}>
                {t("vault.file.choose")}
              </Button>
            </>
          }
        >
          <span className="a-quiet">{t("vault.not_set")}</span>
        </FieldRow>
      );
    }
    if (!set && field !== "file") {
      return (
        <FieldRow key={field} label={label} tooltip={tooltip} actions={(secret.custom || generates(field)) && more}>
          <button
            type="button"
            className="a-field-edit"
            data-empty=""
            ref={left === field ? focus : undefined}
            onClick={() => change(field)}
          >
            {t("vault.not_set")}
          </button>
        </FieldRow>
      );
    }
    const fromBackup = entry.secrets.some((one) => one.field === field && one.fromBackup);
    const visible = shown?.field === field ? shown : null;
    const about = field === "file" && file ? file : null;
    // The bytes of a bundle are nothing to read, and a certificate alone is not sealed.
    const readable = set && !fromBackup && !damaged.has(field) && (!about || about.text);
    const summary =
      about && t("vault.file.summary", { name: about.name, size: sizeText(preferences.language, about.size) });
    return (
      <FieldRow
        key={field}
        label={label}
        tooltip={tooltip}
        mono={visible !== null && field !== "note"}
        open={visible !== null}
        actions={
          <>
            {copied?.id === id && copied.field === field && <ClearsIn until={copied.until} />}
            {readable && (
              <>
                <IconButton
                  icon={visible ? EyeOff : Eye}
                  compact
                  label={t(visible ? "vault.hide" : "vault.reveal")}
                  onClick={() => (visible ? hide() : reveal(field))}
                />
                <IconButton icon={Copy} compact label={t("vault.copy")} onClick={() => copySecret(id, field)} />
              </>
            )}
            {more}
          </>
        }
      >
        {visible ? (
          <Shown value={visible.value} at={visible.at} onHide={hide} onTurn={() => void read(field, true)} />
        ) : summary && !fromBackup && !damaged.has(field) ? (
          <span {...tip(summary)}>{summary}</span>
        ) : (
          <span className={unlocked && readable ? undefined : "a-quiet"}>
            {fromBackup
              ? t("vault.locked_foreign")
              : damaged.has(field)
                ? t("vault.value_damaged")
                : unlocked
                  ? BULLETS
                  : t("vault.locked")}
          </span>
        )}
      </FieldRow>
    );
  };

  return (
    <Region
      title={title}
      end={
        <>
          {variables && (
            <>
              <Button variant="ghost" compact ref={start ? focus : undefined} onClick={() => readEnv("readEnv")}>
                {t("vault.env.paste")}
              </Button>
              <Button variant="ghost" compact onClick={() => readEnv("importEnv")}>
                {t("vault.env.import")}
              </Button>
            </>
          )}
          <IconButton
            icon={Plus}
            compact
            label={full && variables ? t("vault.env.limit") : t(variables ? "vault.env.add" : "vault.add_secret_field")}
            disabled={full && variables}
            onClick={(e) => addMenu(e.currentTarget)}
          />
        </>
      }
    >
      <SourceNotice id={id} />
      {rows.length > 0 ? (
        <Fields>{rows.map(row)}</Fields>
      ) : (
        variables && <p className="a-quiet">{t("vault.env.empty")}</p>
      )}
      {menu}
      {(open?.what === "add" || open?.what === "rename") && (
        <AddField
          entry={entry}
          renamed={open.what === "rename" ? open : undefined}
          secret
          onClose={() => setOpen(null)}
        />
      )}
      {open?.what === "unseal" && (
        <Confirm
          title={t("vault.unseal.title", { field: open.name })}
          text={t("vault.unseal.body")}
          confirmLabel={t("vault.unseal.confirm")}
          cancelLabel={t("common.cancel")}
          onClose={() => setOpen(null)}
          onConfirm={() => {
            setOpen(null);
            hide();
            void edit(entry, () => vaultCall("makeReadable", { id, uuid: open.uuid })).then((r) => say(problem(t, r)));
          }}
        />
      )}
      {open?.what === "generate" && (
        <Generator
          onClose={() => setOpen(null)}
          onUse={(password) => {
            setOpen(null);
            hide();
            openEditor(open.field, { made: password });
          }}
        />
      )}
      {open?.what === "env" && (
        <EnvDialog
          preview={open.preview}
          onClose={() => {
            // What was read of the clipboard is forgotten.
            void vaultCall("cancel", null);
            setOpen(null);
          }}
          onAdd={async () => {
            const result = await edit(entry, () => vaultCall("addEnv", null));
            const wrong = problem(t, result);
            say(wrong);
            if (wrong || !open.preview.source) setOpen(null);
            return wrong === null;
          }}
          onTrash={() => {
            setOpen(null);
            if (open.preview.source) trashSource(open.preview.source);
          }}
        />
      )}
    </Region>
  );
}
