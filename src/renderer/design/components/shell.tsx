import type { LucideIcon } from "lucide-react";
import { ChevronDown, ChevronRight, Ellipsis, Menu, PenLine, Plus, Search, X } from "lucide-react";
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from "react";
import { createContext, use, useLayoutEffect, useRef, useState } from "react";
import { useStrings } from "../strings";
import { Icon, IconButton, Kbd, tip } from "./controls";
import { isClosed, type Status, StatusGlyph, UnreadDot } from "./marks";

type ShellProps = {
  /** The app's mark, at the top of the sidebar. Without one, its name alone. */
  mark?: string;
  titlebar: ReactNode;
  sidebar?: ReactNode;
  children: ReactNode;
  status: ReactNode;
};

/** `children` is the desk: sheets and the gutters between them. */
export function Shell({ mark, titlebar, sidebar, children, status }: ShellProps) {
  return (
    <div className="a-shell">
      {sidebar && (
        <div className="a-shell-side">
          <div className="a-brand">
            {mark && <img className="a-titlebar-mark" src={mark} alt="" />}
            <span className="a-truncate">Acta</span>
          </div>
          <div className="a-shell-side-body">{sidebar}</div>
        </div>
      )}
      {titlebar}
      <div className="a-body">
        <div className="a-desk">{children}</div>
      </div>
      {status}
    </div>
  );
}

type TitlebarProps = {
  /** The app's mark while the sidebar, which carries it, is hidden. */
  mark?: string;
  /** Top-level menus, absent on macOS where the system draws them. */
  menus?: { id: string; label: string; disabled?: boolean; letter?: string }[];
  openMenu?: string;
  /** From the keyboard: the letters are underlined. */
  showLetters?: boolean;
  onMenu?: (id: string, anchor: HTMLElement) => void;
  /** The pointer comes over a title: with a menu open, this one takes its place. */
  onMenuEnter?: (id: string, anchor: HTMLElement) => void;
  /** The titles went behind their button, or came back: what a menu hung from is gone. */
  onMenuFold?: () => void;
  onMenuKeyDown?: (event: KeyboardEvent) => void;
  /** The sidebar's button, beside what it shows and hides. */
  aside?: ReactNode;
  /** Back and forward, before the field: where one goes. */
  navigation: ReactNode;
  toggles: ReactNode;
  searchKeys: string;
  onSearch: () => void;
};

export function Titlebar(props: TitlebarProps) {
  const t = useStrings();
  const bar = useRef<HTMLElement>(null);
  const onFold = useRef(props.onMenuFold);
  onFold.current = props.onMenuFold;
  const words = props.menus?.map(({ label }) => label).join(" ");
  useLayoutEffect(() => {
    const header = bar.current;
    if (!header || words === undefined) return;
    // By the attribute, which draws nothing again: the titles, or their button when they do not all fit.
    const settle = () => {
      header.removeAttribute("data-folded");
      // Its padding holds the window's own buttons: `scrollWidth` would let the bar run under them.
      const edge = header.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(header).paddingRight);
      const folded = (header.lastElementChild?.getBoundingClientRect().right ?? 0) > edge + 0.5;
      header.toggleAttribute("data-folded", folded);
      return folded;
    };
    let was = settle();
    const again = () => {
      const folded = settle();
      if (folded === was) return;
      was = folded;
      onFold.current?.();
    };
    const sizes = new ResizeObserver(again);
    sizes.observe(header);
    // The words are wider or narrower in the font of the app.
    document.fonts.addEventListener("loadingdone", again);
    return () => {
      sizes.disconnect();
      document.fonts.removeEventListener("loadingdone", again);
    };
  }, [words]);
  return (
    <header ref={bar} className="a-titlebar">
      <div className="a-titlebar-side">
        {props.mark && <img className="a-titlebar-mark" src={props.mark} alt="" />}
        {props.aside}
        {props.menus && (
          <>
            <div className="a-menubar" role="menubar">
              {props.menus.map((menu) => (
                <button
                  key={menu.id}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  aria-haspopup="menu"
                  aria-expanded={props.openMenu === menu.id}
                  aria-disabled={menu.disabled || undefined}
                  data-menu={menu.id}
                  // The focus stays where it was: the menu acts there.
                  onMouseDown={(e) => e.preventDefault()}
                  onKeyDown={props.onMenuKeyDown}
                  onPointerEnter={(e) => props.onMenuEnter?.(menu.id, e.currentTarget)}
                  onClick={(e) => !menu.disabled && props.onMenu?.(menu.id, e.currentTarget)}
                >
                  {props.showLetters ? <Lettered text={menu.label} letter={menu.letter} /> : menu.label}
                </button>
              ))}
            </div>
            <div className="a-menubar-folded">
              <IconButton
                icon={Menu}
                compact
                label={t("menu.button")}
                aria-haspopup="menu"
                aria-expanded={props.openMenu !== undefined}
                data-menu="all"
                onMouseDown={(e) => e.preventDefault()}
                onKeyDown={props.onMenuKeyDown}
                onClick={(e) => props.onMenu?.("all", e.currentTarget)}
              />
            </div>
          </>
        )}
      </div>
      <div className="a-titlebar-middle">
        {props.navigation}
        <button type="button" className="a-command" onClick={props.onSearch}>
          <Icon of={Search} />
          <span className="a-truncate">{t("titlebar.search")}</span>
          <Kbd keys={props.searchKeys} />
        </button>
      </div>
      <div className="a-titlebar-side">{props.toggles}</div>
    </header>
  );
}

function Lettered({ text, letter = "" }: { text: string; letter?: string }) {
  const at = text.toLowerCase().indexOf(letter);
  if (at < 0 || letter === "") return text;
  return (
    <>
      {text.slice(0, at)}
      <u>{text[at]}</u>
      {text.slice(at + 1)}
    </>
  );
}

/** A page group, a tool window: anything that holds content. */
export function Sheet({ label, strip, children }: { label: string; strip?: ReactNode; children: ReactNode }) {
  return (
    <section className="a-sheet" aria-label={label}>
      {strip}
      {children}
    </section>
  );
}

type GutterProps = {
  orientation: "vertical" | "horizontal";
  label: string;
  /** Between two parts of one sheet: a line, with a handle around it. */
  inner?: boolean;
  /** Pixels since the last call, along the axis that moves. */
  onDrag: (delta: number) => void;
  /** The drag, or one step by a key, is over. */
  onEnd?: (event: { byKey: boolean }) => void;
  /** Double click: back to the default size. */
  onReset: () => void;
};

const GUTTER_KEY_STEP = 16;

export function Gutter({ orientation, label, inner, onDrag, onEnd, onReset }: GutterProps) {
  const last = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const along = (e: PointerEvent) => (orientation === "vertical" ? e.clientX : e.clientY);
  function end() {
    if (last.current === null) return;
    last.current = null;
    setDragging(false);
    onEnd?.({ byKey: false });
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable separator is the resize handle's own role
    <div
      className="a-gutter"
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      aria-valuenow={0}
      tabIndex={0}
      data-inner={inner || undefined}
      data-dragging={dragging || undefined}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        last.current = along(e);
        setDragging(true);
      }}
      onPointerMove={(e) => {
        if (last.current === null) return;
        onDrag(along(e) - last.current);
        last.current = along(e);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const less = orientation === "vertical" ? "ArrowLeft" : "ArrowUp";
        const more = orientation === "vertical" ? "ArrowRight" : "ArrowDown";
        if (e.key !== less && e.key !== more) return;
        e.preventDefault();
        onDrag(e.key === less ? -GUTTER_KEY_STEP : GUTTER_KEY_STEP);
        onEnd?.({ byKey: true });
      }}
    />
  );
}

export type TabItem = {
  id: string;
  title: string;
  icon?: LucideIcon;
  status?: Status;
  /** False for the page that has to stay. */
  closable?: boolean;
  /** A tool window: closing it hides it, and in a narrow strip it keeps its icon alone. */
  view?: boolean;
  /** Claude Code wrote there since it was last seen. */
  unread?: boolean;
  /** Something waits there for the reader. */
  asks?: { icon: LucideIcon; label: string };
};

type TabStripProps = {
  label: string;
  tabs: TabItem[];
  active: string;
  onSelect: (id: string) => void;
  onClose?: (id: string) => void;
  /** Buttons at the right end. */
  children?: ReactNode;
};

/** Page tabs and tool window views share this strip. */
export function TabStrip({ label, tabs, active, onSelect, onClose, children }: TabStripProps) {
  const t = useStrings();
  return (
    <div className="a-strip">
      <div className="a-segmented" role="tablist" aria-label={label}>
        {tabs.map((tab) => (
          <div
            key={tab.id}
            role="tab"
            aria-selected={tab.id === active}
            tabIndex={tab.id === active ? 0 : -1}
            className="a-tab"
            data-tab={tab.id}
            data-view={tab.view ? "" : undefined}
            aria-label={tab.view ? tab.title : undefined}
            {...(tab.view ? tip(tab.title) : {})}
            onClick={() => onSelect(tab.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") onSelect(tab.id);
              else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                const beside = e.key === "ArrowLeft" ? "previousElementSibling" : "nextElementSibling";
                (e.currentTarget[beside] as HTMLElement | null)?.focus();
              } else return;
              e.preventDefault();
            }}
            onAuxClick={(e) => e.button === 1 && tab.closable !== false && onClose?.(tab.id)}
          >
            {tab.status && <StatusGlyph status={tab.status} />}
            {tab.icon && <Icon of={tab.icon} />}
            <span className="a-truncate">{tab.title}</span>
            {tab.asks && (
              <span className="a-tab-asks" {...tip(tab.asks.label)}>
                <Icon of={tab.asks.icon} />
                <span className="a-visually-hidden">{tab.asks.label}</span>
              </span>
            )}
            {tab.unread && <UnreadDot label={t("tree.unread")} />}
            {onClose && tab.closable !== false && (
              <button
                type="button"
                className="a-tab-close"
                tabIndex={-1}
                aria-label={t(tab.view ? "view.hide" : "tab.close")}
                onClick={(e) => {
                  e.stopPropagation();
                  onClose(tab.id);
                }}
              >
                <Icon of={X} />
              </button>
            )}
          </div>
        ))}
      </div>
      {children && <div className="a-strip-end">{children}</div>}
    </div>
  );
}

type SidebarProps = {
  label: string;
  captureLabel: string;
  captureKeys: string;
  onCapture: () => void;
  /** Buttons of the area header. */
  actions?: ReactNode;
  /** The app's virtualised TreeRow list. */
  children: ReactNode;
  pinned: ReactNode;
  width?: number;
};

export function Sidebar(props: SidebarProps) {
  return (
    <nav className="a-sidebar" aria-label={props.label} style={props.width ? { width: props.width } : undefined}>
      <div className="a-sidebar-top">
        <button type="button" className="a-capture" onClick={props.onCapture}>
          <Icon of={PenLine} />
          <span className="a-truncate">{props.captureLabel}</span>
          <Kbd keys={props.captureKeys} />
        </button>
      </div>
      <div className="a-area-header">
        <span>{props.label}</span>
        {props.actions}
      </div>
      <div className="a-tree" role="tree" aria-label={props.label}>
        {props.children}
      </div>
      <div className="a-tree-pinned">{props.pinned}</div>
    </nav>
  );
}

export type TreeRowProps = {
  kind: "project" | "epic" | "place" | "topic" | "ghost";
  title: string;
  depth?: 0 | 1 | 2;
  icon?: LucideIcon;
  status?: Status;
  statusLabel?: string;
  /** Present on rows that fold. */
  open?: boolean;
  selected?: boolean;
  /** The project and epic of the open page. */
  onPath?: boolean;
  focused?: boolean;
  /** One signal at most: a session, unread, a due mark, a count. */
  trailing?: ReactNode;
  /** Space above: after a project's places, between two projects. */
  gap?: "places" | "project";
  addLabel?: string;
  /** Names the button of the row's menu, for rows that have one. */
  moreLabel?: string;
  /** Being renamed: the field, in place of the title. */
  naming?: ReactNode;
  /** While a row is dragged: that one, or the one that would take it. */
  dragging?: "source" | "target";
  onOpen: (event: { newTab: boolean }) => void;
  onToggle?: () => void;
  onAdd?: () => void;
  onKeyDown?: (event: KeyboardEvent) => void;
};

export function TreeRow(props: TreeRowProps) {
  const folds = props.open !== undefined;
  return (
    <div
      className="a-tree-row"
      role="treeitem"
      tabIndex={props.focused ? 0 : -1}
      aria-level={(props.depth ?? 0) + 1}
      aria-selected={props.selected ?? false}
      aria-expanded={props.open}
      data-kind={props.kind}
      data-path={props.onPath || undefined}
      data-closed={(props.status && isClosed(props.status)) || undefined}
      data-gap={props.gap}
      data-dragging={props.dragging}
      style={props.depth ? ({ "--depth": props.depth } as CSSProperties) : undefined}
      onClick={(e) => props.onOpen({ newTab: e.ctrlKey || e.metaKey })}
      onAuxClick={(e) => e.button === 1 && props.onOpen({ newTab: true })}
      onKeyDown={props.onKeyDown}
    >
      {folds ? (
        // biome-ignore lint/a11y/noStaticElementInteractions: the row's own keys fold it, this is its pointer shortcut
        // biome-ignore lint/a11y/useKeyWithClickEvents: as above
        <span
          className="a-tree-lead"
          onClick={(e) => {
            e.stopPropagation();
            props.onToggle?.();
          }}
        >
          <Icon of={props.open ? ChevronDown : ChevronRight} />
        </span>
      ) : (
        <span className="a-tree-lead">
          {props.status && <StatusGlyph status={props.status} label={props.statusLabel} />}
          {props.icon && <Icon of={props.icon} size={18} />}
        </span>
      )}
      <span className="a-tree-title a-truncate">{props.naming || props.title}</span>
      {!props.naming && props.trailing && <span className="a-tree-trail a-num">{props.trailing}</span>}
      {props.moreLabel && (
        <button
          type="button"
          className="a-tree-more"
          tabIndex={-1}
          aria-label={props.moreLabel}
          onClick={(e) => {
            // The menu of the right click, under the button.
            e.stopPropagation();
            const { left, bottom } = e.currentTarget.getBoundingClientRect();
            const at = { clientX: left, clientY: bottom, bubbles: true, cancelable: true };
            e.currentTarget.dispatchEvent(new window.MouseEvent("contextmenu", at));
          }}
        >
          <Icon of={Ellipsis} />
        </button>
      )}
      {props.onAdd && (
        <button
          type="button"
          className="a-tree-add"
          tabIndex={-1}
          aria-label={props.addLabel}
          {...tip(props.addLabel ?? "")}
          onClick={(e) => {
            e.stopPropagation();
            props.onAdd?.();
          }}
        >
          <Icon of={Plus} />
        </button>
      )}
    </div>
  );
}

/**
 * What gives way when the bar is short, the first here first: an item goes, or
 * keeps its icon alone, or its icon and a number.
 */
const GIVING = ["version", "usage", "words", "count"] as const;
type Giving = (typeof GIVING)[number];
const Given = createContext(0);

export function StatusBar({ children, end }: { children: ReactNode; end: ReactNode }) {
  const bar = useRef<HTMLElement>(null);
  const [given, setGiven] = useState(0);
  useLayoutEffect(() => {
    const footer = bar.current;
    if (!footer) return;
    // By the attribute, which draws nothing again: the first step at which all fits.
    const settle = () => {
      let step = 0;
      footer.dataset.given = "0";
      // After the last of them, the words are cut.
      while (step <= GIVING.length && footer.scrollWidth > footer.clientWidth) footer.dataset.given = String(++step);
      setGiven(step);
    };
    settle();
    const sizes = new ResizeObserver(settle);
    sizes.observe(footer);
    // The items say something else on their own, without the bar.
    const words = new MutationObserver(settle);
    words.observe(footer, { childList: true, characterData: true, subtree: true });
    return () => {
      sizes.disconnect();
      words.disconnect();
    };
  }, []);
  return (
    <footer ref={bar} className="a-statusbar">
      <Given value={given}>
        {children}
        <div className="a-statusbar-end">{end}</div>
      </Given>
    </footer>
  );
}

type StatusItemProps = {
  icon?: LucideIcon;
  tone?: "warning" | "accent";
  tooltip?: string;
  /** With the item itself, for a menu to hang from. */
  onClick?: (at: HTMLElement) => void;
  /** When the bar is short. Without it, the item stays as it is. */
  gives?: Giving;
  /** What stays of the words for `count`. */
  count?: number;
  children: ReactNode;
};

export function StatusItem({ icon, tone, tooltip, onClick, gives, count, children }: StatusItemProps) {
  const short = gives !== undefined && use(Given) > GIVING.indexOf(gives);
  // Words that are not shown are said by the tooltip.
  const words = short && typeof children === "string" ? children : undefined;
  const said = [words, tooltip].filter(Boolean).join(", ");
  const inside = (
    <>
      {icon && <Icon of={icon} />}
      <span className="a-status-words a-truncate">{children}</span>
      {count !== undefined && <span className="a-status-count a-num">{count}</span>}
    </>
  );
  const shared = {
    className: "a-status-item",
    "data-tone": tone,
    "data-gives": gives,
    "aria-label": words,
    ...(said ? tip(said) : {}),
  };
  if (!onClick) return <span {...shared}>{inside}</span>;
  return (
    <button type="button" {...shared} onClick={(e) => onClick(e.currentTarget)}>
      {inside}
    </button>
  );
}
