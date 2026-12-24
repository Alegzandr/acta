import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Inbox,
  KeyRound,
  PanelLeft,
  Settings,
  SquareTerminal,
  Trash2,
  UserRound,
} from "lucide-react";
import { lazy, type ReactNode, Suspense, useEffect } from "react";
import mark from "../../assets/icons/acta.png";
import type { ProjectTree, TopicSummary } from "../core/model.ts";
import { isOpen } from "../core/model.ts";
import { DEFAULTS, type Preferences } from "../shared/preferences.ts";
import { type Route, sameRoute } from "../shared/route.ts";
import { here, instancesOf, pageOf, stateCounts } from "../shared/sessions.ts";
import { CopiesStatus } from "./attach/copies.tsx";
import { openCapture } from "./capture/open.ts";
import { useApp } from "./context.ts";
import { useQuery } from "./data.ts";
import {
  Gutter,
  IconButton,
  Sheet,
  Shell as ShellFrame,
  Sidebar,
  StatusBar,
  StatusItem,
  Titlebar,
  TreeRow,
  type TreeRowProps,
  UnreadDot,
} from "./design/index.ts";
import { useRowKeys } from "./list-keys.ts";
import { useActiveProject } from "./places.ts";
import { useFollowedPage } from "./repo/state.ts";
import { SessionGlyph } from "./session-glyph.tsx";
import {
  askFocus,
  select,
  sessions,
  shownInstance,
  showView,
  startSession,
  type ToolView,
  useSessions,
  useTools,
} from "./sessions.ts";
import { isFreeKey } from "./terminal/keys.ts";
import { redo, undo, undoFrom } from "./undo.ts";
import { UsageStatus } from "./usage-status.tsx";
import { VaultStatus } from "./vault/status.tsx";

/** The files and the history of the working folders, loaded the first time they are shown. */
const FilesView = lazy(() => import("./repo/files.tsx").then((module) => ({ default: module.FilesView })));
const CommitsView = lazy(() => import("./repo/commits.tsx").then((module) => ({ default: module.CommitsView })));
/** The terminal and xterm.js, loaded the first time they are shown. */
const Tools = lazy(() => import("./terminal/tools.tsx").then((module) => ({ default: module.Tools })));

interface Props {
  back: (() => void) | null;
  forward: (() => void) | null;
  children: ReactNode;
}

const nothing = () => {};

export function Shell({ back, forward, children }: Props) {
  const { info, preferences, setPreferences, t, go, route } = useApp();
  const mod = info.platform === "darwin" ? "⌘" : "Ctrl ";
  const { sidebarWidth, sidebarHidden, toolsShown, toolsWidth } = preferences;
  const { filesShown, filesWidth, commitsShown, commitsHeight } = preferences;
  useFollowedPage();
  useRepoKeys();
  useRecordKeys();
  useRowKeys();
  const contacts = useQuery("people.count", null).data ?? 0;
  const toggleTools = useToolKeys();
  return (
    <ShellFrame
      titlebar={
        <Titlebar
          mark={info.platform === "darwin" ? undefined : mark}
          navigation={
            <>
              <IconButton
                icon={PanelLeft}
                label={t("area.left")}
                keys={`${mod}B`}
                pressed={!sidebarHidden}
                onClick={() => setPreferences({ sidebarHidden: !sidebarHidden })}
              />
              <IconButton icon={ArrowLeft} label={t("cmd.back")} disabled={!back} onClick={() => back?.()} />
              <IconButton icon={ArrowRight} label={t("cmd.forward")} disabled={!forward} onClick={() => forward?.()} />
            </>
          }
          toggles={
            <IconButton
              icon={SquareTerminal}
              label={t("terminal.title")}
              keys="Ctrl `"
              pressed={toolsShown}
              onClick={() => toggleTools("page")}
            />
          }
          searchKeys={`${mod}K`}
          onSearch={nothing}
        />
      }
      sidebar={
        !sidebarHidden && (
          <>
            <Sidebar
              label={t("view.projects")}
              captureLabel={t("cmd.capture")}
              captureKeys={`${mod}N`}
              onCapture={() => openCapture()}
              width={sidebarWidth}
              pinned={
                <>
                  {contacts > 0 && (
                    <TreeRow
                      kind="place"
                      icon={UserRound}
                      title={t("contacts.title")}
                      selected={route?.page === "contacts" || route?.page === "contact"}
                      onOpen={() => go({ page: "contacts" })}
                    />
                  )}
                  <TreeRow
                    kind="place"
                    icon={KeyRound}
                    title={t("vault.title")}
                    selected={sameRoute(route, { page: "vault", id: null }) || route?.page === "vaultEntry"}
                    onOpen={() => go({ page: "vault", id: null })}
                  />
                  <TreeRow
                    kind="place"
                    icon={Trash2}
                    title={t("tree.trash")}
                    selected={route?.page === "trash"}
                    onOpen={() => go({ page: "trash" })}
                  />
                  <TreeRow
                    kind="place"
                    icon={Settings}
                    title={t("tree.settings")}
                    selected={route?.page === "settings"}
                    onOpen={() => go({ page: "settings" })}
                  />
                </>
              }
            >
              <Tree />
            </Sidebar>
            <Gutter
              orientation="vertical"
              label={t("area.left")}
              onDrag={(delta) => setPreferences((p) => ({ sidebarWidth: p.sidebarWidth + delta }))}
              onReset={() => setPreferences({ sidebarWidth: 256 })}
            />
          </>
        )
      }
      status={
        <StatusBar end={<StatusItem>{`Acta ${info.version}`}</StatusItem>}>
          <SessionsStatus />
          <VaultStatus />
          <CopiesStatus />
          <UsageStatus />
        </StatusBar>
      }
    >
      {filesShown && (
        <>
          <div className="a-desk-column" style={{ flex: "none", width: filesWidth, maxWidth: "40%" }}>
            <Suspense>
              <FilesView />
            </Suspense>
          </div>
          <Gutter
            orientation="vertical"
            label={t("view.files")}
            onDrag={(delta) => setPreferences((p) => ({ filesWidth: p.filesWidth + delta }))}
            onReset={() => setPreferences({ filesWidth: DEFAULTS.filesWidth })}
          />
        </>
      )}
      <div className="a-desk-column">
        <Sheet label={t("area.page")}>{children}</Sheet>
        {commitsShown && (
          <>
            <Gutter
              orientation="horizontal"
              label={t("view.commits")}
              onDrag={(delta) => setPreferences((p) => ({ commitsHeight: p.commitsHeight - delta }))}
              onReset={() => setPreferences({ commitsHeight: DEFAULTS.commitsHeight })}
            />
            <div className="a-desk-column" style={{ flex: "none", height: commitsHeight, maxHeight: "70%" }}>
              <Suspense>
                <CommitsView />
              </Suspense>
            </div>
          </>
        )}
      </div>
      {toolsShown && (
        <>
          <Gutter
            orientation="vertical"
            label={t("area.right")}
            onDrag={(delta) => setPreferences((p) => ({ toolsWidth: p.toolsWidth - delta }))}
            onReset={() => setPreferences({ toolsWidth: DEFAULTS.toolsWidth })}
          />
          <div className="a-desk-column" style={{ flex: "none", width: toolsWidth, maxWidth: "60%" }}>
            <Suspense>
              <Tools />
            </Suspense>
          </div>
        </>
      )}
    </ShellFrame>
  );
}

/** The keys of the tool window, from anywhere. Returns what shows or hides a view of it. */
function useToolKeys(): (view: ToolView) => void {
  const { info, route, preferences, setPreferences } = useApp();
  const tools = useTools();
  const { toolsShown } = preferences;
  const toggle = (view: ToolView) => {
    if (toolsShown && tools.view === view) return setPreferences({ toolsShown: false });
    askFocus();
    showView(view);
    setPreferences({ toolsShown: true });
  };
  const onKey = (e: KeyboardEvent) => {
    const mac = info.platform === "darwin";
    const mod = mac ? e.metaKey : e.ctrlKey;
    const page = tools.view === "free" ? null : pageOf(route);
    const owned = tools.view === "free" || page !== null;
    if (e.ctrlKey && !e.altKey && !e.metaKey && e.code === "Backquote") {
      if (!e.shiftKey) toggle("page");
      else if (pageOf(route) !== null) {
        setPreferences({ toolsShown: true });
        void startSession(pageOf(route));
      } else return;
    } else if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === "j") toggle("page");
    // Where AltGr with J types a character, the character wins.
    else if (isFreeKey(e, mac) && !e.getModifierState("AltGraph")) toggle("free");
    else if (e.ctrlKey && !e.shiftKey && !e.altKey && (e.key === "PageUp" || e.key === "PageDown")) {
      const inTools = document.activeElement?.closest(".a-sheet")?.querySelector(".t-context");
      const all = sessions.get().instances;
      const own = instancesOf(all, page);
      const at = own.findIndex(({ key }) => key === shownInstance(all, tools, page)?.key);
      const next = own[(at + (e.key === "PageDown" ? 1 : -1) + own.length) % own.length];
      if (!inTools || !toolsShown || !owned || tools.view === "sessions" || !next) return;
      askFocus();
      select(page, next.key);
    } else return;
    e.preventDefault();
  };
  // Each render's keys see that render's page and view.
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return toggle;
}

/** Undo, redo and quick capture, from anywhere. A field undoes its own typing. */
function useRecordKeys(): void {
  const app = useApp();
  const { info } = app;
  const project = useActiveProject();
  useEffect(() => undoFrom(app, project), [app, project]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mac = info.platform === "darwin";
      const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      const on = e.target as HTMLElement;
      if (!mod || e.altKey || e.defaultPrevented || document.querySelector("dialog[open]")) return;
      // In the terminal, Ctrl belongs to its program.
      if (!mac && on.closest(".xterm")) return;
      const key = e.key.toLowerCase();
      if (key === "n" && !e.shiftKey) openCapture();
      else if (on.isContentEditable || ["INPUT", "TEXTAREA"].includes(on.tagName)) return;
      else if (key === "z") (e.shiftKey ? redo : undo)();
      else if (key === "y" && !mac && !e.shiftKey) redo();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [info.platform]);
}

/** Shows and hides the Files and Commits views, from anywhere. */
function useRepoKeys(): void {
  const { info, preferences, setPreferences } = useApp();
  const { filesShown, commitsShown } = preferences;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = info.platform === "darwin" ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!mod || !e.shiftKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "e") setPreferences({ filesShown: !filesShown });
      else if (key === "g") setPreferences({ commitsShown: !commitsShown });
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [info.platform, filesShown, commitsShown, setPreferences]);
}

/** The most urgent state of the sessions running now. A click lists them. */
function SessionsStatus() {
  const { t, setPreferences } = useApp();
  const { live } = useSessions();
  const [first, ...others] = stateCounts(t, live);
  if (!first) return null;
  const waiting = live.some(({ state }) => state === "waiting");
  const working = live.some(({ state }) => state === "working");
  return (
    <StatusItem
      icon={Bot}
      tone={waiting ? "warning" : working ? "accent" : undefined}
      tooltip={[first, ...others].join(", ")}
      onClick={() => {
        showView("sessions");
        setPreferences({ toolsShown: true });
      }}
    >
      {t("statusbar.sessions", { list: first })}
    </StatusItem>
  );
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
      key={`${to.page}-${"id" in to ? to.id : ""}`}
      {...props}
      trailing={
        (to.page !== "inbox" && to.page !== "vault" && signal(to)) ||
        (isNew(to) && <UnreadDot label={t("tree.unread")} />) ||
        props.trailing
      }
      selected={sameRoute(to, route)}
      onOpen={() => go(to)}
    />
  );
  const signal = (to: Route) => {
    const session = here(live, pageOf(to));
    return session && <SessionGlyph {...session} />;
  };
  const isNew = (to: Route) => to.page === "topic" && unread?.topics.includes(to.id);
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
