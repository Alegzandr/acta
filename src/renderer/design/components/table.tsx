import { ChevronDown, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { useStrings } from "../strings";
import { Icon } from "./controls";
import { type Due, DueText, isClosed, Progress, type Status, StatusGlyph, UnreadDot } from "./marks";

export type TopicRow = {
  id: string;
  title: string;
  status: Status;
  statusLabel: string;
  unread?: boolean;
  state?: string;
  questions?: number;
  due?: Due;
  person?: string;
  updated: string;
};

/** A shown column with nothing to say on this row. */
function Dash() {
  return <span className="a-quiet">–</span>;
}

export function TopicTable({ children }: { children: ReactNode }) {
  const t = useStrings();
  return (
    <div className="a-table">
      <div className="a-table-row" data-head>
        <span />
        <span>{t("table.title")}</span>
        <span className="a-table-state">{t("section.state")}</span>
        <span className="a-table-end a-table-questions a-truncate">{t("table.questions")}</span>
        <span className="a-table-person a-truncate">{t("table.report_to")}</span>
        <span className="a-table-end">{t("table.due")}</span>
        <span className="a-table-end">{t("table.updated")}</span>
      </div>
      {children}
    </div>
  );
}

type GroupProps = { title: string; done: number; total: number; progress: string; open: boolean; onToggle: () => void };

/** The head row of an epic's topics. Its topics follow while it is open. */
export function TopicGroup({ title, done, total, progress, open, onToggle }: GroupProps) {
  return (
    <button type="button" className="a-table-group" aria-expanded={open} onClick={onToggle}>
      <Icon of={open ? ChevronDown : ChevronRight} />
      <span className="a-truncate">{title}</span>
      <Progress done={done} total={total} text={progress} />
    </button>
  );
}

export function TopicTableRow({ row, onOpen }: { row: TopicRow; onOpen: (event: { newTab: boolean }) => void }) {
  const t = useStrings();
  return (
    // biome-ignore lint/a11y/useSemanticElements: a grid of cells cannot live in a button
    <div
      className="a-table-row"
      role="button"
      tabIndex={-1}
      data-closed={isClosed(row.status) || undefined}
      onClick={(e) => onOpen({ newTab: e.ctrlKey || e.metaKey })}
      onKeyDown={(e) => e.key === "Enter" && onOpen({ newTab: e.ctrlKey || e.metaKey })}
    >
      <StatusGlyph status={row.status} label={row.statusLabel} quiet />
      <span className="a-table-title">
        <span className="a-truncate">{row.title}</span>
        {row.unread && <UnreadDot label={t("tree.unread")} />}
      </span>
      <span className="a-table-state a-truncate">{row.state ?? <Dash />}</span>
      <span className="a-table-end a-table-questions a-num">{row.questions || <Dash />}</span>
      <span className="a-table-person a-truncate">{row.person ?? <Dash />}</span>
      <span className="a-table-end">{row.due ? <DueText due={row.due} /> : <Dash />}</span>
      <span className="a-table-end a-num">{row.updated}</span>
    </div>
  );
}
