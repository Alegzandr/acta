/** Values of the store as the design's components take them. */
import type { ReactNode } from "react";
import type { IsoDate } from "../core/date.ts";
import { daysBetween } from "../core/date.ts";
import { type Author, type Entry, isAgent, type TopicSummary } from "../core/model.ts";
import type { Translate } from "../shared/i18n/index.ts";
import { clockTime, compactTime, dateText, dayTitle } from "../shared/i18n/time.ts";
import type { Language } from "../shared/preferences.ts";
import { ABOUT } from "../shared/providers.ts";
import type { Author as Mark } from "./design/components/marks.tsx";
import type { Due, TimelineDay, TimelineEntry, TopicRow } from "./design/index.ts";

export const authorName = (t: Translate, author: Author) => (isAgent(author) ? ABOUT[author].name : t("author.you"));

/** The same inside a sentence: "Updated 2 h ago by you". */
export const authorInline = (t: Translate, author: Author) =>
  isAgent(author) ? ABOUT[author].name : t("author.you_inline");

/** As the timeline and the history draw it. */
export const authorMark = (t: Translate, author: Author): Mark => ({
  kind: isAgent(author) ? "agent" : "human",
  name: authorName(t, author),
});

export function today(now = new Date()): IsoDate {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` as IsoDate;
}

export function due(t: Translate, language: Language, on: IsoDate | null): Due | undefined {
  if (!on) return undefined;
  const n = daysBetween(today(), on);
  const date = dateText(language, new Date(`${on}T00:00:00`));
  const tooltip = t("due.tip.date", { date });
  if (n < 0) return { state: "late", text: t("due.overdue", { n: -n }), tooltip };
  if (n === 0) return { state: "today", text: t("due.today"), tooltip };
  if (n === 1) return { state: "later", text: t("due.tomorrow"), tooltip };
  return { state: "later", text: n <= 7 ? t("due.in_days", { n }) : date, tooltip };
}

export function topicRow(t: Translate, language: Language, topic: TopicSummary): TopicRow {
  return {
    id: String(topic.id),
    title: topic.title,
    status: topic.status,
    statusLabel: t(`status.${topic.status}`),
    ...(topic.priority && { priority: topic.priority, priorityLabel: t(`priority.${topic.priority}`) }),
    due: due(t, language, topic.dueOn),
    person: topic.reportTo?.name,
    updated: compactTime(language, topic.updatedAt),
  };
}

function eventText(
  t: Translate,
  language: Language,
  { author, event }: Entry,
  names: Record<string, string>,
): string | null {
  const who = authorInline(t, author);
  // Someone purged since has no name left to say.
  const named = (uuid: string, say: (name: string) => string) => (names[uuid] ? say(names[uuid]) : null);
  switch (event?.kind) {
    case "status":
      return t("event.status", { author: who, status: t(`status.${event.new ?? "draft"}` as "status.draft") });
    case "priority":
      return event.new
        ? t("event.priority_set", { author: who, priority: t(`priority.${event.new}` as "priority.high") })
        : t("event.priority_cleared", { author: who });
    case "due":
      return event.new
        ? t("event.due_set", { author: who, date: dateText(language, new Date(`${event.new}T00:00:00`)) })
        : t("event.due_cleared", { author: who });
    case "report":
      return event.new
        ? named(event.new, (name) => t("event.report_set", { author: who, name }))
        : t("event.report_cleared", { author: who });
    case "reported":
      return event.new
        ? named(event.new, (name) => t("event.reported", { author: who, name }))
        : t("event.report_unmarked", { author: who });
    case "import_created":
    case "import_updated":
      return named(event.new ?? "", (id) =>
        t(`event.${event.kind as "import_created"}`, { id, source: event.old ?? "" }),
      );
    default:
      return null;
  }
}

export const isNew = (entry: Entry, seenAt: number | null) =>
  seenAt !== null && entry.kind !== "system" && isAgent(entry.updatedBy) && entry.updatedAt > seenAt;

const EDIT_MS = 1_000;
/** Said when it is no longer what was first written. */
const editedNote = (t: Translate, { author, updatedBy, updatedAt, createdAt }: Entry) =>
  updatedAt - createdAt < EDIT_MS
    ? undefined
    : updatedBy === author
      ? t("entry.edited")
      : t("entry.edited_by", { name: authorInline(t, updatedBy) });

/** The contacts the events of these entries name, by UUID. */
export const namedIn = (entries: Entry[]): string[] => [
  ...new Set(
    entries.flatMap(({ event }) =>
      (event?.kind === "report" || event?.kind === "reported") && event.new ? [event.new] : [],
    ),
  ),
];

/** The imports they name, by UUID. */
export const importsIn = (entries: Entry[]): string[] => [
  ...new Set(entries.flatMap(({ event }) => (event?.kind.startsWith("import_") && event.new ? [event.new] : []))),
];

interface TimelineOptions {
  body: (entry: Entry) => ReactNode;
  /** Of the contacts and the imports the events name, by UUID. */
  names: Record<string, string>;
  /** What Claude Code wrote after this is new. */
  seenAt: number | null;
}

/** Entries, newest first, under one heading a day. Events with no words of their own are left out. */
export function timelineDays(
  t: Translate,
  language: Language,
  entries: Entry[],
  { body, names, seenAt }: TimelineOptions,
): TimelineDay[] {
  const days: TimelineDay[] = [];
  for (const entry of entries) {
    const base = {
      id: String(entry.id),
      unread: isNew(entry, seenAt),
      time: clockTime(entry.createdAt),
      fullTime: t("time.datetime", {
        date: dateText(language, new Date(entry.createdAt)),
        time: clockTime(entry.createdAt),
      }),
    };
    let shown: TimelineEntry;
    if (entry.kind === "system") {
      const text = eventText(t, language, entry, names);
      if (!text) continue;
      const status = entry.event?.kind === "status" ? (entry.event.new as TopicRow["status"]) : undefined;
      shown = { ...base, kind: "event", text, status };
    } else {
      const author = authorMark(t, entry.author);
      shown = { ...base, kind: entry.kind, author, body: body(entry), note: editedNote(t, entry) };
    }
    const label = dayTitle(language, entry.createdAt);
    const last = days.at(-1);
    if (last?.label === label) last.entries.push(shown);
    else days.push({ label, entries: [shown] });
  }
  return days;
}
