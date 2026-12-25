/** What came out of a transcript, as its page lists it. */
import { ActaError } from "../error.ts";
import { type EntryKind, type KbKind, type Owner, type RecordRef, refId, type Status, shortId } from "../model.ts";
import { entry as kbEntry } from "./kb.ts";
import { contact } from "./people.ts";
import { question } from "./questions.ts";
import { epic, topic } from "./records.ts";
import type { Store } from "./store.ts";
import { entry } from "./timeline.ts";
import { transcript } from "./transcripts.ts";

interface Found {
  title: string;
  /** What tells its glyph, by its kind. */
  status?: Status;
  entryKind?: EntryKind;
  kbKind?: KbKind;
  /** The record on whose page it is read, for one without its own. */
  on?: Owner;
}

export interface OutputRow {
  kind: string;
  uuid: string;
  /** Null for one this database does not have. */
  record: RecordRef | null;
  /** "T-5#3", "Q-12"; empty without a record. */
  ref: string;
  /** Null once it is deleted. */
  found: Found | null;
}

const firstLine = (text: string) => text.split("\n", 1)[0] ?? "";

const READ: Partial<Record<RecordRef["kind"], (store: Store, id: number) => Found>> = {
  topic: (store, id) => topic(store, id),
  epic: (store, id) => epic(store, id),
  entry(store, id) {
    const { topicId, text, kind } = entry(store, id);
    topic(store, topicId);
    return { title: firstLine(text), entryKind: kind, on: { level: "topic", id: topicId } };
  },
  question(store, id) {
    const { text, owner } = question(store, id);
    return { title: firstLine(text), on: owner };
  },
  contact: (store, id) => ({ title: contact(store, id).name }),
  kb(store, id) {
    const { title, kind } = kbEntry(store, id);
    return { title, kbKind: kind };
  },
};

function find(store: Store, { kind, id }: RecordRef): Found | null {
  try {
    const found = READ[kind]?.(store, id);
    if (!found) return null;
    const { title, status, entryKind, kbKind, on } = found;
    return { title, status, entryKind, kbKind, on };
  } catch (error) {
    if (error instanceof ActaError && error.code === "not_found") return null;
    throw error;
  }
}

/** An entry is named by its number in its topic, in the trash too. */
function refOf(store: Store, record: RecordRef): string {
  if (record.kind !== "entry") return refId(record);
  const row = store.get<{ topicId: number; seq: number | null }>(
    "SELECT topic_id AS topicId, seq FROM entries WHERE id = ?",
    record.id,
  );
  return row ? `${shortId("topic", row.topicId)}${row.seq === null ? "" : `#${row.seq}`}` : "";
}

export const transcriptOutputs = (store: Store, id: number): OutputRow[] =>
  transcript(store, id).outputs.map(({ kind, uuid, record }) => ({
    ...{ kind, uuid, record },
    ref: record ? refOf(store, record) : "",
    found: record && find(store, record),
  }));
