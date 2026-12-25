/** A command as a line of the menu of a row or a page: its words, its icon and its keys are those of the menu bar. */
import { useApp } from "../context.ts";
import type { MenuAction } from "../vault/use-menu.tsx";
import { useKeys } from "./hints.ts";
import { iconOf } from "./icons.ts";
import { commandOf, menuLabel } from "./registry.ts";

type Does = ({ run(): void } | { submenu: MenuAction[] }) & {
  disabled?: boolean;
  why?: string;
  detail?: string;
  label?: string;
  /** Its key does not do it here. */
  keyless?: boolean;
};
export type CommandItem = (id: string, does: Does) => MenuAction;

export function useCommandItem(): CommandItem {
  const { t } = useApp();
  const keysOf = useKeys();
  return (id, { keyless, ...does }) => {
    const command = commandOf(id);
    if (!command) throw new Error(`no such command: ${id}`);
    const keys = keyless ? "" : keysOf(id);
    return {
      ...{ label: menuLabel(command, t), icon: iconOf(id) },
      ...(keys && { keys }),
      ...(command.danger && { danger: true }),
      ...does,
    };
  };
}
