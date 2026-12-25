/** What the dialogs of backups, handovers, imports and reset say and hold, without React. */
import type { WireError } from "../../core/error.ts";
import type { Gains, ImportChange, ImportChanges } from "../../core/exchange/changes.ts";
import type { Handover } from "../../core/exchange/handover.ts";
import type { ImportReport } from "../../core/exchange/place.ts";
import { type Owner, type ProjectTree, refId, type TopicSummary } from "../../core/model.ts";
import type { SnapshotKind } from "../../core/snapshots.ts";
import { PASSPHRASE_MIN, strength } from "../../core/strength.ts";
import type { Imported, OpenedBackup } from "../../shared/exchange.ts";
import { type Key, number, type Translate } from "../../shared/i18n/index.ts";
import { sizeText } from "../../shared/i18n/size.ts";
import type { Language } from "../../shared/preferences.ts";
import { isClosed, type PickRow } from "../design/index.ts";

/** Counts, without those of nothing. */
function counted(t: Translate, counts: [Key, number][]): string[] {
  return counts.filter(([, n]) => n > 0).map(([key, n]) => t(key, { n }));
}

// ---- passphrases ----

/** How strong it is, or that the two differ; said as soon as the repeat goes another way. */
export function passphraseNote(t: Translate, value: string, repeat: string) {
  if (value === "") return undefined;
  if (!value.startsWith(repeat)) {
    return { text: t("export.passphrase.mismatch"), tone: "danger" as const };
  }
  const found = strength(value);
  if (found === "too_short") return { text: t("export.passphrase.short", { n: PASSPHRASE_MIN }) };
  return { text: t(`export.passphrase.${found}`), ...(found === "weak" && { tone: "warning" as const }) };
}
export const passphraseReady = (value: string, repeat: string) => strength(value) !== "too_short" && value === repeat;

/** Why a file was not written. */
export function saveRefusal(
  t: Translate,
  language: Language,
  error: WireError,
  { tooLarge, failed }: Record<"tooLarge" | "failed", Key>,
): string {
  const { size, limit } = error.data;
  if (error.code !== "too_large") return t(failed);
  return t(tooLarge, { size: sizeText(language, Number(size)), limit: sizeText(language, Number(limit)) });
}

// ---- the topics to hand over ----

const topicRow = ({ id, title, status }: TopicSummary, inEpic: boolean) => ({ id: `T-${id}`, title, status, inEpic });
const closedLast = (topics: TopicSummary[]) => [
  ...topics.filter(({ status }) => !isClosed(status)),
  ...topics.filter(({ status }) => isClosed(status)),
];

/** What is ticked: topics, and the epics that have none, for their own records. */
export type Ticked = ReadonlySet<string>;
const epicIds = (topics: TopicSummary[], epicId: number) =>
  topics.length > 0 ? topics.map(({ id }) => `T-${id}`) : [`E-${epicId}`];

/** The epics with their topics, then the topics outside any. An epic's box stands for its topics. */
export function pickRows({ epics, looseTopics }: ProjectTree, ticked: Ticked): PickRow[] {
  return [
    ...epics.flatMap(({ epic, topics }): PickRow[] => {
      const ids = epicIds(topics, epic.id);
      const n = ids.filter((id) => ticked.has(id)).length;
      const checked = n === ids.length ? true : n > 0 ? "mixed" : false;
      return [
        { id: `E-${epic.id}`, title: epic.title, checked },
        ...closedLast(topics).map((topic) => ({ ...topicRow(topic, true), checked: ticked.has(`T-${topic.id}`) })),
      ];
    }),
    ...closedLast(looseTopics).map((topic) => ({ ...topicRow(topic, false), checked: ticked.has(`T-${topic.id}`) })),
  ];
}

/** A topic flips; an epic takes all its topics, or none when it had them all. */
export function toggled(tree: ProjectTree, ticked: Ticked, id: string): Ticked {
  const within = tree.epics.find(({ epic }) => id === `E-${epic.id}`);
  const ids = within ? epicIds(within.topics, within.epic.id) : [id];
  const on = ids.every((one) => ticked.has(one));
  const next = new Set(ticked);
  for (const one of ids) {
    if (on) next.delete(one);
    else next.add(one);
  }
  return next;
}

/** The topics and the epics as they are now: one that is gone is no longer ticked. */
export function selected(tree: ProjectTree, ticked: Ticked): Handover & { whole: string[] } {
  const rows = pickRows(tree, ticked).filter(({ checked }) => checked === true);
  const numbers = (letter: string) =>
    rows.filter(({ id }) => id.startsWith(letter)).map(({ id }) => Number(id.slice(2)));
  return {
    projectId: tree.project.id,
    epics: numbers("E"),
    topics: numbers("T"),
    whole: rows.filter(({ status }) => status === undefined).map(({ title }) => title),
  };
}

/** The row a menu was opened on. A project ticks nothing. */
export const preselected = (tree: ProjectTree, record: Owner | undefined): Ticked =>
  record && record.level !== "project"
    ? toggled(tree, new Set(), refId({ kind: record.level, id: record.id }))
    : new Set();

/** "2 topics selected, with Kitchen as a whole". */
export function selectedText(t: Translate, language: Language, { topics, whole }: ReturnType<typeof selected>): string {
  if (topics.length === 0 && whole.length > 0) return t("handover.count.epics", { n: whole.length });
  const count = t("handover.count", { n: topics.length });
  const [epic] = whole;
  if (epic === undefined) return count;
  if (whole.length === 1) return t("handover.whole.one", { count, epic });
  return t("handover.whole.many", { count, n: number(language, whole.length) });
}

// ---- the import ----

/** Why this file cannot be imported. */
export function importRefusal(t: Translate, language: Language, { code, data }: WireError): string {
  switch (code) {
    case "format_too_new":
      return t("import.newer", { n: String(data.found) });
    case "too_large":
      return t("import.too_large", {
        size: sizeText(language, Number(data.size)),
        limit: sizeText(language, Number(data.limit)),
      });
    case "wrong_passphrase":
      return t("import.wrong_passphrase");
    case "damaged":
      return t("import.damaged");
    default:
      return t("import.not_acta");
  }
}

/** What happens to the backup's vault. */
export function vaultLine(
  t: Translate,
  { report, vault }: Pick<OpenedBackup, "report" | "vault">,
  { unlocked, windowsHello }: { unlocked: boolean; windowsHello: boolean },
): string | null {
  const { kind } = report.vault;
  if (kind === "same") return t("import.vault_same");
  if (kind === "adopted") {
    if (!vault.opened) {
      const recovery = opensWithRecovery(vault, windowsHello);
      return t(recovery ? "import.vault_new_recovery" : "import.vault_new_locked_master");
    }
    if (windowsHello) return t("import.vault_new");
    return t(vault.password ? "import.vault_new_master" : "import.vault_new_choose");
  }
  if (kind !== "other" || report.vault.waiting <= 0) return null;
  const n = report.vault.waiting;
  if (!vault.opened) return t("import.vault_other_locked", { n });
  return t(unlocked ? "import.vault_other" : "import.vault_other_unlock", { n });
}

/** The key a sealed vault is said to open with: this computer's own kind when it has it. */
export const opensWithRecovery = (has: { recovery: boolean; password: boolean }, windowsHello: boolean) =>
  (windowsHello && has.recovery) || !has.password;

const gains = (t: Translate, of: Gains) =>
  counted(t, [
    ["import.change.entries", of.entries],
    ["import.change.questions", of.questions],
    ["import.change.notes", of.notes],
    ["import.change.knowledge", of.knowledge],
    ["import.change.files", of.files],
    ["import.change.transcripts", of.transcripts],
    ["import.change.contacts", of.contacts],
    ["import.change.entries_changed", of.entriesChanged],
    ["import.change.questions_changed", of.questionsChanged],
    ["import.change.knowledge_changed", of.knowledgeChanged],
  ]);

/** "renamed from Kitchen, now Blocked, 3 new entries". */
export function changeText(t: Translate, { isNew, renamedFrom, status, changed, gains: gained }: ImportChange): string {
  return [
    ...(isNew ? [t("import.change.new")] : []),
    ...(renamedFrom === null ? [] : [t("import.change.renamed", { old: renamedFrom })]),
    ...(status && changed.status ? [t("import.change.status", { status: t(`status.${status}`) })] : []),
    ...(["state", "description", "priority", "due", "report"] as const).flatMap((what) =>
      changed[what] ? [t(`import.change.${what}`)] : [],
    ),
    ...gains(t, gained),
  ].join(", ");
}

export function elsewhereText(t: Translate, { elsewhere }: ImportChanges): string | undefined {
  const changes = gains(t, elsewhere);
  return changes.length > 0 ? t("import.change.elsewhere", { changes: changes.join(", ") }) : undefined;
}

/** The kinds a person knows: what the table lists is what the total counts. */
const imported = (report: ImportReport) =>
  [
    ["import.kind.projects", report.projects],
    ["import.kind.epics", report.epics],
    ["import.kind.topics", report.topics],
    ["import.kind.entries", report.entries],
    ["section.questions", report.questions],
    ["import.kind.notes", report.notes],
    ["section.knowledge", report.knowledge],
    ["transcript.section", report.transcripts],
    ["import.kind.files", report.attachments],
    ["contacts.title", report.contacts],
    ["import.kind.vault", report.vaultEntries],
  ] as const;

/** The kinds that the file holds. */
export const importCounts = (t: Translate, report: ImportReport) =>
  imported(report)
    .filter(([, { created, updated, skipped }]) => created + updated + skipped > 0)
    .map(([key, counts]) => ({ kind: t(key), ...counts }));

const total = (report: ImportReport, what: "created" | "updated") =>
  imported(report).reduce((sum, [, counts]) => sum + counts[what], 0);

/** What an import did, and what is left to do by hand. */
export function importedText(t: Translate, { report, missing, hadAutomatic }: Imported): string {
  const { foldersRefused, filesMissing, vaultUnshared } = report;
  return [
    t("import.done", {
      created: t("import.count.created", { n: total(report, "created") }),
      updated: t("import.count.updated", { n: total(report, "updated") }),
    }),
    ...counted(t, [
      ["import.folders", missing],
      ["import.network_folders", foldersRefused],
      ["import.files_missing", filesMissing.length],
      ["import.vault_unshared", vaultUnshared],
    ]),
    ...(hadAutomatic ? [t("import.recovered_manual")] : []),
  ].join(" ");
}

// ---- snapshots, reset ----

export function snapshotLabel(t: Translate, kind: SnapshotKind, version: string): string {
  switch (kind) {
    case "import":
      return t("snapshot.before_import");
    case "restore":
      return t("snapshot.before_restore");
    case "migration":
      return t("snapshot.before_update", { version });
    default:
      return t("snapshot.daily");
  }
}

/** "4 projects · 120 topics · 2 files": what a reset erases. */
export const resetCountsText = (
  t: Translate,
  counts: Record<
    "projects" | "topics" | "notes" | "documents" | "memories" | "files" | "contacts" | "vault_entries",
    number
  >,
) =>
  counted(
    t,
    (["projects", "topics", "notes", "documents", "memories", "files", "contacts", "vault_entries"] as const).map(
      (kind) => [`count.${kind}`, counts[kind]],
    ),
  ).join(" \u00b7 ");

/** Why Acta did not start again. */
export const restartRefusal = (t: Translate, { data }: WireError, otherwise: Key): string =>
  data.problem === "installing" ? t("restart.installing", { name: String(data.name) }) : t(otherwise);

/** In either case, and with spaces around it. */
export const isResetWord = (t: Translate, typed: string) => typed.trim().toLowerCase() === t("reset.word");
