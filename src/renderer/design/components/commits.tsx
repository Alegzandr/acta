import type { LucideIcon } from "lucide-react";
import { ChevronLeft, Cloud, Copy, GitBranch, Tag } from "lucide-react";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import { useStrings } from "../strings";
import { Button, Icon, IconButton, tip } from "./controls";
import { GitLetter, type GitMark } from "./files";
import { Gutter } from "./shell";

/**
 * One row's share of the graph, computed by the app: lanes are numbered from
 * the left, and a line crosses the row, reaches its node or leaves it. `mine`
 * marks HEAD's first-parent chain, the one line in the accent.
 */
export type GraphLine = { part: "through" | "in" | "out"; lane: number; mine?: boolean };
export type GraphRow = {
  lane: number;
  node: "commit" | "merge" | "head" | "changes";
  mine?: boolean;
  lines: GraphLine[];
};

const LANE = 12;
const MAX_LANES = 12;
const HEIGHT = 28;
const MIDDLE = HEIGHT / 2;
const centre = (lane: number) => 10 + Math.min(lane, MAX_LANES - 1) * LANE;

function linePath(row: GraphRow, line: GraphLine): string {
  const node = centre(row.lane);
  const lane = centre(line.lane);
  if (line.part === "through") return `M${lane} 0V${HEIGHT}`;
  return line.part === "in" ? `M${lane} 0L${node} ${MIDDLE}` : `M${node} ${MIDDLE}L${lane} ${HEIGHT}`;
}

/** `lanes` is what the rows on screen need, the same for all of them. */
function Graph({ row, lanes }: { row: GraphRow; lanes: number }) {
  const x = centre(row.lane);
  const width = 8 + Math.min(lanes, MAX_LANES) * LANE;
  // Drawn on the last lane, a clipped commit is a ring whatever it is.
  const node = row.lane >= MAX_LANES ? "merge" : row.node;
  return (
    <svg className="a-graph" width={width} height={HEIGHT} aria-hidden>
      {[...row.lines]
        .sort((a, b) => Number(a.mine ?? false) - Number(b.mine ?? false))
        .map((line) => (
          <path key={`${line.part}${line.lane}`} d={linePath(row, line)} data-mine={line.mine || undefined} />
        ))}
      <circle cx={x} cy={MIDDLE} r={node === "head" ? 5 : 4} data-node={node} data-mine={row.mine || undefined} />
      {node === "head" && <circle cx={x} cy={MIDDLE} r={2} data-node="commit" data-mine />}
    </svg>
  );
}

export type Ref = {
  name: string;
  kind: "branch" | "remote" | "tag";
  /** The branch HEAD is on. */
  head?: boolean;
  /** Its remote branch is at the same commit: "main and origin/main". */
  upstream?: string;
};

const REF_ICON: Record<Ref["kind"], LucideIcon> = { branch: GitBranch, remote: Cloud, tag: Tag };

export function RefChip({ of: { name, kind, head, upstream } }: { of: Ref }) {
  return (
    <span className="a-ref" data-head={head || undefined} {...tip(upstream ?? name)}>
      <Icon of={REF_ICON[kind]} />
      <span className="a-truncate">{name}</span>
      {upstream && <Icon of={Cloud} />}
    </span>
  );
}

const MAX_REFS = 2;

function Refs({ refs }: { refs: Ref[] }) {
  const rest = refs.slice(MAX_REFS);
  return (
    <span className="a-refs">
      {refs.slice(0, MAX_REFS).map((ref) => (
        <RefChip key={ref.kind + ref.name} of={ref} />
      ))}
      {rest.length > 0 && (
        <span className="a-ref" {...tip(rest.map((ref) => ref.name).join("\n"))}>
          +{rest.length}
        </span>
      )}
    </span>
  );
}

type CommitRowProps = {
  graph: GraphRow;
  lanes: number;
  refs?: Ref[];
  subject: string;
  /** For "Uncommitted changes", the number of files in the author's place. */
  author: string;
  date?: string;
  fullDate?: string;
  hash?: string;
  /** Kind, hash, subject, author, date and refs, as one sentence. */
  label: string;
  selected?: boolean;
  /** Its place in the list. */
  row?: number;
  onOpen: () => void;
  onKeyDown?: (event: KeyboardEvent) => void;
};

export function CommitRow(props: CommitRowProps) {
  return (
    <div
      className="a-commit"
      role="option"
      aria-label={props.label}
      aria-selected={props.selected ?? false}
      tabIndex={props.selected ? 0 : -1}
      data-row={props.row}
      data-changes={props.graph.node === "changes" || undefined}
      onClick={props.onOpen}
      onKeyDown={props.onKeyDown}
    >
      <Graph row={props.graph} lanes={props.lanes} />
      {props.refs && props.refs.length > 0 && <Refs refs={props.refs} />}
      <span className="a-commit-subject a-truncate">{props.subject}</span>
      <span className="a-commit-author a-truncate">{props.author}</span>
      <span className="a-commit-date a-num a-truncate" {...(props.fullDate ? tip(props.fullDate) : {})}>
        {props.date}
      </span>
      <span className="a-commit-hash">{props.hash}</span>
    </div>
  );
}

type CommitsViewProps = {
  /** Branch, search, path filter. */
  tools: ReactNode;
  /** CommitRow list, virtualised by the app. */
  children: ReactNode;
  /** Absent while there is no commit at all: the list has the whole width. */
  details?: ReactNode;
  /** Kept as `commits.details`; absent for 40% of the view. */
  detailsWidth?: number;
  onResize: (delta: number) => void;
  onResetWidth: () => void;
  /** In a narrow view the details take the list's place. */
  opened: boolean;
  onBack: () => void;
};

export function CommitsView(props: CommitsViewProps) {
  const t = useStrings();
  const width = props.detailsWidth ? ({ "--details": `${props.detailsWidth}px` } as CSSProperties) : undefined;
  return (
    <div className="a-view" data-opened={props.opened || undefined}>
      <div className="a-view-tools">{props.tools}</div>
      <div className="a-commits" style={width}>
        <div className="a-commit-list" role="listbox" aria-label={t("view.commits")}>
          {props.children}
        </div>
        {props.details && (
          <>
            <Gutter
              inner
              orientation="vertical"
              label={t("common.details")}
              onDrag={props.onResize}
              onReset={props.onResetWidth}
            />
            <div className="a-commit-details">
              <div className="a-commit-back">
                <Button variant="ghost" icon={ChevronLeft} onClick={props.onBack}>
                  {t("view.commits")}
                </Button>
              </div>
              {props.details}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

type CommitDetailsProps = {
  subject: string;
  body?: string;
  author: string;
  date: string;
  /** "Committed by Claude Code", when it is not the author. */
  committer?: string;
  hash: string;
  onCopyHash: () => void;
  parents: string[];
  onParent: (hash: string) => void;
  refs: Ref[];
  filesTitle: string;
  added: number;
  removed: number;
  /** "Compared with the first parent", for a merge. */
  note?: string;
  /** ChangedFile rows, or a line while they load. */
  children: ReactNode;
};

export function CommitDetails(props: CommitDetailsProps) {
  const t = useStrings();
  return (
    <div className="a-commit-read a-selectable">
      <h2 className="a-commit-title">{props.subject}</h2>
      {props.body && <p className="a-commit-body">{props.body}</p>}
      <div className="a-commit-facts">
        <div>
          <strong>{props.author}</strong>, {props.date}
        </div>
        {props.committer && <div>{props.committer}</div>}
        <div className="a-commit-id">
          <span className="a-truncate">{props.hash}</span>
          <IconButton icon={Copy} compact label={t("commits.copy_hash")} onClick={props.onCopyHash} />
        </div>
        {props.parents.length > 0 && (
          <div className="a-commit-parents">
            {t("commits.parents")}
            {props.parents.map((hash) => (
              <button key={hash} type="button" onClick={() => props.onParent(hash)}>
                {hash}
              </button>
            ))}
          </div>
        )}
        {props.refs.length > 0 && (
          <div className="a-refs">
            {props.refs.map((ref) => (
              <RefChip key={ref.kind + ref.name} of={ref} />
            ))}
          </div>
        )}
      </div>
      <h3 className="a-commit-files">
        {props.filesTitle}
        <Delta added={props.added} removed={props.removed} />
      </h3>
      {props.note && <p className="a-commit-note">{props.note}</p>}
      <div className="a-items">{props.children}</div>
    </div>
  );
}

/** Lines added and removed, in words of git: the sign says it, not a colour. */
export function Delta({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="a-delta a-num">
      {added > 0 && <span>+{added}</span>}
      {removed > 0 && <span>−{removed}</span>}
    </span>
  );
}

type ChangedFileProps = {
  mark: GitMark;
  name: string;
  folder: string;
  /** Delta, or "binary". */
  size: ReactNode;
  /** The one the keys start from. */
  selected?: boolean;
  onOpen: (event: { newTab: boolean }) => void;
};

/** An option of a list that has the keys. */
export function ChangedFile({ mark, name, folder, size, selected, onOpen }: ChangedFileProps) {
  return (
    <div
      className="a-changed"
      role="option"
      aria-selected={selected ?? false}
      tabIndex={selected ? 0 : -1}
      onClick={(e) => onOpen({ newTab: e.ctrlKey || e.metaKey })}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.shiftKey || e.altKey) return;
        e.preventDefault();
        e.stopPropagation();
        onOpen({ newTab: e.ctrlKey || e.metaKey });
      }}
    >
      <GitLetter mark={mark} />
      <span className="a-truncate">{name}</span>
      <span className="a-changed-folder a-truncate">{folder}</span>
      {size}
    </div>
  );
}
