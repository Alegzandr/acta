/**
 * What the Files and Commits views show, and what they remember while Acta
 * runs. Nothing here is saved: it holds paths. Small, since it loads with the
 * app: the views load when they are first shown.
 */
import { useEffect } from "react";
import type { LogQuery } from "../../core/git/log.ts";
import type { Folder } from "../../core/model.ts";
import type { FileRoute } from "../../shared/route.ts";
import { type PageId, parsePage } from "../../shared/sessions.ts";
import { useQuery } from "../data.ts";
import { useSessionPage } from "../session-page.ts";
import { store } from "../store.ts";
import { focusView } from "../workbench/focus.ts";

export type RepoView = "files" | "commits";

/** The last project, epic or topic seen: settings or the trash leave the views as they are. */
const followed = store<PageId>(null);

export function useFollowedPage(): PageId {
  const page = useSessionPage();
  const last = followed.use();
  useEffect(() => {
    if (page) followed.set(page);
  }, [page]);
  return page ?? last;
}

/** The line a link asks for, until the page it opens shows it: the same file may be open beside it, from another page. */
export const wantedLine = store<{ route: FileRoute; line: number } | null>(null);

/** Folders chosen for one view and one page. Any other shows its page's active folder. */
const chosen = store<Partial<Record<string, number>>>({});
const choiceKey = (view: RepoView, page: PageId) => `${view}:${page}`;

export function choose(view: RepoView, page: PageId, folder: number | null): void {
  chosen.set({ ...chosen.get(), [choiceKey(view, page)]: folder ?? undefined });
}

/** The folders the followed page sees, and the one `view` shows of them. */
export function useFolders(view: RepoView) {
  const page = useFollowedPage();
  const seen = parsePage(page);
  const choice = chosen.use()[choiceKey(view, page)];
  const { data, error } = useQuery("folders.visible", { owner: seen ?? { level: "project", id: 0 } });
  // In the trash since: the view follows nothing.
  const owner = error?.code === "not_found" ? null : seen;
  const folders = owner ? data : [];
  const shown = folders?.find(({ folder }) => folder.id === choice) ?? folders?.find(({ active }) => active);
  return { page: owner && page, owner, folders, shown: shown?.folder };
}

/** A value of its own for each folder, kept while Acta runs. */
export function perFolder<T>(initial: () => T) {
  const kept = new Map<number, ReturnType<typeof store<T>>>();
  return (folder: number) => {
    const known = kept.get(folder) ?? store(initial());
    kept.set(folder, known);
    return known;
  };
}

export interface Filters {
  select: NonNullable<LogQuery["select"]>;
  text: string;
  /** In the folder: "" is the folder itself, null the whole repository. */
  path: string | null;
}
export const NO_FILTERS: Filters = { select: "all", text: "", path: "" };
export const filtersOf = perFolder(() => NO_FILTERS);

/** Shows the view, on `folder` when there is one: a folder's row, a file's history. */
export function useShowRepo() {
  return {
    files(page: PageId, folder?: Folder["id"]) {
      if (folder !== undefined) choose("files", page, folder);
      focusView("files");
    },
    /** `path`: the history of a file or a folder in it alone. */
    commits(page: PageId, folder?: Folder["id"], path?: string) {
      if (folder !== undefined) {
        choose("commits", page, folder);
        if (path !== undefined) filtersOf(folder).set({ ...NO_FILTERS, path });
      }
      focusView("commits");
    },
  };
}
