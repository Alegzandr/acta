/** Questions as the pages list them (docs/design/components-questions.md 5). */
import { dueState, type IsoDate } from "../../core/date.ts";
import { type Owner, ownerId, type Question } from "../../core/model.ts";
import { collapse, length } from "../../core/text.ts";
import { QUESTION_MAX } from "../../shared/limits.ts";

/** Open ones shown on a page before "Show all". */
export const SECTION_OPEN = 6;
const COUNTER_FROM = 240;

export const isOverdue = ({ expectedOn, status }: Question, today: IsoDate) =>
  dueState(expectedOn, today, status === "open").state === "overdue";

/** Answered or opened again, a question has another editor. */
export const sameEditor = (now: Question, before: Question) => now.status === before.status;

/** A page's own questions, as the store orders them. */
export function sectionOf(questions: Question[]) {
  const open = questions.filter(({ status }) => status === "open");
  return {
    open: open.slice(0, SECTION_OPEN),
    total: open.length,
    closed: questions.filter(({ status }) => status !== "open"),
  };
}

/** Open questions under the page's own level, and how many of them are late. */
export function rollup(owner: Owner, scope: Question[], today: IsoDate) {
  const below = scope.filter((q) => q.status === "open" && ownerId(q.owner) !== ownerId(owner));
  return { open: below.length, late: below.filter((q) => isOverdue(q, today)).length };
}

export const FILTERS = ["open", "overdue", "closed", "all"] as const;
export type QuestionFilter = (typeof FILTERS)[number];

export interface QuestionGroup {
  /** Null for the one list of what is late. */
  owner: Owner | null;
  questions: Question[];
}

/**
 * The Questions page: by owner in the tree's order, the open ones in theirs,
 * then the closed ones, last closed first. What is late is one list, earliest first.
 */
export function pageOf(
  questions: Question[],
  filter: QuestionFilter,
  today: IsoDate,
  order: (owner: Owner) => number,
): QuestionGroup[] {
  if (filter === "overdue") {
    const late = questions
      .filter((q) => isOverdue(q, today))
      .sort((a, b) => (a.expectedOn ?? "").localeCompare(b.expectedOn ?? "") || a.id - b.id);
    return late.length > 0 ? [{ owner: null, questions: late }] : [];
  }
  const kept = questions.filter(({ status }) => filter === "all" || (status === "open") === (filter === "open"));
  kept.sort(
    (a, b) =>
      order(a.owner) - order(b.owner) ||
      Number(a.status !== "open") - Number(b.status !== "open") ||
      (a.status === "open" ? a.position - b.position : (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0)) ||
      a.id - b.id,
  );
  const groups: QuestionGroup[] = [];
  for (const question of kept) {
    const group = groups.at(-1);
    if (group?.owner && ownerId(group.owner) === ownerId(question.owner)) group.questions.push(question);
    else groups.push({ owner: question.owner, questions: [question] });
  }
  return groups;
}

/** One paragraph, as the store keeps it. */
export const cleanText = (text: string) => [...collapse(text)].slice(0, QUESTION_MAX).join("");

/** How long it is, once that is worth saying. */
export const counter = (text: string) => (length(text) > COUNTER_FROM ? length(text) : null);
