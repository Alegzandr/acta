/** Whom a question corrected in place is asked of and by when, kept as a draft beside that of its words. */
import type { IsoDate } from "../../core/date.ts";
import { ownerId, type Question } from "../../core/model.ts";
import { call } from "../data.ts";
import { leftOpen } from "../record/page-parts.tsx";
import type { Revision } from "./actions.ts";

export type Asked = Pick<Revision, "askedTo" | "expectedOn">;

const FIELD = "asked_";
export const askedKey = ({ owner, id }: Pick<Question, "owner" | "id">) => `${ownerId(owner)}.${FIELD}${id}`;

/** Only what was picked. */
export function readAsked(draft: string): Asked {
  let kept: { askedTo?: unknown; expectedOn?: unknown } | null = null;
  try {
    kept = JSON.parse(draft);
  } catch {}
  const { askedTo, expectedOn } = kept ?? {};
  const { id, name } = (askedTo ?? {}) as { id?: unknown; name?: unknown };
  return {
    ...(askedTo === null && { askedTo }),
    ...(typeof name === "string" &&
      (id === null || typeof id === "number") && { askedTo: { id, name } as Asked["askedTo"] }),
    ...((expectedOn === null || (typeof expectedOn === "string" && /^\d{4}-\d\d-\d\d$/.test(expectedOn))) && {
      expectedOn: expectedOn as IsoDate | null,
    }),
  };
}

/** The questions of a page left with a draft of either. Once one is closed or elsewhere, whom it was asked of means nothing. */
export async function leftQuestions(place: string, fields: string[]): Promise<number[]> {
  const left = leftOpen(fields, "question");
  for (const field of fields.filter((one) => one.startsWith(FIELD))) {
    const id = Number(field.slice(FIELD.length));
    const question = await call("questions.question", { id });
    if ("ok" in question && question.ok.status === "open" && ownerId(question.ok.owner) === place) left.push(id);
    else if ("ok" in question || question.error.code === "not_found")
      await call("drafts.set", { key: `${place}.${field}`, value: null });
  }
  return left;
}
