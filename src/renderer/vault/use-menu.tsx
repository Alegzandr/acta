import { type ReactNode, useState } from "react";
import { flushSync } from "react-dom";
import { Menu, type MenuEntry, type MenuOpener } from "../design/index.ts";

type MenuAnchor = Parameters<MenuOpener>[0];
type Entry = Exclude<MenuEntry, "line">;
/** One line of a menu with what it does. */
export type MenuAction = "line" | (Omit<Entry, "id" | "heading"> & { run: () => void });

/** One menu at a time: the element to draw, and what opens it. */
export function useMenu(): [ReactNode, (anchor: MenuAnchor, label: string, actions: MenuAction[]) => void] {
  const [open, setOpen] = useState<{ anchor: MenuAnchor; label: string; actions: MenuAction[] } | null>(null);
  const menu = open && (
    <Menu
      label={open.label}
      anchor={open.anchor}
      items={open.actions.map((action, i): MenuEntry => {
        if (action === "line") return action;
        const { run: _, ...entry } = action;
        return { ...entry, id: String(i) };
      })}
      onPick={(id) => {
        const action = open.actions[Number(id)];
        // The menu gives the focus back as it goes; only then may the action take it.
        flushSync(() => setOpen(null));
        if (action && action !== "line") action.run();
      }}
      onClose={() => setOpen(null)}
    />
  );
  return [menu, (anchor, label, actions) => setOpen({ anchor, label, actions })];
}
