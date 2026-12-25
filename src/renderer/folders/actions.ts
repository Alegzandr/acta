/** What a person does to the working folders of a page. */
import type { PageRules } from "../../core/claude/commit-rules.ts";
import type { WireError } from "../../core/error.ts";
import type { FolderDisk } from "../../core/folder-disk.ts";
import { type Folder, folderName, type Owner, type VisibleFolder } from "../../core/model.ts";
import { act } from "../act.ts";
import type { AppContext } from "../context.ts";
import { call } from "../data.ts";
import { ownerRoute, type Places } from "../places.ts";
import { activeChange, created, deleted, folderChange, folderPaths, orderChange, pageCommits } from "../steps.ts";
import { pushUndo, undoThis } from "../undo.ts";

/** Attaches a chosen folder. */
export async function addFolder(
  app: AppContext,
  projectId: number,
  owner: Owner,
  path: string,
): Promise<number | null> {
  const result = await act(
    app,
    "folders.add",
    { owner, path },
    {
      change: (id) => created(projectId, { kind: "folder", id }),
      failed: ({ code }) => app.t(code === "invalid" ? "folders.already_here" : "error.save"),
    },
  );
  return "ok" in result ? result.ok : null;
}

/** Whether it was done. */
export async function activate(app: AppContext, projectId: number, owner: Owner, folderId: number): Promise<boolean> {
  const page = await call(`records.${owner.level}`, { id: owner.id });
  if (!("ok" in page)) {
    app.toast(app.t("error.save"), "error");
    return false;
  }
  const from = page.ok.activeFolderId;
  const done = await act(
    app,
    "folders.setActive",
    { owner, folderId },
    { change: () => activeChange(projectId, owner, from, folderId) },
  );
  return "ok" in done;
}

/** Its undo gives the page its active folder back. */
export function removeFolder(app: AppContext, folder: Folder): void {
  const record = { kind: "folder" as const, id: folder.id };
  void act(app, "trash.delete", record, {
    change: () => deleted(folder.projectId, record),
    done: () => app.t(`folders.removed.${folder.owner.level}`, { folder: folderName(folder) }),
  });
}

/** To a place among the folders of its owner, counted without it. */
export async function placeInList(app: AppContext, { id, projectId }: Folder, index: number): Promise<void> {
  const record = { kind: "folder" as const, id };
  const at = await call("records.orderIndex", record);
  if (!("ok" in at)) return app.toast(app.t("error.save"), "error");
  if (at.ok === index) return;
  await act(app, "records.reorder", { record, index }, { change: () => orderChange(projectId, record, at.ok, index) });
}

export function setName(app: AppContext, folder: Folder, name: string): void {
  if (name.trim() === folder.name) return;
  void act(
    app,
    "folders.setName",
    { id: folder.id, name },
    { change: () => folderChange(folder, { name: name.trim() }) },
  );
}

export function setIcon(app: AppContext, folder: Folder, icon: Folder["icon"]): void {
  if (icon === folder.icon) return;
  void act(app, "folders.setIcon", { id: folder.id, icon }, { change: () => folderChange(folder, { icon }) });
}

type Commits = Pick<Folder, "commitMode" | "commitAsUser" | "commitOnDefault">;
export function setCommits(app: AppContext, folder: Folder, patch: Partial<Commits>): void {
  const { commitMode, commitAsUser, commitOnDefault }: Commits = { ...folder, ...patch };
  void act(
    app,
    "folders.setCommits",
    { id: folder.id, mode: commitMode, asUser: commitAsUser, onDefault: commitOnDefault },
    { change: () => folderChange(folder, { commitMode, commitAsUser, commitOnDefault }) },
  );
}

export function setPageCommits(
  app: AppContext,
  projectId: number,
  at: { owner: Owner; folderId: number },
  from: PageRules | null,
  to: PageRules | null,
): void {
  void act(app, "commits.setPageRules", { ...at, rules: to }, { change: () => pageCommits(projectId, at, from, to) });
}

/** Other folders the same change of path would find. */
export interface SameMove {
  from: string;
  to: string;
  moves: { id: number; from: string; to: string }[];
}

/** Says where a folder is now. Returns the others it could be said of, if any. */
export async function relocate(
  app: AppContext,
  places: Places,
  { folder, origin }: Pick<VisibleFolder, "folder" | "origin">,
  path: string,
  page: Owner,
): Promise<SameMove | null> {
  const { id, projectId, path: old } = folder;
  const result = await call("folders.setPath", { id, path });
  if ("error" in result) {
    app.toast(app.t(result.error.code === "invalid" ? "folders.already_here" : "error.save"), "error");
    return null;
  }
  const after = await call("folders.folder", { id });
  if (!("ok" in after)) return null;
  const now = after.ok.path;
  const change = folderPaths(projectId, [{ id, from: old, to: now }]);
  pushUndo(change);
  if (origin.level !== page.level || origin.id !== page.id) {
    const name = places.title(origin);
    const said = origin.level === "epic" ? "folders.located_for" : "folders.located_for_project";
    app.toast(app.t(said, { folder: folderName(after.ok), name }), {
      label: app.t("common.undo"),
      run: () => undoThis(change),
    });
  }
  const others = await call("folders.sameMove", { old, now });
  const all = await call("folders.all", null);
  if (!("ok" in others) || !others.ok || !("ok" in all) || others.ok.folders.length === 0) return null;
  const { from, to, folders } = others.ok;
  const pathOf = new Map(all.ok.map((one) => [one.id, one.path]));
  return { from, to, moves: folders.map((move) => ({ id: move.id, from: pathOf.get(move.id) ?? "", to: move.path })) };
}

export function relocateOthers(app: AppContext, { from, to, moves }: SameMove): void {
  const ofMove = new Map(moves.map((move) => [move.id, move]));
  void act(
    app,
    "folders.relocate",
    { from, to },
    {
      change: (moved) =>
        folderPaths(
          null,
          moved.flatMap(({ id, path }) => {
            const move = ofMove.get(id);
            return move ? [{ ...move, to: path }] : [];
          }),
        ),
      done: (moved) => app.t("folders.bulk_done", { n: moved.length }),
    },
  );
}

type GitDone = { ok: string } | { error: string };
type GitCall = "git.fetch" | "git.pull" | "git.switch" | "git.createBranch";

const PROBLEMS = {
  no_git: "no_git",
  timed_out: "timed_out",
  no_upstream: "no_upstream",
  detached: "detached",
  not_fast_forward: "diverged",
  local_changes: "local_changes",
  sign_in_needed: "sign_in",
  network: "network",
  branch_exists: "exists",
  invalid_branch_name: "invalid_name",
  branch_not_found: "no_branch",
  checked_out_elsewhere: "elsewhere",
} as const;

/** Why git did not do it. */
export function gitProblem({ t }: AppContext, { data, message }: WireError, folder: Folder, branch = ""): string {
  const problem = PROBLEMS[data?.problem as keyof typeof PROBLEMS];
  return problem
    ? t(`folders.git.err.${problem}`, { branch, folder: folderName(folder) })
    : t("folders.git.err.other", { message });
}

/** Runs git for the person, and says what came of it. `branch`: the one it is about. */
export async function runGit(
  app: AppContext,
  name: GitCall,
  { folder, branch, track }: { folder: Folder; branch: string; track?: boolean },
): Promise<GitDone> {
  const { t } = app;
  const result =
    name === "git.switch"
      ? await call(name, { folder: folder.id, branch, ...(track && { track }) })
      : name === "git.createBranch"
        ? await call(name, { folder: folder.id, branch })
        : await call(name, { folder: folder.id });
  if ("ok" in result) {
    if (name !== "git.pull") return { ok: "" };
    const n = Number(result.ok);
    return { ok: n > 0 ? t("folders.git.pulled", { n, branch }) : t("folders.git.up_to_date", { branch }) };
  }
  return { error: gitProblem(app, result.error, folder, branch) };
}

export const canPull = ({ git }: Pick<FolderDisk, "git">) => git?.branch != null && git.upstream;
export const goTo = (app: AppContext, owner: Owner) => app.go(ownerRoute(owner));
