/**
 * What the commands do where the keyboard is. Each page, view or row says which
 * commands it answers and how, while it is on screen. The closest to the focus
 * answers first: a row before its page, a page before the app.
 */
import { createContext, type RefObject, use, useEffect, useRef } from "react";
import type { PageTab } from "../../shared/layout.ts";
import { chordsOf } from "./keys.ts";
import { COMMANDS, type Command, keymap, type Shown } from "./registry.ts";

export interface CommandHandler extends Shown {
  run(): void;
  disabled?: boolean;
  /** Shown in the place of the command's own keys, where others do it. */
  keys?: string;
  /** From the menus and the palette alone: what its key would do with the focus nowhere is not what was meant. */
  keyless?: boolean;
}
export type CommandHandlers = Record<string, CommandHandler | undefined>;

/**
 * What holds the focus when a scope answers. As a function, it is told the
 * element: from a menu or the palette, that is no longer the one with the focus.
 */
type Inside = RefObject<HTMLElement | null> | ((focus: Element) => HTMLElement | null);

interface Scope {
  handlers: CommandHandlers;
  inside: Inside | undefined;
  tab: PageTab | null;
}
type Held = { readonly current: Scope };
const scopes: Held[] = [];

/** The page tab a component is drawn in; none for the app's own and for views. */
export const TabContext = createContext<PageTab | null>(null);

/** While mounted. With `inside`, only while the focus is in it. */
export function useCommands(handlers: CommandHandlers, inside?: Inside): void {
  const tab = use(TabContext);
  const scope = useRef<Scope>({ handlers, inside, tab });
  scope.current = { handlers, inside, tab };
  useEffect(() => {
    scopes.push(scope);
    return () => void scopes.splice(scopes.indexOf(scope), 1);
  }, []);
}

/** One command for each value, the current one ticked. */
export const choice = <T extends string | number>(
  name: string,
  values: readonly T[],
  current: T,
  choose: (value: T) => void,
): CommandHandlers =>
  Object.fromEntries(
    values.map((value) => [`${name}.${value}`, { checked: value === current, run: () => choose(value) }]),
  );

/** The scopes that answer now, the closest to `focus` first. */
function answering(focus: Element | null, shown: PageTab | undefined): Held[] {
  const around = (element: Element | null | undefined) => {
    let depth = 0;
    for (let at = element?.parentElement; at; at = at.parentElement) depth++;
    return depth;
  };
  const boxOf = ({ inside }: Scope) => (typeof inside === "function" ? focus && inside(focus) : inside?.current);
  const inside = scopes
    .map((held) => ({ held, box: boxOf(held.current) }))
    .filter(({ box }) => focus !== null && box?.contains(focus))
    .map(({ held, box }) => ({ held, depth: around(box) }))
    .toSorted((a, b) => b.depth - a.depth)
    .map(({ held }) => held);
  // The last mounted first: what a page opened over itself.
  const others = scopes.filter(({ current }) => !current.inside).toReversed();
  return [
    ...inside,
    ...others.filter(({ current }) => current.tab !== null && current.tab === shown),
    ...others.filter(({ current }) => current.tab === null),
  ];
}

/** The page in front, told by the workbench. */
let shownTab: () => PageTab | undefined = () => undefined;
export const followShownTab = (get: () => PageTab | undefined) => {
  shownTab = get;
};

export interface Answer {
  command: Command;
  handler: CommandHandler;
}

/** What every command would do for the element that has, or had, the focus. */
export function commandsAt(focus: Element | null): Map<string, CommandHandler> {
  const found = new Map<string, CommandHandler>();
  for (const { current } of answering(focus, shownTab())) {
    for (const [id, handler] of Object.entries(current.handlers)) {
      if (handler && !found.has(id)) found.set(id, handler);
    }
  }
  return found;
}

/** Those that apply now, in the order of the registry. */
export function available(focus: Element | null): Answer[] {
  const handlers = commandsAt(focus);
  return COMMANDS.flatMap((command) => {
    const handler = handlers.get(command.id);
    return handler && !handler.disabled ? [{ command, handler }] : [];
  });
}

export function runCommand(id: string, focus: Element | null = document.activeElement): void {
  const handler = commandsAt(focus).get(id);
  if (handler && !handler.disabled) handler.run();
}

export const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || (/^(?:INPUT|TEXTAREA|SELECT)$/.test(target.tagName) && !isTick(target)));
const isTick = (element: HTMLElement) =>
  element instanceof HTMLInputElement && ["checkbox", "radio", "button"].includes(element.type);

/** Without Ctrl or Cmd: they would be typed in a field. */
const isBare = (chord: string) => !/^(?:Mod|Ctrl|Meta)\+/.test(chord) && !/^(?:Shift\+)?F\d+$/.test(chord);

interface KeyOptions {
  mac: boolean;
  linux: boolean;
  /** The terminal has the focus and the key is Claude Code's. */
  passes: (e: KeyboardEvent) => boolean;
}

/** The one listener of the app's keys. Returns what removes it. */
export function listenToKeys({ mac, linux, passes }: KeyOptions): () => void {
  const map = keymap(mac, linux);
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || document.querySelector("dialog[open], .a-menu")) return;
    const target = e.target instanceof Element ? e.target : null;
    if (passes(e)) return;
    const typing = isTyping(target);
    for (const chord of chordsOf(e, mac)) {
      const named = map.get(chord)?.filter(({ fields }) => !(typing && fields)) ?? [];
      if (named.length === 0) continue;
      if (isBare(chord) && (typing || target?.closest("[data-keys=own]"))) return;
      const scope = answering(target, shownTab()).find(({ current }) =>
        named.some(({ id }) => current.handlers[id] !== undefined && !current.handlers[id]?.keyless),
      );
      const found = named.map(({ id }) => scope?.current.handlers[id]).filter((one) => one && !one.keyless);
      // Of two commands with this key, the one that can be done.
      const handler = found.find((one) => !one?.disabled) ?? found[0];
      if (!handler) continue;
      e.preventDefault();
      if (!handler.disabled) handler.run();
      return;
    }
  };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}
