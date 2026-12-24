/** What owns knowledge, folders and questions: a project, an epic or a topic. */
import { invalid } from "../error.ts";
import type { Level, Owner, Place } from "../model.ts";
import { epic, project, topic } from "./records.ts";
import type { Store } from "./store.ts";

export interface OwnerRow {
  projectId: number;
  epicId: number | null;
  topicId: number | null;
}

/** The owner columns of a live owner. An epic or a topic also names its project. */
export function ownerIds(store: Store, owner: Owner): OwnerRow {
  switch (owner.level) {
    case "project":
      return { projectId: project(store, owner.id).id, epicId: null, topicId: null };
    case "epic":
      return { projectId: epic(store, owner.id).projectId, epicId: owner.id, topicId: null };
    case "topic":
      return { projectId: topic(store, owner.id).projectId, epicId: null, topicId: owner.id };
    default:
      throw invalid("an owner is a project, an epic or a topic");
  }
}

export function ownerOf(row: OwnerRow): Owner {
  if (row.topicId !== null) return { level: "topic", id: row.topicId };
  if (row.epicId !== null) return { level: "epic", id: row.epicId };
  return { level: "project", id: row.projectId };
}

const TABLES = { project: "projects", epic: "epics", topic: "topics" } as const;

/** Never anything but one of three names: what a page sends goes through here before it is in SQL. */
export function tableOf(level: Level): string {
  if (!Object.hasOwn(TABLES, level)) throw invalid("an owner is a project, an epic or a topic");
  return TABLES[level];
}

/** The condition for rows owned by exactly this owner; its one parameter is the owner's id. */
export function ownedBy(level: Level): string {
  tableOf(level);
  return level === "project" ? "project_id = ? AND epic_id IS NULL AND topic_id IS NULL" : `${level}_id = ?`;
}

export const sameOwner = (a: Owner, b: Owner) => a.level === b.level && a.id === b.id;

/** Where contacts are looked for from this record. */
export function placeOfOwner(store: Store, owner: Owner): Place {
  if (owner.level === "topic") {
    const { projectId, epicId } = topic(store, owner.id);
    return { projectId, epicId };
  }
  const { projectId, epicId } = ownerIds(store, owner);
  return { projectId, epicId };
}

/** A write to what a record owns is a write to the record: its Updated follows, and its unread mark. */
export function touch(store: Store, owner: Owner, author: string, now: number): void {
  store.run(`UPDATE ${tableOf(owner.level)} SET updated_at = ?, updated_by = ? WHERE id = ?`, now, author, owner.id);
}
