import type { LucideIcon } from "lucide-react";
import { ChevronDown, ChevronRight, Menu, PenLine, Plus, Search, X } from "lucide-react";
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from "react";
import { useRef, useState } from "react";
import { useStrings } from "../strings";
import { Icon, IconButton, Kbd, tip } from "./controls";
import { isClosed, type Status, StatusGlyph, UnreadDot } from "./marks";

type ShellProps = { titlebar: ReactNode; sidebar?: ReactNode; children: ReactNode; status: ReactNode };

/** `children` is the desk: sheets and the gutters between them. */
export function Shell({ titlebar, sidebar, children, status }: ShellProps) {
  return (
    <div className="a-shell">
      {titlebar}
      <div className="a-body" data-sidebar={sidebar ? undefined : "hidden"}>
        {sidebar}
        <div className="a-desk">{children}</div>
      </div>
      {status}
    </div>
  );
}

type TitlebarProps = {
  /** The app's mark, absent on macOS where the traffic lights sit. */
  mark?: string;
  /** Top-level menus, absent on macOS where the system draws them. */
  menus?: { id: string; label: string; disabled?: boolean /** The letter Alt opens it with. */; letter?: string }[];
  openMenu?: string;
  /** From the keyboard: the letters are underlined. */
  showLetters?: boolean;
  onMenu?: (id: string, anchor: HTMLElement) => void;
  /** The pointer comes over a title: with a menu open, this one takes its place. */
  onMenuEnter?: (id: string, anchor: HTMLElement) => void;
  onMenuKeyDown?: (event: KeyboardEvent) => void;
  navigation: ReactNode;
  toggles: ReactNode;
  searchKeys: string;
  onSearch: () => void;
};

export function Titlebar(props: TitlebarProps) {
  const t = useStrings();
  return (
    <header className="a-titlebar">
      <div className="a-titlebar-side">
        {props.mark && <img className="a-titlebar-mark" src={props.mark} alt="" />}
        {props.menus && (
          <>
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
            <div className="a-menubar" role="menubar" data-foldable>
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
          </>
        )}
        {props.navigation}
      </div>
      <button type="button" className="a-command" onClick={props.onSearch}>
        <Icon of={Search} size={14} />
        <span className="a-truncate">{t("titlebar.search")}</span>
        <Kbd keys={props.searchKeys} />
      </button>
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
  /** Claude Code wrote there since it was last seen. */
  unread?: boolean;
};

type TabStripProps = {
  label: string;
  tabs: TabItem[];
  active: string;
  onSelect: (id: string) => void;
  /** Absent for views, which are hidden and not closed. */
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
            {tab.icon && <Icon of={tab.icon} size={14} />}
            <span className="a-truncate">{tab.title}</span>
            {tab.unread && <UnreadDot label={t("tree.unread")} />}
            {onClose && tab.closable !== false && (
              <button
                type="button"
                className="a-tab-close"
                tabIndex={-1}
                aria-label={t("tab.close")}
                onClick={(e) => {
                  e.stopPropagation();
                  onClose(tab.id);
                }}
              >
                <Icon of={X} size={14} />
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
          <Icon of={props.open ? ChevronDown : ChevronRight} size={props.kind === "ghost" ? 14 : 16} />
        </span>
      ) : (
        <span className="a-tree-lead">
          {props.status && <StatusGlyph status={props.status} label={props.statusLabel} />}
          {props.icon && <Icon of={props.icon} size={props.kind === "ghost" ? 14 : 16} />}
        </span>
      )}
      <span className="a-tree-title a-truncate">{props.naming || props.title}</span>
      {!props.naming && props.trailing && <span className="a-tree-trail a-num">{props.trailing}</span>}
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

export function StatusBar({ children, end }: { children: ReactNode; end: ReactNode }) {
  return (
    <footer className="a-statusbar">
      {children}
      <div className="a-statusbar-end">{end}</div>
    </footer>
  );
}

type StatusItemProps = {
  icon?: LucideIcon;
  tone?: "warning" | "accent";
  tooltip?: string;
  /** With the item itself, for a menu to hang from. */
  onClick?: (at: HTMLElement) => void;
  children: ReactNode;
};

export function StatusItem({ icon, tone, tooltip, onClick, children }: StatusItemProps) {
  const inside = (
    <>
      {icon && <Icon of={icon} size={14} />}
      <span className="a-truncate">{children}</span>
    </>
  );
  const shared = { className: "a-status-item", "data-tone": tone, ...(tooltip ? tip(tooltip) : {}) };
  if (!onClick) return <span {...shared}>{inside}</span>;
  return (
    <button type="button" {...shared} onClick={(e) => onClick(e.currentTarget)}>
      {inside}
    </button>
  );
}
