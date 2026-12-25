/** What can be done with an attached file, from its strip, its menu and the viewer. */

import { Download, ExternalLink, Eye, History, Trash2 } from "lucide-react";
import { useMemo } from "react";
import type { WireError } from "../../core/error.ts";
import type { Attachment, AttachmentVersion } from "../../core/model.ts";
import type { Savable, SaveOutcome } from "../../shared/files.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { sizeText } from "../../shared/i18n/size.ts";
import { momentTime } from "../../shared/i18n/time.ts";
import type { Language } from "../../shared/preferences.ts";
import { act } from "../act.ts";
import { type AppContext, useApp } from "../context.ts";
import { call } from "../data.ts";
import { diskReason, readReason } from "../disk-reason.ts";
import { pick } from "../pick.tsx";
import { deleted } from "../steps.ts";
import { store } from "../store.ts";
import type { MenuAction } from "../vault/use-menu.tsx";
import { middleName, openable, stripOrder, viewable } from "./model.ts";

/** What lies over the page: one at a time. */
export type Layer =
  | { kind: "viewer"; files: Attachment[]; at: number }
  | {
      kind: "menu";
      file: Attachment;
      siblings: readonly Attachment[];
      /** The contents it had, the latest first. */
      versions: AttachmentVersion[];
      anchor: HTMLElement | { x: number; y: number };
    }
  | { kind: "ask"; file: Attachment; versionId: number | null };
export const layer = store<Layer | null>(null);

/** The menu names the latest ones, a list has them all. */
const VERSIONS_IN_MENU = 10;

/** Why the main process refused, in words. */
export function reasonText(t: Translate, language: Language, name: string, error: WireError): string {
  const { code, data } = error;
  if (code === "too_large" && typeof data.size === "number") {
    return t("attach.too_large", { name, size: sizeText(language, data.size) });
  }
  if (code === "file_missing") return t("attach.copy_missing");
  if (code === "copy_changed") return t("attach.copy_changed");
  if (code === "left_beside") return t("attach.left_beside", { file: String(data.file) });
  return readReason(t, error);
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
    toast(t("attach.save_failed", { name, reason: diskReason(t, outcome.reason) }), {
      label: t("common.retry"),
      run: () => void saveFile(app, window.acta.files.saveAgain(target)),
    });
  }
}

export interface FileActions {
  /** Shows it when Acta can, else offers what else can be done. */
  activate(file: Attachment, siblings: readonly Attachment[], anchor: HTMLElement): void;
  menu(file: Attachment, siblings: readonly Attachment[], anchor: HTMLElement | { x: number; y: number }): void;
  items(file: Attachment, siblings: readonly Attachment[], versions: readonly AttachmentVersion[]): MenuAction[];
  /** As it is, or as it was in a version, which is only for reading. */
  open(file: Attachment, versionId?: number): void;
  /** Without asking first. */
  openNow(file: Attachment, versionId: number | null): Promise<void>;
  /** All its versions, in a list. */
  pickVersion(file: Attachment): Promise<void>;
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
    const versionsOf = async ({ id, versioned }: Attachment): Promise<AttachmentVersion[]> => {
      if (!versioned) return [];
      const result = await call("files.versions", { id });
      return "ok" in result ? result.ok : [];
    };
    const versionItems = (file: Attachment, versions: readonly AttachmentVersion[]): MenuAction[] => {
      if (versions.length === 0) return [];
      const items: MenuAction[] = versions.slice(0, VERSIONS_IN_MENU).map(({ id, size, replacedAt }) => ({
        label: momentTime(language, replacedAt),
        keys: sizeText(language, size),
        run: () => actions.open(file, id),
      }));
      if (versions.length > VERSIONS_IN_MENU) {
        items.push("line", { label: t("attach.versions_all"), run: () => void actions.pickVersion(file) });
      }
      return [{ label: t("attach.versions"), icon: History, submenu: items }];
    };
    const actions: FileActions = {
      activate: (file, siblings, anchor) =>
        viewable(file) ? view(file, siblings) : actions.menu(file, siblings, anchor),
      menu(file, siblings, anchor) {
        const show = (versions: AttachmentVersion[]) => layer.set({ kind: "menu", file, siblings, versions, anchor });
        // Read first, so that no line comes in under the pointer.
        if (file.versioned && openable(file, info.platform)) void versionsOf(file).then(show);
        else show([]);
      },
      items: (file, siblings, versions) => [
        ...(viewable(file) ? [{ label: t("attach.view"), icon: Eye, run: () => view(file, siblings) }] : []),
        ...(openable(file, info.platform)
          ? [{ label: t("attach.open"), icon: ExternalLink, run: () => actions.open(file) }]
          : []),
        ...versionItems(file, versions),
        { label: t("attach.save_as"), icon: Download, run: () => actions.saveAs(file) },
        "line",
        { label: t("attach.remove"), icon: Trash2, danger: true, run: () => actions.remove(file) },
      ],
      open: (file, versionId) => {
        if (!openable(file, info.platform)) toast(t("attach.open_program", { name: file.name }), "error");
        else if (openNoticeSeen) void actions.openNow(file, versionId ?? null);
        else layer.set({ kind: "ask", file, versionId: versionId ?? null });
      },
      async pickVersion(file) {
        const rows = (await versionsOf(file)).map(({ id, size, replacedAt }) => ({
          id: String(id),
          icon: History,
          title: momentTime(language, replacedAt),
          path: sizeText(language, size),
        }));
        if (rows.length === 0) return;
        const onPick = (id: string) => actions.open(file, Number(id));
        pick({ label: t("attach.versions"), scope: middleName(file.name), rows, onPick });
      },
      async openNow(file, versionId) {
        const opened = await window.acta.files.open(file.id, versionId);
        if ("error" in opened) {
          const { error } = opened;
          const program = error.code === "runs_as_program";
          const reason = reasonText(t, language, file.name, error);
          toast(
            program
              ? t("attach.open_program", { name: file.name })
              : t("attach.open_failed", { name: file.name, reason }).trim(),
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
