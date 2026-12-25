/** The rows of the trash in words (docs/design/components-app.md 5, Trash page). */
import {
  importId,
  type Leaves,
  type RecordRef,
  refId,
  type TrashCounts,
  type TrashItem,
  type TrashRef,
} from "../../core/model.ts";
import type { PurgePreview } from "../../core/store/purge.ts";
import type { RestoredMany } from "../../core/store/trash.ts";
import type { TrashDetail } from "../../core/store/trash-details.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { countsText } from "../imports/model.ts";
import { restoredMany } from "../steps.ts";

const DAY = 86_400_000;

export const firstLine = (text: string) => text.trimStart().split("\n", 1)[0] ?? "";

export const isRecord = (record: TrashRef): record is RecordRef => record.kind !== "import";

/** What a row is called: an import by what comes back with it. */
export const titleOf = (t: Translate, { record, label, import: of }: TrashItem): string =>
  of
    ? t("trash.import", { id: importId(record.id), records: t("count.records", { n: of.records }) })
    : firstLine(label);

export function leavesText(t: Translate, leaves: Leaves, now = Date.now()): string {
  switch (leaves.kind) {
    case "on":
      return t("trash.days", { n: Math.max(0, Math.ceil((leaves.at - now) / DAY)) });
    case "holdsLive":
      return t("trash.kept_live");
    case "named":
      return t("trash.kept_named", { n: leaves.by });
  }
}

export const contentText = (t: Translate, { topics, notes }: { topics: number; notes: number }) =>
  t("trash.project_content", { topics: t("count.topics", { n: topics }), notes: t("count.notes", { n: notes }) });

/** A contact still named somewhere cannot even be chosen. */
export const selectable = ({ named }: TrashItem) => named === 0;
/** What really goes is for the store to say. */
export const deletable = ({ leaves }: TrashItem) => leaves.kind === "on";

/** What must come back first, as "E-5 Kitchen": the outermost parent in the trash that is not chosen too. */
export function restoreFirst(item: TrashItem, items: readonly TrashItem[], chosen: readonly string[]): string | null {
  const parent = item.above.findLast((record) => !chosen.includes(refId(record)));
  if (!parent) return null;
  const label =
    parent === item.above.at(-1)
      ? item.parentLabel
      : items.find(({ record }) => refId(record) === refId(parent))?.label;
  return `${refId(parent)} ${firstLine(label ?? "")}`.trimEnd();
}

/** Why a row would not come back; null when it would. */
export function heldBack(
  t: Translate,
  item: TrashItem,
  {
    items,
    chosen,
    detail,
  }: { items: readonly TrashItem[]; chosen: readonly string[]; detail: TrashDetail | undefined },
): string | null {
  if (item.import && item.import.rebound !== null) {
    return t("trash.import_rebound", { id: importId(item.import.rebound) });
  }
  if (detail?.mergedInto !== undefined) return t("trash.merged_into", { name: detail.mergedInto });
  const what = restoreFirst(item, items, chosen);
  if (what === null) return null;
  return t(item.import ? "trash.import_first" : "trash.parent_first", { what, id: what });
}

/** An undone import goes for good with the records deleted before the undo, or not at all: those not chosen with it. */
export function importHolds(t: Translate, items: readonly TrashItem[], chosen: readonly string[]): string | null {
  const left = [...new Set(items.flatMap((item) => (item.import?.separate ?? []).map(refId)))].filter(
    (id) => !chosen.includes(id),
  );
  return left.length === 0 ? null : t("trash.import_holds", { n: left.length, ids: idsText(left) });
}
/** So many are named, and the others are only counted. */
const NAMED = 5;
const idsText = (ids: readonly string[]) =>
  ids.length > NAMED ? `${ids.slice(0, NAMED).join(", ")}…` : ids.join(", ");

/** What came back, then what did not because its parent is in the trash. */
export function restoredText(t: Translate, { restored, refused }: RestoredMany, chosen: readonly TrashRef[]): string {
  const [only] = chosen;
  const said: string[] = [];
  // An import that came back whole says it by its row leaving, and Undo does not take it back.
  restored = restored.filter(isRecord);
  if (chosen.length === 1 && restored.length === 1) {
    said.push(
      t(only?.kind === "topic" ? "topic.restored" : only?.kind === "attachment" ? "attach.restored" : "trash.restored"),
    );
  } else if (restored.length > 0) said.push(t("trash.restored_n", { n: restored.length }));
  const held = refused.filter(({ why }) => why === "parentInTrash").length;
  if (held > 0) said.push(t("trash.not_restored", { n: held }));
  return said.join(" ");
}

export const confirmTitle = (t: Translate, n: number, all: boolean) =>
  all ? t("trash.confirm_empty_title") : t("trash.confirm_title", { n });

const importsLine = (t: Translate, n: number, counts: TrashCounts) => {
  const content = countsText(t, counts);
  return content ? t("trash.confirm_import", { n, content }) : t("trash.confirm_import_empty", { n });
};

/**
 * The lines of the confirmation: how much goes, what goes with it, and what that means. `held`: snapshots still hold
 * it.
 */
export function confirmLines(t: Translate, goes: PurgePreview, all: boolean, held: boolean): string[] {
  const counts = [
    all && t("count.items", { n: goes.chosen.length }),
    goes.imports > 0 && importsLine(t, goes.imports, goes.importCounts),
    goes.projects > 0 && t("trash.confirm_project", { n: goes.projects, content: contentText(t, goes) }),
  ];
  return [
    counts
      .filter(Boolean)
      .map((count) => `${count}.`)
      .join(" "),
    goes.separate > 0 ? t("trash.confirm_separate", { n: goes.separate }) : "",
    [t("trash.confirm_body"), held && t("trash.confirm_held")].filter(Boolean).join(" "),
  ].filter(Boolean);
}

/** The step of a restore: an import goes again only by its own undo, the records beside it do with `Mod+Z`. */
export function restoredChange(restored: readonly TrashRef[]) {
  const records = restored.filter(isRecord);
  return records.length > 0 ? restoredMany(records) : null;
}
