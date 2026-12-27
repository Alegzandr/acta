import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Ellipsis } from "lucide-react";
import type { ReactNode } from "react";
import { createContext, use } from "react";
import { useStrings } from "../strings";
import { Icon, tip } from "./controls";
import {
  type Due,
  DueText,
  isClosed,
  type Priority,
  PriorityBadge,
  Progress,
  type Status,
  StatusBadge,
  UnreadDot,
} from "./marks";
import { type MenuOpener, openMenuAt } from "./page";

export type TopicRow = {
  id: string;
  title: string;
  /** Being renamed: the field, in place of the title. */
  naming?: ReactNode;
  status: Status;
  statusLabel: string;
  priority?: Priority;
  priorityLabel?: string;
  unread?: boolean;
  state?: string;
  entries?: number;
  questions?: number;
  due?: Due;
  person?: string;
  updated: string;
};

/** The columns a table may go without: shown when a row has something to say in them. */
export type TopicColumn = "priority" | "state" | "entries" | "questions" | "person" | "due";
export type TopicSort = {
  column: "title" | "priority" | "due" | "updated" | "entries" | "questions";
  descending: boolean;
};

type TopicTableProps = {
  columns: readonly TopicColumn[];
  /** Absent for the tree's own order. */
  sort?: TopicSort;
  onSort?: (column: TopicSort["column"]) => void;
  children: ReactNode;
};

const ColumnsContext = createContext<readonly TopicColumn[]>([]);

const HEADS: { column: TopicColumn | "title" | "status" | "updated"; key: string; sorts?: TopicSort["column"] }[] = [
  { column: "title", key: "table.title", sorts: "title" },
  { column: "status", key: "prop.status" },
  { column: "priority", key: "prop.priority", sorts: "priority" },
  { column: "state", key: "section.state" },
  { column: "entries", key: "table.entries", sorts: "entries" },
  { column: "questions", key: "table.questions", sorts: "questions" },
  { column: "person", key: "table.report_to" },
  { column: "due", key: "table.due", sorts: "due" },
  { column: "updated", key: "table.updated", sorts: "updated" },
];

const ALWAYS = new Set<string>(["title", "status", "updated"]);

export function TopicTable({ columns, sort, onSort, children }: TopicTableProps) {
  const t = useStrings();
  const shown = HEADS.filter(({ column }) => ALWAYS.has(column) || columns.includes(column as TopicColumn));
  return (
    <ColumnsContext value={columns}>
      <div className="a-table" data-priority={columns.includes("priority") || undefined}>
        <div className="a-table-row" data-head>
          {shown.map(({ column, key, sorts }) => (
            <span key={column} className="a-table-cell" data-column={column}>
              {sorts && onSort ? (
                <button
                  type="button"
                  className="a-table-sort"
                  data-sorted={sort?.column === sorts || undefined}
                  onClick={() => onSort(sorts)}
                >
                  <span className="a-truncate">{t(key)}</span>
                  {sort?.column === sorts && <Icon of={sort.descending ? ArrowDown : ArrowUp} />}
                </button>
              ) : (
                <span className="a-truncate">{t(key)}</span>
              )}
            </span>
          ))}
        </div>
        {children}
      </div>
    </ColumnsContext>
  );
}

function Cell({ column, children }: { column: TopicColumn; children?: ReactNode }) {
  if (!use(ColumnsContext).includes(column)) return null;
  return (
    <span className="a-table-cell a-num" data-column={column}>
      {children ? <span className="a-truncate">{children}</span> : <span className="a-quiet">–</span>}
    </span>
  );
}

type GroupProps = {
  id: string;
  title: string;
  done: number;
  total: number;
  progress: string;
  open: boolean;
  /** Something is new in it: said while it is folded. */
  unread?: boolean;
  onToggle: () => void;
};

/** The head row of an epic's topics. Its topics follow while it is open. */
export function TopicGroup({ id, title, done, total, progress, open, unread, onToggle }: GroupProps) {
  const t = useStrings();
  return (
    <button
      type="button"
      className="a-table-group"
      data-focus={`group:${id}`}
      data-group-head={id}
      aria-expanded={open}
      onClick={onToggle}
      {...tip(t(open ? "group.fold" : "group.unfold", { name: title }))}
    >
      <Icon of={open ? ChevronDown : ChevronRight} />
      <span className="a-truncate">{title}</span>
      {!open && unread && <UnreadDot label={t("tree.unread")} />}
      <Progress done={done} total={total} text={progress} />
    </button>
  );
}

type TopicTableRowProps = {
  row: TopicRow;
  onOpen: (event: { newTab: boolean }) => void;
  onMenu?: MenuOpener;
};

export function TopicTableRow({ row, onOpen, onMenu }: TopicTableRowProps) {
  const t = useStrings();
  return (
    // biome-ignore lint/a11y/useSemanticElements: a grid of cells cannot live in a button
    <div
      className="a-table-row"
      role="button"
      tabIndex={0}
      data-focus={`topic:${row.id}`}
      data-closed={isClosed(row.status) || undefined}
      onClick={(e) => onOpen({ newTab: e.ctrlKey || e.metaKey })}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && e.key === "Enter") onOpen({ newTab: e.ctrlKey || e.metaKey });
      }}
      onContextMenu={onMenu && ((e) => openMenuAt(e, onMenu))}
    >
      <span className="a-table-cell" data-column="title">
        {row.naming || <span className="a-truncate">{row.title}</span>}
        {row.unread && <UnreadDot label={t("tree.unread")} />}
      </span>
      <span className="a-table-cell" data-column="status">
        <StatusBadge status={row.status} label={row.statusLabel} />
      </span>
      <Cell column="priority">
        {row.priority && (
          <PriorityBadge priority={row.priority} label={row.priorityLabel ?? ""} closed={isClosed(row.status)} />
        )}
      </Cell>
      <Cell column="state">{row.state}</Cell>
      <Cell column="entries">{row.entries}</Cell>
      <Cell column="questions">{row.questions}</Cell>
      <Cell column="person">{row.person}</Cell>
      <Cell column="due">{row.due && <DueText due={row.due} />}</Cell>
      <span className="a-table-cell a-num" data-column="updated">
        {row.updated}
      </span>
      {onMenu && (
        <button
          type="button"
          className="a-table-more"
          tabIndex={-1}
          aria-label={t("common.more")}
          onClick={(e) => {
            e.stopPropagation();
            onMenu(e.currentTarget);
          }}
        >
          <Icon of={Ellipsis} />
        </button>
      )}
    </div>
  );
}
