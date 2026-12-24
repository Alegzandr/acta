/** The same menus for macOS, whose menu bar is the system's. */
import type { NativeItem, NativeRole } from "../../shared/menus.ts";
import { commandOf, keysOf } from "../commands/registry.ts";
import type { MenuEntry } from "../design/index.ts";

const ROLES: Partial<Record<string, NativeRole>> = {
  "edit.cut": "cut",
  "edit.copy": "copy",
  "edit.paste": "paste",
  "edit.select_all": "selectAll",
};
const NAMES: Record<string, string> = { Mod: "CommandOrControl", Ctrl: "Control" };

/**
 * Only what no field would type and no row keeps for itself: the system runs an
 * item's keys from anywhere.
 */
function acceleratorOf(id: string): string | undefined {
  const command = commandOf(id);
  const chord = command && keysOf(command, true)[0];
  if (!chord || !/^(?:(?:Mod|Ctrl)\+|(?:Shift\+)?F(?:6|1\d)$)/.test(chord)) return undefined;
  return chord
    .split("+")
    .map((key) => NAMES[key] ?? key.replace(/^Arrow/, ""))
    .join("+");
}

export function nativeItems(entries: MenuEntry[]): NativeItem[] {
  return entries.map((entry): NativeItem => {
    if (entry === "line") return entry;
    const { id, label, disabled, heading, checked, submenu } = entry;
    const accelerator = submenu ? undefined : acceleratorOf(id);
    const role = ROLES[id];
    return {
      ...{ id, label, enabled: !disabled && !heading },
      ...(checked !== undefined && { checked }),
      ...(accelerator && { accelerator }),
      ...(role && { role, enabled: true }),
      ...(submenu && { items: nativeItems(submenu) }),
    };
  });
}
