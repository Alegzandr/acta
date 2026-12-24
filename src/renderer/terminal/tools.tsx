/**
 * The tool window at the right: the sessions of the page on screen, Claude
 * Code without a project, or the list of every session (docs/design/layout.md
 * 4.5.1). It follows the page: it never shows the session of another one.
 */
import { Bot, Ellipsis, Plus, RotateCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { folderName } from "../../core/model.ts";
import { TERMINAL_TEXT_SIZES } from "../../shared/preferences.ts";
import {
  afterClosing,
  type Instance,
  instancesOf,
  isRunning,
  ofLaunch,
  type PageId,
  PER_PAGE_MAX,
  pageOf,
  parsePage,
} from "../../shared/sessions.ts";
import { useApp } from "../context.ts";
import { call, useQuery } from "../data.ts";
import {
  Button,
  Checkbox,
  Confirm,
  IconButton,
  Menu,
  type MenuEntry,
  Notice,
  PageState,
  Sheet,
  type TabItem,
  TabStrip,
  tip,
} from "../design/index.ts";
import { SessionGlyph } from "../session-glyph.tsx";
import {
  askFocus,
  select,
  shownInstance,
  showView,
  startSession,
  type ToolView,
  takeFocus,
  useSessions,
  useTools,
} from "../sessions.ts";
import { levelWord, ownerLabel, useTitles } from "../titles.ts";
import { SessionList } from "./list.tsx";
import { screenOf, screens } from "./screens.ts";
import "./terminal.css";

const pathName = (path: string) => folderName({ name: "", path });

/** What waits for a yes: a process runs in it. */
interface Asked {
  what: "restart" | "close";
  key: string;
}

export function Tools() {
  const { t, route, setPreferences } = useApp();
  const { instances, skipped } = useSessions();
  const tools = useTools();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const page = tools.view === "free" ? null : pageOf(route);
  const owned = tools.view === "free" || page !== null;
  const own = owned && tools.view !== "sessions" ? instancesOf(instances, page) : [];
  const instance = own.length > 0 ? shownInstance(own, tools, page) : undefined;

  const act = ({ what, key }: Asked) => {
    askFocus();
    if (what === "restart") return void window.acta.sessions.restart(key);
    const next = afterClosing(
      own.map(({ n }) => n),
      own.find((i) => i.key === key)?.n ?? 0,
    );
    const nextKey = own.find(({ n }) => n === next)?.key;
    if (nextKey && instance?.key === key) select(page, nextKey);
    void window.acta.sessions.close(key);
  };
  const ask = (what: Asked["what"], key: string) => {
    const target = own.find((i) => i.key === key);
    if (target && isRunning(target)) setAsked({ what, key });
    else act({ what, key });
  };

  const names: Record<ToolView, string> = {
    page: t("terminal.title"),
    free: t("tool.free"),
    sessions: t("view.sessions"),
  };
  const tabs: TabItem[] =
    own.length > 0
      ? own.map(({ key, n }) => ({ id: key, title: t("tool.claude_n", { n }), icon: Bot }))
      : [{ id: tools.view, title: names[tools.view] }];
  const full = own.length >= PER_PAGE_MAX;
  const entries: MenuEntry[] = [
    ...(["page", "free", "sessions"] as const).map((view) => ({
      id: view,
      label: names[view],
      checked: view === tools.view,
    })),
    "line",
    ...(instance ? [{ id: "end", label: t("sessions.end"), disabled: !isRunning(instance) }] : []),
    { id: "hide", label: t("view.hide") },
  ];
  const pick = (id: string) => {
    setMenu(null);
    if (id === "hide") setPreferences({ toolsShown: false });
    else if (id === "end") void (instance && window.acta.sessions.end(instance.key));
    else {
      askFocus();
      showView(id as ToolView);
    }
  };

  return (
    <Sheet
      label={names[tools.view]}
      strip={
        <TabStrip
          label={names[tools.view]}
          tabs={tabs}
          active={instance?.key ?? tools.view}
          onSelect={(key) => {
            if (own.length === 0) return;
            askFocus();
            select(page, key);
          }}
          onClose={own.length > 0 ? (key) => ask("close", key) : undefined}
        >
          {owned && tools.view !== "sessions" && (
            <IconButton
              icon={Plus}
              compact
              label={
                full
                  ? t("tool.limit", { n: PER_PAGE_MAX })
                  : t(tools.view === "free" ? "tool.free_new" : "tool.claude_new")
              }
              aria-disabled={full}
              onClick={() => full || void startSession(page)}
            />
          )}
          {instance && (
            <IconButton
              icon={RotateCw}
              compact
              label={t("cmd.claude_restart")}
              onClick={() => ask("restart", instance.key)}
            />
          )}
          <IconButton
            icon={Ellipsis}
            compact
            label={t("view.actions")}
            aria-haspopup="menu"
            onClick={(e) => setMenu(e.currentTarget)}
          />
        </TabStrip>
      }
    >
      {skipped && (
        <Notice
          actions={
            <Button compact onClick={() => void window.acta.sessions.dismissSkipped()}>
              {t("common.dismiss")}
            </Button>
          }
        >
          {t("resume.sessions_skipped")}
        </Notice>
      )}
      {tools.view === "sessions" ? (
        <SessionList />
      ) : !owned ? (
        <PageState
          title={names.page}
          text={t("tool.no_owner")}
          action={<Button onClick={() => pick("free")}>{t("tool.free")}</Button>}
        />
      ) : (
        <PageSession page={page} instance={instance} onRestart={(key) => ask("restart", key)} />
      )}
      {menu && (
        <Menu label={t("view.actions")} items={entries} anchor={menu} onPick={pick} onClose={() => setMenu(null)} />
      )}
      {asked && (
        <Confirm
          title={t(`terminal.${asked.what}.title`)}
          text={t(`terminal.${asked.what}.body`)}
          confirmLabel={t(`terminal.${asked.what}.confirm`)}
          cancelLabel={t("common.cancel")}
          danger={asked.what === "close"}
          onConfirm={() => {
            setAsked(null);
            act(asked);
          }}
          onClose={() => setAsked(null)}
        />
      )}
    </Sheet>
  );
}

interface PageSessionProps {
  page: PageId;
  instance: Instance | undefined;
  onRestart: (key: string) => void;
}

function PageSession({ page, instance, onRestart }: PageSessionProps) {
  return (
    <>
      {page === null ? <FreeContext /> : <Context page={page} instance={instance} onRestart={onRestart} />}
      {instance ? <Session instance={instance} onRestart={onRestart} /> : <NoSession page={page} />}
    </>
  );
}

function FreeContext() {
  const { t } = useApp();
  return (
    <div className="t-context">
      <span className="a-truncate">{t("tool.free_context")}</span>
    </div>
  );
}

/** Whose session it is, the folder it runs in, and what changed since. */
function Context({ page, instance, onRestart }: PageSessionProps & { page: string }) {
  const { t } = useApp();
  const { live } = useSessions();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const folders = useFolders(page);
  const label = ownerLabel(t, page, useTitles()(page));
  const active = folders?.find((seen) => seen.active)?.folder;
  const cwd = instance && isRunning(instance) ? instance.cwd : null;
  const elsewhere = active && cwd !== null && active.path !== cwd;
  const changed = active && cwd !== null && instance?.rules === "changed";
  const waits = instance && ofLaunch(live, instance.token)?.state === "waiting";
  const owner = parsePage(page);
  return (
    <>
      <div className="t-context">
        <span className="a-truncate" {...tip(label)}>
          {label}
        </span>
        {active && (
          <Button
            variant="ghost"
            compact
            aria-haspopup="menu"
            onClick={(e) => setMenu(e.currentTarget)}
            {...tip(active.path)}
          >
            {folderName(active)}
          </Button>
        )}
        {(elsewhere || changed) && (
          <span className="t-fixed">
            {elsewhere && t("terminal.running_in", { name: pathName(cwd) })}
            <Button variant="ghost" compact onClick={() => onRestart(instance?.key ?? "")}>
              {t("tool.restart_in", { folder: folderName(active) })}
            </Button>
          </span>
        )}
        {waits && (
          <span className="t-fixed">
            <SessionGlyph state="waiting" />
            {t("terminal.waiting")}
          </span>
        )}
      </div>
      {instance && instance.leftOut.length > 0 && (
        <Notice tone="warning">
          {instance.leftOut.map((path) => (
            <div key={path} {...tip(path)}>
              {t("terminal.left_out", { folder: pathName(path) })}
            </div>
          ))}
        </Notice>
      )}
      {instance?.rules === "off" && <Notice tone="warning">{t("terminal.rules_off")}</Notice>}
      {menu && folders && owner && (
        <Menu
          label={t("folders.title")}
          items={folders.map(({ folder, active }) => ({
            id: String(folder.id),
            label: folderName(folder),
            checked: active,
          }))}
          anchor={menu}
          onPick={(id) => {
            setMenu(null);
            void call("folders.setActive", { owner, folderId: Number(id) });
          }}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}

function useFolders(page: string) {
  const owner = parsePage(page) ?? { level: "project" as const, id: 0 };
  return useQuery("folders.visible", { owner }).data;
}

function NoSession({ page }: { page: PageId }) {
  const { t } = useApp();
  const button = useCallback((element: HTMLButtonElement | null) => {
    if (element && takeFocus()) element.focus();
  }, []);
  const start = (label: string) => (
    <span ref={(element) => button(element?.querySelector("button") ?? null)}>
      <Button onClick={() => void startSession(page)}>{label}</Button>
    </span>
  );
  if (page === null) {
    return <PageState title={t("tool.free_title")} text={t("tool.free_body")} action={start(t("tool.free_start"))} />;
  }
  return <NoPageSession page={page} action={start(t("tool.claude_start"))} />;
}

function NoPageSession({ page, action }: { page: string; action: React.ReactNode }) {
  const { t } = useApp();
  const active = useFolders(page)?.find((seen) => seen.active)?.folder;
  const level_lower = levelWord(t, page);
  return (
    <PageState
      title={t("tool.claude_none", { level_lower })}
      text={active && t("tool.claude_none_body", { level_lower, folder: folderName(active) })}
      action={action}
    />
  );
}

/** One instance: its screen, or what keeps it from starting. */
function Session({ instance, onRestart }: { instance: Instance; onRestart: (key: string) => void }) {
  const { t } = useApp();
  const { key, page, state } = instance;
  // It ran when Acta last quit: seen again, it starts again.
  useEffect(() => {
    if (state.phase === "kept") void window.acta.sessions.restart(key);
  }, [key, state.phase]);

  const retry = <Button onClick={() => onRestart(key)}>{t("common.try_again")}</Button>;
  switch (state.phase) {
    case "kept":
    case "starting":
      return <div className="t-view" />;
    case "ask":
      return <AskFolder instance={instance} />;
    case "missing":
      return <MissingFolder instance={instance} path={state.path} />;
    case "not_found":
      return <PageState title={t("status.claude.missing")} action={retry} />;
    case "failed":
      return <PageState title={t("terminal.failed")} action={retry} />;
    default:
      return (
        <>
          <ScreenView key={`${page}-${key}`} instance={instance} />
          {state.phase === "ended" && <div className="t-ended">{t("terminal.ended", { keys: "Enter" })}</div>}
        </>
      );
  }
}

function ScreenView({ instance }: { instance: Instance }) {
  const { info, preferences, setPreferences } = useApp();
  const { terminalTextSize } = preferences;
  const box = useRef<HTMLDivElement>(null);
  const tools = useTools();
  const { key, run } = instance;

  // Its screen is of the session: this only gives it a place while it is seen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new start of the session is a new screen
  useEffect(() => {
    if (!box.current) return;
    const { min, max } = TERMINAL_TEXT_SIZES;
    const screen = screenOf(instance, {
      mac: info.platform === "darwin",
      textSize: terminalTextSize,
      onTextSize: (by) =>
        setPreferences((p) => ({ terminalTextSize: Math.min(max, Math.max(min, p.terminalTextSize + by)) })),
    });
    void screen.attach(box.current);
    return () => screen.detach();
  }, [key, run]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: looked at again when the user asks for the terminal
  useEffect(() => {
    if (takeFocus()) screens.get(key)?.focus();
  }, [key, run, tools]);

  useEffect(() => {
    for (const screen of screens.values()) screen.setTextSize(terminalTextSize);
  }, [terminalTextSize]);

  return <div className="t-view" ref={box} />;
}

/** No folder anywhere up the chain. */
function AskFolder({ instance: { key, page } }: { instance: Instance }) {
  const { t } = useApp();
  const [save, setSave] = useState(true);
  const title = useTitles();
  const project = useProjectOf(page);
  const level = parsePage(page)?.level ?? "project";
  return (
    <PageState
      title={t("terminal.ask.title")}
      text={t(`terminal.ask.${level}`, { name: title(page) })}
      action={
        <>
          <Checkbox checked={save} onChange={setSave}>
            {t("terminal.ask.save", { name: title(project) })}
          </Checkbox>
          {!save && <p>{t("terminal.ask.unsaved")}</p>}
          <Button variant="primary" onClick={() => void window.acta.sessions.chooseFolder(key, save)}>
            {t("terminal.ask.choose")}
          </Button>
        </>
      }
    />
  );
}

function useProjectOf(page: PageId): PageId {
  const owner = parsePage(page);
  const { data } = useQuery("records.trees", null);
  if (!owner || owner.level === "project") return page;
  const tree = data?.find(({ looseTopics, epics }) =>
    owner.level === "epic"
      ? epics.some(({ epic }) => epic.id === owner.id)
      : [...looseTopics, ...epics.flatMap(({ topics }) => topics)].some(({ id }) => id === owner.id),
  );
  return tree ? `P-${tree.project.id}` : null;
}

/** The active folder is not on this computer: show where it is now, or start in another one of the page. */
function MissingFolder({ instance: { key, page }, path }: { instance: Instance; path: string }) {
  const { t } = useApp();
  const title = useTitles();
  const owner = parsePage(page);
  const others = useFolders(page ?? "")?.filter(({ active }) => !active) ?? [];
  if (!owner) return null;
  return (
    <PageState
      title={t("terminal.missing.title")}
      text={t(`terminal.missing.body.${owner.level}`, { name: title(page) })}
      action={
        <>
          <p>{path}</p>
          <Button variant="primary" onClick={() => void window.acta.sessions.locate(key)}>
            {t("terminal.missing.locate")}
          </Button>
          {others.length > 0 && <p>{t("terminal.missing.other")}</p>}
          {others.map(({ folder }) => (
            <Button
              key={folder.id}
              {...tip(folder.path)}
              onClick={async () => {
                await call("folders.setActive", { owner, folderId: folder.id });
                void window.acta.sessions.restart(key);
              }}
            >
              {folderName(folder)}
            </Button>
          ))}
        </>
      }
    />
  );
}
