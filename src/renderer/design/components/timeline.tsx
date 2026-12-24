import type { LucideIcon } from "lucide-react";
import { Ellipsis, MessageSquare, Signpost } from "lucide-react";
import type { ReactNode } from "react";
import { useStrings } from "../strings";
import { Icon, IconButton, tip } from "./controls";
import { type Author, AuthorMark, type Status, StatusGlyph, UnreadDot } from "./marks";

type EntryBase = {
  id: string;
  /** "14:05": the day is said once, by the group. */
  time: string;
  /** The full date, for the tooltip. */
  fullTime: string;
  /** Written by someone else since the reader last opened the page. */
  unread?: boolean;
};

export type TimelineEntry = EntryBase &
  (
    | { kind: "progress" | "decision" | "discussion"; author: Author; body: ReactNode; arrived?: boolean }
    | { kind: "event"; text: string; status?: Status }
  );

export type TimelineDay = { label: string; entries: TimelineEntry[] };

type TimelineProps = {
  days: TimelineDay[];
  onMenu: (id: string, anchor: HTMLElement) => void;
};

const KIND_ICON: Partial<Record<TimelineEntry["kind"], LucideIcon>> = {
  decision: Signpost,
  discussion: MessageSquare,
};

export function Timeline({ days, onMenu }: TimelineProps) {
  return (
    <div>
      {days.map((day) => (
        <section key={day.label} aria-label={day.label}>
          <h3 className="a-day">{day.label}</h3>
          {day.entries.map((entry) => (
            <Entry key={entry.id} entry={entry} onMenu={onMenu} />
          ))}
        </section>
      ))}
    </div>
  );
}

function Entry({ entry, onMenu }: { entry: TimelineEntry; onMenu: TimelineProps["onMenu"] }) {
  const t = useStrings();
  const time = (
    <time className="a-entry-time a-num" {...tip(entry.fullTime)}>
      {entry.unread && <UnreadDot label={t("tree.unread")} />}
      {entry.time}
    </time>
  );
  if (entry.kind === "event") {
    return (
      <div className="a-entry" data-kind="event">
        {time}
        <span className="a-entry-glyph">{entry.status && <StatusGlyph status={entry.status} quiet />}</span>
        <div className="a-entry-label">{entry.text}</div>
      </div>
    );
  }
  const icon = KIND_ICON[entry.kind];
  const word = t(`entry.${entry.kind}`);
  // Said in words only when it is not Claude Code logging its progress.
  const ordinary = entry.kind === "progress" && entry.author.kind === "claude";
  return (
    <article
      className="a-entry"
      data-kind={entry.kind}
      data-arrived={entry.arrived || undefined}
      tabIndex={-1}
      aria-label={`${entry.author.name}, ${word}, ${entry.fullTime}`}
    >
      {time}
      <AuthorMark author={entry.author} />
      <div className="a-entry-content">
        {!ordinary && (
          <div className="a-entry-label">
            {icon && <Icon of={icon} size={14} />}
            {entry.kind === "decision" ? <strong>{word}</strong> : word}
            <span>· {entry.author.name}</span>
          </div>
        )}
        <div className="a-prose">{entry.body}</div>
      </div>
      <div className="a-entry-actions">
        <IconButton
          icon={Ellipsis}
          compact
          label={t("common.more")}
          aria-haspopup="menu"
          onClick={(e) => onMenu(entry.id, e.currentTarget)}
        />
      </div>
    </article>
  );
}
