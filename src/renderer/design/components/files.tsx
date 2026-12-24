import type { LucideIcon } from "lucide-react";
import { ChevronDown, ChevronRight, File, Folder, FolderOpen } from "lucide-react";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import { Icon, tip } from "./controls";

/** A view in a tool window: one line of tools, then what it lists. */
export function ToolView({ tools, children }: { tools?: ReactNode; children: ReactNode }) {
  return (
    <div className="a-view">
      {tools && <div className="a-view-tools">{tools}</div>}
      <div className="a-view-body">{children}</div>
    </div>
  );
}

/** Git's own letters. The word is in the tooltip and the row's name. */
export type GitMark = { letter: "M" | "A" | "U" | "R" | "C" | "D"; word: string };

export function GitLetter({ mark }: { mark: GitMark }) {
  return (
    <span className="a-git" data-letter={mark.letter} {...tip(mark.word)}>
      <span aria-hidden>{mark.letter}</span>
      <span className="a-visually-hidden">{mark.word}</span>
    </span>
  );
}

type FileRowProps = {
  name: ReactNode;
  depth?: number;
  /** Present on folders. */
  open?: boolean;
  /** Another icon than the folder or the file: a link. */
  icon?: LucideIcon;
  mark?: GitMark;
  /** The path of a search result, where no tree says it. */
  path?: string;
  /** Ignored by git, or deleted. */
  dim?: boolean;
  selected?: boolean;
  focused?: boolean;
  onOpen: (event: { newTab: boolean }) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
};

/** A file or folder. Read-only: a click opens the file or folds the folder. */
export function FileRow(props: FileRowProps) {
  const folder = props.open !== undefined;
  const icon = props.icon ?? (folder ? (props.open ? FolderOpen : Folder) : File);
  return (
    <div
      className="a-tree-row a-file-row"
      role="treeitem"
      tabIndex={props.focused ? 0 : -1}
      aria-level={(props.depth ?? 0) + 1}
      aria-selected={props.selected ?? false}
      aria-expanded={props.open}
      data-dim={props.dim || undefined}
      style={props.depth ? ({ "--depth": props.depth } as CSSProperties) : undefined}
      onClick={(e) => props.onOpen({ newTab: e.ctrlKey || e.metaKey })}
      onKeyDown={props.onKeyDown}
    >
      {props.path === undefined && (
        <span className="a-tree-lead">{folder && <Icon of={props.open ? ChevronDown : ChevronRight} />}</span>
      )}
      <Icon of={icon} />
      <span className="a-file-name a-truncate">{props.name}</span>
      {props.path !== undefined && <span className="a-file-path a-truncate">{props.path}</span>}
      {props.mark && <GitLetter mark={props.mark} />}
    </div>
  );
}

/** What stands in a folder's place: loading, empty, could not be read. */
export function FileNote({ depth = 0, children }: { depth?: number; children: ReactNode }) {
  return (
    <div className="a-file-note" style={{ "--depth": depth } as CSSProperties}>
      {children}
    </div>
  );
}
