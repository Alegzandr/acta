/**
 * The Terminal view, with the sessions of the page on screen, and Claude Code
 * without a project (docs/design/layout.md 4.5.1). The terminal follows the
 * page: it never shows the session of another one.
 */

import { Bot, Plus, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { folderName } from "../../core/model.ts";
import { type Key, named } from "../../shared/i18n/index.ts";
import { TERMINAL_TEXT_SIZES } from "../../shared/preferences.ts";
import { ABOUT, onlyAgent } from "../../shared/providers.ts";
import {
  afterClosing,
  BASE_FOLDERS,
  type Instance,
  instancesOf,
  isRunning,
  ofLaunch,
  type PageId,
  PER_PAGE_MAX,
  parsePage,
} from "../../shared/sessions.ts";
import { VIEW_NAMES } from "../commands/registry.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import {
  Button,
  Checkbox,
  Confirm,
  IconButton,
  Menu,
  Notice,
  PageState,
  type TabItem,
  TabStrip,
  tip,
} from "../design/index.ts";
import { activate } from "../folders/actions.ts";
import { SessionGlyph } from "../session-glyph.tsx";
import {
  comeWithFocus,
  select,
  shownInstance,
  startSession,
  takesFocus,
  useSelected,
  useSessions,
  viewOfPage,
} from "../sessions.ts";
import { levelWord, ownerLabel, useTitles } from "../titles.ts";
import { isAsking, vaultAsks } from "../vault/requests.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { focusView, takeFocus, useFocusAsked } from "../workbench/focus.ts";
import { ViewFrame } from "../workbench/frame.tsx";
import { useInstanceKeys } from "../workbench/instance-keys.ts";
import { useAgentEntries } from "./entries.ts";
import { screenOf, screens } from "./screens.ts";
import "./terminal.css";
import { useSessionPage } from "../session-page.ts";

const pathName = (path: string) => folderName({ name: "", path });

/** What waits for a yes: a process runs in it. */
interface Asked {
  what: "restart" | "close";
  key: string;
}

export const TerminalView = () => <SessionsOf page={useSessionPage()} />;
export const FreeClaudeView = () => <SessionsOf page={null} free />;

/** `page` is null for Claude Code (no project), and on a page that owns no session. */
function SessionsOf({ page, free = false }: { page: PageId; free?: boolean }) {
  const { t, preferences } = useApp();
  const { instances, skipped } = useSessions();
  const selected = useSelected();
  const [asked, setAsked] = useState<Asked | null>(null);
  const view = viewOfPage(free ? null : "");
  const owned = free || page !== null;
  const own = owned ? instancesOf(instances, page) : [];
  const instance = own.length > 0 ? shownInstance(own, selected, page) : undefined;

  const act = ({ what, key }: Asked) => {
    focusView(view);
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
  const choose = (key: string) => {
    select(page, key);
    focusView(view);
  };
  useCommands({ "claude.restart": instance && { run: () => ask("restart", instance.key) } });
  useInstanceKeys(own, instance, view, choose);

  const askedAbout = asked && own.find(({ key }) => key === asked.key);

  const tabs = own.map(
    ({ key, n, title, provider }): TabItem => ({
      ...{ id: key, title: title ?? t("tool.claude_n", { agent: ABOUT[provider].short, n }), icon: Bot },
    }),
  );
  const full = own.length >= PER_PAGE_MAX;
  const label = t(free ? "tool.free_new" : "tool.claude_new");
  const [menu, openMenu] = useMenu();
  const only = onlyAgent(preferences.providers) !== null;
  const entries = useAgentEntries(page);
  return (
    <ViewFrame
      view={view}
      // The screen takes the focus itself, once there is one.
      loading={instance?.state.phase === "kept" || instance?.state.phase === "starting"}
      items={() =>
        instance
          ? [
              {
                label: t("sessions.end"),
                disabled: !isRunning(instance),
                run: () => void window.acta.sessions.end(instance.key),
              },
              { label: t("terminal.close.confirm"), run: () => ask("close", instance.key) },
            ]
          : []
      }
      actions={
        <>
          {owned && (
            <IconButton
              icon={Plus}
              compact
              label={full ? t("tool.limit", { n: PER_PAGE_MAX }) : label}
              aria-disabled={full}
              onClick={(e) => full || (only ? void startSession(page) : openMenu(e.currentTarget, label, entries))}
              {...(!only && { "aria-haspopup": "menu" })}
            />
          )}
          {instance && (
            <IconButton
              icon={RotateCw}
              compact
              label={t("cmd.claude_restart", named(instance.provider))}
              onClick={() => ask("restart", instance.key)}
            />
          )}
        </>
      }
    >
      {menu}
      {own.length > 1 && (
        <TabStrip
          label={t(VIEW_NAMES[view])}
          tabs={tabs}
          active={instance?.key ?? ""}
          onSelect={choose}
          onClose={(key) => ask("close", key)}
        />
      )}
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
      {owned ? (
        <PageSession page={page} instance={instance} onRestart={(key) => ask("restart", key)} />
      ) : (
        <PageState
          title={t("terminal.title")}
          text={t("tool.no_owner")}
          action={<Button onClick={() => focusView("free_claude")}>{t("tool.free")}</Button>}
        />
      )}
      {asked && (
        <Confirm
          title={t(`terminal.${asked.what}.title`)}
          text={t(`terminal.${asked.what}.body`, askedAbout ? named(askedAbout.provider) : undefined)}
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
    </ViewFrame>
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
  const app = useApp();
  const { t } = app;
  const { live } = useSessions();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const folders = useFolders(page);
  const label = ownerLabel(t, page, useTitles()(page));
  const active = folders?.find((seen) => seen.active)?.folder;
  const cwd = instance && isRunning(instance) ? instance.cwd : null;
  const elsewhere = active && cwd !== null && active.path !== cwd;
  const changed = active && cwd !== null && instance?.rules === "changed";
  const requests = vaultAsks.use();
  const waits =
    instance && (ofLaunch(live, instance.token)?.state === "waiting" || isAsking(requests, instance.page, instance.n));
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
            const picked = folders.find(({ folder }) => folder.id === Number(id));
            if (picked && !picked.active) void activate(app, picked.folder.projectId, owner, picked.folder.id);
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
  const { t, preferences } = useApp();
  const { providers } = preferences;
  const start = (label: Key) =>
    onlyAgent(providers) ? (
      <Button data-autofocus onClick={() => void startSession(page)}>
        {t(label)}
      </Button>
    ) : (
      <span className="x-actions">
        {providers.map((agent, i) => (
          <Button
            key={agent}
            data-autofocus={i === 0 || undefined}
            onClick={() => void startSession(page, undefined, agent)}
          >
            {t("tool.start_with", named(agent))}
          </Button>
        ))}
      </span>
    );
  if (page === null) {
    return <PageState title={t("tool.free_title")} text={t("tool.free_body")} action={start("tool.free_start")} />;
  }
  return <NoPageSession page={page} action={start("tool.claude_start")} />;
}

function NoPageSession({ page, action }: { page: string; action: React.ReactNode }) {
  const { t } = useApp();
  const folders = useFolders(page);
  const active = folders?.find((seen) => seen.active)?.folder;
  const level_lower = levelWord(t, page);
  return (
    <PageState
      title={t("tool.claude_none", { level_lower })}
      text={
        active
          ? t("tool.claude_none_body", { level_lower, folder: folderName(active) })
          : folders && t("tool.claude_none_base", { folder: BASE_FOLDERS })
      }
      action={action}
    />
  );
}

/** One instance: its screen, or what keeps it from starting. */
function Session({ instance, onRestart }: { instance: Instance; onRestart: (key: string) => void }) {
  const { t } = useApp();
  const { key, page, state } = instance;
  const about = named(instance.provider);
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
      return <PageState title={t("status.claude.missing", about)} action={retry} />;
    case "failed":
      return <PageState title={t("terminal.failed", about)} action={retry} />;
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
  const asked = useFocusAsked();
  const { key, run, page } = instance;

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
    if (takesFocus(key, page) || takeFocus(viewOfPage(page))) screens.get(key)?.focus();
  }, [key, run, asked]);

  useEffect(() => {
    for (const screen of screens.values()) screen.setTextSize(terminalTextSize);
  }, [terminalTextSize]);

  return <div className="t-view" ref={box} />;
}

const goOn = (key: string, answer: Promise<void>) => {
  comeWithFocus(key);
  return answer;
};

/** No folder anywhere up the chain. */
function AskFolder({ instance: { key, page, provider } }: { instance: Instance }) {
  const { t } = useApp();
  const [save, setSave] = useState(true);
  const title = useTitles();
  const project = useProjectOf(page);
  const level = parsePage(page)?.level ?? "project";
  return (
    <PageState
      title={t("terminal.ask.title", named(provider))}
      text={t(`terminal.ask.${level}`, { name: title(page) })}
      action={
        <>
          <Checkbox checked={save} onChange={setSave}>
            {t("terminal.ask.save", { name: title(project) })}
          </Checkbox>
          {!save && <p>{t("terminal.ask.unsaved")}</p>}
          <Button variant="primary" onClick={() => void goOn(key, window.acta.sessions.chooseFolder(key, save))}>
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
function MissingFolder({ instance: { key, page, provider }, path }: { instance: Instance; path: string }) {
  const app = useApp();
  const { t } = app;
  const title = useTitles();
  const owner = parsePage(page);
  const others = useFolders(page ?? "")?.filter(({ active }) => !active) ?? [];
  if (!owner) return null;
  return (
    <PageState
      title={t("terminal.missing.title")}
      text={t(`terminal.missing.body.${owner.level}`, { ...named(provider), name: title(page) })}
      action={
        <>
          <p>{path}</p>
          <Button variant="primary" onClick={() => void goOn(key, window.acta.sessions.locate(key))}>
            {t("terminal.missing.locate")}
          </Button>
          {others.length > 0 && <p>{t("terminal.missing.other")}</p>}
          {others.map(({ folder }) => (
            <Button
              key={folder.id}
              {...tip(folder.path)}
              onClick={async () => {
                if (!(await activate(app, folder.projectId, owner, folder.id))) return;
                await goOn(key, window.acta.sessions.restart(key));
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
