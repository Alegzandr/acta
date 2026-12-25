import type { LucideIcon } from "lucide-react";
import {
  ChevronRight,
  Circle,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CirclePause,
  CircleSlash,
  User,
} from "lucide-react";
import type { ReactNode } from "react";
import { Icon, tip } from "./controls";

export type Status = "draft" | "planned" | "active" | "blocked" | "done" | "dropped";
export type Author = { kind: "human"; name: string } | { kind: "agent"; name: string };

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

export function StatusGlyph({ status, label }: { status: Status; label?: string }) {
  return (
    <span className="a-status" data-status={status} {...(label ? tip(label) : {})}>
      <Icon of={STATUS_GLYPH[status]} />
      {label && <span className="a-visually-hidden">{label}</span>}
    </span>
  );
}

export type Tone = "neutral" | "accent" | "success" | "warning" | "danger";

/** A word that carries a state, or a count beside a title. */
export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className="a-badge a-num" data-tone={tone}>
      <span className="a-truncate">{children}</span>
    </span>
  );
}

const STATUS_TONE: Record<Status, Tone> = {
  draft: "neutral",
  planned: "neutral",
  active: "accent",
  blocked: "warning",
  done: "success",
  dropped: "neutral",
};

/** A status in words: on the record's page and in the table. */
export function StatusBadge({ status, label }: { status: Status; label: string }) {
  return <Badge tone={STATUS_TONE[status]}>{label}</Badge>;
}

export type Priority = "critical" | "high" | "medium" | "low";
const PRIORITY_TONE: Record<Priority, Tone> = {
  critical: "danger",
  high: "warning",
  medium: "neutral",
  low: "neutral",
};

/** In words too. Once the topic is closed it presses no one. */
export function PriorityBadge({ priority, label, closed }: { priority: Priority; label: string; closed?: boolean }) {
  return <Badge tone={closed ? "neutral" : PRIORITY_TONE[priority]}>{label}</Badge>;
}

/** Round for a person, square with a prompt for Claude Code. */
export function AuthorMark({ author }: { author: Author }) {
  const Glyph = author.kind === "human" ? User : ChevronRight;
  return (
    <span className="a-author" data-author={author.kind} aria-hidden>
      <Glyph size={12} strokeWidth={1.5} />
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

const DUE_TONE: Record<Due["state"], Tone | undefined> = { late: "danger", today: "warning", later: undefined };

/** A date to come is plain text; one that asks for something is a badge. */
export function DueText({ due }: { due: Due }) {
  const tone = DUE_TONE[due.state];
  return (
    <span className="a-num" {...(due.tooltip ? tip(due.tooltip) : {})}>
      {tone ? <Badge tone={tone}>{due.text}</Badge> : due.text}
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
