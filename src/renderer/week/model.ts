/** The page of the week: what is late, due or awaited in every project, by date. */
import { addDays, type IsoDate } from "../../core/date.ts";
import type { ProjectTree, Question } from "../../core/model.ts";
import { epicRecord, projectRecord, type RecordRow, topicRecord } from "../record/record-rows.tsx";

/** From today. A date a week ahead is in it, as "In 7 days" says. */
export const WEEK = 7;

export type WeekRow = { on: IsoDate } & ({ record: RecordRow } | { question: Question });

export interface Week {
  late: WeekRow[];
  soon: WeekRow[];
  /** Open questions with a later date, then those with none, in the order given. */
  waiting: Question[];
}

function* recordsOf({ project, looseTopics, epics }: ProjectTree): Generator<RecordRow> {
  yield projectRecord(project);
  for (const topic of looseTopics) yield topicRecord(topic);
  for (const { epic, topics } of epics) {
    yield epicRecord(project.id, epic);
    for (const topic of topics) yield topicRecord(topic);
  }
}

/** `questions`: the open ones, by date. What is closed is never late. */
export function weekOf(trees: readonly ProjectTree[], questions: readonly Question[], today: IsoDate): Week {
  const until = addDays(today, WEEK);
  const dated: WeekRow[] = [];
  const waiting: Question[] = [];
  for (const tree of trees) {
    for (const record of recordsOf(tree)) {
      const { dueOn: on, closed } = record;
      if (on !== null && on <= until && !closed) dated.push({ on, record });
    }
  }
  for (const question of questions) {
    const on = question.expectedOn;
    if (on !== null && on <= until) dated.push({ on, question });
    else waiting.push(question);
  }
  // Of one day: in the tree's order, then the questions.
  dated.sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0));
  return { late: dated.filter(({ on }) => on < today), soon: dated.filter(({ on }) => on >= today), waiting };
}
