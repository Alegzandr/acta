/** The Projects view: capture, the tree, and the pages of no project under it. */
import { ChevronsDownUp, Inbox, KeyRound, Library, Settings, Trash2, Users } from "lucide-react";
import { use, useRef } from "react";
import { isOpen, type ProjectTree, type TopicSummary } from "../../core/model.ts";
import type { Preferences } from "../../shared/preferences.ts";
import { type Route, routeKey, sameRoute } from "../../shared/route.ts";
import { here, pageOf } from "../../shared/sessions.ts";
import { openCapture } from "../capture/open.ts";
import { useKeys } from "../commands/hints.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { IconButton, Sidebar, TreeRow, type TreeRowProps, UnreadDot } from "../design/index.ts";
import { SessionGlyph } from "../session-glyph.tsx";
import { useSessions } from "../sessions.ts";
import { GroupStrip, useViewFocus, useViewMenu } from "./frame.tsx";
import { GroupContext } from "./group.ts";

export function ProjectsView() {
  const { t, route, go } = useApp();
  const keys = useKeys();
  const { menu, button } = useViewMenu("projects");
  const foldAll = useFoldAll();
  const group = use(GroupContext)?.group;
  const box = useRef<HTMLDivElement>(null);
  useViewFocus("projects");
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
  return (
    <div className="w-view w-projects" data-view="projects" ref={box}>
      {/* Alone in its group, its own header names it. */}
      {group && group.tabs.length > 1 && <GroupStrip>{button}</GroupStrip>}
      <Sidebar
        label={t("view.projects")}
        captureLabel={t("cmd.capture")}
        captureKeys={keys("capture")}
        onCapture={() => openCapture()}
        actions={
          <>
            <IconButton icon={ChevronsDownUp} compact label={t("tree.collapse_all")} onClick={foldAll} />
            {group?.tabs.length === 1 && button}
          </>
        }
        pinned={
          <>
            {contacts > 0 && pinned({ page: "contacts" }, Users, t("contacts.title"), route?.page === "contact")}
            {pinned({ page: "vault", id: null }, KeyRound, t("vault.title"), route?.page === "vaultEntry")}
            {pinned({ page: "trash" }, Trash2, t("tree.trash"))}
            {pinned({ page: "settings" }, Settings, t("tree.settings"))}
          </>
        }
      >
        <Tree />
      </Sidebar>
      {menu}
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

function Tree() {
  const { t, route, preferences, setPreferences, go } = useApp();
  const { data } = useQuery("records.trees", null);
  const unread = useQuery("seen.unread", null).data;
  const vaults = useQuery("vault.projects", null).data;
  const { live } = useSessions();
  if (!data) return null;
  if (data.length === 0) return <p className="a-quiet">{t("tree.empty")}</p>;
  const toggle = (key: string) => setPreferences((p) => ({ folded: toggled(p, key) }));
  const row = (to: Route, props: Omit<TreeRowProps, "onOpen">) => (
    <TreeRow
      key={routeKey(to)}
      {...props}
      trailing={
        (to.page !== "inbox" && to.page !== "vault" && to.page !== "knowledge" && signal(to)) ||
        (isNew(to) && <UnreadDot label={t("tree.unread")} />) ||
        props.trailing
      }
      selected={sameRoute(to, route)}
      onOpen={(event) => go(to, event)}
    />
  );
  const isNew = (to: Route) =>
    to.page === "topic"
      ? unread?.topics.includes(to.id)
      : to.page === "knowledge" && unread?.kb.some(({ projectId }) => projectId === to.owner.id);
  const signal = (to: Route) => {
    const session = here(live, pageOf(to));
    return session && <SessionGlyph {...session} />;
  };
  const topics = (list: TopicSummary[], depth: 1 | 2) =>
    list
      .filter(({ status }) => isOpen(status))
      .map(({ id, title, status }) =>
        row({ page: "topic", id }, { kind: "topic", title, status, statusLabel: t(`status.${status}`), depth }),
      );
  return data.flatMap(({ project, looseTopics, epics }: ProjectTree, i) => {
    const key = `P-${project.id}`;
    const open = !preferences.folded.includes(key);
    const gap = i > 0 ? "project" : undefined;
    const head = row(
      { page: "project", id: project.id },
      { kind: "project", title: project.title, open, gap, onToggle: () => toggle(key) },
    );
    if (!open) return [head];
    return [
      head,
      row(
        { page: "inbox", id: project.id },
        { kind: "place", title: t("tree.inbox"), icon: Inbox, depth: 1, trailing: project.inbox || undefined },
      ),
      row(
        { page: "knowledge", owner: { level: "project", id: project.id } },
        { kind: "place", title: t("tree.knowledge"), icon: Library, depth: 1 },
      ),
      ...(vaults?.includes(project.id)
        ? [row({ page: "vault", id: project.id }, { kind: "place", title: t("vault.title"), icon: KeyRound, depth: 1 })]
        : []),
      ...topics(looseTopics, 1),
      ...epics.flatMap(({ epic, topics: inside }) => {
        const epicKey = `E-${epic.id}`;
        const unfolded = !preferences.folded.includes(epicKey);
        const epicRow = row(
          { page: "epic", id: epic.id },
          { kind: "epic", title: epic.title, open: unfolded, depth: 1, onToggle: () => toggle(epicKey) },
        );
        return unfolded ? [epicRow, ...topics(inside, 2)] : [epicRow];
      }),
    ];
  });
}

const toggled = ({ folded }: Preferences, key: string) =>
  folded.includes(key) ? folded.filter((k) => k !== key) : [...folded, key];
