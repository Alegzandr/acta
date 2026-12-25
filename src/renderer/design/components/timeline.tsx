import { Ellipsis, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useStrings } from "../strings";
import { Icon, IconButton, tip } from "./controls";
import { type Author, AuthorMark, Badge, type Status, StatusGlyph, UnreadDot } from "./marks";
import { type MenuOpener, openMenuAt } from "./page";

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
    | {
        kind: "progress" | "decision" | "discussion";
        author: Author;
        body: ReactNode;
        /** After its author: "edited". */
        note?: string;
        arrived?: boolean;
      }
    | {
        kind: "event";
        text: string;
        /** How it ended and by whom, under it. */
        note?: string;
        status?: Status;
        /** What came of it, where it is no status. */
        glyph?: { icon: LucideIcon; tone?: "success" | "warning" };
      }
  );

export type TimelineDay = { label: string; entries: TimelineEntry[] };

type TimelineProps = {
  days: TimelineDay[];
  onMenu: (id: string, anchor: Parameters<MenuOpener>[0]) => void;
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
        <span className="a-entry-glyph" data-tone={entry.glyph?.tone}>
          {entry.status && <StatusGlyph status={entry.status} />}
          {entry.glyph && <Icon of={entry.glyph.icon} />}
        </span>
        {entry.glyph ? (
          <div className="a-entry-event">
            {entry.text}
            {entry.note && <small>{entry.note}</small>}
          </div>
        ) : (
          <div className="a-entry-label">{entry.text}</div>
        )}
      </div>
    );
  }
  const word = t(`entry.${entry.kind}`);
  // Said in words only when it is not Claude Code logging its progress.
  const ordinary = entry.kind === "progress" && entry.author.kind === "agent" && !entry.note;
  return (
    // biome-ignore-start lint/a11y/noNoninteractiveTabindex: read and acted on with the keyboard, entry by entry
    <article
      className="a-entry"
      data-kind={entry.kind}
      data-arrived={entry.arrived || undefined}
      tabIndex={0}
      data-focus={`entry:${entry.id}`}
      onContextMenu={(e) => {
        // A text selected or being edited has the system's own menu.
        if (!(e.target as Element).closest(".cm-editor, input") && getSelection()?.isCollapsed !== false) {
          openMenuAt(e, (at) => onMenu(entry.id, at));
        }
      }}
      aria-label={`${entry.author.name}, ${word}, ${entry.fullTime}`}
    >
      {time}
      <AuthorMark author={entry.author} />
      <div className="a-entry-content">
        {!ordinary && (
          <div className="a-entry-label">
            <Badge>{word}</Badge>
            {entry.author.name}
            {entry.note && <span className="a-quiet">{entry.note}</span>}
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
    // biome-ignore-end lint/a11y/noNoninteractiveTabindex: as above
  );
}
