/** What the palette does with working folders whether their views are on screen or not. */
import { FileText, Folder } from "lucide-react";
import { folderName } from "../../core/model.ts";
import { type CommandHandler, useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import type { PaletteRow } from "../design/index.ts";
import { pick } from "../pick.tsx";
import { type RepoView, useFolders, useShowRepo } from "./state.ts";

export function useRepoCommands(): void {
  const { t, go, preferences } = useApp();
  const { page, folders, shown } = useFolders("files");
  const show = useShowRepo();

  const chooseFolder = (view: RepoView, label: string): CommandHandler | undefined =>
    folders && folders.length > 0
      ? {
          run: () =>
            pick({
              label,
              rows: folders.map(({ folder }) => ({
                ...{ id: String(folder.id), icon: Folder, title: folderName(folder), path: folder.path },
              })),
              onPick: (id) => show[view](page, Number(id)),
            }),
        }
      : undefined;

  const search = async (folder: number, query: string, fresh: boolean): Promise<PaletteRow[]> => {
    if (!query.trim()) return [];
    const asked = { folder, query: query.trim(), ignored: preferences.filesIgnored, fresh };
    const result = await call("files.search", asked);
    if (!("ok" in result)) return [];
    return result.ok.matches.map(({ path, positions }) => {
      const start = path.lastIndexOf("/") + 1;
      return {
        ...{ id: path, icon: FileText, title: path.slice(start), path: path.slice(0, Math.max(0, start - 1)) },
        matches: positions.filter((at) => at >= start).map((at): [number, number] => [at - start, at - start + 1]),
      };
    });
  };

  useCommands({
    "go.file": shown && {
      run() {
        // The folder is walked once for the whole time the list is open.
        let walked = false;
        pick({
          ...{ label: t("cmd.go_to_file"), scope: folderName(shown), placeholder: t("files.filter_placeholder") },
          rows(query) {
            const fresh = !walked && query.trim() !== "";
            walked ||= fresh;
            return search(shown.id, query, fresh);
          },
          onPick: (path, event) => go({ page: "file", folder: shown.id, path, from: page }, event),
        });
      },
    },
    "repo.files_folder": chooseFolder("files", t("cmd.files_folder")),
    "repo.commits_folder": chooseFolder("commits", t("cmd.commits_folder")),
  });
}
