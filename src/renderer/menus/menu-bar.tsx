/**
 * The menu bar (docs/design/menus.md 4.10.4 to 4.10.7): drawn in the titlebar
 * on Windows and Linux, behind one button when the window is too narrow for
 * them, told to the system on macOS. A menu is made when it opens, for what had
 * the focus then, and acts there.
 */
import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { iconOf } from "../commands/icons.ts";
import { shownKeys } from "../commands/keys.ts";
import { commandOf, keysOf, type MenuId } from "../commands/registry.ts";
import { type CommandHandler, commandsAt, isTyping } from "../commands/use-commands.ts";
import { type AppContext, useApp } from "../context.ts";
import { Icon, Menu, type MenuEntry, StatusGlyph } from "../design/index.ts";
import { type RouteTitle, useRouteTitles } from "../workbench/route-titles.ts";
import { editingHandlers } from "./editing.ts";
import { accessKey, barMenus, menuItems, menuOfKey, nearest } from "./model.ts";
import { nativeItems } from "./native.ts";

interface Made {
  handlerOf(id: string): CommandHandler | undefined;
  items(menu: MenuId): MenuEntry[];
}

/** The menus as they are now for `target`. */
function makeMenus({ t, info, preferences, route }: AppContext, title: RouteTitle, target: Element | null): Made {
  const mac = info.platform === "darwin";
  const look = { mac, language: preferences.language };
  const handlers = commandsAt(target);
  for (const [id, handler] of Object.entries(editingHandlers(target, mac))) if (handler) handlers.set(id, handler);
  // The Page menu names the page: with the focus on a row, it still acts on the page.
  const ofPage = commandsAt(null);
  const handlerOf = (id: string) => (commandOf(id)?.home === "page" ? ofPage : handlers).get(nearest(id, handlers));
  const keys = (id: string) => {
    const command = commandOf(id);
    if (handlerOf(id)?.keyless) return "";
    const chord = handlerOf(id)?.keys ?? (command && keysOf(command, mac, info.platform === "linux")[0]);
    return chord ? shownKeys(chord, look) : "";
  };
  const { page = null } = route ?? {};
  const levelled = page === "topic" || page === "epic" || page === "project";
  const { status, icon } = title;
  const lead = status ? <StatusGlyph status={status} /> : icon && <Icon of={icon} />;
  const label = levelled ? t(`level.${page}`, { name: title.title }) : title.title;
  return { handlerOf, items: (menu) => menuItems(menu, { t, mac, handlerOf, keys, page, heading: { label, lead } }) };
}

const inBarOrMenu = (element: Element | null) => element?.closest("[data-menu], .a-menu") != null;
const focused = () => {
  const { activeElement: at } = document;
  return at instanceof HTMLElement && at !== document.body && !inBarOrMenu(at) ? at : null;
};
/** Where the menus hang from: their titles, or the one button they are behind. */
const titles = () =>
  [...document.querySelectorAll<HTMLElement>(".a-titlebar [data-menu]:not([aria-disabled])")].filter((title) =>
    title.checkVisibility(),
  );
const titleOf = (menu: string) => titles().find(({ dataset }) => dataset.menu === menu) ?? titles()[0];

interface Open {
  /** "all": the button they are behind. A letter with Alt opens one menu from it. */
  menu: MenuId | "all";
  anchor: HTMLElement;
  made: Made;
}

export interface MenuBar {
  bar: {
    menus: { id: string; label: string; disabled: boolean; letter: string }[];
    openMenu?: string;
    showLetters: boolean;
    onMenu(menu: string, anchor: HTMLElement): void;
    onMenuEnter(menu: string, anchor: HTMLElement): void;
    onMenuFold(): void;
    onMenuKeyDown(event: ReactKeyboardEvent): void;
  };
  layer: ReactNode;
}

export function useMenuBar(): MenuBar {
  const app = useApp();
  const { t, route, preferences } = app;
  const { language } = preferences;
  const title = useRouteTitles([route])(route);
  const [open, setOpen] = useState<Open | null>(null);
  /** The keyboard is in the bar, or opened the menu. */
  const [byKey, setByKey] = useState(false);
  /** What had the focus before the bar, which the commands act on. */
  const origin = useRef<HTMLElement | null>(null);
  /** The menu the pointer was pressed over: a press closes it, and its click must not open it again. */
  const pressedOver = useRef<string | null>(null);
  const menus = barMenus(t, route?.page ?? null).map((menu) => ({ ...menu, letter: accessKey(language, menu.id) }));
  const isOff = (menu: MenuId) => menus.some(({ id, disabled }) => id === menu && disabled);

  function show(menu: Open["menu"], anchor: HTMLElement | undefined): void {
    if (!anchor) return;
    if (!open && !inBarOrMenu(document.activeElement)) origin.current = focused();
    setOpen({ menu, anchor, made: open?.made ?? makeMenus(app, title, origin.current) });
  }
  function leave(): void {
    flushSync(() => setOpen(null));
    setByKey(false);
    if (origin.current?.isConnected) origin.current.focus({ preventScroll: true });
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }
  function enter(): void {
    const first = titles()[0];
    if (!first) return;
    origin.current = focused();
    setByKey(true);
    first.focus();
  }
  function pick(id: string): void {
    const handler = open?.made.handlerOf(id);
    leave();
    if (handler && !handler.disabled) handler.run();
  }
  /** Its neighbour among those that open, round the ends. */
  function beside(menu: string, by: 1 | -1): MenuId {
    const all = menus.filter(({ disabled }) => !disabled).map(({ id }) => id);
    const at = all.indexOf(menu as MenuId);
    return all[(Math.max(at, 0) + by + all.length) % all.length] ?? "file";
  }

  const now = useRef({ open, byKey, language, isOff, show, leave, enter });
  now.current = { open, byKey, language, isOff, show, leave, enter };
  useEffect(() => {
    /** Alt was pressed alone, and nothing since. */
    let alone = false;
    const blocked = () => document.querySelector("dialog[open]") !== null;
    const inTerminal = (e: KeyboardEvent) => e.target instanceof Element && e.target.closest(".t-view") !== null;
    const onDown = (e: KeyboardEvent) => {
      const plain = !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.getModifierState("AltGraph");
      if (e.key === "Alt") {
        if (!e.repeat) alone = plain;
        return;
      }
      alone = false;
      const { open, byKey, language, isOff, show, leave, enter } = now.current;
      if (blocked() || !plain || e.isComposing) return;
      if (e.key === "F10" && !e.altKey && !inTerminal(e)) {
        e.preventDefault();
        e.stopPropagation();
        if (open || byKey) leave();
        else if (!document.querySelector(".a-menu")) enter();
        return;
      }
      if (!e.altKey || inTerminal(e)) return;
      const menu = menuOfKey(language, e.key);
      const anchor = menu && !isOff(menu) && titleOf(menu);
      if (!anchor || (!open && document.querySelector(".a-menu"))) return;
      e.preventDefault();
      e.stopPropagation();
      setByKey(true);
      show(menu, anchor);
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key !== "Alt" || !alone) return;
      alone = false;
      const { open, byKey, leave, enter } = now.current;
      if (blocked()) return;
      // Windows would give the focus to the window's own menu.
      e.preventDefault();
      if (open || byKey) leave();
      else if (!document.querySelector(".a-menu")) enter();
    };
    const onPress = () => {
      alone = false;
      pressedOver.current = now.current.open?.menu ?? null;
    };
    const onBlur = () => {
      alone = false;
    };
    window.addEventListener("keydown", onDown, true);
    window.addEventListener("keyup", onUp, true);
    window.addEventListener("pointerdown", onPress, true);
    window.addEventListener("wheel", onBlur, { capture: true, passive: true });
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", onUp, true);
      window.removeEventListener("pointerdown", onPress, true);
      window.removeEventListener("wheel", onBlur, true);
      window.removeEventListener("blur", onBlur);
    };
  }, []);
  // The focus left the bar for something else than a menu.
  const inBar = byKey && !open;
  useEffect(() => {
    if (!inBar) return;
    const onFocus = (e: FocusEvent) => {
      if (!inBarOrMenu(e.target as Element)) setByKey(false);
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, [inBar]);

  function onMenuKeyDown(e: ReactKeyboardEvent): void {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const all = titles();
    const at = all.indexOf(e.currentTarget as HTMLElement);
    const go = (i: number) => all[(i + all.length) % all.length]?.focus();
    const menu = (e.currentTarget as HTMLElement).dataset.menu as Open["menu"];
    const lettered = menuOfKey(language, e.key);
    if (e.key === "ArrowRight") go(at + 1);
    else if (e.key === "ArrowLeft") go(at - 1);
    else if (e.key === "Escape") leave();
    else if (["ArrowDown", "Enter", " "].includes(e.key)) show(menu, e.currentTarget as HTMLElement);
    else if (lettered && !isOff(lettered)) show(lettered, titleOf(lettered));
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  const items = (of: Open): MenuEntry[] =>
    of.menu !== "all"
      ? of.made.items(of.menu)
      : menus.map(({ id, label, disabled }) => ({
          id,
          label,
          icon: iconOf(`menu.${id}`),
          disabled,
          submenu: disabled ? [] : of.made.items(id),
        }));
  const layer = open && (
    <div onKeyDownCapture={() => setByKey(true)}>
      <Menu
        // Another menu, opened from the same place.
        key={open.menu}
        label={menus.find(({ id }) => id === open.menu)?.label ?? t("menu.button")}
        items={items(open)}
        anchor={open.anchor}
        compact
        onPick={pick}
        onClose={() => {
          // The focus goes back to a title, and the keyboard is in the bar, or to where it was.
          flushSync(() => setOpen(null));
          const back = document.activeElement?.closest("[data-menu]") != null;
          setByKey(back);
          if (back) open.anchor.focus();
        }}
        onSide={open.menu === "all" ? undefined : (by) => show(beside(open.menu, by), titleOf(beside(open.menu, by)))}
      />
    </div>
  );
  return {
    bar: {
      menus,
      openMenu: open?.menu,
      showLetters: byKey,
      onMenu(menu, anchor) {
        const again = pressedOver.current === menu;
        pressedOver.current = null;
        if (again) return;
        setByKey(false);
        show(menu as Open["menu"], anchor);
      },
      onMenuEnter(menu, anchor) {
        if (!open || open.menu === menu || anchor.ariaDisabled) return;
        setByKey(false);
        show(menu as MenuId, anchor);
      },
      onMenuFold() {
        if (open || byKey) leave();
      },
      onMenuKeyDown,
    },
    layer,
  };
}

const TELL_MS = 150;

/** Tells the system's menu bar what applies, a moment after what may have changed it. */
export function useNativeMenus(): void {
  const app = useApp();
  const title = useRouteTitles([app.route])(app.route);
  const latest = useRef({ app, title });
  latest.current = { app, title };
  const mac = app.info.platform === "darwin";
  const tell = useRef<() => void>(() => {});
  useEffect(() => {
    if (!mac) return;
    let last = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    let made: Made | null = null;
    let target: HTMLElement | null = null;
    const now = () => {
      const { app, title } = latest.current;
      target = focused();
      const current = makeMenus(app, title, target);
      made = current;
      const menus = barMenus(app.t, app.route?.page ?? null, true).map(({ id, label }) => ({
        ...{ id, label, items: nativeItems(current.items(id)) },
      }));
      const text = JSON.stringify(menus);
      if (text === last) return;
      last = text;
      void window.acta.setMenus(menus);
    };
    tell.current = () => {
      clearTimeout(timer);
      timer = setTimeout(now, TELL_MS);
    };
    tell.current();
    const events = ["focusin", "focusout", "keyup", "pointerup"] as const;
    for (const name of events) document.addEventListener(name, tell.current);
    const stop = window.acta.onMenu((id) => {
      // The system has changed the check mark by itself: it is told again.
      last = "";
      tell.current();
      // Over the page, only what is typed there is changed, as with the keys.
      const inField = id.startsWith("edit.") || ((id === "undo" || id === "redo") && isTyping(focused()));
      if (document.querySelector("dialog[open], .a-menu") && !inField) return;
      // Read again: the item was drawn a moment ago.
      const { app, title } = latest.current;
      const current = makeMenus(app, title, focused()).handlerOf(id) ?? made?.handlerOf(id);
      if (current && !current.disabled) current.run();
    });
    return () => {
      clearTimeout(timer);
      stop();
      for (const name of events) document.removeEventListener(name, tell.current);
      tell.current = () => {};
    };
  }, [mac]);
  // Whatever drew the shell again may have changed an item.
  useEffect(() => tell.current());
}
