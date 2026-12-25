import type { Owner } from "../../core/model.ts";
import { ownerId } from "../../core/model.ts";
import type { AppContext } from "../context.ts";
import { presetView } from "../record/views.ts";
import type { QuestionFilter } from "./model.ts";

export interface QuestionsView {
  filter: QuestionFilter;
  /** The question read beside the list. */
  chosen: number | null;
  /** Groups folded, by their owner (`E-2`). */
  folded: string[];
}
export const NEW_QUESTIONS: QuestionsView = { filter: "open", chosen: null, folded: [] };
export const questionsView = (owner: Owner) => `questions.${ownerId(owner)}`;

/** The Questions page of a record, on what a number counted. */
export function openQuestions(go: AppContext["go"], owner: Owner, filter: QuestionFilter): void {
  presetView<QuestionsView>(questionsView(owner), { ...NEW_QUESTIONS, filter });
  go({ page: "questions", owner });
}
