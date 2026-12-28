/**
 * The tree of projects: what is drawn of it, and what the keys, the pointer and
 * the menu do to a row. Its rows are drawn while they are in view.
 */
import { Clock, ClockAlert, Inbox, KeyRound, Library, Plus } from "lucide-react";
import { type KeyboardEvent, type MouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { ProjectTree } from "../../core/model.ts";
import { sameRoute } from "../../shared/route.ts";
import { here, pageOf } from "../../shared/sessions.ts";
import { iconOf } from "../commands/icons.ts";
import { useCommandItem } from "../commands/menu-item.ts";
import { type CommandHandlers, useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Icon, TreeRow as Row, tip, UnreadDot } from "../design/index.ts";
import { due, today } from "../format.ts";
import { useMark } from "../marks.ts";
import { NoProject } from "../no-project.tsx";
import { usePlaces } from "../places.ts";
import { remove, rename, reorderTo } from "../record/actions.ts";
import {
  epicActions,
  priorityActions,
  type RecordFacts,
  recordCommands,
  statusActions,
  topicClosed,
  useRecordPickers,
} from "../record/facts.tsx";
import { useRecordMenu } from "../record/record-menu.ts";
import { TitleEdit } from "../record/text-edit.tsx";
import { SessionGlyph } from "../session-glyph.tsx";
import { useSessions } from "../sessions.ts";
import { isAsking, vaultAsks } from "../vault/requests.ts";
import { type MenuAction, useMenu } from "../vault/use-menu.tsx";
import { focusPage, takeFocus, useFocusAsked } from "../workbench/focus.ts";
import { useNewRecords } from "../workbench/new-records.ts";
import { hasView } from "../workbench/views.ts";
import { useRowDrag } from "./drag.tsx";
import {
  drawn,
  dueMark,
  type Folds,
  hasNewImport,
  isUnread,
  layRows,
  NO_RECORD,
  neighbourPlace,
  ownerOf,
  parentIndex,
  placeOf,
  routeOf,
  startingWith,
  sticky,
  type TreeRow,
  titleOf,
  treeRows,
} from "./model.ts";
import { useCursor, useReveal, useSeen } from "./place.ts";
import "./tree.css";

const TYPING_MS = 1000;
const NO_TREES: ProjectTree[] = [];
const PLACES = { inbox: Inbox, knowledge: Library, vault: KeyRound } as const;
const PLACE_NAMES = { inbox: "tree.inbox", knowledge: "tree.knowledge", vault: "vault.title" } as const;

const toggled = (keys: string[], key: string) =>
  keys.includes(key) ? keys.filter((one) => one !== key) : [...keys, key];
const ROWS = ".w-tree-rows > [data-row]";
/** Under the tree: the pages of no project. */
const pinnedRows = (box: HTMLElement | null) => [
  ...(box?.closest(".a-sidebar")?.querySelectorAll<HTMLElement>(".a-tree-pinned .a-tree-row") ?? []),
];
/** The keys of those: up into the tree, down to the last. */
export function onPinnedKeyDown(e: KeyboardEvent<HTMLElement>): void {
  if (e.altKey || e.shiftKey) return;
  const rows = pinnedRows(e.currentTarget);
  const at = rows.indexOf(e.target as HTMLElement);
  const row = rows[at];
  if (!row) return;
  if (e.key === "Enter") {
    const { ctrlKey, metaKey } = e;
    row.dispatchEvent(new window.MouseEvent("click", { ctrlKey, metaKey, bubbles: true }));
    setTimeout(focusPage);
  } else if (e.ctrlKey || e.metaKey) return;
  else if (e.key === " ") row.click();
  else if (e.key === "ArrowDown" || e.key === "j") rows[at + 1]?.focus();
  else if ((e.key === "ArrowUp" || e.key === "k") && at > 0) rows[at - 1]?.focus();
  else if (e.key === "ArrowUp" || e.key === "k") {
    // Its last row may not be drawn yet: the tree goes there by itself.
    const entry = e.currentTarget.closest(".a-sidebar")?.querySelector(`${ROWS} > [tabindex="0"]`);
    entry?.dispatchEvent(new window.KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
  } else return;
  e.preventDefault();
  e.stopPropagation();
}

/** A title too long for its row is said whole on hover. */
function tipOfCutTitle(e: { target: EventTarget }): void {
  const title = (e.target as Element).closest<HTMLElement>(".a-tree-title");
  if (!title) return;
  // Its end may be under the buttons of the row.
  const text = document.createRange();
  text.selectNodeContents(title);
  const button = title.parentElement?.querySelector(".a-tree-more, .a-tree-add");
  const isUnder = button && text.getBoundingClientRect().right > button.getBoundingClientRect().left;
  if (isUnder || title.scrollWidth > title.clientWidth) title.dataset.tip = title.textContent ?? "";
  else delete title.dataset.tip;
}

export function Tree() {
  const app = useApp();
  const { t, route, preferences, setPreferences, go } = app;
  const { data } = useQuery("records.trees", null);
  const trees = data ?? NO_TREES;
  useMark("tree", data !== undefined);
  const vaults = useQuery("vault.projects", null).data;
  const unread = useQuery("seen.unread", null).data;
  const { live } = useSessions();
  const requests = vaultAsks.use();
  const places = usePlaces();
  const records = useNewRecords();
  const item = useCommandItem();
  const recordMenu = useRecordMenu();
  const [menu, openMenu] = useMenu();
  const [pickers, pick] = useRecordPickers();
  const [naming, setNaming] = useState<string | null>(null);

  const { folded, unfolded } = preferences;
  const folds = useMemo<Folds>(() => ({ folded, unfolded }), [folded, unfolded]);
  const knowledge = hasView("knowledge");
  const rows = useMemo(
    () => treeRows(trees, folds, { vaults: vaults ?? [], knowledge }),
    [trees, folds, vaults, knowledge],
  );
  const laid = useMemo(() => layRows(rows), [rows]);
  const box = useRef<HTMLDivElement>(null);
  const seen = useSeen(box, rows, laid, data !== undefined);
  const open = placeOf(trees, route);
  const { cursor, at, setCursor, focusRow } = useCursor(rows, laid, box);
  useReveal({ trees, folds, route, rows, laid, box, unfold: setPreferences, onFound: setCursor });
  const asked = useFocusAsked();
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs again each time the focus is asked for
  useEffect(() => {
    const key = open.key !== null && rows.some((row) => row.key === open.key) ? open.key : cursor;
    if (key !== null && takeFocus("projects")) focusRow(key);
  }, [asked, rows]);

  const toggle = (row: TreeRow) =>
    setPreferences((p) =>
      row.kind === "closed" ? { unfolded: toggled(p.unfolded, row.key) } : { folded: toggled(p.folded, row.key) },
    );
  const openRow = (row: TreeRow, how?: { newTab: boolean }) => {
    const to = routeOf(row);
    if (to) go(to, how);
    else if (row.kind === "new") records.newTopicIn({ projectId: row.projectId, epicId: row.epicId });
    else toggle(row);
  };
  const drag = useRowDrag({ trees, rows, laid, box });

  // ---- what is done to the row that has the keyboard ----

  const rowElement = (key: string) => box.current?.querySelector<HTMLElement>(`[data-row="${key}"] > *`) ?? null;
  const rectOf = (key: string) => (rowElement(key) ?? (box.current as HTMLElement)).getBoundingClientRect();
  function handlersOf(row: TreeRow | undefined): CommandHandlers {
    const owner = ownerOf(row);
    if (!row || !owner || !("record" in row) || "topics" in row) return {};
    const { projectId, key } = row;
    const own = { owner, projectId };
    const { dueOn } = row.record;
    const topic = row.kind === "topic" ? row.record : null;
    const reporting = row.kind === "project" ? null : row.record;
    const record: RecordFacts = {
      ...{ ...own, dueOn, epicId: topic?.epicId ?? (row.kind === "epic" ? row.record.id : null) },
      ...{
        status: topic?.status ?? null,
        priority: topic?.priority ?? null,
        closed: topic ? topicClosed(topic.status) : false,
      },
      report: reporting && { to: reporting.reportTo, at: reporting.reported ? reporting.updatedAt : null, by: null },
    };
    const move = (by: -1 | 1) => {
      const index = neighbourPlace(trees, rows, owner, by);
      return {
        run: () => index !== null && void reorderTo(app, own, index).then(() => focusRow(key)),
        disabled: index === null,
      };
    };
    return {
      ...recordCommands(app, record),
      "record.open_new_tab": { run: () => openRow(row, { newTab: true }) },
      "record.rename": { run: () => setNaming(key) },
      "record.due": { run: () => pick({ kind: "due", at: rectOf(key), record }) },
      ...(reporting && { "record.report": { run: () => pick({ kind: "report", at: rectOf(key), record }) } }),
      // A topic made with the focus on a project or an epic is one of its own.
      ...(!topic && {
        "topic.new": {
          run: () => records.newTopicIn({ projectId, epicId: row.kind === "epic" ? row.record.id : null }),
        },
      }),
      ...(topic && {
        "record.status": {
          run: () => openMenu(rowElement(key) ?? rectOf(key), t("tree.set_status"), statusActions(app, topic)),
        },
        "record.priority": {
          run: () => openMenu(rowElement(key) ?? rectOf(key), t("tree.set_priority"), priorityActions(app, topic)),
        },
        "record.move": {
          run: () => openMenu(rowElement(key) ?? rectOf(key), t("tree.move_epic"), epicActions(app, places, topic)),
        },
      }),
      "record.reorder_up": move(-1),
      "record.reorder_down": move(1),
      "record.delete": {
        run() {
          // The keyboard goes on from the row that takes its place.
          const index = rows.indexOf(row);
          // What is under it goes with it.
          const next = rows.find((one, i) => i > index && one.depth <= row.depth) ?? rows[index - 1];
          remove(app, own, () => next && focusRow(next.key));
        },
      },
    };
  }
  useCommands({ ...NO_RECORD, ...handlersOf(rows[at]) }, box);

  function menuOf(row: TreeRow): MenuAction[] {
    const to = routeOf(row);
    if (!to) return [];
    const owner = ownerOf(row);
    if (!owner) {
      return [
        { label: t("common.open"), icon: iconOf("tab.open"), run: () => openRow(row) },
        item("record.open_new_tab", { run: () => openRow(row, { newTab: true }) }),
      ];
    }
    const act = handlersOf(row);
    const topic = row.kind === "topic" ? row.record : null;
    return recordMenu(owner, {
      newTopic: act["topic.new"]?.run,
      status: topic ? statusActions(app, topic) : undefined,
      priority: topic ? priorityActions(app, topic) : undefined,
      due: () => act["record.due"]?.run(),
      report: act["record.report"]?.run,
      rename: () => act["record.rename"]?.run(),
      epics: topic ? epicActions(app, places, topic) : undefined,
      remove: () => act["record.delete"]?.run(),
    });
  }

  // ---- keys ----

  const typed = useRef({ text: "", at: Number.NEGATIVE_INFINITY });
  function onKeyDown(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement || e.nativeEvent.isComposing) return;
    const row = rows[at];
    if (!row) return;
    const go = (i: number) => {
      const next = rows[Math.min(rows.length - 1, Math.max(0, i))];
      if (next) focusRow(next.key);
    };
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.key === "Enter" && !e.altKey && !e.shiftKey) {
      handled();
      const newTab = e.ctrlKey || e.metaKey;
      openRow(row, { newTab });
      if (routeOf(row)) setTimeout(focusPage);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.length === 1) {
      const last = typed.current;
      const going = e.timeStamp - last.at < TYPING_MS && last.text !== "";
      if (!going && !e.shiftKey) {
        const letter = e.key.toLowerCase();
        if (letter === "j" || letter === "k") {
          handled();
          go(at + (letter === "j" ? 1 : -1));
          return;
        }
        if (letter === " ") {
          handled();
          openRow(row);
          return;
        }
        // The keys of the commands act on the row.
        if ("semdrp".includes(letter)) return;
      }
      handled();
      const text = going ? last.text + e.key : e.key;
      typed.current = { text, at: e.timeStamp };
      const found = startingWith(rows, going ? at : at + 1, text);
      if (found >= 0) go(found);
      return;
    }
    if (e.shiftKey) return;
    switch (e.key) {
      case "ArrowDown":
        handled();
        // The pages of no project come after the tree.
        if (at === rows.length - 1) pinnedRows(box.current)[0]?.focus();
        else go(at + 1);
        break;
      case "ArrowUp":
        handled();
        go(at - 1);
        break;
      case "Home":
        handled();
        go(0);
        break;
      case "End":
        handled();
        go(rows.length - 1);
        break;
      case "ArrowRight":
        handled();
        if ("open" in row && !row.open) toggle(row);
        else if ((rows[at + 1]?.depth ?? 0) > row.depth) go(at + 1);
        break;
      case "ArrowLeft": {
        handled();
        if ("open" in row && row.open) toggle(row);
        else {
          const parent = parentIndex(rows, at);
          if (parent >= 0) go(parent);
        }
        break;
      }
    }
  }

  function onContextMenu(e: MouseEvent): void {
    const key = (e.target as Element).closest<HTMLElement>("[data-row]")?.dataset.row;
    const row = rows.find((one) => one.key === key);
    if (!row || e.target instanceof HTMLInputElement) return;
    e.preventDefault();
    focusRow(row.key);
    const actions = menuOf(row);
    if (actions.length > 0) openMenu({ x: e.clientX, y: e.clientY }, titleOf(row) || t("common.more"), actions);
  }

  // ---- drawing ----

  const now = today();
  const mark = (row: TreeRow): ReactNode => {
    const to = routeOf(row);
    const session = ownerOf(row) && here(live, pageOf(to));
    if (session) {
      const asks = isAsking(requests, pageOf(to));
      return <SessionGlyph {...session} state={asks ? "waiting" : session.state} />;
    }
    if (hasNewImport(row, unread)) return <UnreadDot label={t("tree.import_unread")} />;
    if (isUnread(row, places.tree(row.projectId), unread)) return <UnreadDot label={t("tree.unread")} />;
    const late = dueMark(row, now);
    if (late && "record" in row) {
      const { text = "", tooltip } = due(t, preferences.language, row.record.dueOn) ?? {};
      return (
        <span className="w-tree-due" data-late={late === "late" || undefined} {...tip(`${text}. ${tooltip ?? ""}`)}>
          <Icon of={late === "late" ? ClockAlert : Clock} />
          <span className="a-visually-hidden">{text}</span>
        </span>
      );
    }
    const waiting = row.kind === "inbox" ? (places.tree(row.projectId)?.project.inbox ?? 0) : 0;
    return waiting > 99 ? "99+" : waiting || undefined;
  };
  const draw = (row: TreeRow, stuck = false) => {
    const to = routeOf(row);
    const shared = {
      depth: row.depth,
      open: "open" in row ? row.open : undefined,
      trailing: mark(row),
      focused: !stuck && row.key === cursor,
      selected: to !== null && (sameRoute(to, route) || row.key === open.key),
      onPath: open.path.includes(row.key),
      dragging: stuck ? undefined : drag.stateOf(row),
      moreLabel: stuck || to === null ? undefined : t("common.more"),
      onOpen: (how: { newTab: boolean }) => (stuck ? focusRow(row.key) : openRow(row, how)),
      onToggle() {
        toggle(row);
        // The rows under the one that sticks go: it takes the keyboard, and its place at the top.
        if (stuck) focusRow(row.key);
      },
    };
    switch (row.kind) {
      case "inbox":
      case "knowledge":
      case "vault":
        return <Row {...shared} kind="place" icon={PLACES[row.kind]} title={t(PLACE_NAMES[row.kind])} />;
      case "closed":
        return <Row {...shared} kind="ghost" title={t("tree.closed", { n: row.topics.length })} />;
      case "new":
        return <Row {...shared} kind="ghost" icon={Plus} title={t("topic.new")} />;
    }
    const { title } = row.record;
    const field = naming === row.key && !stuck && (
      <TitleEdit
        label={t("tree.rename")}
        value={title}
        needed={t(`${row.kind}.needs_title`)}
        onSave={async (to, gone) => {
          const owner = ownerOf(row);
          return owner === null || rename(app, { owner, projectId: row.projectId }, title, to, gone);
        }}
        onClose={(leaving) => {
          setNaming(null);
          if (!leaving) focusRow(row.key);
        }}
      />
    );
    if (row.kind === "topic") {
      const { status } = row.record;
      return <Row {...shared} kind="topic" {...{ title, status, naming: field }} statusLabel={t(`status.${status}`)} />;
    }
    const epicId = row.kind === "epic" ? row.record.id : null;
    return (
      <Row
        {...shared}
        {...{ kind: row.kind, title, naming: field }}
        addLabel={t("topic.new")}
        onAdd={() => records.newTopicIn({ projectId: row.projectId, epicId })}
      />
    );
  };

  const { from, to } = drawn(laid, seen);
  const shown = rows.slice(from, to).map((row, i) => ({ row, top: laid.tops[from + i] as number }));
  // The one that has the keyboard stays, or it would lose it.
  const held = rows[at];
  if (held && (at < from || at >= to)) shown.push({ row: held, top: laid.tops[at] as number });
  const stuck = sticky(rows, laid, seen.top);
  const stuckRow = stuck && rows[stuck.index];
  if (!data) return null;
  return (
    <>
      {stuckRow && (
        <div
          className="w-tree-stuck"
          aria-hidden
          data-row={stuckRow.key}
          style={{ translate: `0 ${stuck.y}px` }}
          onContextMenu={onContextMenu}
        >
          {draw(stuckRow, true)}
        </div>
      )}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the rows in it are what is operated */}
      <div
        ref={box}
        className="w-tree-rows"
        style={{ height: laid.height }}
        onKeyDown={onKeyDown}
        onFocus={(e) => {
          const key = e.target.closest<HTMLElement>("[data-row]")?.dataset.row;
          if (key) setCursor(key);
        }}
        onPointerDown={drag.onPointerDown}
        onPointerOver={tipOfCutTitle}
        onContextMenu={onContextMenu}
      >
        {shown.map(({ row, top }) => (
          <div key={row.key} data-row={row.key} role="none" style={{ top }}>
            {draw(row)}
          </div>
        ))}
        {drag.line && <div className="w-tree-line" style={{ top: drag.line.top, left: 8 + drag.line.depth * 16 }} />}
      </div>
      {data.length === 0 && <NoProject />}
      {menu}
      {pickers}
      {drag.chip}
    </>
  );
}
