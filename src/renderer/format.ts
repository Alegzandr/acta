/** Values of the store as the design's components take them. */
import type { ReactNode } from "react";
import type { IsoDate } from "../core/date.ts";
import { daysBetween } from "../core/date.ts";
import type { Author, Entry, TopicSummary } from "../core/model.ts";
import type { Translate } from "../shared/i18n/index.ts";
import { clockTime, compactTime, dateText, dayTitle } from "../shared/i18n/time.ts";
import type { Language } from "../shared/preferences.ts";
import type { Due, TimelineDay, TimelineEntry, TopicRow } from "./design/index.ts";

export const authorName = (t: Translate, author: Author) => (author === "claude" ? "Claude Code" : t("author.you"));

/** The same inside a sentence: "Updated 2 h ago by you". */
export const authorInline = (t: Translate, author: Author) =>
  author === "claude" ? "Claude Code" : t("author.you_inline");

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
    due: due(t, language, topic.dueOn),
    person: topic.reportTo?.name,
    updated: compactTime(language, topic.updatedAt),
  };
}

function eventText(t: Translate, language: Language, { author, event }: Entry): string | null {
  const who = authorName(t, author);
  switch (event?.kind) {
    case "status":
      return t("event.status", { author: who, status: t(`status.${event.new ?? "draft"}` as "status.draft") });
    case "due":
      return event.new
        ? t("event.due_set", { author: who, date: dateText(language, new Date(`${event.new}T00:00:00`)) })
        : t("event.due_cleared", { author: who });
    default:
      return null;
  }
}

/** Entries, newest first, under one heading a day. Events with no words of their own are left out. */
export function timelineDays(
  t: Translate,
  language: Language,
  entries: Entry[],
  body: (text: string) => ReactNode,
): TimelineDay[] {
  const days: TimelineDay[] = [];
  for (const entry of entries) {
    const base = {
      id: String(entry.id),
      time: clockTime(entry.createdAt),
      fullTime: t("time.datetime", {
        date: dateText(language, new Date(entry.createdAt)),
        time: clockTime(entry.createdAt),
      }),
    };
    let shown: TimelineEntry;
    if (entry.kind === "system") {
      const text = eventText(t, language, entry);
      if (!text) continue;
      const status = entry.event?.kind === "status" ? (entry.event.new as TopicRow["status"]) : undefined;
      shown = { ...base, kind: "event", text, status };
    } else {
      const author = { kind: entry.author, name: authorName(t, entry.author) };
      shown = { ...base, kind: entry.kind, author, body: body(entry.text) };
    }
    const label = dayTitle(language, entry.createdAt);
    const last = days.at(-1);
    if (last?.label === label) last.entries.push(shown);
    else days.push({ label, entries: [shown] });
  }
  return days;
}
