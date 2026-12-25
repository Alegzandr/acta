/** What a file or a folder of a linked folder can do: its row in Files, a commit's files, and the viewer. */
import type { ChangedFile } from "../../core/git/repo.ts";
import type { Folder } from "../../core/model.ts";
import { iconOf } from "../commands/icons.ts";
import type { CommandHandlers } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import { tidy } from "../menus/model.ts";
import { type MenuAction, useMenu } from "../vault/use-menu.tsx";
import { goFrom } from "../workbench/bench.ts";
import { useMention } from "./mention.ts";
import { showKey } from "./show-key.ts";
import { type RepoView, useShowRepo } from "./state.ts";
import { nameOf } from "./tree.ts";
import { reveal } from "./use-tree.ts";

export interface Target {
  path: string;
  isDir: boolean;
  /** Git says it changed. */
  changed: boolean;
  /** Not on the disk: deleted since. */
  gone?: boolean;
}

/** Where it is asked from. A viewer has the file open already, as it is or as a change. */
type Origin = RepoView | "file" | "diff";
type Anchor = HTMLElement | { x: number; y: number };
interface Opening {
  newTab: boolean;
}

/** The path as the system writes it. */
export function fullPath(platform: string, folder: string, path: string): string {
  const separator = platform === "win32" ? "\\" : "/";
  const root = folder.endsWith(separator) ? folder : folder + separator;
  return path ? root + path.replaceAll("/", separator) : folder;
}

export function useFileActions(folder: Folder, page: string | null, origin: Origin) {
  const { t, go, info, toast } = useApp();
  const show = useShowRepo();
  const mention = useMention();
  const goTo: typeof go = (route, options) => {
    if (origin === "file" || origin === "diff") go(route, options);
    else goFrom(origin, route, options);
  };
  const showDiff = (commit: string | null, file: ChangedFile, options?: Opening) =>
    goTo({ page: "diff", folder: folder.id, commit, file, from: page }, options);
  return {
    folder,
    platform: info.platform,
    open: (path: string, options?: Opening) => goTo({ page: "file", folder: folder.id, path, from: page }, options),
    showDiff,
    async openDefault(path: string) {
      if (!(await window.acta.openFile(folder.id, path))) {
        toast(t("attach.open_failed", { name: nameOf(path), reason: "" }).trim(), "error");
      }
    },
    show: (path: string) => void window.acta.showFile(folder.id, path),
    async showChanges(path: string, options?: Opening) {
      const result = await call("git.change", { folder: folder.id, path });
      if ("ok" in result && result.ok) showDiff(null, result.ok, options);
      else if ("ok" in result) toast(t("files.no_changes", { folder: path }));
      else toast(t("commits.failed", { message: result.error.message }), "error");
    },
    history: (path: string) => show.commits(page, folder.id, path),
    /** Absent on a page that has no session of its own. */
    ...(page !== null && {
      mention: (path: string) => mention(page, { path: fullPath(info.platform, folder.path, path) }),
    }),
    reveal(path: string) {
      reveal(folder.id, path);
      show.files(page, folder.id);
    },
    copy: (path: string) => window.acta.copyText(fullPath(info.platform, folder.path, path)),
    copyRelative: (path: string) => window.acta.copyText(path),
  };
}
type FileActions = ReturnType<typeof useFileActions>;

/** What the palette and the keys do with the file under the keyboard, or in the viewer. */
export function fileCommands(actions: FileActions, target: Target | null, inRepo: boolean, origin: Origin) {
  if (!target) return {};
  const { path, isDir, changed, gone } = target;
  const run = (action: ((path: string) => unknown) | undefined, there = true) =>
    action && there ? { run: () => void action(path) } : undefined;
  const isViewer = origin === "file" || origin === "diff";
  return {
    "repo.open_default": run(actions.openDefault, !isDir && !gone),
    "repo.show": gone ? undefined : { run: () => actions.show(path), args: { platform: actions.platform } },
    "repo.mention": run(actions.mention, !gone),
    "repo.show_changes": run(actions.showChanges, changed && !isDir && origin !== "diff"),
    "repo.history": run(actions.history, inRepo),
    "repo.reveal": run(actions.reveal, isViewer && !gone),
    "repo.copy_path": run(actions.copy),
    "repo.copy_relative": run(actions.copyRelative),
  } satisfies CommandHandlers;
}

/** `inRepo`: the folder has a history. */
export function useFileMenu(actions: FileActions, inRepo: boolean, origin: Origin) {
  const { t } = useApp();
  const { id: folder } = actions.folder;
  const [menu, openMenu] = useMenu();

  async function open(target: Target, anchor: Anchor) {
    const { path, isDir, changed } = target;
    const ask = async (name: "files.isProgram" | "files.exists") => {
      const result = isDir ? null : await call(name, { folder, path });
      return result && "ok" in result ? result.ok : null;
    };
    const [program, exists] = await Promise.all([ask("files.isProgram"), ask("files.exists")]);
    const there = isDir || exists === true;
    const line = (yes: boolean, ...items: MenuAction[]) => (yes ? items : []);
    const { mention } = actions;
    const items: MenuAction[] = [
      ...line(there && !isDir && origin !== "file", {
        label: t(origin === "files" ? "common.open" : "diff.open_current"),
        icon: iconOf("tab.open"),
        run: () => actions.open(path),
      }),
      ...line(there && !isDir, {
        ...{ label: t("files.open_default"), icon: iconOf("repo.open_default") },
        ...{ disabled: program !== false, why: t("files.no_run") },
        run: () => void actions.openDefault(path),
      }),
      ...line(
        there,
        { label: t(showKey(actions.platform)), icon: iconOf("repo.show"), run: () => actions.show(path) },
        "line",
      ),
      ...line(there && mention !== undefined, {
        label: t("files.mention"),
        icon: iconOf("repo.mention"),
        run: () => void mention?.(path),
      }),
      ...line(there && origin !== "files", {
        label: t("files.reveal"),
        icon: iconOf("repo.reveal"),
        run: () => actions.reveal(path),
      }),
      ...line(changed && !isDir && origin !== "diff", {
        label: t("files.show_changes"),
        icon: iconOf("repo.show_changes"),
        run: () => void actions.showChanges(path),
      }),
      ...line(inRepo, {
        label: t(isDir ? "files.folder_history" : "files.history"),
        icon: iconOf("kb.history"),
        run: () => actions.history(path),
      }),
      "line",
      { label: t("folders.copy_path"), icon: iconOf("repo.copy_path"), run: () => void actions.copy(path) },
      {
        label: t("files.copy_relative"),
        icon: iconOf("repo.copy_relative"),
        run: () => void actions.copyRelative(path),
      },
    ];
    openMenu(anchor, path, tidy(items));
  }
  return { open, menu };
}
