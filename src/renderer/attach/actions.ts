/** What can be done with an attached file, from its strip, its menu and the viewer. */
import { Download, ExternalLink, Eye, Trash2 } from "lucide-react";
import { useMemo } from "react";
import type { WireError } from "../../core/error.ts";
import type { Attachment } from "../../core/model.ts";
import type { Savable, SaveOutcome } from "../../shared/files.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { sizeText } from "../../shared/i18n/size.ts";
import type { Language } from "../../shared/preferences.ts";
import { act } from "../act.ts";
import { type AppContext, useApp } from "../context.ts";
import { deleted } from "../steps.ts";
import { store } from "../store.ts";
import type { MenuAction } from "../vault/use-menu.tsx";
import { openable, stripOrder, viewable } from "./model.ts";

/** What lies over the page: one at a time. */
export type Layer =
  | { kind: "viewer"; files: Attachment[]; at: number }
  | { kind: "menu"; file: Attachment; siblings: readonly Attachment[]; anchor: HTMLElement | { x: number; y: number } }
  | { kind: "ask"; file: Attachment };
export const layer = store<Layer | null>(null);

/** Why the main process refused, in words. */
export function reasonText(t: Translate, language: Language, name: string, { code, message, data }: WireError): string {
  if (code === "too_large" && typeof data.size === "number") {
    return t("attach.too_large", { name, size: sizeText(language, data.size) });
  }
  if (code === "file_missing") return t("attach.copy_missing");
  return message;
}

type App = Pick<AppContext, "t" | "toast">;

/** Says where a file was saved, or why it was not. */
export async function saveFile(app: App, saving: Promise<SaveOutcome | null>): Promise<void> {
  const { t, toast } = app;
  // The record may just have been deleted.
  const outcome = await saving.catch(() => undefined);
  if (outcome === undefined) return toast(t("error.save"), "error");
  if (!outcome) return;
  const { target, name } = outcome;
  if (outcome.saved) {
    toast(t("attach.saved", { folder: outcome.folder }), {
      label: t("attach.show_in_folder"),
      run: () => void window.acta.files.showSaved(target),
    });
  } else {
    toast(t("attach.save_failed", { name, reason: outcome.reason }), {
      label: t("common.retry"),
      run: () => void saveFile(app, window.acta.files.saveAgain(target)),
    });
  }
}

export interface FileActions {
  /** Shows it when Acta can, else offers what else can be done. */
  activate(file: Attachment, siblings: readonly Attachment[], anchor: HTMLElement): void;
  menu(file: Attachment, siblings: readonly Attachment[], anchor: HTMLElement | { x: number; y: number }): void;
  items(file: Attachment, siblings: readonly Attachment[]): MenuAction[];
  open(file: Attachment): void;
  /** Without asking first. */
  openNow(file: Attachment): Promise<void>;
  saveAs(file: Attachment): void;
  remove(file: Attachment): void;
}

export function useFileActions(): FileActions {
  const { t, toast, info, preferences } = useApp();
  const { language, openNoticeSeen } = preferences;
  return useMemo(() => {
    const view = (file: Attachment, siblings: readonly Attachment[]) => {
      const files = stripOrder(siblings).filter(viewable);
      layer.set({
        kind: "viewer",
        files,
        at: Math.max(
          0,
          files.findIndex(({ id }) => id === file.id),
        ),
      });
    };
    const actions: FileActions = {
      activate: (file, siblings, anchor) =>
        viewable(file) ? view(file, siblings) : actions.menu(file, siblings, anchor),
      menu: (file, siblings, anchor) => layer.set({ kind: "menu", file, siblings, anchor }),
      items: (file, siblings) => [
        ...(viewable(file) ? [{ label: t("attach.view"), icon: Eye, run: () => view(file, siblings) }] : []),
        ...(openable(file, info.platform)
          ? [{ label: t("attach.open"), icon: ExternalLink, run: () => actions.open(file) }]
          : []),
        { label: t("attach.save_as"), icon: Download, run: () => actions.saveAs(file) },
        "line",
        { label: t("attach.remove"), icon: Trash2, danger: true, run: () => actions.remove(file) },
      ],
      open: (file) => {
        if (!openable(file, info.platform)) toast(t("attach.open_program", { name: file.name }), "error");
        else if (openNoticeSeen) void actions.openNow(file);
        else layer.set({ kind: "ask", file });
      },
      async openNow(file) {
        const opened = await window.acta.files.open(file.id);
        if ("error" in opened) {
          const { error } = opened;
          const program = error.code === "runs_as_program";
          const reason = reasonText(t, language, file.name, error);
          toast(
            program
              ? t("attach.open_program", { name: file.name })
              : t("attach.open_failed", { name: file.name, reason }),
            "error",
          );
        } else if (!opened.ok) toast(t("attach.open_failed", { name: file.name, reason: "" }).trim(), "error");
      },
      saveAs: ({ id }) => {
        const what: Savable = { kind: "attachment", id };
        void saveFile({ t, toast }, window.acta.files.saveAs(what));
      },
      remove: ({ id, projectId }) => {
        const record = { kind: "attachment", id } as const;
        void act({ t, toast }, "trash.delete", record, {
          change: () => ({ ...deleted(projectId, record), undone: t("attach.restored") }),
          done: () => t("attach.removed"),
        });
      },
    };
    return actions;
  }, [t, toast, info.platform, language, openNoticeSeen]);
}
