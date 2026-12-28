import type { LucideIcon } from "lucide-react";
import { Check, ChevronRight, TriangleAlert } from "lucide-react";
import type { KeyboardEvent, PointerEvent, ReactNode } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { heading } from "../aim";
import { Button, Icon, Kbd, tip } from "./controls";

export type MenuEntry =
  | "line"
  | {
      id: string;
      label: string;
      /** One short line under the label, when the label is not enough. */
      detail?: string;
      icon?: LucideIcon;
      lead?: ReactNode;
      checked?: boolean;
      keys?: string;
      disabled?: boolean;
      /** Why it is disabled, when the page does not show it: said on hover. */
      why?: string;
      danger?: boolean;
      /** Names what the menu is about: not a choice. */
      heading?: boolean;
      /** Opens to the side instead of acting. */
      submenu?: MenuEntry[];
    };

type MenuProps = {
  label: string;
  items: MenuEntry[];
  /** The element it hangs from, or the pointer for a context menu. */
  anchor: HTMLElement | { x: number; y: number };
  /** A long list one runs down, such as a menu of the menu bar. */
  compact?: boolean;
  onPick: (id: string) => void;
  onClose: () => void;
  /** Left and right leave a menu of the menu bar for its neighbour. */
  onSide?: (step: -1 | 1) => void;
  /** A submenu that the pointer opened on its way: it leaves the keyboard where it is. */
  isQuiet?: boolean;
};

const EDGE = 8;
/** On its way to a submenu, the pointer opens the line it stays on this long. */
const REST_MS = 150;

/** The last thing the person did was on the keyboard: a menu that opens then has its first line lit. */
let byKey = true;
if (typeof window !== "undefined") {
  const onPointer = ({ type, movementX, movementY }: globalThis.PointerEvent) => {
    // The browser says that a pointer at rest moves, when what is under it changes.
    if (type === "pointerdown" || movementX || movementY) byKey = false;
  };
  window.addEventListener("keydown", () => (byKey = true), true);
  window.addEventListener("pointerdown", onPointer, true);
  window.addEventListener("pointermove", onPointer, { capture: true, passive: true });
}

/** Closes on Esc, Tab, a press outside or a pick, and gives the focus back. */
export function Menu({ label, items, anchor, compact, onPick, onClose, onSide, isQuiet }: MenuProps) {
  const box = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });
  /** `quiet`: opened by the pointer, the keyboard stays on the line. */
  const [open, setOpen] = useState<{ id: string; anchor: HTMLElement; quiet: boolean } | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  /** Where the pointer was last on a line that opens a submenu. */
  const left = useRef({ id: "", x: 0, y: 0 });
  const rest = useRef(0);
  const quiet = useRef(isQuiet);
  useEffect(() => () => window.clearTimeout(rest.current), []);

  useLayoutEffect(() => {
    if (!box.current) return;
    const size = box.current.getBoundingClientRect();
    const from =
      anchor instanceof HTMLElement
        ? anchor.getBoundingClientRect()
        : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
    const beside = anchor instanceof HTMLElement && anchor.closest(".a-menu") !== null;
    let left = beside ? from.right + 2 : from.left;
    if (left + size.width > window.innerWidth - EDGE) left = (beside ? from.left - 2 : from.right) - size.width;
    let top = beside ? from.top - 5 : from.bottom + (anchor instanceof HTMLElement ? 4 : 0);
    if (top + size.height > window.innerHeight - EDGE) {
      top = beside ? window.innerHeight - EDGE - size.height : from.top - 4 - size.height;
    }
    setPlace({ left: Math.max(EDGE, left), top: Math.max(EDGE, top) });
  }, [anchor]);

  useEffect(() => {
    const before = document.activeElement;
    const first = box.current?.querySelector<HTMLElement>("[role^=menuitem]:not([aria-disabled=true])");
    if (byKey && !quiet.current) (first ?? box.current?.querySelector<HTMLElement>("[role^=menuitem]"))?.focus();
    else if (!quiet.current) box.current?.focus();
    return () => {
      // Another line of the menu it hangs from may have the keyboard already.
      const { activeElement } = document;
      if (before instanceof HTMLElement && (!activeElement || activeElement === document.body)) before.focus();
    };
  }, []);

  useEffect(() => {
    function outside(e: globalThis.PointerEvent) {
      if (!(e.target instanceof Element) || !e.target.closest(".a-menu, .a-menu-under")) onClose();
    }
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [onClose]);

  /** Whether the pointer is to be left alone here: it crosses this line on its way to the submenu that is open. */
  function crossing(e: PointerEvent, id: string): boolean {
    const to = { x: e.clientX, y: e.clientY };
    if (!open || open.id === id) {
      left.current = { id, ...to };
      return false;
    }
    const beside = open.id === left.current.id && document.querySelector(".a-menu[data-nested]");
    return Boolean(beside && heading(left.current, to, beside.getBoundingClientRect()));
  }
  /** No line is lit: the menu itself keeps the keyboard. */
  const unlight = () => box.current?.focus({ preventScroll: true });
  /** On a line: it takes the keyboard, and what it opens replaces what another one did. */
  function onPointer(e: PointerEvent<HTMLElement>, item: Exclude<MenuEntry, "line">): void {
    const line = e.currentTarget;
    const take = () => {
      if (item.disabled) unlight();
      else line.focus({ preventScroll: true });
      setOpen((now) => {
        if (!item.submenu || item.disabled) return null;
        return now?.id === item.id && now.quiet ? now : { id: item.id, anchor: line, quiet: true };
      });
    };
    const crosses = crossing(e, item.id);
    const waits = rest.current !== 0;
    if (e.type === "pointermove" && !waits) return;
    window.clearTimeout(rest.current);
    rest.current = 0;
    if (!crosses) {
      take();
      return;
    }
    rest.current = window.setTimeout(() => {
      rest.current = 0;
      if (line.matches(":hover")) take();
    }, REST_MS);
  }

  function rows(): HTMLElement[] {
    return [...(box.current?.querySelectorAll<HTMLElement>(":scope > [role^=menuitem]") ?? [])];
  }

  function onKeyDown(e: KeyboardEvent) {
    e.stopPropagation();
    // The disabled ones too: a menu can be read whole.
    const all = rows();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      setOpen(null);
      all[(i + all.length) % all.length]?.focus();
    };
    switch (e.key) {
      case "ArrowDown":
        go(at + 1);
        break;
      case "ArrowUp":
        go(at < 0 ? all.length - 1 : at - 1);
        break;
      case "Home":
        go(0);
        break;
      case "End":
        go(all.length - 1);
        break;
      case "Escape":
        // One level at a time.
        if (open) setOpen(null);
        else onClose();
        break;
      case "Tab":
        onClose();
        break;
      case "ArrowRight":
        if (all[at]?.matches("[aria-haspopup]:not([aria-disabled=true])")) all[at].click();
        else onSide?.(1);
        break;
      case "ArrowLeft":
        if (box.current?.dataset.nested) onClose();
        else onSide?.(-1);
        break;
      default: {
        if (e.key.length !== 1 || e.key === " " || e.ctrlKey || e.metaKey) return;
        // Letters typed within a second look for a label that starts so.
        const now = e.timeStamp;
        typed.current = {
          text: (now - typed.current.at < 1000 ? typed.current.text : "") + e.key.toLowerCase(),
          at: now,
        };
        const { text } = typed.current;
        // A digit written on a line picks it: "S, then 1 to 6".
        const numbered = /^\d+$/.test(text) && items.find((item) => item !== "line" && item.keys === e.key);
        if (numbered && numbered !== "line" && !numbered.disabled) {
          onPick(numbered.id);
          break;
        }
        const from = text.length > 1 ? Math.max(at, 0) : at + 1;
        const order = [...all.slice(from), ...all.slice(0, from)];
        const found = order.find((row) => row.textContent?.toLowerCase().startsWith(text));
        if (found) go(all.indexOf(found));
      }
    }
    e.preventDefault();
  }

  const nested = anchor instanceof HTMLElement && anchor.closest(".a-menu") !== null;
  /** One icon, and every label leaves room for one: they start on the same line. */
  const leads = items.some((item) => item !== "line" && !item.heading && (item.icon || item.lead));
  const submenu = open && items.find((item) => item !== "line" && item.id === open.id);

  return (
    <>
      {!(anchor instanceof HTMLElement) && (
        // A press here closes the menu and does nothing else, as with the system's. The focus is the menu's to give back.
        // biome-ignore lint/a11y/noStaticElementInteractions: Esc closes the menu for the keyboard
        <div
          className="a-menu-under"
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }}
        />
      )}
      <div
        ref={box}
        className="a-menu a-overlay"
        role="menu"
        aria-label={label}
        data-nested={nested || undefined}
        data-compact={compact || undefined}
        style={place}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        // On a separator, a heading or outside, no line is lit but the one whose submenu is open.
        onPointerOver={(e) => {
          if (!open && !(e.target as Element).closest("[role^=menuitem]")) unlight();
        }}
        onPointerLeave={() => !open && unlight()}
      >
        {items.map((item, i) =>
          item === "line" ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: separators have nothing else to be told apart by
            <div key={`line-${i}`} className="a-menu-line" />
          ) : item.heading ? (
            <div key={item.id} className="a-menu-heading">
              {item.lead}
              {item.icon && <Icon of={item.icon} />}
              <span className="a-truncate">{item.label}</span>
            </div>
          ) : (
            <button
              key={item.id}
              type="button"
              {...(item.checked === undefined
                ? { role: "menuitem" }
                : { role: "menuitemcheckbox", "aria-checked": item.checked })}
              aria-disabled={item.disabled || undefined}
              aria-description={item.disabled ? item.why : undefined}
              {...(item.disabled && item.why ? tip(item.why) : {})}
              aria-haspopup={item.submenu ? "menu" : undefined}
              aria-expanded={item.submenu ? open?.id === item.id : undefined}
              tabIndex={-1}
              className="a-menu-item"
              data-tone={item.danger ? "danger" : undefined}
              onPointerEnter={(e) => onPointer(e, item)}
              onPointerMove={(e) => onPointer(e, item)}
              onClick={(e) => {
                if (item.disabled) return;
                if (item.submenu) setOpen({ id: item.id, anchor: e.currentTarget, quiet: e.detail > 0 });
                else onPick(item.id);
              }}
            >
              {leads && (
                <span className="a-menu-lead" data-empty={!item.lead && !item.icon ? "" : undefined}>
                  {item.lead ?? (item.icon && <Icon of={item.icon} />)}
                </span>
              )}
              <span className="a-menu-label">
                <span className="a-truncate">{item.label}</span>
                {item.detail && <span className="a-menu-detail a-truncate">{item.detail}</span>}
              </span>
              {item.keys && <span className="a-menu-keys">{item.keys}</span>}
              {item.submenu && <Icon of={ChevronRight} />}
              {item.checked && <Icon of={Check} />}
            </button>
          ),
        )}
      </div>
      {open && submenu && submenu !== "line" && submenu.submenu && (
        <Menu
          key={`${open.id} ${open.quiet}`}
          isQuiet={open.quiet}
          label={submenu.label}
          items={submenu.submenu}
          anchor={open.anchor}
          compact={compact}
          onPick={onPick}
          onClose={() => setOpen(null)}
          onSide={onSide}
        />
      )}
    </>
  );
}

type DialogProps = {
  size?: "default" | "wide" | "full" | "palette";
  label: string;
  /** A press outside closes: for what holds nothing to lose. */
  light?: boolean;
  onClose: () => void;
  children: ReactNode;
};

/** The dialogs that are open, the one on top last. */
const dialogs: HTMLDialogElement[] = [];

/** Mount it to open it: `data-autofocus` marks where the focus starts, in each of its steps. The focus goes back where it was on unmount. */
export function Dialog({ size = "default", label, light, onClose, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const ask = useRef(onClose);
  ask.current = onClose;
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const before = document.activeElement;
    const show = () => {
      dialog.showModal();
      // Without a mark, the browser takes the first control.
      dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    };
    show();
    dialogs.push(dialog);
    // Chromium closes a dialog by itself when a page refuses Esc again without another gesture between:
    // it never gets the key. Heard on the document, as a button disabled meanwhile leaves the focus to the page.
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || dialogs.at(-1) !== dialog) return;
      e.preventDefault();
      ask.current();
    };
    // Closed all the same, by an Esc that a field kept to itself.
    const again = () => {
      if (!dialog.open) show();
    };
    document.addEventListener("keydown", onKey);
    dialog.addEventListener("close", again);
    return () => {
      document.removeEventListener("keydown", onKey);
      dialog.removeEventListener("close", again);
      dialogs.splice(dialogs.indexOf(dialog), 1);
      dialog.close();
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Esc closes, heard on the document
    <dialog
      ref={ref}
      className="a-dialog a-overlay"
      data-size={size}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (light && e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </dialog>
  );
}

type DialogFormProps = {
  title: string;
  text?: ReactNode;
  children?: ReactNode;
  /** At the left of the buttons: another way to do the same thing. */
  aside?: ReactNode;
  actions: ReactNode;
  onSubmit?: () => void;
};

/**
 * What a dialog holds. The title and the buttons stay, the rest scrolls.
 * Enter in a field presses the one button of type submit.
 */
export function DialogForm({ title, text, children, aside, actions, onSubmit }: DialogFormProps) {
  const ref = useRef<HTMLFormElement>(null);
  // A later step of an open dialog: the control that led here is gone, and the focus with it.
  useEffect(() => {
    const form = ref.current;
    const dialog = form?.closest("dialog");
    if (!dialog?.open || dialog.contains(document.activeElement)) return;
    const marked = form?.querySelector<HTMLElement>("[data-autofocus]");
    (marked ?? form?.querySelector<HTMLElement>("input:enabled, button:enabled"))?.focus();
  }, []);
  return (
    <form
      ref={ref}
      className="a-dialog-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit?.();
      }}
    >
      <h2 className="a-dialog-title">{title}</h2>
      <div className="a-dialog-body">
        {text && <p className="a-dialog-text">{text}</p>}
        {children}
      </div>
      <div className="a-dialog-actions">
        {aside && <span className="a-dialog-aside">{aside}</span>}
        {actions}
      </div>
    </form>
  );
}

type ConfirmProps = {
  title: string;
  text: string;
  confirmLabel: string;
  cancelLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
};

export function Confirm(props: ConfirmProps) {
  return (
    <Dialog label={props.title} onClose={props.onClose}>
      <DialogForm
        title={props.title}
        text={props.text}
        onSubmit={props.onConfirm}
        actions={
          <>
            <Button onClick={props.onClose} data-autofocus>
              {props.cancelLabel}
            </Button>
            <Button type="submit" variant={props.danger ? "danger" : "primary"}>
              {props.confirmLabel}
            </Button>
          </>
        }
      />
    </Dialog>
  );
}

export type PaletteRow = {
  id: string;
  icon?: LucideIcon;
  lead?: ReactNode;
  title: string;
  /** Character ranges of the title that match the query. */
  matches?: [number, number][];
  path?: string;
  keys?: string;
};
export type PaletteGroup = { label: string; rows: PaletteRow[] };

type PaletteProps = {
  label: string;
  placeholder: string;
  query: string;
  scope?: string;
  groups: PaletteGroup[];
  /** One line shown when nothing matches or the search failed. */
  message?: string;
  hints: { keys: string; label: string }[];
  onQuery: (query: string) => void;
  onClearScope?: () => void;
  /** Tab: narrows the list to the kind of the current row. */
  onNarrow?: (id: string) => void;
  /** The end of the list is near: there may be more to draw. */
  onEnd?: () => void;
  /** Enter with no row to pick. */
  onNothing?: () => void;
  onPick: (id: string, event: { newTab: boolean }) => void;
  onClose: () => void;
};

export function Palette(props: PaletteProps) {
  const rows = props.groups.flatMap((g) => g.rows);
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const at = Math.max(
    0,
    rows.findIndex((r) => r.id === picked),
  );
  const current = rows[at];
  const list = useRef<HTMLDivElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the current row changes
  useEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [current?.id]);

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setPicked(rows[(at + step + rows.length) % rows.length]?.id);
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      // What opens next must not take this same key.
      e.preventDefault();
      if (current) props.onPick(current.id, { newTab: e.ctrlKey || e.metaKey });
      else props.onNothing?.();
    } else if (e.key === "Tab" && !e.shiftKey && props.onNarrow) {
      e.preventDefault();
      if (current) props.onNarrow(current.id);
    } else if (e.key === "Backspace" && props.query === "") {
      props.onClearScope?.();
    }
  }

  return (
    <Dialog size="palette" label={props.label} light onClose={props.onClose}>
      <div className="a-palette-input">
        {props.scope && <span className="a-palette-scope">{props.scope}</span>}
        <input
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls="a-palette-list"
          aria-activedescendant={current && `a-palette-${current.id}`}
          placeholder={props.placeholder}
          spellCheck={false}
          value={props.query}
          onChange={(e) => {
            setPicked(undefined);
            props.onQuery(e.target.value);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <div
        className="a-palette-list"
        id="a-palette-list"
        role="listbox"
        aria-label={props.label}
        ref={list}
        onScroll={({ currentTarget: { scrollHeight, scrollTop, clientHeight } }) => {
          if (scrollHeight - scrollTop < 2 * clientHeight) props.onEnd?.();
        }}
      >
        {props.message && <div className="a-palette-group">{props.message}</div>}
        {props.groups.map((group) => (
          // biome-ignore lint/a11y/useSemanticElements: a group of options is not a fieldset
          <div key={group.label} role="group" aria-label={group.label}>
            <div className="a-palette-group">{group.label}</div>
            {group.rows.map((row) => (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the keys are the input's, options are never focused
              <div
                key={row.id}
                id={`a-palette-${row.id}`}
                role="option"
                tabIndex={-1}
                aria-selected={row.id === current?.id}
                className="a-palette-row"
                onClick={(e) => props.onPick(row.id, { newTab: e.ctrlKey || e.metaKey })}
              >
                <span className="a-palette-lead">{row.lead ?? (row.icon && <Icon of={row.icon} />)}</span>
                <span className="a-palette-title a-truncate">
                  <Marked text={row.title} ranges={row.matches ?? []} />
                </span>
                <span className="a-palette-path a-truncate">{row.path}</span>
                {row.keys && <Kbd keys={row.keys} />}
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="a-palette-foot">
        {props.hints.map((hint) => (
          <span key={hint.label}>
            <Kbd keys={hint.keys} />
            {hint.label}
          </span>
        ))}
      </div>
    </Dialog>
  );
}

function Marked({ text, ranges }: { text: string; ranges: [number, number][] }) {
  const parts: ReactNode[] = [];
  let from = 0;
  for (const [start, end] of ranges) {
    parts.push(text.slice(from, start), <mark key={start}>{text.slice(start, end)}</mark>);
    from = end;
  }
  return [...parts, text.slice(from)];
}

export type Toast = { id: string; text: string; action?: string; danger?: boolean };

export function Toasts({ toasts, onAction }: { toasts: Toast[]; onAction: (id: string) => void }) {
  return (
    <div className="a-toasts" role="status">
      {toasts.map((toast) => (
        <div key={toast.id} className="a-toast a-overlay" data-tone={toast.danger ? "danger" : undefined}>
          {toast.danger && <Icon of={TriangleAlert} />}
          <span>{toast.text}</span>
          {toast.action && (
            <Button variant="ghost" onClick={() => onAction(toast.id)}>
              {toast.action}
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}
