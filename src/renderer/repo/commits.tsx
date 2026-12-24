/** The Commits view (docs/design/components-repo.md 5.R.5): the history of the working folder's repository. */
import { ChevronDown, GitBranch, GitGraph, Search, X } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { WireError } from "../../core/error.ts";
import { type GraphRow, lanesOf } from "../../core/git/graph.ts";
import type { Commit, Refs } from "../../core/git/log.ts";
import { type Folder, folderName } from "../../core/model.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { clockTime, compactTime, dateText } from "../../shared/i18n/time.ts";
import { useApp } from "../context.ts";
import {
  Button,
  CommitRow,
  CommitsView as CommitsFrame,
  FileNote,
  Icon,
  Menu,
  type MenuEntry,
  PageState,
  type Ref,
  TextField,
  tip,
} from "../design/index.ts";
import { CHANGES, DetailsPane, type Pick, short } from "./details.tsx";
import { Frame, isMod, useListFocus, useSlow } from "./frame.tsx";
import { type Range, Rows, type RowsHandle } from "./rows.tsx";
import { filtersOf, NO_FILTERS, perFolder } from "./state.ts";
import { type Log, rootPath, useLog } from "./use-log.ts";

const PAGE_ROWS = 12;
/** `--height-row`. */
const ROW = 28;
/** The next page is read this many rows before the end. */
const AHEAD = 200;
const TYPING_MS = 250;
const DETAILS = { min: 300, max: 520 };
/** As the core waits for a page. */
const LOG_SECONDS = 10;

const cursorOf = perFolder<Pick | null>(() => null);

export function CommitsView() {
  const { t } = useApp();
  const refresh = useRef<(() => void) | null>(null);
  return (
    <Frame
      view="commits"
      icon={GitGraph}
      items={() => [{ entry: { id: "refresh", label: t("files.refresh") }, run: () => refresh.current?.() }]}
    >
      {(folder, page) => <FolderCommits folder={folder} page={page} refresh={refresh} />}
    </Frame>
  );
}

/** A branch and its upstream on the same commit are one chip; the current branch comes first. */
export function chipsOf(t: Translate, commit: Commit, { branch, upstreams }: Refs): Ref[] {
  const remotes = new Set(commit.refs.filter(({ kind }) => kind === "remote").map(({ name }) => name));
  const merged = new Set<string>();
  const chips = commit.refs.map(({ kind, name }): Ref => {
    const upstream = kind === "branch" ? upstreams[name] : undefined;
    const together = upstream !== undefined && remotes.has(upstream);
    if (together) merged.add(upstream);
    return {
      name,
      kind,
      ...(kind === "branch" && name === branch && { head: true }),
      ...(together && { upstream: t("commits.with_upstream", { branch: name, upstream }) }),
    };
  });
  return chips
    .filter(({ kind, name }) => kind !== "remote" || !merged.has(name))
    .sort((a, b) => Number(b.head ?? false) - Number(a.head ?? false));
}

interface FolderCommitsProps {
  folder: Folder;
  page: string;
  refresh: { current: (() => void) | null };
}

function FolderCommits({ folder, page, refresh }: FolderCommitsProps) {
  const { t, preferences, setPreferences } = useApp();
  const { language, commitsDetails } = preferences;
  const kept = filtersOf(folder.id);
  const filters = kept.use();
  const cursor = cursorOf(folder.id);
  const picked = cursor.use();
  const rowsHandle = useRef<RowsHandle>(null);
  const view = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const focus = useListFocus(list);
  const [opened, setOpened] = useState(false);
  const { log, error, loading, moreFailed, loadMore, reload } = useLog(
    folder.id,
    filters,
    () => rowsHandle.current?.seen().to ?? 0,
  );
  const slow = useSlow(loading && !log);
  useEffect(() => {
    refresh.current = () => void reload(rowsHandle.current?.seen().to);
  });

  const changed = log?.state.changed ?? 0;
  const withChanges = changed > 0 && !filters.text && !filters.select.startsWith("refs/");
  const offset = withChanges ? 1 : 0;
  const commits = log?.commits ?? [];
  const count = offset + commits.length;
  const picks = usePicks(log);
  const indexOf = (pick: Pick) => {
    if (pick === CHANGES) return withChanges ? 0 : -1;
    const at = picks.get(pick);
    return at === undefined ? -1 : at + offset;
  };
  const pickAt = (i: number) => (withChanges && i === 0 ? CHANGES : commits[i - offset]?.id);
  // Its commit is gone, or filtered out: HEAD, else the first one.
  const known = picked === null ? -1 : indexOf(picked);
  const fallback =
    Math.max(
      0,
      commits.findIndex(({ head }) => head),
    ) + offset;
  const at = count === 0 ? -1 : known === -1 ? Math.min(fallback, count - 1) : known;
  const pick = (at >= 0 && pickAt(at)) || null;

  // Another history starts where its cursor is.
  const placed = useRef<unknown>(null);
  useEffect(() => {
    if (!log || loading || placed.current === filters) return;
    placed.current = filters;
    rowsHandle.current?.show(Math.max(0, at));
  });

  const step = (to: number) => {
    const next = Math.max(0, Math.min(to, count - 1));
    const id = pickAt(next);
    if (!id) return;
    cursor.set(id);
    rowsHandle.current?.show(next);
  };
  const back = () => {
    setOpened(false);
    // The list is back in the page after this render.
    requestAnimationFrame(focus.focus);
  };
  const open = () => {
    setOpened(true);
    requestAnimationFrame(() => {
      if (list.current?.offsetParent === null)
        view.current?.querySelector<HTMLElement>(".a-commit-back button")?.focus();
    });
  };
  const input = () => view.current?.querySelector("input");

  const onKeyDown = (e: KeyboardEvent) => {
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const moves: Record<string, number> = {
      ArrowDown: at + 1,
      j: at + 1,
      ArrowUp: at - 1,
      k: at - 1,
      Home: 0,
      End: count - 1,
      PageDown: at + PAGE_ROWS,
      PageUp: at - PAGE_ROWS,
    };
    const move = moves[key];
    if (plain && move !== undefined) step(move);
    else if (plain && key === "Enter") open();
    else if (plain && key === "F5") refresh.current?.();
    else if (key === "/" || (isMod(e) && !e.altKey && key === "f")) input()?.select();
    else if (isMod(e) && !e.shiftKey && !e.altKey && key === "c" && pick && pick !== CHANGES) {
      window.acta.copyText(pick);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  if (error && !log && (filters.select === "all" || error.data.problem !== "branch_not_found")) {
    return <Failed error={error} folder={folderName(folder)} onRetry={() => void reload()} />;
  }

  const refs = log?.state.refs;
  // The line from the changes to HEAD, drawn when they are neighbours.
  const joined = withChanges && commits[0]?.head;
  const drawnLanes = { of: null as Range | null, lanes: 1 };
  const lanesIn = (drawn: Range) => {
    if (drawnLanes.of !== drawn) {
      const rows = log?.rows.slice(Math.max(0, drawn.from - offset), Math.max(0, drawn.to - offset)) ?? [];
      drawnLanes.of = drawn;
      drawnLanes.lanes = rows.reduce((most, row) => Math.max(most, lanesOf(row)), 1);
    }
    return drawnLanes.lanes;
  };
  const row = (i: number, drawn: Range) => {
    const lanes = lanesIn(drawn);
    const onOpen = () => {
      cursor.set(pickAt(i) ?? null);
      open();
    };
    if (withChanges && i === 0) {
      return (
        <CommitRow
          key={CHANGES}
          graph={{ lane: 0, node: "changes", lines: joined ? [{ part: "out", lane: 0 }] : [] }}
          lanes={lanes}
          subject={t("commits.uncommitted")}
          author={String(changed)}
          label={`${t("commits.uncommitted")}, ${t("commits.files_changed", { n: changed })}`}
          selected={at === 0}
          onOpen={onOpen}
        />
      );
    }
    const commit = commits[i - offset] as Commit;
    const graph = log?.rows[i - offset] as GraphRow;
    const chips = refs ? chipsOf(t, commit, refs) : [];
    const date = compactTime(language, commit.time);
    const words = [
      t(commit.parents.length > 1 ? "commits.merge" : "commits.commit"),
      ...[short(commit.id), commit.subject, commit.author, date],
      ...chips.map(({ name, upstream }) => upstream ?? name),
    ];
    return (
      <CommitRow
        key={commit.id}
        graph={joined && i === 1 ? { ...graph, lines: [...graph.lines, { part: "in", lane: graph.lane }] } : graph}
        lanes={lanes}
        refs={chips}
        subject={commit.subject}
        author={commit.author}
        date={date}
        fullDate={t("time.datetime", {
          date: dateText(language, new Date(commit.time)),
          time: clockTime(commit.time),
        })}
        hash={short(commit.id)}
        label={words.join(", ")}
        selected={i === at}
        onOpen={onOpen}
      />
    );
  };

  const selected = commits[at - offset];
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only takes the keys that leave the details
    <div
      ref={view}
      className="r-view"
      data-flat={filters.text ? "" : undefined}
      onKeyDown={(e) => {
        const typing = e.target instanceof HTMLInputElement;
        if (!opened || typing || (e.key !== "Escape" && e.key !== "Backspace")) return;
        e.preventDefault();
        back();
      }}
    >
      <CommitsFrame
        opened={opened}
        onBack={back}
        detailsWidth={commitsDetails || undefined}
        onResize={(delta) => {
          const now = view.current?.querySelector(".a-commit-details")?.clientWidth ?? DETAILS.min;
          setPreferences(({ commitsDetails: width }) => ({
            commitsDetails: Math.min(DETAILS.max, Math.max(DETAILS.min, (width || now) - delta)),
          }));
        }}
        onResetWidth={() => setPreferences({ commitsDetails: 0 })}
        tools={
          <Tools
            folder={folder.id}
            log={log}
            onLeave={(e) => {
              e.preventDefault();
              focus.focus();
            }}
          />
        }
        details={
          <DetailsPane
            folder={folder}
            page={page}
            pick={pick}
            changed={changed}
            refs={selected && refs ? chipsOf(t, selected, refs) : []}
            onParent={(id) => indexOf(id) >= 0 && step(indexOf(id))}
          />
        }
      >
        {/* biome-ignore lint/a11y/useSemanticElements: a group of options is not a fieldset */}
        <div
          ref={list}
          className="r-list"
          role="group"
          aria-label={t("view.commits")}
          tabIndex={at === -1 ? 0 : -1}
          onKeyDown={onKeyDown}
          onFocus={focus.onFocus}
        >
          <Rows
            ref={rowsHandle}
            count={count}
            height={ROW}
            anchor={{ key: (i) => pickAt(i) ?? "", find: indexOf }}
            onDrawn={({ to }) => to + AHEAD > count && !moreFailed && void loadMore()}
          >
            {row}
          </Rows>
        </div>
        {slow && <FileNote>{t("commits.loading")}</FileNote>}
        {moreFailed && (
          <FileNote>
            {t("commits.more_failed")}
            <Button variant="ghost" compact onClick={() => void loadMore()}>
              {t("common.retry")}
            </Button>
          </FileNote>
        )}
        {log?.capped && !moreFailed && <FileNote>{t("commits.capped")}</FileNote>}
        {!loading && count === 0 && <Empty folder={folder.id} log={log} />}
      </CommitsFrame>
    </div>
  );
}

/** Where each commit is in the list. */
function usePicks(log: Log | null): Map<Pick, number> {
  const held = useRef<{ commits: Commit[] | null; at: Map<Pick, number> }>({ commits: null, at: new Map() });
  const commits = log?.commits ?? null;
  if (held.current.commits !== commits) {
    held.current = { commits, at: new Map(commits?.map(({ id }, i) => [id, i])) };
  }
  return held.current.at;
}

function Failed({ error, folder, onRetry }: { error: WireError; folder: string; onRetry: () => void }) {
  const { t } = useApp();
  const retry = <Button onClick={onRetry}>{t("common.retry")}</Button>;
  switch (error.data.problem) {
    case "not_a_repository":
      return <PageState title={t("commits.not_repo", { folder })} />;
    case "ENOENT":
      return <PageState title={t("files.not_found", { folder })} action={retry} />;
    case "no_git":
      return <PageState title={t("folders.git.err.no_git")} action={retry} />;
    case "timed_out":
      return <PageState title={t("commits.timed_out", { seconds: LOG_SECONDS })} action={retry} />;
    default:
      return <PageState title={t("commits.failed", { message: error.message })} action={retry} />;
  }
}

function Empty({ folder, log }: { folder: number; log: Log | null }) {
  const { t } = useApp();
  const filters = filtersOf(folder);
  const { select, text, path } = filters.use();
  const filtered = select !== "all" || text || (log && rootPath(log.state.prefix, path) !== null);
  if (!filtered) return <PageState title={t("commits.empty")} />;
  return (
    <PageState
      title={t("commits.no_match")}
      action={<Button onClick={() => filters.set({ ...NO_FILTERS, path: null })}>{t("commits.clear_filters")}</Button>}
    />
  );
}

/** The end of a long path: what tells it from the others. */
export function shortPath(path: string, most = 36): string {
  if (path.length <= most) return path;
  const tail = path.slice(-most);
  const cut = tail.indexOf("/");
  return `…${cut === -1 ? tail : tail.slice(cut)}`;
}

interface ToolsProps {
  folder: number;
  log: Log | null;
  /** Back to the list. */
  onLeave: (e: KeyboardEvent) => void;
}

function Tools({ folder, log, onLeave }: ToolsProps) {
  const { t } = useApp();
  const kept = filtersOf(folder);
  const filters = kept.use();
  const [typed, setTyped] = useState(filters.text);
  const [menu, setMenu] = useState<HTMLElement | null>(null);

  // Cleared, or asked for another history, from elsewhere.
  useEffect(() => setTyped((now) => (now.trim() === filters.text ? now : filters.text)), [filters.text]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once the typing rests
  useEffect(() => {
    const text = typed.trim();
    if (text === filters.text) return;
    const timer = window.setTimeout(() => kept.set({ ...kept.get(), text }), TYPING_MS);
    return () => window.clearTimeout(timer);
  }, [typed]);

  const refs = log?.state.refs;
  const current = refs?.branch ? t("commits.current_branch", { branch: refs.branch }) : t("commits.current_commit");
  const { select } = filters;
  const chosen =
    select === "all"
      ? t("commits.all_branches")
      : select === "head"
        ? current
        : select.replace(/^refs\/(heads|remotes)\//, "");
  const group = (kind: "branch" | "remote", root: string): MenuEntry[] =>
    (refs?.refs ?? [])
      .filter((ref) => ref.kind === kind)
      .map(({ name }) => ({ id: root + name, label: name, checked: select === root + name }));
  const [local, remote] = [group("branch", "refs/heads/"), group("remote", "refs/remotes/")];
  const items: MenuEntry[] = [
    { id: "all", label: t("commits.all_branches"), checked: select === "all" },
    { id: "head", label: current, checked: select === "head" },
    ...(local.length + remote.length > 0 ? (["line"] as const) : []),
    ...(local.length > 0 ? [{ id: "local", label: t("folders.git.local"), submenu: local }] : []),
    ...(remote.length > 0 ? [{ id: "remote", label: t("folders.git.remote"), submenu: remote }] : []),
  ];
  const path = log && rootPath(log.state.prefix, filters.path);
  return (
    <>
      <button type="button" className="a-chip r-branch" aria-haspopup="menu" onClick={(e) => setMenu(e.currentTarget)}>
        <Icon of={GitBranch} size={14} />
        <span className="a-truncate">{chosen}</span>
        <Icon of={ChevronDown} size={14} />
      </button>
      <TextField
        icon={Search}
        placeholder={t("commits.filter_placeholder")}
        aria-label={t("commits.filter_placeholder")}
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || (e.key === "Escape" && !typed)) onLeave(e);
          else if (e.key === "Escape") setTyped("");
        }}
      />
      {path && (
        <span className="a-chip-group r-path">
          <span className="a-chip" data-set="" {...tip(t("commits.path_tip", { path }))}>
            {shortPath(path)}
          </span>
          <button
            type="button"
            className="a-chip-clear"
            aria-label={t("commits.clear_path")}
            {...tip(t("commits.clear_path"))}
            onClick={() => kept.set({ ...filters, path: null })}
          >
            <Icon of={X} size={14} />
          </button>
        </span>
      )}
      {menu && (
        <Menu
          label={t("folders.git.branch_tip")}
          items={items}
          anchor={menu}
          onPick={(id) => {
            setMenu(null);
            kept.set({ ...filters, select: id as typeof select });
          }}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}
