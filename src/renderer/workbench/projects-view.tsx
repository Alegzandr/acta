/** The Projects view: capture, the tree, and the pages of no project under it. */
import { CalendarDays, ChevronsDownUp, KeyRound, Plus, Settings, Trash2, Users } from "lucide-react";
import { type MouseEvent, use, useRef } from "react";
import { type Route, sameRoute } from "../../shared/route.ts";
import { openCapture } from "../capture/open.ts";
import { useKeys } from "../commands/hints.ts";
import { iconOf } from "../commands/icons.ts";
import { runCommand, useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { IconButton, Sidebar, TreeRow, type TreeRowProps } from "../design/index.ts";
import { usePlaces } from "../places.ts";
import { startFromFolder } from "../start-folder.ts";
import { NO_RECORD } from "../tree/model.ts";
import { onPinnedKeyDown, Tree } from "../tree/tree.tsx";
import { useMenu } from "../vault/use-menu.tsx";
import { GroupStrip, useViewFocus, useViewMenu } from "./frame.tsx";
import { GroupContext } from "./group.ts";

export function ProjectsView() {
  const app = useApp();
  const { t, route, go } = app;
  const places = usePlaces();
  const keys = useKeys();
  const { menu, button } = useViewMenu("projects");
  const [rowMenu, openMenu] = useMenu();
  const foldAll = useFoldAll();
  const group = use(GroupContext)?.group;
  const box = useRef<HTMLDivElement>(null);
  const pinnedBox = useRef<HTMLDivElement>(null);
  useViewFocus("projects");
  useCommands(NO_RECORD, pinnedBox);
  useCommands({ "tree.collapse_all": { run: foldAll } });
  // The row is there once a contact is.
  const contacts = useQuery("people.count", null).data ?? 0;
  const pinned = (to: Route, icon: TreeRowProps["icon"], title: string, also = false) => (
    <TreeRow
      kind="place"
      icon={icon}
      title={title}
      selected={sameRoute(route, to) || also}
      onOpen={(event) => go(to, event)}
    />
  );
  /** The menu key and Shift+F10 come here too. */
  const onPinnedMenu = (e: MouseEvent) => {
    const row = (e.target as Element).closest<HTMLElement>(".a-tree-row");
    if (!row) return;
    e.preventDefault();
    row.focus();
    openMenu({ x: e.clientX, y: e.clientY }, t("common.more"), [
      { label: t("common.open"), icon: iconOf("tab.open"), run: () => row.click() },
      {
        ...{ label: t("tab.open_new"), icon: iconOf("record.open_new_tab"), keys: keys("record.open_new_tab") },
        run: () => row.dispatchEvent(new window.MouseEvent("click", { ctrlKey: true, bubbles: true })),
      },
    ]);
  };
  return (
    <div className="w-view w-projects" data-view="projects" ref={box}>
      {/* Alone in its group, its own header names it. */}
      {group && group.tabs.length > 1 && <GroupStrip>{button}</GroupStrip>}
      <Sidebar
        label={t("view.projects")}
        captureLabel={t("cmd.capture")}
        captureKeys={keys("capture")}
        onCapture={() => (places.known && places.trees.length === 0 ? void startFromFolder(app) : openCapture())}
        actions={
          <>
            <IconButton icon={Plus} compact label={t("cmd.new_project")} onClick={() => runCommand("project.new")} />
            <IconButton icon={ChevronsDownUp} compact label={t("tree.collapse_all")} onClick={foldAll} />
            {group?.tabs.length === 1 && button}
          </>
        }
        pinned={
          // biome-ignore lint/a11y/noStaticElementInteractions: the rows in it are what is operated
          <div ref={pinnedBox} onKeyDown={onPinnedKeyDown} onContextMenu={onPinnedMenu}>
            {places.trees.length > 0 && pinned({ page: "week" }, CalendarDays, t("week.title"))}
            {contacts > 0 && pinned({ page: "contacts" }, Users, t("contacts.title"), route?.page === "contact")}
            {pinned({ page: "vault", id: null }, KeyRound, t("vault.title"), route?.page === "vaultEntry")}
            {pinned({ page: "trash" }, Trash2, t("tree.trash"))}
            {pinned({ page: "settings" }, Settings, t("tree.settings"))}
          </div>
        }
      >
        <Tree />
      </Sidebar>
      {menu}
      {rowMenu}
    </div>
  );
}

function useFoldAll(): () => void {
  const { setPreferences } = useApp();
  const { data } = useQuery("records.trees", null);
  return () => {
    const rows = data?.flatMap(({ project, epics }) => [`P-${project.id}`, ...epics.map(({ epic }) => `E-${epic.id}`)]);
    if (rows) setPreferences({ folded: rows });
  };
}
