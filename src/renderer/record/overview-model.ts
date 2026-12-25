/** What the Overview of a project or an epic says (docs/design/components-records.md 5, electron.md). */
import { inboxNeedsAttention } from "../../core/attention.ts";
import type { Overview, OverviewFilter } from "../../core/store/overview.ts";

export const LINES_MAX = 5;

export type LineKind = "blocked" | "overdue" | "questions" | "certs" | "idle" | "inbox";

export interface AttentionLine {
  kind: LineKind;
  n: number;
}

/** In a fixed order. The inbox, the mildest, gives its place first, and belongs to the whole project. */
export function attentionOf(o: Overview, level: "project" | "epic", certs = 0): AttentionLine[] {
  const lines: AttentionLine[] = [
    { kind: "blocked", n: o.blocked },
    { kind: "overdue", n: o.overdue },
    { kind: "questions", n: o.answersLate },
    { kind: "certs", n: certs },
    { kind: "idle", n: o.idle },
    { kind: "inbox", n: level === "project" && inboxNeedsAttention(o) ? o.inbox : 0 },
  ];
  return lines.filter(({ n }) => n > 0).slice(0, LINES_MAX);
}

/** The lists read behind the lines that name their one record. */
export const NAMED = ["blocked", "overdue", "idle"] as const satisfies OverviewFilter[];
