/** What Files and Commits have in common: the sheet, the folder chooser, and what is said when there is no folder. */
import { ChevronDown, Ellipsis, type LucideIcon } from "lucide-react";
import { Fragment, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type Folder, folderName } from "../../core/model.ts";
import { useApp } from "../context.ts";
import { Button, Icon, IconButton, Menu, type MenuEntry, PageState, Sheet, TabStrip, tip } from "../design/index.ts";
import { ownerLabel, useTitles } from "../titles.ts";
import { choose, type RepoView, useFolders } from "./state.ts";
import "./repo.css";

export interface ViewItem {
  entry: MenuEntry;
  run?: () => void;
}

interface FrameProps {
  view: RepoView;
  icon: LucideIcon;
  /** Its own part of the view menu. */
  items: (folder: Folder) => ViewItem[];
  children: (folder: Folder, page: string) => ReactNode;
}

export function Frame({ view, icon, items, children }: FrameProps) {
  const { t, setPreferences } = useApp();
  const { page, folders, shown } = useFolders(view);
  const [open, setOpen] = useState<{ menu: "folder" | "view"; anchor: HTMLElement } | null>(null);
  const titles = useTitles();
  const title = t(`view.${view}`);
  const own = open?.menu === "view" && shown ? items(shown) : [];
  const entries: MenuEntry[] = [
    ...own.map(({ entry }) => entry),
    ...(own.length > 0 ? (["line"] as const) : []),
    { id: "hide", label: t("view.hide") },
  ];
  const pick = (id: string) => {
    setOpen(null);
    if (id === "hide") setPreferences(view === "files" ? { filesShown: false } : { commitsShown: false });
    else own.find(({ entry }) => entry !== "line" && entry.id === id)?.run?.();
  };
  return (
    <Sheet
      label={title}
      strip={
        <TabStrip label={title} active={view} onSelect={() => {}} tabs={[{ id: view, title, icon }]}>
          {shown && page && (
            <Button
              variant="ghost"
              compact
              aria-haspopup="menu"
              onClick={(e) => setOpen({ menu: "folder", anchor: e.currentTarget })}
              {...tip(`${shown.path}\n${ownerLabel(t, page, titles(page))}`)}
            >
              <span className="a-truncate r-folder">{folderName(shown)}</span>
              <Icon of={ChevronDown} size={14} />
            </Button>
          )}
          <IconButton
            icon={Ellipsis}
            compact
            label={t("view.actions")}
            aria-haspopup="menu"
            onClick={(e) => setOpen({ menu: "view", anchor: e.currentTarget })}
          />
        </TabStrip>
      }
    >
      {!page ? (
        <PageState title={title} text={t(`${view}.no_page`)} />
      ) : folders && !shown ? (
        <PageState title={title} text={t("files.no_folder")} />
      ) : (
        // Another folder is another view: its rows, its scroll.
        shown && <Fragment key={shown.id}>{children(shown, page)}</Fragment>
      )}
      {open?.menu === "view" && (
        <Menu
          label={t("view.actions")}
          items={entries}
          anchor={open.anchor}
          onPick={pick}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.menu === "folder" && folders && (
        <Menu
          label={t("folders.title")}
          items={folders.map(({ folder, active }) => ({
            id: String(folder.id),
            label: folderName(folder),
            ...(active && { keys: t("folders.active") }),
            checked: folder.id === shown?.id,
          }))}
          anchor={open.anchor}
          onPick={(id) => {
            setOpen(null);
            const picked = folders.find(({ folder }) => folder.id === Number(id));
            // The active one is what the view follows by itself.
            if (picked) choose(view, page, picked.active ? null : picked.folder.id);
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </Sheet>
  );
}

/**
 * One focus for a list drawn around what is seen: the row under the cursor
 * while it is drawn, else the list itself, so its keys never stop.
 */
export function useListFocus(list: RefObject<HTMLElement | null>) {
  const inside = useRef(false);
  useEffect(() => {
    const away = (e: Event) => {
      if (!list.current?.contains(e.target as Node)) inside.current = false;
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("focusin", away, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("focusin", away, true);
    };
  }, [list]);
  const focus = () => {
    const row = list.current?.querySelector<HTMLElement>("[aria-selected=true]");
    (row ?? list.current)?.focus({ preventScroll: true });
  };
  /** After each render, and after each scroll that draws other rows. */
  const keep = () => {
    // A menu or a field open over it keeps the focus it took.
    const now = document.activeElement;
    if (inside.current && (now === document.body || list.current?.contains(now))) focus();
  };
  useLayoutEffect(keep);
  return {
    keep,
    focus() {
      inside.current = true;
      focus();
    },
    onFocus: () => {
      inside.current = true;
    },
  };
}

/** True once `waiting` has lasted: what loads in a moment says nothing. */
export function useSlow(waiting: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!waiting) return;
    const timer = window.setTimeout(() => setSlow(true), 400);
    return () => window.clearTimeout(timer);
  }, [waiting]);
  return waiting && slow;
}

export const isMod = (e: { ctrlKey: boolean; metaKey: boolean }) =>
  document.documentElement.dataset.platform === "darwin" ? e.metaKey : e.ctrlKey;
