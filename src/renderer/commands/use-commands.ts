/**
 * What the page in view can do, by the ids of the commands. The keys are read
 * here until the registry of commands takes them over, with the menus and the
 * palette: a focused row of a list answers before its page.
 */
import { type RefObject, useEffect, useRef } from "react";

export interface CommandHandler {
  run(): void;
  disabled?: boolean;
  checked?: boolean;
}
export type CommandHandlers = Record<string, CommandHandler | undefined>;

const mac = navigator.platform.startsWith("Mac");

/** Without a modifier but Alt, never in a field. */
const KEYS: Record<string, string[]> = {
  F2: ["record.rename", "transcript.rename"],
  e: ["record.rename", "question.edit", "note.edit", "transcript.rename", "kb.edit"],
  h: ["kb.history"],
  v: ["kb.verify"],
  s: ["record.status"],
  d: ["record.due", "question.date", "transcript.date"],
  r: ["record.report"],
  p: ["transcript.person"],
  c: ["transcript.copy_command"],
  m: ["record.move", "question.move", "kb.move"],
  a: ["question.answer"],
  f: ["note.file"],
  t: ["note.make_topic"],
  Delete: ["record.delete", "question.delete", "note.delete", "transcript.delete", "kb.delete"],
  "Mod+Shift+o": ["kb.go_heading"],
  "Alt+ArrowUp": ["record.reorder_up"],
  "Alt+ArrowDown": ["record.reorder_down"],
  "Mod+t": ["topic.new"],
};

interface Scope {
  handlers: CommandHandlers;
  inside: RefObject<HTMLElement | null> | undefined;
}
const scopes: { current: Scope }[] = [];

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

function onKey(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.isComposing || document.querySelector("dialog[open]")) return;
  const mod = mac ? e.metaKey : e.ctrlKey;
  if ((e.shiftKey && !mod) || (e.ctrlKey && mac) || (e.metaKey && !mac)) return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const ids = KEYS[`${mod ? "Mod+" : ""}${e.shiftKey ? "Shift+" : ""}${e.altKey ? "Alt+" : ""}${key}`];
  if (!ids || (!mod && typing(e.target)) || (e.target as HTMLElement).closest?.("[data-keys=own]")) return;
  const inside = scopes.filter(({ current }) => current.inside?.current?.contains(e.target as Node));
  const page = scopes.filter(({ current }) => !current.inside);
  for (const { current } of [...inside.toReversed(), ...page.toReversed()]) {
    const handler = ids.map((id) => current.handlers[id]).find(Boolean);
    if (!handler) continue;
    e.preventDefault();
    if (!handler.disabled) handler.run();
    return;
  }
}

/** While mounted. With `ref`, only while the focus is inside it, and before the page's own. */
export function useCommands(handlers: CommandHandlers, ref?: RefObject<HTMLElement | null>): void {
  const scope = useRef<Scope>({ handlers, inside: ref });
  scope.current = { handlers, inside: ref };
  useEffect(() => {
    if (scopes.length === 0) window.addEventListener("keydown", onKey);
    scopes.push(scope);
    return () => {
      scopes.splice(scopes.indexOf(scope), 1);
      if (scopes.length === 0) window.removeEventListener("keydown", onKey);
    };
  }, []);
}
