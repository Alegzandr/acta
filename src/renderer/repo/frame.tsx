/** What Files and Commits have in common: the sheet, the folder chooser, and what is said when there is no folder. */
import { ChevronDown } from "lucide-react";
import { Fragment, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type Folder, folderName } from "../../core/model.ts";
import { useApp } from "../context.ts";
import { Button, Icon, PageState, tip } from "../design/index.ts";
import { addFolder } from "../folders/actions.ts";
import { usePlaces } from "../places.ts";
import { ownerLabel, useTitles } from "../titles.ts";
import { type MenuAction, useMenu } from "../vault/use-menu.tsx";
import { ViewFrame } from "../workbench/frame.tsx";
import { choose, type RepoView, useFolders } from "./state.ts";
import "./repo.css";

interface FrameProps {
  view: RepoView;
  /** Its own part of the view menu. */
  items: (folder: Folder) => MenuAction[];
  children: (folder: Folder, page: string) => ReactNode;
}

export function Frame({ view, items, children }: FrameProps) {
  const app = useApp();
  const { t } = app;
  const places = usePlaces();
  const { page, owner, folders, shown } = useFolders(view);
  const projectId = owner && places.get(owner)?.place.projectId;
  /** With no folder anywhere, it is the project's: every page then has one. */
  const setFolder = async (id: number) => {
    const path = await window.acta.pickFolder();
    if (path) await addFolder(app, id, { level: "project", id }, path);
  };
  const [menu, openMenu] = useMenu();
  const titles = useTitles();
  const title = t(`view.${view}`);
  const choices = (folders ?? []).map(({ folder, active }) => ({
    label: folderName(folder),
    ...(active && { keys: t("folders.active") }),
    checked: folder.id === shown?.id,
    // The active one is what the view follows by itself.
    run: () => choose(view, page, active ? null : folder.id),
  }));
  return (
    <ViewFrame
      view={view}
      items={() => (shown ? items(shown) : [])}
      actions={
        shown &&
        page && (
          <Button
            variant="ghost"
            compact
            aria-haspopup="menu"
            onClick={(e) => openMenu(e.currentTarget, t("folders.title"), choices)}
            {...tip(`${shown.path}\n${ownerLabel(t, page, titles(page))}`)}
          >
            <span className="a-truncate r-folder">{folderName(shown)}</span>
            <Icon of={ChevronDown} />
          </Button>
        )
      }
    >
      {!page ? (
        <PageState title={title} text={t(`${view}.no_page`)} />
      ) : folders && !shown ? (
        <PageState
          title={title}
          text={t("files.no_folder")}
          action={projectId && <Button onClick={() => void setFolder(projectId)}>{t("folders.set")}</Button>}
        />
      ) : (
        // Another folder is another view: its rows, its scroll.
        shown && <Fragment key={shown.id}>{children(shown, page)}</Fragment>
      )}
      {menu}
    </ViewFrame>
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
