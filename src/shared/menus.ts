/** The menus the page describes for the system's menu bar on macOS. */
export type NativeRole = "cut" | "copy" | "paste" | "selectAll";
export type NativeItem =
  | "line"
  | {
      id: string;
      label: string;
      enabled: boolean;
      checked?: boolean;
      /** As Electron writes it: "CommandOrControl+K". */
      accelerator?: string;
      /** Done by the system for what has the focus. */
      role?: NativeRole;
      items?: NativeItem[];
    };
export interface NativeMenu {
  id: string;
  label: string;
  items: NativeItem[];
}

export const EDITS = ["undo", "redo", "cut", "copy", "selectAll"] as const;
export type Edit = (typeof EDITS)[number];
export const isEdit = (value: unknown): value is Edit => EDITS.includes(value as Edit);
