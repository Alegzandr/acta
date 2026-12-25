/**
 * The sealed values of an entry. One is shown at a time, for 15 s at most, and
 * none stays here after a lock, a change of entry or a second press.
 */
import { Copy, Ellipsis, Eye, EyeOff, Plus } from "lucide-react";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { shortId } from "../../core/model.ts";
import { customFields, fieldsMax, type SecretField, TEMPLATES, type VaultEntry } from "../../core/vault/model.ts";
import type { EnvPreview, Revealed } from "../../shared/vault.ts";
import { iconOf } from "../commands/icons.ts";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import { Button, Confirm, FieldRow, Fields, IconButton, Region } from "../design/index.ts";
import { store } from "../store.ts";
import { EnvDialog, focus, Generator, SecretEditor } from "./editors.tsx";
import { AddField } from "./entry.tsx";
import { useVaultDoor } from "./provider.tsx";
import { problem, useAlive } from "./results.ts";
import { codeGroups, missingSecrets, type SecretRow, secretKey, secretRef, secretRows } from "./rows.ts";
import { useVault, vaultCall, vaultState } from "./state.ts";
import { type MenuAction, useMenu } from "./use-menu.tsx";

const SHOWN_MS = 15_000;
const BULLETS = "••••••••••••";
const LONG: readonly string[] = ["private_key", "note", "file"];

/** Copies a value from the main process to the clipboard: it never comes here. */
export function useCopySecret(id: number): (field: SecretField) => void {
  const { t, toast } = useApp();
  const door = useVaultDoor();
  const alive = useAlive();
  return (field) =>
    door.unlock(async () => {
      if (!alive.current) return;
      const result = await vaultCall("copy", { id, field });
      if ("ok" in result && result.ok) return;
      toast(problem(t, result) ?? t("vault.copy_failed"), "error");
    });
}

/** Draws again each second, while something on screen counts down. */
function useSeconds(until: number): number {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const timer = setInterval(tick, 1_000);
    return () => clearInterval(timer);
  }, []);
  return Math.max(0, Math.ceil((until - Date.now()) / 1_000));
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

type Open =
  | { what: "add" }
  | { what: "rename" | "unseal"; uuid: string; name: string }
  | { what: "generate"; field: SecretField }
  | { what: "env"; preview: EnvPreview };

/** The entry whose password is typed as soon as it is shown. */
const passwordOf = store<number | null>(null);
export const openWithPassword = (id: number): void => passwordOf.set(id);

/** `start`: a new entry whose title was just typed, for the kinds that begin with a sealed field. */
export function Secrets({ entry, start }: { entry: VaultEntry; start: boolean }) {
  const { t, toast } = useApp();
  const { unlocked, copied } = useVault();
  const door = useVaultDoor();
  const alive = useAlive();
  const copy = useCopySecret(entry.id);
  const [menu, openMenu] = useMenu();
  const [editing, setEditing] = useState<SecretField | null>(null);
  /** What the generator made, for the editor: only its Save replaces the value. */
  const [made, setMade] = useState("");
  const [open, setOpen] = useState<Open | null>(null);
  const [damaged, setDamaged] = useState<ReadonlySet<SecretField>>(new Set());
  const { shown, hide, read } = useReveal(entry.id, (field) => setDamaged((now) => new Set(now).add(field)));

  // A lock takes with it what was being typed.
  useEffect(() => {
    if (unlocked) return;
    setEditing(null);
    setMade("");
    setOpen(null);
  }, [unlocked]);

  const { id, kind } = entry;
  const first = TEMPLATES[kind].props.length > 0 || TEMPLATES[kind].username ? null : secretRows(entry)[0]?.field;
  useEffect(() => {
    // Never a question for the master password that nobody asked for.
    if (start && first && vaultState().unlocked) setEditing(first);
  }, [start, first]);
  const asked = passwordOf.use();
  useEffect(() => {
    if (asked !== id) return;
    passwordOf.set(null);
    if (vaultState().unlocked) setEditing("password");
  }, [asked, id]);
  const variables = kind === "env";
  const title = t(variables ? "vault.section.variables" : "vault.section.secrets");
  const full = customFields(entry).length >= fieldsMax(kind);
  const say = (wrong: string | null) => wrong && toast(wrong, "error");
  const unlockedHere = (then: () => void) => door.unlock(() => alive.current && then());

  const rows = secretRows(entry);
  if (editing && !rows.some(({ field }) => field === editing)) rows.push({ field: editing, custom: null, set: false });

  const save = async (field: SecretField, value: string) => {
    const wrong = problem(
      t,
      await vaultCall("setSecret", { id, field, value }),
      field === "totp" ? { invalid: "vault.totp_invalid" } : {},
    );
    if (!wrong) {
      hide();
      setDamaged((now) => new Set([...now].filter((one) => one !== field)));
    }
    return wrong;
  };
  const edit = (field: SecretField) =>
    unlockedHere(() => {
      hide();
      setMade("");
      setEditing(field);
    });
  const generates = (field: SecretField) => field === "password" && TEMPLATES[kind].generated;
  const labelOf = ({ field, custom }: SecretRow) => custom?.name ?? t(secretKey(kind, field));

  const rowMenu = ({ field, custom, set }: SecretRow): MenuAction[] => {
    const actions: MenuAction[] = [
      { label: t(set ? "vault.change_ellipsis" : "vault.set_ellipsis"), run: () => edit(field) },
    ];
    if (generates(field)) {
      actions.push({
        label: t("vault.generate_ellipsis"),
        run: () => unlockedHere(() => setOpen({ what: "generate", field })),
      });
    }
    if (custom) {
      actions.push(
        {
          label: t(variables ? "vault.rename_variable" : "vault.rename_field"),
          run: () => setOpen({ what: "rename", ...custom }),
        },
        {
          label: t("vault.make_readable"),
          icon: iconOf("overview"),
          run: () => unlockedHere(() => setOpen({ what: "unseal", ...custom })),
        },
        "line",
        {
          ...{ label: t(variables ? "vault.delete_variable" : "vault.delete_field"), danger: true },
          run: () => void call("vault.deleteField", { id, uuid: custom.uuid }).then((r) => say(problem(t, r))),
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

  const pasteEnv = () =>
    unlockedHere(async () => {
      const result = await vaultCall("readEnv", { id });
      if (!alive.current) return;
      if (!("ok" in result)) return say(problem(t, result));
      const { variables: found, reserved } = result.ok;
      if (found.length + reserved.length === 0) toast(t("vault.env.none"));
      else setOpen({ what: "env", preview: result.ok });
    });

  const addMenu = (at: HTMLElement) => {
    if (variables) return setOpen({ what: "add" });
    openMenu(at, t("vault.add_secret_field"), [
      ...missingSecrets(entry).map((field) => ({ label: t(secretKey(kind, field)), run: () => edit(field) })),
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
    if (editing === field) {
      return (
        <FieldRow key={field} label={label} tooltip={tooltip} open>
          <SecretEditor
            key={made}
            start={made}
            label={label}
            placeholder={field === "totp" ? t("vault.totp_placeholder") : undefined}
            long={LONG.includes(field)}
            onGenerate={generates(field) ? () => setOpen({ what: "generate", field }) : undefined}
            onSave={(value) => save(field, value)}
            onClose={() => {
              setEditing(null);
              setMade("");
            }}
          />
        </FieldRow>
      );
    }
    const more = (
      <IconButton
        icon={Ellipsis}
        compact
        label={`${label}: ${t("common.more")}`}
        onClick={(e) => openMenu(e.currentTarget, label, rowMenu(secret))}
      />
    );
    if (!set) {
      return (
        <FieldRow key={field} label={label} tooltip={tooltip} actions={(secret.custom || generates(field)) && more}>
          <button type="button" className="a-field-edit" data-empty="" onClick={() => edit(field)}>
            {t(field === "file" ? "vault.file.none" : "vault.not_set")}
          </button>
        </FieldRow>
      );
    }
    const fromBackup = entry.secrets.some((one) => one.field === field && one.fromBackup);
    const visible = shown?.field === field ? shown : null;
    const readable = !fromBackup && !damaged.has(field);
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
                  onClick={() => (visible ? hide() : unlockedHere(() => void read(field, false)))}
                />
                <IconButton icon={Copy} compact label={t("vault.copy")} onClick={() => copy(field)} />
              </>
            )}
            {more}
          </>
        }
      >
        {visible ? (
          <Shown value={visible.value} at={visible.at} onHide={hide} onTurn={() => void read(field, true)} />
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
            <Button variant="ghost" compact ref={start ? focus : undefined} onClick={pasteEnv}>
              {t("vault.env.paste")}
            </Button>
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
            void vaultCall("makeReadable", { id, uuid: open.uuid }).then((r) => say(problem(t, r)));
          }}
        />
      )}
      {open?.what === "generate" && (
        <Generator
          onClose={() => setOpen(null)}
          onUse={(password) => {
            setOpen(null);
            hide();
            setMade(password);
            setEditing(open.field);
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
          onAdd={() => {
            setOpen(null);
            void vaultCall("addEnv", null).then((r) => say(problem(t, r)));
          }}
        />
      )}
    </Region>
  );
}
