/** What a person does with an entry: the menu of its row, the one of its reader, and the commands. */
import { CircleDot, Copy, Layers, Trash2, Users } from "lucide-react";
import { type ContactLevel, sameLevel } from "../../core/model.ts";
import {
  hasSecret,
  isFromBackup,
  TEMPLATES,
  USES,
  VAULT_KINDS,
  type VaultEntry,
  type VaultKind,
} from "../../core/vault/model.ts";
import { useKeyNames } from "../commands/hints.ts";
import { iconOf } from "../commands/icons.ts";
import type { CommandHandlers } from "../commands/use-commands.ts";
import { type AppContext, useApp } from "../context.ts";
import { call } from "../data.ts";
import { levels } from "../people.ts";
import { pick } from "../pick.tsx";
import { Places, usePlaces } from "../places.ts";
import type { Asked } from "./asks.ts";
import { changeAccess, deleteEntry, edit, moveEntry } from "./changes.ts";
import { KIND_ICONS } from "./kind-icons.ts";
import { problem } from "./results.ts";
import { COPY_KEYS, hostsOf, KIND_KEYS, mainWord, UNLOCK_AND_COPY_KEYS } from "./rows.ts";
import { useCopySecret } from "./secrets.tsx";
import { useVault } from "./state.ts";
import type { MenuAction } from "./use-menu.tsx";

const levelId = ({ projectId, epicId }: ContactLevel) => `${projectId}/${epicId}`;

export interface EntryActions {
  menu: MenuAction[];
  commands: CommandHandlers;
  /** Its password, or what its kind has instead; null when there is none to copy. */
  copyMain: (() => void) | null;
}

interface Options {
  /** Asks its reader, which opens first when it has to. */
  ask: (entry: VaultEntry, what: Asked) => void;
  onDeleted?: () => void;
  /** On its own page, where a stray Delete is not meant for the entry. */
  keylessDelete?: boolean;
}

export function useEntryActions({ ask, onDeleted, keylessDelete }: Options): (entry: VaultEntry) => EntryActions {
  const app = useApp();
  const { t, toast } = app;
  const { unlocked } = useVault();
  const places = usePlaces();
  const keyName = useKeyNames();
  const copySecret = useCopySecret();

  return (entry) => {
    const { id, title, kind, username, level, access } = entry;
    const { main, generated } = TEMPLATES[kind];
    const word = mainWord(kind);
    const opens = !isFromBackup(entry);
    const say = (wrong: string | null) => wrong && toast(wrong, "error");
    const copyMain = main && opens && hasSecret(entry, main) ? () => copySecret(id, main) : null;
    const copyUsername = username ? () => window.acta.copyText(username) : null;
    const copyCode = opens && hasSecret(entry, "totp") ? () => copySecret(id, "totp") : null;
    const rename = () => ask(entry, "rename");
    const move = () =>
      pick({
        label: t("cmd.vault_move"),
        scope: title,
        rows: levels(places.trees).map((to) => ({
          ...{ id: levelId(to), title: places.levelLabel(t, to) },
          icon: to.projectId === null ? Users : to.epicId === null ? CircleDot : Layers,
          ...(sameLevel(to, level) && { detail: t("contact.level.current") }),
        })),
        onPick(chosen) {
          const to = levels(places.trees).find((one) => levelId(one) === chosen);
          if (to && !sameLevel(to, level)) void moveEntry(entry, to).then((result) => say(problem(t, result)));
        },
      });
    const setKind = (to: VaultKind) => {
      if (to === kind) return;
      void edit(entry, () => call("vault.update", { id, patch: { kind: to } })).then((r) => say(problem(t, r)));
    };
    const chooseKind = () =>
      pick({
        label: t("cmd.vault_change_kind"),
        scope: title,
        rows: VAULT_KINDS.map((one) => ({
          ...{ id: one, title: t(KIND_KEYS[one]), icon: KIND_ICONS[one] },
          ...(one === kind && { detail: t("contact.level.current") }),
        })),
        onPick: (to) => setKind(to as VaultKind),
      });
    const shares = opens && USES[kind].length > 0;
    const share = (on: boolean) => ({
      run: () => void changeAccess(entry, { ...access, on }).then((result) => say(problem(t, result))),
    });
    const remove = () => void deleteEntry(app, entry).then((gone) => gone && onDeleted?.());

    const copies: MenuAction[] = [];
    if (copyMain) {
      copies.push({
        ...{ label: t((unlocked ? COPY_KEYS : UNLOCK_AND_COPY_KEYS)[word]), icon: Copy },
        ...{ keys: keyName("Mod+C"), run: copyMain },
      });
    }
    if (copyUsername) {
      copies.push({
        label: t("vault.copy_username"),
        icon: iconOf("vault.copy_username"),
        keys: keyName("Mod+Shift+C"),
        run: copyUsername,
      });
    }
    if (copyCode) copies.push({ label: t("vault.copy_totp"), icon: iconOf("vault.copy_totp"), run: copyCode });
    if (copies.length > 0) copies.push("line");
    return {
      copyMain,
      menu: [
        ...copies,
        { label: t("tree.rename"), icon: iconOf("rename"), keys: keyName("F2"), run: rename },
        { label: t("vault.move"), icon: iconOf("move"), keys: keyName("M"), run: move },
        {
          label: t("vault.prop.kind"),
          icon: KIND_ICONS[kind],
          submenu: VAULT_KINDS.map((one) => ({
            ...{ label: t(KIND_KEYS[one]), icon: KIND_ICONS[one], checked: one === kind },
            run: () => setKind(one),
          })),
        },
        "line",
        { label: t("vault.delete"), icon: Trash2, danger: true, keys: keyName("Delete"), run: remove },
      ],
      commands: {
        "vault.copy": copyMain ? { run: copyMain, args: { word } } : undefined,
        "vault.copy_username": copyUsername ? { run: copyUsername } : undefined,
        "vault.copy_totp": copyCode ? { run: copyCode } : undefined,
        "vault.reveal": copyMain ? { run: () => ask(entry, "reveal"), args: { word } } : undefined,
        "vault.generate": generated ? { run: () => ask(entry, "generate") } : undefined,
        "vault.env_paste": kind === "env" ? { run: () => ask(entry, "env_paste") } : undefined,
        "vault.env_import": kind === "env" ? { run: () => ask(entry, "env_import") } : undefined,
        "vault.file_choose": kind === "certificate" ? { run: () => ask(entry, "file") } : undefined,
        "vault.rename": { run: rename },
        "vault.move": { run: move },
        "vault.change_kind": { run: chooseKind },
        "vault.access_on": shares && !access.on ? share(true) : undefined,
        "vault.access_off": shares && access.on ? share(false) : undefined,
        "vault.delete": { run: remove, ...(keylessDelete && { keyless: true }) },
      },
    };
  };
}

/** "Go to vault entry…": of every project. */
export async function pickEntry({ t, go }: AppContext): Promise<void> {
  const [all, trees] = await Promise.all([call("vault.entries", { projectId: null }), call("records.trees", null)]);
  if (!("ok" in all && "ok" in trees)) return;
  const places = new Places(trees.ok);
  pick({
    label: t("cmd.vault_entry_go"),
    message: t("vault.empty.title"),
    rows: all.ok.map((entry) => ({
      ...{ id: String(entry.id), icon: KIND_ICONS[entry.kind], title: entry.title },
      detail: [entry.username, ...hostsOf(entry).slice(0, 1), places.levelLabel(t, entry.level)]
        .filter(Boolean)
        .join(", "),
    })),
    onPick: (id, { newTab }) => go({ page: "vaultEntry", id: Number(id) }, { newTab }),
  });
}
