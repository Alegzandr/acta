import { type ReactNode, useState } from "react";
import { flushSync } from "react-dom";
import { Menu, type MenuEntry, type MenuOpener } from "../design/index.ts";

type MenuAnchor = Parameters<MenuOpener>[0];
type Entry = Omit<Exclude<MenuEntry, "line">, "id" | "heading" | "submenu">;
/** One line of a menu with what it does, or what it opens beside it. */
export type MenuAction = "line" | (Entry & ({ run: () => void; submenu?: never } | { submenu: MenuAction[] }));

/** An item is known by its place: "3", then "3.1" beside it. */
export const entriesOf = (actions: MenuAction[], under = ""): MenuEntry[] =>
  actions.map((action, i): MenuEntry => {
    if (action === "line") return action;
    const id = `${under}${i}`;
    if (action.submenu) return { ...action, id, submenu: entriesOf(action.submenu, `${id}.`) };
    const { run: _, ...entry } = action;
    return { ...entry, id };
  });
export function runAt(actions: MenuAction[], id: string): void {
  const [at, ...rest] = id.split(".");
  const action = actions[Number(at)];
  if (!action || action === "line") return;
  if (action.submenu) runAt(action.submenu, rest.join("."));
  else action.run();
}

/** One menu at a time: the element to draw, and what opens it. */
export function useMenu(): [ReactNode, (anchor: MenuAnchor, label: string, actions: MenuAction[]) => void] {
  const [open, setOpen] = useState<{ anchor: MenuAnchor; label: string; actions: MenuAction[] } | null>(null);
  const menu = open && (
    <Menu
      label={open.label}
      anchor={open.anchor}
      items={entriesOf(open.actions)}
      onPick={(id) => {
        // The menu gives the focus back as it goes; only then may the action take it.
        flushSync(() => setOpen(null));
        runAt(open.actions, id);
      }}
      onClose={() => setOpen(null)}
    />
  );
  return [menu, (anchor, label, actions) => setOpen({ anchor, label, actions })];
}
