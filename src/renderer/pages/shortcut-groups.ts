/** What the Keyboard shortcuts page lists, from the registry, so that it lacks nothing. */
import type { Key, Translate } from "../../shared/i18n/index.ts";
import type { MenuId } from "../commands/registry.ts";
import { COMMANDS, keysOf, MENUS, menuLabel } from "../commands/registry.ts";

export interface Row {
  label: string;
  /** Chords, the first one the main. */
  keys: string[];
}
export interface Group {
  label: string;
  rows: Row[];
}

/** By menu, then what lists, editors and the terminal answer. `drawn`: the commands of this version. */
export function shortcutGroups(t: Translate, mac: boolean, drawn: (id: string) => boolean = () => true): Group[] {
  const row = (label: Key, ...keys: string[]): Row => ({ label: t(label), keys });
  const groups = MENUS.map((menu: MenuId): Group => {
    const rows: Row[] = [];
    for (const command of COMMANDS) {
      const keys = keysOf(command, mac);
      if (command.home !== menu || keys.length === 0 || !drawn(command.id)) continue;
      const label = menuLabel(command, t);
      if (!rows.some((one) => one.label === label)) rows.push({ label, keys });
    }
    return { label: t(`menu.${menu}`), rows };
  });
  const lists = [
    row("shortcuts.list.move", "ArrowUp", "ArrowDown", "K", "J"),
    row("shortcuts.list.ends", "Home", "End"),
    row("shortcuts.list.fold", "ArrowLeft", "ArrowRight"),
    row("common.open", "Enter"),
    row("shortcuts.list.preview", "Space"),
    row("tab.open_new", "Mod+Enter"),
    row("tree.rename", "F2", "E"),
    row("shortcuts.list.status", "S"),
    row("tree.move_epic", "M"),
    row("shortcuts.list.reorder", "Alt+ArrowUp", "Alt+ArrowDown"),
    row("common.delete", "Delete", ...(mac ? ["Mod+Backspace"] : [])),
    row("shortcuts.list.menu", "Shift+F10"),
  ];
  const files = COMMANDS.filter(({ id }) => /^(viewer|diff|repo)\./.test(id))
    .map((command) => ({ label: menuLabel(command, t), keys: keysOf(command, mac) }))
    .filter(({ keys }) => keys.length > 0);
  const editors = [row("shortcuts.editor.save", "Mod+Enter"), row("shortcuts.editor.cancel", "Escape")];
  return [
    ...groups,
    { label: t("shortcuts.group.lists"), rows: lists },
    { label: t("shortcuts.group.files"), rows: files },
    { label: t("shortcuts.group.editors"), rows: editors },
  ].filter(({ rows }) => rows.length > 0);
}

/** The groups that have a row whose name holds `query`, with those rows. */
export function matching(groups: Group[], query: string): Group[] {
  const wanted = query.trim().toLowerCase();
  return groups
    .map(({ label, rows }) => ({ label, rows: rows.filter((row) => row.label.toLowerCase().includes(wanted)) }))
    .filter(({ rows }) => rows.length > 0);
}
