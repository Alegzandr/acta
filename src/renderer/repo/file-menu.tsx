/** What a file or a folder of a linked folder can do: its row in Files, and the viewer. */
import { useState } from "react";
import type { Folder } from "../../core/model.ts";
import { iconOf } from "../commands/icons.ts";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import { Menu, type MenuEntry } from "../design/index.ts";
import { useShowRepo } from "./state.ts";
import { nameOf } from "./tree.ts";

export interface Target {
  path: string;
  isDir: boolean;
  /** Git says it changed. */
  changed: boolean;
}

type Anchor = HTMLElement | { x: number; y: number };

/** The path as the system writes it. */
export function fullPath(platform: string, folder: string, path: string): string {
  const separator = platform === "win32" ? "\\" : "/";
  const root = folder.endsWith(separator) ? folder : folder + separator;
  return root + path.replaceAll("/", separator);
}

export function useFileActions(folder: Folder, page: string | null) {
  const { t, go, info, toast } = useApp();
  const show = useShowRepo();
  return {
    open: (path: string) => go({ page: "file", folder: folder.id, path, from: page }),
    async openDefault(path: string) {
      if (!(await window.acta.openFile(folder.id, path))) {
        toast(t("attach.open_failed", { name: nameOf(path), reason: "" }).trim(), "error");
      }
    },
    show: (path: string) => void window.acta.showFile(folder.id, path),
    async showChanges(path: string) {
      const result = await call("git.change", { folder: folder.id, path });
      if ("ok" in result && result.ok) {
        go({ page: "diff", folder: folder.id, commit: null, file: result.ok, from: page });
      } else if ("ok" in result) toast(t("files.no_changes", { folder: path }));
      else toast(t("commits.failed", { message: result.error.message }), "error");
    },
    history: (path: string) => show.commits(page, folder.id, path),
    copy: (path: string) => window.acta.copyText(fullPath(info.platform, folder.path, path)),
    copyRelative: (path: string) => window.acta.copyText(path),
  };
}

const SHOW = { win32: "folders.show.w", darwin: "folders.show.m" } as const;
export const showKey = (platform: string) => SHOW[platform as keyof typeof SHOW] ?? "folders.show.l";

interface Opened extends Target {
  anchor: Anchor;
  program: boolean;
}

/** `inRepo`: the folder has a history. `inViewer`: the file is open already. */
export function useFileMenu(folder: Folder, page: string | null, inRepo: boolean, inViewer = false) {
  const { t, info } = useApp();
  const actions = useFileActions(folder, page);
  const [opened, setOpened] = useState<Opened | null>(null);

  async function open(target: Target, anchor: Anchor) {
    const result = target.isDir ? null : await call("files.isProgram", { folder: folder.id, path: target.path });
    setOpened({ ...target, anchor, program: !(result && "ok" in result && !result.ok) });
  }
  if (!opened) return { open, menu: null };
  const { path, isDir, changed, program } = opened;
  const runs: Record<string, (path: string) => unknown> = actions;
  const items: MenuEntry[] = [
    ...(isDir || inViewer ? [] : [{ id: "open", label: t("common.open"), icon: iconOf("tab.open") }]),
    ...(isDir
      ? []
      : [
          {
            id: "openDefault",
            label: t("files.open_default"),
            icon: iconOf("file.open"),
            disabled: program,
            why: t("files.no_run"),
          },
        ]),
    { id: "show", label: t(showKey(info.platform)), icon: iconOf("folders") },
    ...(changed || inRepo ? (["line"] as const) : []),
    ...(changed && !isDir
      ? [{ id: "showChanges", label: t("files.show_changes"), icon: iconOf("view.toggle.commits") }]
      : []),
    ...(inRepo
      ? [{ id: "history", label: t(isDir ? "files.folder_history" : "files.history"), icon: iconOf("kb.history") }]
      : []),
    "line",
    { id: "copy", label: t("folders.copy_path"), icon: iconOf("edit.copy") },
    { id: "copyRelative", label: t("files.copy_relative"), icon: iconOf("edit.copy") },
  ];
  const menu = (
    <Menu
      label={path}
      items={items}
      anchor={opened.anchor}
      onPick={(id) => {
        setOpened(null);
        void runs[id]?.(path);
      }}
      onClose={() => setOpened(null)}
    />
  );
  return { open, menu };
}
