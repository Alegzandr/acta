import type { LucideIcon } from "lucide-react";
import {
  ChevronRight,
  Circle,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CirclePause,
  CircleSlash,
  Clock,
  ClockAlert,
} from "lucide-react";
import { Icon, tip } from "./controls";

export type Status = "draft" | "planned" | "active" | "blocked" | "done" | "dropped";
export type Author = { kind: "human"; name: string } | { kind: "claude"; name: string };

const STATUS_GLYPH: Record<Status, LucideIcon> = {
  draft: CircleDashed,
  planned: Circle,
  active: CircleDot,
  blocked: CirclePause,
  done: CircleCheck,
  dropped: CircleSlash,
};

export function isClosed(status: Status): boolean {
  return status === "done" || status === "dropped";
}

/** `quiet` in lists: colour is kept for Active and Blocked. */
export function StatusGlyph({ status, label, quiet }: { status: Status; label?: string; quiet?: boolean }) {
  return (
    <span className="a-status" data-status={status} data-quiet={quiet || undefined} {...(label ? tip(label) : {})}>
      <Icon of={STATUS_GLYPH[status]} size={14} />
      {label && <span className="a-visually-hidden">{label}</span>}
    </span>
  );
}

/** Round and lettered for a person, square with a prompt for Claude Code. */
export function AuthorMark({ author }: { author: Author }) {
  return (
    <span className="a-author" data-author={author.kind} aria-hidden>
      {author.kind === "human" ? author.name.slice(0, 1).toUpperCase() : <ChevronRight size={12} strokeWidth={1.5} />}
    </span>
  );
}

export function UnreadDot({ label }: { label: string }) {
  return (
    <span className="a-unread" {...tip(label)}>
      <span className="a-visually-hidden">{label}</span>
    </span>
  );
}

export type Due = { text: string; tooltip?: string; state: "late" | "today" | "later" };

/** The colour is on the glyph, never on the words. */
export function DueText({ due }: { due: Due }) {
  return (
    <span
      className="a-due a-num"
      data-late={due.state === "late" || undefined}
      {...(due.tooltip ? tip(due.tooltip) : {})}
    >
      {due.state !== "later" && <Icon of={due.state === "late" ? ClockAlert : Clock} size={14} />}
      {due.text}
    </span>
  );
}

export function Progress({ done, total, text }: { done: number; total: number; text: string }) {
  return (
    <span className="a-progress a-num">
      <span className="a-progress-track" aria-hidden>
        <span className="a-progress-bar" style={{ width: `${total === 0 ? 0 : (done / total) * 100}%` }} />
      </span>
      {text}
    </span>
  );
}
