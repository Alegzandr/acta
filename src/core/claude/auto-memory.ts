/** Acta is the one memory (ADR 0005, section 1): Claude Code's own is off in the attached folders. */
import fs from "node:fs";
import { invalid } from "../error.ts";
import { allFolders, refreshLinkIndex } from "../store/folders.ts";
import type { Store } from "../store/store.ts";
import { samePath } from "./commit-rules.ts";
import { applySettings, LOCAL_SETTINGS } from "./settings.ts";

/** True when that changed the settings file. */
export async function autoMemoryOff(store: Store, folder: string): Promise<boolean> {
  const { added, tracked } = await applySettings(store, folder, { autoMemoryOff: true });
  if (tracked) throw invalid(`${LOCAL_SETTINGS} is tracked by git`);
  return added.includes("autoMemoryEnabled");
}

/** Each path once: a folder may be attached to several pages. */
function attachedPaths(store: Store, projectId: number | null): string[] {
  const paths: string[] = [];
  for (const { projectId: project, path } of allFolders(store)) {
    if (projectId !== null && project !== projectId) continue;
    if (!paths.some((known) => samePath(known, path))) paths.push(path);
  }
  return paths;
}

/** In the folders attached to a project, or to any. `keep` only counts them. */
export async function autoMemoryOffWhereAttached(store: Store, projectId: number | null, { keep = false } = {}) {
  const paths = attachedPaths(store, projectId);
  const done = { folders: paths.length, off: 0, missing: 0, failed: 0 };
  for (const folder of paths) {
    if (!fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) done.missing++;
    else if (!keep) {
      try {
        if (await autoMemoryOff(store, folder)) done.off++;
      } catch {
        done.failed++;
      }
    }
  }
  refreshLinkIndex(store);
  return done;
}
