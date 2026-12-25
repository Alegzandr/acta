/** The documents made from files and not saved yet, by the number in their route. */
import type { Route } from "../../shared/route.ts";
import type { Draft } from "./model.ts";

/** The project is kept beside the text: the record it is for may be deleted meanwhile. */
export interface NewDocument {
  text: Draft;
  projectId: number;
}

const kept = new Map<number, NewDocument>();
let last = 0;

export const newDocuments = {
  get: (id: number) => kept.get(id),
  /** `open`: what the tabs lead to. The text of a document that none does any more is let go. */
  add(document: NewDocument, open: Route[]): number {
    const live = new Set(open.flatMap((route) => (route.page === "newDocument" ? [route.id] : [])));
    for (const id of kept.keys()) if (!live.has(id)) kept.delete(id);
    last++;
    kept.set(last, document);
    return last;
  },
  /** As typed so far: another page of the same tab was shown over it. */
  set(id: number, text: Draft): void {
    const document = kept.get(id);
    if (document) kept.set(id, { ...document, text });
  },
  delete: (id: number) => kept.delete(id),
};
