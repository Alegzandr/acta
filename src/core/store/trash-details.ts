/** What a row of the trash says besides its title. */
import { type RecordRef, refId } from "../model.ts";
import { attachmentAny } from "./attachments.ts";
import { contactAny } from "./people.ts";
import { projectContent } from "./purge.ts";
import type { Store } from "./store.ts";

export interface TrashDetail {
  /** The contact this one was merged into: it never comes back alone. */
  mergedInto?: string;
  /** The record a file was on, by its short id. */
  owner?: string;
  /** What is in the trash with a project. */
  content?: { topics: number; notes: number };
}

function detail(store: Store, { kind, id }: RecordRef): TrashDetail | null {
  if (kind === "project") return { content: projectContent(store, id) };
  if (kind === "attachment") return { owner: refId(attachmentAny(store, id).owner) };
  if (kind !== "contact") return null;
  const { mergedInto } = contactAny(store, id);
  return mergedInto === null ? null : { mergedInto: contactAny(store, mergedInto).name };
}

/** By short id; a record with nothing more to say is left out. */
export const trashDetails = (store: Store, records: readonly RecordRef[]): Record<string, TrashDetail> =>
  Object.fromEntries(
    records.flatMap((record) => {
      const found = detail(store, record);
      return found ? [[refId(record), found]] : [];
    }),
  );
