/** What owns knowledge and folders: a project, an epic or a topic. */
import { invalid } from "../error.ts";
import type { Owner } from "../model.ts";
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
