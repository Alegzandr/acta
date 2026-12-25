/** The Files view (docs/design/components-repo.md 5.R.3): the working folder as it is on the disk, read-only. */

import { FileSymlink, FolderSymlink, Search, TriangleAlert } from "lucide-react";
import { type KeyboardEvent, type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { Match, Matches } from "../../core/files/tree.ts";
import type { Mark } from "../../core/git/repo.ts";
import { type Folder, folderName } from "../../core/model.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { iconOf } from "../commands/icons.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import { Button, FileNote, FileRow, type GitMark, Icon, PageState, TextField, ToolView, tip } from "../design/index.ts";
import { NOT_THE_PAGE } from "../tree/model.ts";
import type { MenuAction } from "../vault/use-menu.tsx";
import { claimFocus } from "../workbench/focus.ts";
import { fileCommands, type Target, useFileActions, useFileMenu } from "./file-menu.tsx";
import { Frame, isMod, useListFocus, useSlow } from "./frame.tsx";
import { Rows, type RowsHandle } from "./rows.tsx";
import { useFolders } from "./state.ts";
import { nameOf, parentOf, type TreeRow, visibleRows } from "./tree.ts";
import { useTree } from "./use-tree.ts";

const PAGE_ROWS = 12;
/** `--height-row-tree`. */
const ROW = 36;

export function markOf(t: Translate, mark: Mark, from?: string): GitMark {
  const words = {
    M: t("files.status.modified"),
    A: t("files.status.added"),
    U: t("files.status.untracked"),
    D: t("files.status.deleted"),
    R: t("files.status.renamed", { path: from ?? "" }),
    C: t("files.status.conflict"),
  };
  return { letter: mark, word: words[mark] };
}

/** Asked from the view menu, done by the tree under it. */
interface Commands {
  /** Absent outside a repository. */
  changedOnly: { shown: boolean; flip: () => void } | undefined;
  collapse(): void;
  refresh(): void;
}

export function FilesView() {
  const { t, preferences, setPreferences, toast } = useApp();
  const commands = useRef<Commands>(null);
  const [vsCode, setVsCode] = useState(false);
  useEffect(() => {
    void call("files.hasVsCode", null).then((result) => setVsCode("ok" in result && result.ok));
  }, []);
  const { shown } = useFolders("files");
  const flipIgnored = () => setPreferences((p) => ({ filesIgnored: !p.filesIgnored }));
  const collapse = () => commands.current?.collapse();
  const refresh = () => commands.current?.refresh();
  const openVsCode = async (folder: number) => {
    if (!(await window.acta.openInVsCode(folder))) toast(t("folders.vscode_failed"), "error");
  };
  useCommands({
    "files.refresh": shown && { run: refresh },
    "files.collapse": shown && { run: collapse },
    "files.ignored": shown && { run: flipIgnored, args: { shown: Number(preferences.filesIgnored) } },
    "folder.vscode": shown && { run: () => void openVsCode(shown.id), disabled: !vsCode },
    "files.changed_only": shown && {
      run: () => commands.current?.changedOnly?.flip(),
      // Asked when it is read: the tree under it knows.
      get args() {
        return { shown: Number(commands.current?.changedOnly?.shown ?? false) };
      },
      get disabled() {
        return !commands.current?.changedOnly;
      },
    },
  });
  const items = (folder: Folder): MenuAction[] => [
    ...(commands.current?.changedOnly
      ? [
          {
            label: t("files.changed_only"),
            icon: iconOf("files.changed_only"),
            checked: commands.current.changedOnly.shown,
            run: commands.current.changedOnly.flip,
          },
        ]
      : []),
    {
      label: t("files.show_ignored"),
      icon: iconOf("files.ignored"),
      checked: preferences.filesIgnored,
      run: flipIgnored,
    },
    { label: t("files.collapse_all"), icon: iconOf("files.collapse"), run: collapse },
    { label: t("files.refresh"), icon: iconOf("files.refresh"), keys: "F5", run: refresh },
    ...(vsCode
      ? [{ label: t("folders.open_vscode"), icon: iconOf("folder.vscode"), run: () => void openVsCode(folder.id) }]
      : []),
  ];
  return (
    <Frame view="files" items={items}>
      {(folder, page) => <FolderFiles folder={folder} page={page} commands={commands} />}
    </Frame>
  );
}

interface FolderFilesProps {
  folder: Folder;
  page: string;
  commands: { current: Commands | null };
}

function FolderFiles({ folder, page, commands }: FolderFilesProps) {
  const { t } = useApp();
  const files = useTree(folder.id);
  const { tree } = files;
  const actions = useFileActions(folder, page, "files");
  const inRepo = tree.marks !== null;
  const { open: openMenu, menu } = useFileMenu(actions, inRepo, "files");
  const search = useSearch(folder.id);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLSpanElement>(null);
  const rowsHandle = useRef<RowsHandle>(null);
  const focus = useListFocus(list);
  const slow = useSlow(!tree.dirs.has("") && tree.problem === null);
  const [result, setResult] = useState(0);

  const { found } = search;
  const rows = found ? [] : visibleRows(files.shown.dirs, files.shown.open);
  const paths = found ? found.matches.map(({ path }) => path) : rows.map(({ path }) => path);
  const at = found ? Math.min(result, paths.length - 1) : tree.cursor === null ? -1 : paths.indexOf(tree.cursor);

  // A file revealed from elsewhere comes into view once its folders are read.
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the cursor's place is known, not when it moves
  useEffect(() => {
    if (at >= 0) rowsHandle.current?.show(at);
  }, [tree.cursor, at >= 0, found === null, tree.revealed]);
  const { changedOnly } = files;
  useEffect(() => {
    const flip = () => files.setChangedOnly(!changedOnly);
    commands.current = {
      changedOnly: inRepo ? { shown: changedOnly, flip } : undefined,
      collapse: files.collapse,
      refresh: () => void files.refresh(),
    };
  });

  // Shown here from elsewhere: a search would hide it.
  const { revealed, reached } = tree;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each file shown
  useEffect(() => {
    if (reached === revealed) return;
    if (found) return search.setQuery("");
    if (at < 0) return;
    files.reached();
    focus.focus();
  }, [revealed, at >= 0, found === null]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: once there are rows
  useEffect(() => {
    if (paths.length > 0 && claimFocus("files")) focus.focus();
  }, [paths.length > 0]);

  const input = () => field.current?.querySelector("input");
  const closeSearch = () => {
    search.setQuery("");
    setResult(0);
    focus.focus();
  };
  const step = (to: number) => {
    const next = Math.max(0, Math.min(to, paths.length - 1));
    const path = paths[next];
    if (path === undefined) return;
    if (found) setResult(next);
    else files.select(path);
    rowsHandle.current?.show(next);
  };
  const isGone = (path: string) => tree.marks?.[path]?.mark === "D";
  const activate = (path: string, event = { newTab: false }) => {
    const row = rows[paths.indexOf(path)];
    if (row?.note) return;
    if (row?.open !== undefined) return files.toggle(path);
    // Of a deleted file there is only what was taken out.
    if (isGone(path)) void actions.showChanges(path, event);
    else actions.open(path, event);
    if (found) {
      closeSearch();
      files.reveal(path);
    } else files.select(path);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const path = paths[at];
    const row = rows[at];
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
    const enter = e.key === "Enter" && !e.shiftKey && !e.altKey;
    const moves: Record<string, number> = {
      ArrowDown: at + 1,
      ArrowUp: at - 1,
      Home: 0,
      End: paths.length - 1,
      PageDown: at + PAGE_ROWS,
      PageUp: at - PAGE_ROWS,
    };
    const move = moves[e.key];
    if (plain && move !== undefined) {
      if (found && e.key === "ArrowUp" && at <= 0) input()?.focus();
      else step(move);
    } else if (enter && (plain || isMod(e))) path !== undefined && activate(path, { newTab: isMod(e) });
    else if (plain && e.key === "Escape" && found) closeSearch();
    else if (plain && e.key === "F5") void files.refresh();
    else if (plain && e.key === "ArrowRight" && row) {
      if (row.open === false) files.toggle(row.path);
      else if (row.open) step(at + 1);
    } else if (plain && e.key === "ArrowLeft" && row) {
      if (row.open) files.toggle(row.path);
      else if (parentOf(row.path)) step(paths.indexOf(parentOf(row.path)));
    } else if (isMod(e) && !e.altKey && e.key.toLowerCase() === "f") input()?.select();
    else if (isMod(e) && !e.altKey && e.key.toLowerCase() === "c" && path !== undefined && !row?.note) {
      if (e.shiftKey) actions.copyRelative(path);
      else actions.copy(path);
    } else if ((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu") {
      const row = list.current?.querySelector<HTMLElement>("[aria-selected=true]");
      if (row) menuOf(at, row);
    } else if (plain && e.key.length === 1 && e.key.trim()) {
      search.setQuery(e.key);
      input()?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const targetAt = (i: number): Target | null => {
    const path = paths[i];
    if (path === undefined || rows[i]?.note) return null;
    const isDir = rows[i]?.open !== undefined;
    return { path, isDir, changed: tree.marks?.[path] !== undefined, gone: isGone(path) };
  };
  useCommands({ ...NOT_THE_PAGE, ...fileCommands(actions, targetAt(at), inRepo, "files") }, list);
  const menuOf = (i: number, anchor: HTMLElement | { x: number; y: number }) => {
    const target = targetAt(i);
    if (target) void openMenu(target, anchor);
  };
  const onContextMenu = (e: MouseEvent) => {
    const row = (e.target as Element).closest<HTMLElement>("[data-row]");
    if (!row) return;
    e.preventDefault();
    const i = Number(row.dataset.row);
    step(i);
    menuOf(i, { x: e.clientX, y: e.clientY });
  };

  const git = (path: string) => {
    const mark = tree.marks?.[path];
    return mark && markOf(t, mark.mark, mark.from);
  };
  const row = (i: number) => {
    const selected = i === at;
    const match = found?.matches[i];
    if (match) {
      return (
        <div key={match.path} data-row={i} {...tip(match.path)}>
          <FileRow
            name={<Matched {...match} />}
            path={parentOf(match.path)}
            mark={git(match.path)}
            selected={selected}
            focused={selected}
            onOpen={(event) => activate(match.path, event)}
          />
        </div>
      );
    }
    const at_ = rows[i] as TreeRow;
    const { path, depth, entry, open, note } = at_;
    if (!entry || note) {
      const parent = path.slice(0, -1);
      return <Note key={path} row={at_} onRetry={() => files.retry(parent)} />;
    }
    const link = entry.kind === "dir" ? FolderSymlink : FileSymlink;
    return (
      <div key={path} data-row={i} {...tip(path)}>
        <FileRow
          name={entry.name}
          depth={depth}
          open={open}
          icon={entry.link ? link : undefined}
          mark={entry.ignored ? undefined : git(path)}
          dim={entry.ignored || isGone(path)}
          selected={selected}
          focused={selected}
          onOpen={(event) => activate(path, event)}
        />
      </div>
    );
  };

  const name = folderName(folder);
  if (tree.problem !== null) {
    const missing = tree.problem === "ENOENT" || tree.problem === "ENOTDIR";
    return (
      <PageState
        title={missing ? t("files.not_found", { folder: name }) : t("files.read_failed")}
        text={folder.path}
        action={<Button onClick={() => void files.refresh()}>{t("common.try_again")}</Button>}
      />
    );
  }
  const count = found ? found.matches.length : rows.length;
  const root = files.shown.dirs.get("");
  return (
    <ToolView
      tools={
        <span ref={field} className="r-field">
          <TextField
            icon={Search}
            placeholder={t("files.filter_placeholder")}
            aria-label={t("files.filter_placeholder")}
            value={search.query}
            onChange={(e) => {
              setResult(0);
              search.setQuery(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              const first = paths[Math.max(0, at)];
              if (e.key === "Escape") closeSearch();
              else if (e.key === "ArrowDown") focus.focus();
              else if (e.key === "Enter" && found && first !== undefined) activate(first);
              else return;
              e.preventDefault();
            }}
          />
        </span>
      }
    >
      <div
        ref={list}
        className="r-list"
        role="tree"
        aria-label={t("view.files")}
        tabIndex={at === -1 ? 0 : -1}
        onKeyDown={onKeyDown}
        onContextMenu={onContextMenu}
        onFocus={focus.onFocus}
      >
        <Rows ref={rowsHandle} count={count} height={ROW} onDrawn={focus.keep}>
          {row}
        </Rows>
      </div>
      {found ? (
        <SearchNotes found={found} query={search.query} />
      ) : (
        <>
          {slow && <FileNote>{t("files.loading")}</FileNote>}
          {root && "entries" in root && root.entries.length === 0 && (
            <FileNote>{changedOnly ? t("files.no_changes", { folder: name }) : t("files.empty_folder")}</FileNote>
          )}
        </>
      )}
      {menu}
    </ToolView>
  );
}

function Note({ row: { depth, note }, onRetry }: { row: TreeRow; onRetry: () => void }) {
  const { t } = useApp();
  const words = {
    loading: t("files.loading"),
    empty: t("files.empty_folder"),
    outside: t("files.link_outside"),
    failed: t("files.read_failed"),
  };
  return (
    <FileNote depth={depth}>
      {note === "failed" && <Icon of={TriangleAlert} />}
      <span className="a-truncate">{note && words[note]}</span>
      {note === "failed" && (
        <Button variant="ghost" compact onClick={onRetry}>
          {t("common.try_again")}
        </Button>
      )}
    </FileNote>
  );
}

function SearchNotes({ found, query }: { found: Matches; query: string }) {
  const { t } = useApp();
  const { matches, total, capped } = found;
  return (
    <>
      {total === 0 && <FileNote>{t("files.no_match", { query })}</FileNote>}
      {total > matches.length && <FileNote>{t("files.matches_more", { shown: matches.length, n: total })}</FileNote>}
      {capped && <FileNote>{t("files.search_capped")}</FileNote>}
    </>
  );
}

/** A result's name, the letters asked for marked. */
function Matched({ path, positions }: Match) {
  const start = path.length - nameOf(path).length;
  const marked = new Set(positions);
  const parts: ReactNode[] = [];
  for (let i = start; i < path.length; ) {
    const on = marked.has(i);
    let end = i + 1;
    while (end < path.length && marked.has(end) === on) end++;
    const text = path.slice(i, end);
    parts.push(on ? <mark key={i}>{text}</mark> : text);
    i = end;
  }
  return parts;
}

/** `found`: null while nothing is asked. What is shown stays until the next answer. */
function useSearch(folder: number) {
  const ignored = useApp().preferences.filesIgnored;
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Matches | null>(null);
  const walked = useRef(false);
  const wanted = query.trim();
  useEffect(() => {
    if (!wanted) {
      walked.current = false;
      setFound(null);
      return;
    }
    let stale = false;
    // The folder is walked again each time a search starts, not at each letter.
    const fresh = !walked.current;
    walked.current = true;
    void call("files.search", { folder, query: wanted, ignored, fresh }).then((result) => {
      if (!stale && "ok" in result) setFound(result.ok);
    });
    return () => {
      stale = true;
    };
  }, [folder, wanted, ignored]);
  return { query, setQuery, found };
}
