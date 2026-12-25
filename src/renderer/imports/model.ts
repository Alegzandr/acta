/** An import by Claude Code in words (ADR 0020, 5; docs/design/components-app.md 5). */
import {
  folderName,
  IMPORT_KINDS,
  type Import,
  type ImportCounts,
  importCounts,
  importId,
  type TrashCounts,
} from "../../core/model.ts";
import type { ListedImport } from "../../core/store/imports-page.ts";
import type { RestoredImport } from "../../core/store/imports-restore.ts";
import type { UndoPreview } from "../../core/store/imports-undo.ts";
import type { Key, Translate } from "../../shared/i18n/index.ts";

const COUNTS = {
  project: "count.projects",
  epic: "count.epics",
  topic: "count.topics",
  question: "count.questions",
  note: "count.notes",
  contact: "count.contacts",
  memory: "count.memories",
  document: "count.documents",
  entry: "section.count.entries",
  transcript: "count.transcripts",
  attachment: "count.files",
  vaultEntry: "count.vault_entries",
} as const satisfies Partial<Record<keyof TrashCounts, Key>>;
type Counted = keyof typeof COUNTS;
const ORDER: readonly Counted[] = [...IMPORT_KINDS, "transcript", "attachment", "vaultEntry"];

/** "1 project, 6 epics, 41 topics". A folder is a link, not a record. */
export const countsText = (t: Translate, counts: TrashCounts): string =>
  ORDER.flatMap((kind) => (counts[kind] ? [t(COUNTS[kind], { n: counts[kind] })] : [])).join(", ");

export const total = (counts: ImportCounts): number => Object.values(counts).reduce((sum, n) => sum + n, 0);

const nameOf = (path: string) => folderName({ name: "", path });

/** What the project's page says of an import it has not told of yet. */
export function noticeText(t: Translate, one: Import): string {
  const created = total(importCounts(one, "created"));
  if (one.createdProject && one.folderPath) {
    // The project is what the sentence is about: it is not one of its own records.
    const records = t("count.records", { n: created - 1 });
    return t("imports.notice.created", { folder: nameOf(one.folderPath), records });
  }
  return created > 0
    ? t("imports.notice.filled", { records: t("count.records", { n: created }) })
    : t("imports.notice.updated", { records: t("count.records", { n: total(importCounts(one, "updated")) }) });
}

/** Why an import cannot be undone now, or what became of it. */
export function stateText(
  t: Translate,
  { blocked, projectTitle, undoneAt, trash }: Pick<ListedImport, "blocked" | "projectTitle" | "undoneAt" | "trash">,
  undone: { when: string; author: string },
): string | null {
  if (undoneAt !== null) return t(trash === "purged" ? "imports.undone_gone" : "imports.undone_by", undone);
  switch (blocked?.why) {
    case "newer":
      return t("imports.undo_first", { id: importId(blocked.importId) });
    case "projectInTrash":
      return t("imports.undo_project", { project: projectTitle });
    default:
      return null;
  }
}

/** What the undo would do, a sentence for each thing, then whether it can be taken back. */
export function undoLines(t: Translate, preview: UndoPreview): { lines: string[]; way: string | null } {
  const { project, records, added, edited, values, valuesKept, contactsKept, link } = preview;
  const lines = [
    project && t("imports.undo.project", { project: project.title }),
    records > 0 &&
      (added > 0
        ? t("imports.undo.records_more", { n: records, more: added })
        : t("imports.undo.records", { n: records })),
    edited > 0 && t("imports.undo.edited", { n: edited }),
    values > 0 && t("imports.undo.values", { n: values }),
    valuesKept > 0 && t("imports.undo.values_kept", { n: valuesKept }),
    contactsKept > 0 && t("imports.undo.contacts_kept", { n: contactsKept }),
    link && linkLine(t, link),
    link?.unreachable && t("imports.undo.unreachable"),
    link && link.settingsKept > 0 && t("imports.undo.settings_kept", { n: link.settingsKept }),
  ].filter((line) => typeof line === "string");
  if (lines.length === 0) return { lines: [t("imports.undo.nothing")], way: null };
  if (values > 0) return { lines, way: t(records > 0 ? "imports.undo.restore_values" : "imports.undo.values_lost") };
  return { lines, way: records > 0 || link?.unlinked ? t("imports.undo.restore") : null };
}

function linkLine(
  t: Translate,
  { path, unlinked, shared, settings }: NonNullable<UndoPreview["link"]>,
): string | false {
  const folder = nameOf(path);
  if (unlinked) {
    return t(shared ? "imports.undo.link_shared" : settings > 0 ? "imports.undo.link" : "imports.undo.link_only", {
      folder,
    });
  }
  return settings > 0 && !shared && t("imports.undo.settings_only", { folder });
}

/** What did not come back with an import; null when everything did, which its row leaving says. */
export function restoredImportText(
  t: Translate,
  back: RestoredImport,
  /** The title of the project its folder belongs to now. */
  titleOf: (projectId: number) => string | undefined,
): string | null {
  const project = back.unlinked === null ? undefined : titleOf(back.unlinked);
  const said = [
    back.unlinked !== null &&
      (project ? t("imports.restored.unlinked", { project }) : t("imports.restored.unlinked_gone")),
    back.values > 0 && t("imports.restored.values", { n: back.values }),
    back.settingsLeft && t("imports.restored.settings"),
  ].filter((line) => typeof line === "string");
  return said.length === 0 ? null : [t("imports.restored", { id: importId(back.importId) }), ...said].join(" ");
}
