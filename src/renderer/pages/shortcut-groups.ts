/** What the Keyboard shortcuts page lists, from the registry, so that it lacks nothing. */
import type { Key, Translate } from "../../shared/i18n/index.ts";
import type { MenuId } from "../commands/registry.ts";
import { COMMANDS, keysOf, MENUS, menuLabel, paletteLabel } from "../commands/registry.ts";

export interface Row {
  label: string;
  /** Chords, the first one the main. */
  keys: string[];
}
export interface Group {
  label: string;
  rows: Row[];
}

/** Said once for every row that has them. */
const OF_ANY = /\.(?:open_new_tab|rename|edit|move|delete)$/;

/** By menu, then what lists, editors and the terminal answer. `drawn`: the commands of this version. */
export function shortcutGroups(
  t: Translate,
  platform: { mac: boolean; linux?: boolean },
  drawn: (id: string) => boolean = () => true,
): Group[] {
  const { mac, linux = false } = platform;
  const row = (label: Key, ...keys: string[]): Row => ({ label: t(label), keys });
  const groups = MENUS.map((menu: MenuId): Group => {
    const rows: Row[] = [];
    for (const command of COMMANDS) {
      const keys = keysOf(command, mac, linux);
      if (command.home !== menu || keys.length === 0 || !drawn(command.id)) continue;
      const label = menuLabel(command, t);
      if (!rows.some((one) => one.label === label)) rows.push({ label, keys });
    }
    // The menus are macOS's own there. No command: the keys of the menu bar itself.
    if (menu === "help" && !mac) rows.push(row("shortcuts.menu_bar", "Alt", "F10"));
    return { label: t(`menu.${menu}`), rows };
  });
  /** What one kind of row alone answers: a note, a question. */
  const ofRows = COMMANDS.filter(({ id, home }) => home === "row" && drawn(id) && !OF_ANY.test(id))
    .map((command) => ({ label: paletteLabel(command, t), keys: keysOf(command, mac, linux) }))
    .filter(({ keys }) => keys.length > 0);
  const lists = [
    row("shortcuts.list.move", "ArrowUp", "ArrowDown", "K", "J"),
    row("shortcuts.list.ends", "Home", "End"),
    row("shortcuts.list.fold", "ArrowLeft", "ArrowRight"),
    row("common.open", "Enter"),
    row("shortcuts.list.preview", "Space"),
    row("tab.open_new", "Mod+Enter"),
    row("tree.rename", "F2", "E"),
    row("common.edit", "E"),
    row("shortcuts.list.status", "S"),
    row("cmd.move_to", "M"),
    row("shortcuts.list.reorder", "Alt+ArrowUp", "Alt+ArrowDown"),
    row("common.delete", "Delete", ...(mac ? ["Mod+Backspace"] : [])),
    ...ofRows,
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
