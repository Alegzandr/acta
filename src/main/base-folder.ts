/** The base folder of a project that was given none (ADR 0008, amendment 2026-12-27): made when an agent first starts there. */
import fs from "node:fs";
import path from "node:path";
import { canonical } from "../core/folder-path.ts";
import { addFolder, allFolders } from "../core/store/folders.ts";
import { project } from "../core/store/records.ts";
import type { Store } from "../core/store/store.ts";
import { BASE_FOLDERS } from "../shared/sessions.ts";
import { safeFileName } from "./copy-name.ts";

const NAME_BYTES = 60;
const TRIES = 100;

/**
 * Makes it in `home`, named after the project, and attaches it. A folder with
 * something in it is never taken over, unless this project had it before.
 * Throws when none can be made.
 */
export function makeBaseFolder(store: Store, projectId: number, home: string): string {
  const { title } = project(store, projectId);
  const root = path.join(home, BASE_FOLDERS);
  // Neither hidden, nor read as an option by a command.
  const name = safeFileName(title.replace(/^[\s.-]+/, "") || "project", NAME_BYTES);
  fs.mkdirSync(root, { recursive: true });
  for (let n = 1; n <= TRIES; n++) {
    const dir = path.join(root, n === 1 ? name : `${name} ${n}`);
    const there = fs.statSync(dir, { throwIfNoEntry: false });
    if (!there) fs.mkdirSync(dir);
    else if (!there.isDirectory() || !isFree(store, projectId, dir)) continue;
    addFolder(store, { owner: { level: "project", id: projectId }, path: dir }, "human");
    return canonical(dir);
  }
  throw new Error("no free name for the folder");
}

function isFree(store: Store, projectId: number, dir: string): boolean {
  const at = canonical(dir);
  if (allFolders(store).some((folder) => folder.path === at)) return false;
  const before = store.value("SELECT 1 FROM folders WHERE project_id = ? AND path = ?", projectId, at);
  return before !== undefined || fs.readdirSync(dir).length === 0;
}
