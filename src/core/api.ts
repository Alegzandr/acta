/**
 * What the renderer may ask of the store, by name. Each entry takes the store
 * and one plain argument; the app always writes as the human. A domain module
 * adds its functions here and nowhere else. What reads folders on the disk is
 * asynchronous and in `on-disk.ts`.
 */

import fs from "node:fs";
import path from "node:path";
import type { ProxyPatch } from "../shared/network.ts";
import * as commits from "./claude/commit-rules.ts";
import { today } from "./date.ts";
import { DB_FILE } from "./db.ts";
import { lastExportAt } from "./exchange/backup.ts";
import { kbAround } from "./kb-around.ts";
import type {
  AttachOwner,
  CommitMode,
  KbPairKind,
  KbPairState,
  Owner,
  PageRequest,
  Place,
  Profile,
  RecordRef,
  TrashRef,
} from "./model.ts";
import { changeProxy, makeProxyEntry, proxySettings } from "./net/settings.ts";
import { onDisk } from "./on-disk.ts";
import { resetCounts } from "./reset.ts";
import type { Snapshot } from "./snapshots.ts";
import * as files from "./store/attachments.ts";
import * as clientDoc from "./store/client-doc.ts";
import { contactWork } from "./store/contact-page.ts";
import * as drafts from "./store/drafts.ts";
import * as filing from "./store/filing.ts";
import * as folders from "./store/folders.ts";
import { closeImportNotice, importOrigin, markImportSeen } from "./store/imports.ts";
import * as importsPage from "./store/imports-page.ts";
import { restoreRows, undoImport, undoPreview } from "./store/imports-settings.ts";
import type { UndoPreview } from "./store/imports-undo.ts";
import * as kb from "./store/kb.ts";
import { links } from "./store/kb-links.ts";
import * as kbPage from "./store/kb-page.ts";
import * as kbPairs from "./store/kb-pairs.ts";
import * as kbStates from "./store/kb-states.ts";
import * as messages from "./store/messages.ts";
import * as notes from "./store/notes.ts";
import { keepOpenFiles } from "./store/open-files.ts";
import * as overview from "./store/overview.ts";
import * as people from "./store/people.ts";
import { purge, purgeAll, purgePreview } from "./store/purge.ts";
import * as questions from "./store/questions.ts";
import * as records from "./store/records.ts";
import * as revise from "./store/revise.ts";
import * as search from "./store/search.ts";
import * as seen from "./store/seen.ts";
import type { Store } from "./store/store.ts";
import { canTick, type TickInput, tickText } from "./store/ticks.ts";
import * as timeline from "./store/timeline.ts";
import { transcriptOutputs } from "./store/transcript-outputs.ts";
import * as transcripts from "./store/transcripts.ts";
import * as trash from "./store/trash.ts";
import { trashDetails } from "./store/trash-details.ts";
import { isTrashed } from "./store/trash-rows.ts";
import * as vault from "./store/vault.ts";
import * as vaultStates from "./store/vault-states.ts";
import { parsePastedTranscript, parseTranscriptFile } from "./transcript.ts";
import { applyStep, type Step } from "./undo.ts";
import type { VaultAccess } from "./vault/model.ts";

/** What Settings tells of the data. */
export interface StoredSnapshot extends Omit<Snapshot, "path"> {
  /** Its file, without the folder. */
  name: string;
  size: number;
}
export interface StoredData {
  /** Of the database. */
  path: string;
  snapshots: number;
  newest: number | null;
  files: files.FileTotals;
}

type Id = { id: number };
type Ids = { ids: number[] };
type PageFolder = { owner: Owner; folderId: number };
type Offset = { offset?: number };

/** A command that takes one input, written as the human. */
const human =
  <Input, Result>(command: (store: Store, input: Input, author: "human") => Result) =>
  (store: Store, input: Input): Result =>
    command(store, input, "human");

/** The same for a command that takes an id. */
const humanId =
  <Result>(command: (store: Store, id: number, author: "human") => Result) =>
  (store: Store, { id }: Id): Result =>
    command(store, id, "human");

/** The same for a command that patches a record. */
const humanPatch =
  <Patch, Result>(command: (store: Store, id: number, patch: Patch, author: "human") => Result) =>
  (store: Store, { id, patch }: Id & { patch: Patch }): Result =>
    command(store, id, patch, "human");

const page = ({ offset }: Offset) => (offset === undefined ? {} : { offset });

export const queries = {
  "records.trees": (s: Store, _: null) => records.trees(s),
  "records.project": (s: Store, a: Id) => records.project(s, a.id),
  "records.links": (s: Store, _: null) => records.allLinks(s),
  "records.epic": (s: Store, a: Id) => records.epic(s, a.id),
  "records.topic": (s: Store, a: Id) => records.topic(s, a.id),
  "records.topics": (s: Store, a: records.TopicFilter & Offset) => records.topics(s, a, page(a)),
  "records.orderIndex": (s: Store, a: RecordRef) => records.orderIndex(s, a),
  "records.lastAgentWrite": (s: Store, a: Id) => records.lastAgentWrite(s, a.id),
  "records.entryCounts": (s: Store, a: { topicIds: number[] }) => records.entryCounts(s, a.topicIds),
  "records.stateLines": (s: Store, a: { topicIds: number[] }) => records.stateLines(s, a.topicIds),
  "drafts.one": (s: Store, a: { key: string }) => drafts.draft(s, a.key),
  "drafts.entries": (s: Store, a: { ids: number[] }) => drafts.draftedEntries(s, a.ids),
  "drafts.questionPlaces": (s: Store, _: null) => drafts.questionPlaces(s),
  "drafts.of": (s: Store, a: { place: string }) => drafts.drafts(s, a.place),
  "timeline.entry": (s: Store, a: Id) => timeline.entry(s, a.id),
  "timeline.entries": (s: Store, a: Id & Offset & { filter?: timeline.EntryFilter }) =>
    timeline.entries(s, a.id, a.filter, page(a)),
  "tasks.canTick": canTick,
  "notes.note": (s: Store, a: Id) => notes.note(s, a.id),
  "notes.inbox": (s: Store, a: Id & Offset) => notes.inbox(s, a.id, page(a)),
  "notes.answering": (s: Store, a: Id) => notes.notesAnswering(s, a.id),
  "notes.filed": (s: Store, a: Id & Offset) => notes.filedNotes(s, a.id, page(a)),
  "messages.of": (s: Store, a: Owner) => messages.messagesOf(s, a),
  "messages.heads": (s: Store, _: null) => messages.messageHeads(s),
  "people.contact": (s: Store, a: Id) => people.contactAny(s, a.id),
  "people.contacts": (s: Store, _: null) => people.contactsAll(s),
  "people.visible": (s: Store, a: Place) => people.contactsVisible(s, a),
  "people.count": (s: Store, _: null) => people.contactCount(s),
  "people.ties": (s: Store, a: Id) => people.contactTies(s, a.id),
  "people.uses": (s: Store, a: Id) => people.contactUses(s, a.id),
  "people.names": (s: Store, a: { uuids: string[] }) => people.contactNames(s, a.uuids),
  "people.work": (s: Store, a: Id) => contactWork(s, a.id),
  "people.isDistinct": (s: Store, a: { a: number; b: number }) => people.isDistinct(s, a),
  "people.distinctFrom": (s: Store, a: Id) => people.distinctFrom(s, a.id),
  "people.reportTargets": (s: Store, a: { projectId: number; contactId: number }) => people.reportTargets(s, a),
  "people.profile": (s: Store, _: null) => people.profile(s),
  "questions.index": (s: Store, a: Id) => questions.questionIndex(s, a.id),
  "questions.question": (s: Store, a: Id) => questions.question(s, a.id),
  "questions.of": (s: Store, a: Owner) => questions.questionsOf(s, a),
  "questions.find": (s: Store, a: { projectId: number; filter?: questions.QuestionFilter }) =>
    questions.findQuestions(s, a.projectId, a.filter),
  "questions.open": (s: Store, _: null) => questions.openQuestions(s),
  "questions.openByTopic": (s: Store, a: Id) => questions.openQuestionsByTopic(s, a.id, today()),
  "questions.late": (s: Store, a: questions.Scope) => questions.lateAnswers(s, a, today()),
  "seen.at": (s: Store, a: RecordRef) => seen.seenAt(s, a),
  "seen.unread": (s: Store, _: null) => seen.unread(s),
  "overview.figures": (s: Store, a: questions.Scope) => overview.overview(s, a, today()),
  "overview.lists": (s: Store, a: { scope: questions.Scope; filters: overview.OverviewFilter[] }) =>
    overview.overviewLists(s, a.scope, a.filters, today()),
  "clientDoc.source": (s: Store, a: Id) => clientDoc.docSource(s, a.id, today()),
  "search.search": (s: Store, a: search.SearchQuery & Offset) => search.search(s, a, page(a)),
  "folders.folder": (s: Store, a: Id) => folders.folder(s, a.id),
  "folders.of": (s: Store, a: { owner: Owner }) => folders.folders(s, a.owner),
  "folders.all": (s: Store, _: null) => folders.allFolders(s),
  "folders.visible": (s: Store, a: { owner: Owner }) => folders.visibleFolders(s, a.owner),
  "folders.linkIndexFailed": (s: Store, _: null) => folders.linkIndexFailed(s),
  "network.proxy": (s: Store, _: null) => proxySettings(s),
  "commits.asUserDefault": (s: Store, _: null) => commits.asUserDefault(s),
  /** What holds from this page in each folder it sees. */
  "commits.modes": (s: Store, { owner }: { owner: Owner }): Record<number, CommitMode> =>
    Object.fromEntries(
      folders
        .visibleFolders(s, owner)
        .map(({ folder: { id, path } }) => [id, commits.effectiveRules(s, owner, path).rules.mode]),
    ),
  /** What a page chose for a folder it inherits, what holds there, and what would without its choice. */
  "commits.ofPage": (s: Store, { owner, folderId }: PageFolder) => {
    const { path } = folders.folder(s, folderId);
    return {
      own: commits.pageRules(s, owner, folderId),
      effective: commits.effectiveRules(s, owner, path),
      inherited: commits.effectiveRules(s, owner, path, { inherited: true }),
    };
  },
  "kb.entry": (s: Store, a: Id) => kb.entry(s, a.id),
  "kb.list": (s: Store, a: { owner: Owner; filter?: kb.KbFilter } & Offset) => kb.rollup(s, a.owner, a.filter, page(a)),
  "kb.scope": (s: Store, a: { owner: Owner; filter?: kb.KbFilter } & Offset) => kb.scope(s, a.owner, a.filter, page(a)),
  "kb.counts": (s: Store, a: { owner: Owner }) => kb.counts(s, a.owner),
  "kb.history": (s: Store, a: Id & Offset) => kb.history(s, a.id, page(a)),
  "kb.revision": (s: Store, a: Id & { rev: number }) => kb.revision(s, a.id, a.rev),
  "kb.links": (s: Store, a: Id) => links(s, a.id),
  "kb.pairs": (s: Store, a: Id) => kbPairs.pairsOf(s, a.id),
  "kb.pairState": (s: Store, a: { a: number; b: number; kind: KbPairKind }) =>
    kbPairs.pairState(s, a.a, a.b, a.kind) ?? null,
  "kb.flags": (s: Store, a: { ids: number[] }) => kbPairs.flags(s, a.ids),
  "vault.info": (s: Store, _: null) => vault.vaultInfo(s),
  "vault.projects": (s: Store, _: null) => vault.vaultProjects(s),
  "vault.foreignKeys": (s: Store, _: null) => vault.foreignKeys(s),
  "vault.entry": (s: Store, a: Id) => vault.entry(s, a.id),
  "vault.certificateEnds": (s: Store, a: { projectId: number }) => vault.certificateEnds(s, a.projectId),
  "vault.sealOf": (s: Store, a: Id) => vault.sealOf(s, a.id),
  "vault.stateOf": (s: Store, a: Id) => vaultStates.stateOf(s, a.id),
  "vault.activity": (s: Store, a: Id & PageRequest) => vault.activity(s, a.id, a),
  "vault.entries": (s: Store, a: { projectId: number | null }) => vault.entries(s, a.projectId),
  "kb.rows": (s: Store, a: { owner: Owner }) => kbPage.kbRows(s, a.owner),
  "kb.find": (s: Store, a: { owner: Owner; query: string }) => kbPage.findRows(s, a),
  "kb.reading": (s: Store, a: Id) => kbPage.reading(s, a.id),
  "kb.kindRefusal": (s: Store, a: Id) => kbStates.kindRefusal(s, kb.entry(s, a.id)),
  "kb.saysAsAt": (s: Store, a: Id & { rev: number }) => kbPage.saysAsAt(s, a),
  "kb.canUnmerge": (s: Store, a: kbStates.KbMergeTrace) => kbStates.canUnmerge(s, a),
  "trash.list": (s: Store, { limit, ...at }: Offset & { limit?: number }) =>
    trash.trash(s, { ...page(at), ...(limit !== undefined && { limit }) }),
  "trash.has": (s: Store, a: RecordRef) => isTrashed(s, a) === true,
  "trash.details": (s: Store, a: { records: RecordRef[] }) => trashDetails(s, a.records),
  /** Of the records given, or of the whole trash. */
  "trash.purgePreview": (s: Store, a: { records?: TrashRef[] }) => purgePreview(s, a.records),
  "imports.list": (s: Store, _: null) => importsPage.importList(s),
  "imports.total": (s: Store, _: null) => importsPage.importTotal(s),
  "imports.notice": (s: Store, a: Id) => importsPage.importNotice(s, a.id),
  "imports.toUndo": (s: Store, a: Id) => importsPage.importToUndo(s, a.id),
  "imports.records": (s: Store, { id, limit, ...at }: Id & Offset & { limit?: number }) =>
    importsPage.importedRecords(s, id, { ...page(at), ...(limit !== undefined && { limit }) }),
  "imports.origin": (s: Store, a: RecordRef) => importOrigin(s, a),
  "imports.names": (s: Store, a: { uuids: string[] }) => importsPage.importNames(s, a.uuids),
  "imports.ofRevisions": (s: Store, a: Id) => importsPage.revisionImports(s, a.id),
  "data.stored": (s: Store, _: null): StoredData => {
    const snapshots = s.snapshots();
    return {
      path: path.join(s.dir, DB_FILE),
      ...{ snapshots: snapshots.length, newest: Math.max(0, ...snapshots.map(({ takenAt }) => takenAt)) || null },
      files: files.storedTotals(s),
    };
  },
  "data.snapshots": (s: Store, _: null): StoredSnapshot[] =>
    s.snapshots().map(({ path: file, kind, takenAt }) => ({
      ...{ name: path.basename(file), kind, takenAt },
      size: fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0,
    })),
  "data.resetCounts": (s: Store, _: null) => resetCounts(s),
  "backup.lastAt": (s: Store, _: null) => lastExportAt(s),
  "files.of": (s: Store, a: { owners: AttachOwner[] }) => files.attachments(s, a.owners),
  "files.inProject": (s: Store, a: Ids & { projectId: number }) => files.attachmentsIn(s, a),
  "files.movedFrom": (s: Store, a: Id) => files.movedFrom(s, a.id),
  "files.content": (s: Store, a: Id & { max?: number }) => files.content(s, a),
  "files.versions": (s: Store, a: Id) => files.versions(s, a.id),
  "files.versionContent": (s: Store, a: Id & { versionId: number }) => files.versionContent(s, a),
  "files.thumbnail": (s: Store, a: { hash: string }) => files.thumbnail(s, a.hash),
  "files.totals": (s: Store, a: { projectId: number | null }) => files.fileTotals(s, a.projectId),
  "files.storedTotals": (s: Store, _: null) => files.storedTotals(s),
  "transcripts.transcript": (s: Store, a: Id) => transcripts.transcript(s, a.id),
  "transcripts.text": (s: Store, a: Id) => transcripts.transcriptText(s, a.id),
  "transcripts.outputs": (s: Store, a: Id) => transcriptOutputs(s, a.id),
  "transcripts.of": (s: Store, a: { owner: Owner }) => transcripts.transcripts(s, a.owner),
  "transcripts.under": (s: Store, a: { owner: Owner } & Offset & { limit?: number }) =>
    transcripts.transcriptsUnder(s, a.owner, a),
  "transcripts.with": (s: Store, a: Id) => transcripts.transcriptsWith(s, a.id),
  "transcripts.unprocessed": (s: Store, a: { owner: Owner }) => transcripts.unprocessedTranscripts(s, a.owner),
  "transcripts.parseFile": (_: Store, a: { name: string; bytes: Uint8Array }) =>
    parseTranscriptFile(a.name, Buffer.from(a.bytes)),
  "transcripts.parsePasted": (_: Store, a: { text: string }) => parsePastedTranscript(a.text),
};

const checked = <T>(s: Store, id: number, action: () => T): T => kbPairs.thenRecheck(s, "human", action, () => id);

const plainCommands = {
  "records.createProject": human(records.createProject),
  "records.createEpic": human(records.createEpic),
  "records.createTopic": human(records.createTopic),
  "records.updateProject": humanPatch(records.updateProject),
  "records.updateEpic": humanPatch(records.updateEpic),
  "records.updateTopic": humanPatch(records.updateTopic),
  "records.setDue": human(records.setDue),
  "records.setLinks": human(records.setLinks),
  "records.reorder": human(records.reorder),
  "records.saveText": human(revise.saveText),
  "tasks.tick": (s: Store, a: TickInput) =>
    a.of.kind === "kb" ? checked(s, a.of.id, () => tickText(s, a, "human")) : tickText(s, a, "human"),
  "drafts.set": drafts.setDraft,
  "openFiles.keep": keepOpenFiles,
  "clientDoc.keepLeftOut": clientDoc.keepLeftOut,
  "drafts.settle": human(drafts.settleDrafts),
  "drafts.toNote": human(drafts.draftToNote),
  "timeline.log": human(timeline.log),
  "timeline.updateEntry": human(timeline.updateEntry),
  "notes.add": human(notes.addNote),
  "notes.capture": human(filing.captureNote),
  "notes.fileAt": human(filing.fileNoteAt),
  "notes.update": human(notes.updateNote),
  "notes.file": human(notes.fileNotes),
  "notes.toTopic": human(notes.noteToTopic),
  "notes.toEntry": human(notes.noteToEntry),
  "notes.toAnswer": human(notes.noteToAnswer),
  "notes.toQuestion": human(notes.noteToQuestion),
  "notes.setAnswers": human(notes.setNoteAnswers),
  "notes.dismiss": (s: Store, a: Ids) => notes.dismissNotes(s, a.ids, "human"),
  "notes.unfile": humanId(notes.unfileNote),
  "notes.restoreFate": human(notes.restoreNoteFate),
  "messages.edit": messages.editMessage,
  "messages.opened": messages.markOpened,
  "messages.delete": messages.deleteMessage,
  "messages.putBack": messages.putMessageBack,
  "people.create": human(people.createContact),
  "people.update": humanPatch(people.updateContact),
  "people.move": human(people.moveContact),
  "people.merge": human(people.mergeContacts),
  "people.unmerge": human(people.unmergeContacts),
  "people.markDistinct": (s: Store, a: { a: number; b: number }) => people.markDistinct(s, a),
  "people.clearDistinct": (s: Store, a: { a: number; b: number }) => people.clearDistinct(s, a),
  "people.setReportTo": human(people.setReportTo),
  "people.reportTo": human(people.reportToPicked),
  "people.setReported": human(people.setReported),
  /** What is given: each field is saved by itself. */
  "people.updateProfile": (s: Store, a: Partial<Profile>) => people.setProfile(s, { ...people.profile(s), ...a }),
  "people.setProfile": (s: Store, a: Profile) => people.setProfile(s, a),
  "questions.ask": human(questions.ask),
  "questions.edit": human(questions.editQuestion),
  "questions.revise": human(revise.reviseQuestion),
  "questions.setExpected": human(questions.setExpected),
  "questions.answer": human(questions.answer),
  "questions.drop": humanId(questions.dropQuestion),
  "questions.reopen": humanId(questions.reopenQuestion),
  "questions.move": human(questions.moveQuestion),
  "questions.put": human(questions.putQuestion),
  "questions.reorder": human(questions.reorderQuestion),
  "seen.mark": (s: Store, a: RecordRef) => seen.markSeen(s, a),
  "folders.add": human(folders.addFolder),
  "folders.setActive": human(folders.setActiveFolder),
  "folders.setPath": human(folders.setFolderPath),
  "folders.restorePath": human(folders.restoreFolderPath),
  "folders.relocate": human(folders.relocateFolders),
  "folders.setName": human(folders.setFolderName),
  "folders.setIcon": human(folders.setFolderIcon),
  "folders.setCommits": human(folders.setCommitSettings),
  "network.change": (s: Store, a: ProxyPatch) => changeProxy(s, a),
  "network.makeEntry": (s: Store, a: { title: string }) => makeProxyEntry(s, a),
  "commits.setAsUserDefault": (s: Store, a: { on: boolean }) => commits.setAsUserDefault(s, a.on),
  "commits.setPageRules": (s: Store, a: PageFolder & { rules: commits.PageRules | null }) => commits.setPageRules(s, a),
  // What changes a text or its level is checked at once, never refused (components-knowledge.md 5).
  "kb.create": (s: Store, a: kb.NewKb) =>
    kbPairs.thenRecheck(
      s,
      "human",
      () => kb.create(s, a, "human"),
      (id) => id,
    ),
  "kb.update": (s: Store, a: Id & { patch: kb.KbPatch }) =>
    checked(s, a.id, () => kb.update(s, a.id, a.patch, "human")),
  "kb.save": (s: Store, a: Id & kbPage.KbText & { base: number }) =>
    checked(s, a.id, () => kbPage.saveText(s, a, "human")),
  "kb.move": (s: Store, a: Id & { owner: Owner }) => checked(s, a.id, () => kb.move(s, a.id, a.owner, "human")),
  "kb.restoreRevision": (s: Store, a: Id & { rev: number }) =>
    checked(s, a.id, () => kb.restoreRevision(s, a.id, a.rev, "human")),
  "kb.setKind": human(kbStates.setKind),
  "kb.verify": (s: Store, { id, expectedRev, blobs }: Id & { expectedRev?: number; blobs?: kbStates.KbBlob[] }) =>
    kbStates.verify(s, id, "human", { expectedRev, blobs }),
  "kb.unverify": (s: Store, a: kbStates.KbVerifyTrace) => kbStates.unverify(s, a),
  "kb.retire": (s: Store, { id, expectedRev, reason }: Id & { expectedRev?: number; reason?: string }) =>
    kbStates.retire(s, id, "human", { expectedRev, reason }),
  "kb.makeLive": (s: Store, { id, expectedRev }: Id & { expectedRev?: number }) =>
    kbStates.makeLive(s, id, "human", { expectedRev }),
  "kb.replaceWith": (s: Store, a: { by: number; olds: number[]; expected?: kbStates.Revs }) =>
    kbStates.replaceWith(s, a.by, a.olds, "human", a.expected),
  "kb.revertState": human(kbStates.revertState),
  "kb.merge": (s: Store, a: { survivor: number; other: number; expected?: kbStates.Revs }) =>
    kbStates.merge(s, a.survivor, a.other, "human", a.expected),
  "kb.unmerge": human(kbStates.unmerge),
  "kb.clearBranch": humanId(kbStates.clearBranch),
  "kb.restoreBranch": human(kbStates.restoreBranch),
  "kb.setPairState": (s: Store, a: { a: number; b: number; kind: KbPairKind; state: KbPairState }) =>
    kbPairs.setPairState(s, a.a, a.b, a.kind, a.state, "human"),
  "kb.scanDuplicates": (s: Store, a: { projectId: number; offset?: number }) =>
    kbPairs.scanDuplicates(s, a.projectId, "human", a.offset),
  // What the vault seals goes through main/vault, never here.
  "vault.create": human(vault.createEntry),
  "vault.update": humanPatch(vault.updateVaultEntry),
  "vault.move": human(vault.moveEntry),
  "vault.addField": human(vault.addField),
  "vault.updateField": human(vault.updateField),
  "vault.deleteField": human(vault.deleteField),
  "vault.setProp": human(vault.setProp),
  "vault.deleteFile": human(vault.deleteFile),
  "vault.setAccess": (s: Store, a: { id: number; access: VaultAccess }) => vault.setVaultAccess(s, a),
  "vault.discard": (s: Store, a: Id) => vault.discardEntry(s, a),
  "vault.putBack": human(vaultStates.putBack),
  "trash.delete": human(trash.moveToTrash),
  "trash.restore": human(trash.restore),
  "trash.restoreMany": (s: Store, a: { records: RecordRef[] }) => trash.restoreMany(s, a.records, "human"),
  "trash.purge": (s: Store, a: { records: TrashRef[] }) => purge(s, a.records),
  "imports.seen": (s: Store, a: Id) => markImportSeen(s, a.id),
  "imports.closeNotice": (s: Store, a: Id) => closeImportNotice(s, a.id),
  "trash.purgeAll": (s: Store, _: null) => purgeAll(s),
  "files.stage": (s: Store, a: { bytes: Uint8Array }) => files.stage(s, a.bytes),
  "files.touchStaged": (s: Store, a: { hashes: string[] }) => files.touchStaged(s, a.hashes),
  "files.attach": human(files.attach),
  "files.move": (s: Store, a: Ids & { to: AttachOwner }) => files.moveAttachments(s, a.ids, a.to, "human"),
  "files.setThumbnail": (s: Store, a: { hash: string; png: Uint8Array }) => files.setThumbnail(s, a),
  "transcripts.add": human(transcripts.addTranscript),
  "transcripts.import": human(transcripts.importTranscript),
  "transcripts.addPerson": human(transcripts.addParticipant),
  "transcripts.edit": humanPatch(transcripts.editTranscript),
  "transcripts.markProcessed": human(transcripts.markProcessed),
  "transcripts.clearProcessed": humanId(transcripts.clearProcessed),
  "transcripts.restoreProcessed": human(transcripts.restoreProcessed),
};

/** They also write Claude Code's settings in the folder of an import, so they are no part of an undo step. */
const slowCommands = {
  "imports.undo": async (s: Store, a: Id & { expected: UndoPreview }) => undoImport(s, a, "human"),
  /** Of any rows of the trash, undone imports among them. */
  "trash.restoreRows": async (s: Store, a: { records: TrashRef[] }) => restoreRows(s, a.records, "human"),
};

export const commands = {
  ...plainCommands,
  ...slowCommands,
  /** Undo and redo, as the page kept them: false when something changed since. */
  "undo.apply": (s: Store, step: Step): boolean => applyStep(s, step, queries, plainCommands),
};

/** Asked, not kept up to date: it reads the settings file in the folder. */
const asked = { "imports.undoPreview": (s: Store, a: Id) => undoPreview(s, a.id) };

export const api = { ...queries, ...commands, ...onDisk, ...kbAround, ...asked };
export type Api = typeof api;
export type ApiName = keyof Api;

export const isApiName = (name: unknown): name is ApiName => typeof name === "string" && Object.hasOwn(api, name);
export const isCommand = (name: ApiName) => Object.hasOwn(commands, name);
