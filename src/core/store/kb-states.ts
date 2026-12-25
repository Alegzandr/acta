/**
 * What becomes of a knowledge entry (ADR 0015): verified, superseded, retired,
 * live again, merged. Each is an act of the agent or the human, a revision of
 * its own and reversible: the functions return a trace, plain data that the
 * undo gives back.
 */

import { MEMORY_BODY_MAX } from "../../shared/limits.ts";
import { invalid } from "../error.ts";
import {
  type Author,
  type KbChange,
  type KbEntry,
  type KbKind,
  type KbKindRefusal,
  type KbPair,
  type KbState,
  type Owner,
  shortId,
} from "../model.ts";
import { collapse, length } from "../text.ts";
import {
  create,
  entry,
  entryAny,
  entryAt,
  type KbContext,
  type KbPatch,
  type KbProvenance,
  type NewKb,
  revise,
  revision,
  setOwner,
  setVerified,
  update,
} from "./kb.ts";
import { copySources } from "./kb-links.ts";
import { checkAuthor, flags, pairsBetween, resolvePairs, restorePairs } from "./kb-pairs.ts";
import { ownerIds, sameOwner, tableOf } from "./owners.ts";
import { epic, topic } from "./records.ts";
import type { Store } from "./store.ts";
import { undoneWith } from "./trash-rows.ts";

/** The most entries one write supersedes. */
export const MAX_SUPERSEDES = 3;
/** Longest reason to retire, in characters. */
export const RETIRE_REASON_MAX = 200;
/** How long the human's tidying of a merge still lets it be taken back. */
export const UNMERGE_WINDOW_MS = 30 * 60_000;

const name = (id: number) => shortId("kb", id);

function live(e: KbEntry): KbEntry {
  if (e.state !== "live") throw invalid(`${name(e.id)} is ${e.state}; make it live first`);
  return e;
}

/** The entry of a trace, unless it changed after it. */
function unchanged(store: Store, trace: { id: number; rev: number }): KbEntry {
  const current = entry(store, trace.id);
  if (current.rev !== trace.rev) throw invalid(`${name(trace.id)} changed since`);
  return current;
}

/** Revisions by id: what a change of several entries was decided on. */
export type Revs = Readonly<Record<number, number>>;
function asRead(store: Store, expected: Revs): void {
  for (const [id, rev] of Object.entries(expected)) entryAt(store, Number(id), rev);
}

function setState(store: Store, id: number, state: KbState, supersededBy: number | null): void {
  store.run("UPDATE kb_entries SET state = ?, superseded_by = ? WHERE id = ?", state, supersededBy, id);
}

// ---- verify ----

/** A file source and its git blob id as it is now. */
export interface KbBlob {
  link: number;
  blob: string | null;
}

export interface KbVerifyTrace {
  id: number;
  rev: number;
  verifiedAt: number;
  verifiedBy: Author;
  blobs: KbBlob[];
}

function setBlobs(store: Store, id: number, blobs: readonly KbBlob[]): void {
  for (const { link, blob } of blobs) {
    store.run("UPDATE kb_links SET blob = ? WHERE id = ? AND entry_id = ?", blob, link, id);
  }
}

/**
 * Vouches that an entry is still true, with no new text. Nobody can vouch for
 * a text they did not read: a stale `expectedRev` is refused.
 */
export function verify(
  store: Store,
  id: number,
  author: Author,
  {
    expectedRev,
    blobs = [],
    from = {},
  }: Partial<{
    expectedRev: number | null | undefined;
    blobs: KbBlob[] | undefined;
    from: KbProvenance;
  }> = {},
): KbVerifyTrace {
  return store.write(() => {
    const current = live(entryAt(store, id, expectedRev));
    const { verifiedAt, verifiedBy } = current;
    const before = blobs.flatMap(({ link }) =>
      store.all<KbBlob>("SELECT id AS link, blob FROM kb_links WHERE id = ? AND entry_id = ?", link, id),
    );
    const rev = revise(store, id, current, { change: "verified", author, from }, true);
    setBlobs(store, id, blobs);
    return { id, rev, verifiedAt, verifiedBy, blobs: before };
  });
}

/** Takes back a verify. Its revision stays in the history. */
export function unverify(store: Store, trace: KbVerifyTrace): void {
  store.write(() => {
    unchanged(store, trace);
    checkAuthor(trace.verifiedBy);
    setVerified(store, trace.id, trace.verifiedAt, trace.verifiedBy);
    setBlobs(store, trace.id, trace.blobs);
  });
}

// ---- a document or a memory ----

/** Why a live entry cannot take the other kind now, or null. */
export function kindRefusal(store: Store, current: KbEntry): KbKindRefusal | null {
  if (current.kind === "document") {
    const chars = length(current.body);
    return chars > MEMORY_BODY_MAX ? { why: "too_long", length: chars } : null;
  }
  if (current.contextBranch !== null) return { why: "branch" };
  // The pairs a person can settle: those the entry's notice names.
  const pair = flags(store, [current.id])[current.id]?.find((one) => "id" in one);
  return pair && "id" in pair ? { why: "pair", id: pair.id } : null;
}

function refusalText(id: number, refusal: KbKindRefusal): string {
  switch (refusal.why) {
    case "too_long":
      return `${name(id)} has ${refusal.length} characters; a memory holds at most ${MEMORY_BODY_MAX}`;
    case "branch":
      return `${name(id)} is a branch memory`;
    case "pair":
      return `settle the pair with ${name(refusal.id)} first`;
  }
}

/**
 * Turns a document into a memory, or a memory into a document (ADR 0007: the
 * same entity underneath). Only the kind changes, and nothing is vouched for.
 * Returns the entry's revision, or null when it was of that kind already.
 */
export function setKind(store: Store, { id, kind }: { id: number; kind: KbKind }, author: Author): number | null {
  if (kind !== "document" && kind !== "memory") throw invalid("an entry is a document or a memory");
  return store.write(() => {
    const current = live(entry(store, id));
    if (current.kind === kind) return null;
    const refusal = kindRefusal(store, current);
    if (refusal) throw invalid(refusalText(id, refusal));
    const rev = revise(store, id, current, { change: `to_${kind}`, author });
    store.run("UPDATE kb_entries SET kind = ? WHERE id = ?", kind, id);
    return rev;
  });
}

// ---- a branch memory, true everywhere ----

export interface KbBranchTrace {
  id: number;
  rev: number;
  branch: string;
}

function setBranch(store: Store, current: KbEntry, branch: string | null, author: Author): number {
  const note = branch === null ? "all branches" : "its branch";
  const rev = revise(store, current.id, current, { change: "moved", note, author });
  store.run("UPDATE kb_entries SET context_branch = ? WHERE id = ?", branch, current.id);
  return rev;
}

/** Makes a branch memory true on every branch. Its folder stays, for the ranking. */
export function clearBranch(store: Store, id: number, author: Author): KbBranchTrace {
  return store.write(() => {
    const current = entry(store, id);
    const branch = current.contextBranch;
    if (branch === null) throw invalid(`${name(id)} is not a branch memory`);
    return { id, rev: setBranch(store, current, null, author), branch };
  });
}

export function restoreBranch(store: Store, trace: KbBranchTrace, author: Author): number {
  return store.write(() => {
    const current = unchanged(store, trace);
    if (current.contextFolderId === null) throw invalid(`${name(trace.id)} has no folder`);
    return setBranch(store, current, trace.branch, author);
  });
}

// ---- superseded, retired, live ----

export interface KbStateTrace {
  id: number;
  /** The revision the change made. */
  rev: number;
  /** What it was before. */
  state: KbState;
  supersededBy: number | null;
  /** A supersede: the successor, and the pairs with it before. */
  successor?: { id: number; pairs: KbPair[] };
}

function supersedeOne(
  store: Store,
  by: number,
  old: KbEntry,
  author: Author,
  now: number,
  from: KbProvenance = {},
): KbStateTrace {
  const pairs = pairsBetween(store, by, old.id);
  const rev = revise(store, old.id, old, { change: "superseded", note: name(by), author, now, from });
  setState(store, old.id, "superseded", by);
  resolvePairs(store, by, old.id, author, now);
  return { id: old.id, rev, state: old.state, supersededBy: old.supersededBy, successor: { id: by, pairs } };
}

function supersedeAll(
  store: Store,
  by: number,
  olds: readonly number[],
  author: Author,
  from?: KbProvenance,
): KbStateTrace[] {
  if (olds.length === 0 || olds.length > MAX_SUPERSEDES) {
    throw invalid(`supersedes names 1 to ${MAX_SUPERSEDES} entries`);
  }
  // Live: nothing it stands behind already can come round to it.
  const { projectId } = live(entry(store, by));
  const now = Date.now();
  return olds.map((id, i) => {
    if (id === by) throw invalid(`${name(id)} cannot supersede itself`);
    if (olds.indexOf(id) !== i) throw invalid(`${name(id)} is named twice`);
    const old = entry(store, id);
    if (old.state !== "live") throw invalid(`${name(id)} is already ${old.state}`);
    if (old.projectId !== projectId) throw invalid(`${name(id)} is in another project`);
    return supersedeOne(store, by, old, author, now, from);
  });
}

/** Writes an entry, new or edited, that supersedes others, in one step. */
export function supersede(
  store: Store,
  successor: { create: NewKb } | { id: number; patch: KbPatch },
  olds: readonly number[],
  author: Author,
  context: KbContext = {},
): { id: number; rev: number; traces: KbStateTrace[] } {
  return store.write(() => {
    const written =
      "create" in successor
        ? { id: create(store, successor.create, author, context), rev: 1 }
        : { id: successor.id, rev: update(store, successor.id, successor.patch, author, context) };
    return { ...written, traces: supersedeAll(store, written.id, olds, author, context) };
  });
}

/** "This replaces it": an entry, as it is, supersedes others. */
export function replaceWith(
  store: Store,
  by: number,
  olds: readonly number[],
  author: Author,
  expected: Revs = {},
): KbStateTrace[] {
  return store.write(() => {
    asRead(store, expected);
    return supersedeAll(store, by, olds, author);
  });
}

/** Retires an entry: no longer true, with no successor. It stays readable by id. */
export function retire(
  store: Store,
  id: number,
  author: Author,
  {
    expectedRev,
    reason = "",
    from = {},
  }: Partial<{
    expectedRev: number | null | undefined;
    reason: string | undefined;
    from: KbProvenance;
  }> = {},
): KbStateTrace {
  const note = collapse(reason);
  const chars = length(note);
  if (chars > RETIRE_REASON_MAX) throw invalid(`the reason is ${chars} chars; the limit is ${RETIRE_REASON_MAX}`);
  return store.write(() => {
    const current = live(entryAt(store, id, expectedRev));
    const rev = revise(store, id, current, { change: "retired", note: note || null, author, from });
    setState(store, id, "retired", null);
    return { id, rev, state: current.state, supersededBy: current.supersededBy };
  });
}

/** Makes a superseded or retired entry live again. Its pairs stay as they are. */
export function makeLive(
  store: Store,
  id: number,
  author: Author,
  { expectedRev }: { expectedRev?: number | null | undefined } = {},
): KbStateTrace {
  return store.write(() => {
    const current = entryAt(store, id, expectedRev);
    if (current.state === "live") throw invalid(`${name(id)} is already live`);
    const rev = revise(store, id, current, { change: "made_live", author });
    setState(store, id, "live", null);
    return { id, rev, state: current.state, supersededBy: current.supersededBy };
  });
}

/** `id` and what replaced it, one after the other, in the trash or not. */
export function replacedBy(store: Store, id: number): number[] {
  const chain: number[] = [];
  let next: number | null | undefined = id;
  // Each once: a file made elsewhere may hold a ring.
  while (next != null && !chain.includes(next)) {
    chain.push(next);
    next = store.value<number | null>("SELECT superseded_by FROM kb_entries WHERE id = ?", next);
  }
  return chain;
}

/**
 * What stands for a superseded entry in the end, when everything after it is
 * in `going` or went to the trash with an undone import: its text is live
 * nowhere then. Null when it was settled otherwise: by an entry that stays,
 * one retired, or one the person deleted.
 */
export function endedIn(store: Store, id: number, going: ReadonlySet<number> = new Set()): number | null {
  for (const next of replacedBy(store, id).slice(1)) {
    if (!going.has(next) && undoneWith(store, { kind: "kb", id: next }) === null) return null;
    if (entryAny(store, next).state === "live") return next;
  }
  return null;
}

/** The superseded entries that name what replaced them. */
export const superseded = (store: Store): { id: number; kind: KbKind; trashed: number }[] =>
  store.all(
    `SELECT id, kind, deleted_at IS NOT NULL AS trashed FROM kb_entries
     WHERE state = 'superseded' AND superseded_by IS NOT NULL`,
  );

function liveAgain(store: Store, id: number, author: Author, now: number): void {
  revise(store, id, entryAny(store, id), { change: "made_live", author, now });
  setState(store, id, "live", null);
}

/** Entries back from the trash alone, which ended in one of an undone import still there: live, as the undo makes them. */
export function liveWithoutSuccessor(store: Store, back: readonly number[], author: Author, now: number): void {
  for (const id of back) if (endedIn(store, id) !== null) liveAgain(store, id, author, now);
}

/** The same before a purge: an entry that ended in one of `purged` would come back replaced by nothing. */
export function liveBeforePurge(store: Store, purged: ReadonlySet<number>, now: number): void {
  for (const { id } of superseded(store)) {
    const end = endedIn(store, id);
    // Only the person undoes an import.
    if (!purged.has(id) && end !== null && purged.has(end)) liveAgain(store, id, "human", now);
  }
}

const BACK_TO: Record<KbState, KbChange> = { live: "made_live", superseded: "superseded", retired: "retired" };

/** Takes back a retire, a make live or a supersede, unless the entry changed since. */
export function revertState(store: Store, trace: KbStateTrace, author: Author): number {
  return store.write(() => {
    const current = unchanged(store, trace);
    const { id, state, supersededBy, successor } = trace;
    // Superseded by nobody is what a purge or an import without the successor leaves.
    if (supersededBy !== null) {
      const home = store.value<number>("SELECT project_id FROM kb_entries WHERE id = ?", supersededBy);
      if (state !== "superseded" || supersededBy === id || home !== current.projectId) {
        throw invalid(`${name(supersededBy)} is not a successor of ${name(id)}`);
      }
      if (replacedBy(store, supersededBy).includes(id)) {
        throw invalid(`${name(id)} has replaced what replaced it since`);
      }
    }
    if (successor?.pairs.some((pair) => pair.state === "open")) {
      const { kind } = entryAny(store, successor.id);
      if (kind !== current.kind) throw invalid(`${name(successor.id)} is now a ${kind}`);
    }
    const note = state === "superseded" && supersededBy !== null ? name(supersededBy) : null;
    const rev = revise(store, id, current, { change: BACK_TO[state], note, author });
    setState(store, id, state, supersededBy);
    if (successor) restorePairs(store, id, successor.id, successor.pairs);
    return rev;
  });
}

// ---- merge ----

export interface KbMergeTrace {
  survivor: number;
  other: number;
  /** The survivor's revision before the merge, and the one the merge made. */
  revBefore: number;
  revMerged: number;
  owner: Owner;
  verifiedAt: number;
  verifiedBy: Author;
  /** The sources copied from the other entry. */
  copied: number[];
  pairs: KbPair[];
}

/** The narrowest owner that holds both: the same one, their epic, or the project. */
function commonOwner(store: Store, x: KbEntry, y: KbEntry): Owner {
  if (sameOwner(x.owner, y.owner)) return x.owner;
  const epicOf = ({ level, id }: Owner) =>
    level === "topic" ? topic(store, id).epicId : level === "epic" ? epic(store, id).id : null;
  const shared = epicOf(x.owner);
  return shared !== null && shared === epicOf(y.owner)
    ? { level: "epic", id: shared }
    : { level: "project", id: x.projectId };
}

/**
 * Merges `other` into `survivor`: its text goes below the survivor's, which
 * moves to the narrowest level that holds both and takes its sources; `other`
 * is superseded.
 */
export function merge(
  store: Store,
  survivor: number,
  other: number,
  author: Author,
  expected: Revs = {},
): KbMergeTrace {
  if (survivor === other) throw invalid("an entry cannot be merged into itself");
  return store.write(() => {
    asRead(store, expected);
    const s = live(entry(store, survivor));
    const o = live(entry(store, other));
    if (s.kind !== o.kind) throw invalid(`${name(other)} is a ${o.kind} and ${name(survivor)} a ${s.kind}`);
    if (s.projectId !== o.projectId) throw invalid(`${name(other)} is in another project than ${name(survivor)}`);
    const now = Date.now();
    const pairs = pairsBetween(store, survivor, other);
    let body = s.body;
    if (o.body.trim()) body = s.body.trim() ? `${s.body.trimEnd()}\n\n${o.body.trimStart()}` : o.body;
    setOwner(store, survivor, ownerIds(store, commonOwner(store, s, o)));
    const revMerged = revise(
      store,
      survivor,
      { ...s, body },
      { change: "merged", note: name(other), author, now },
      true,
    );
    const copied = copySources(store, other, survivor, author, now);
    supersedeOne(store, survivor, o, author, now);
    const { owner, verifiedAt, verifiedBy } = s;
    return { survivor, other, revBefore: s.rev, revMerged, owner, verifiedAt, verifiedBy, copied, pairs };
  });
}

/**
 * Why a merge can no longer be taken back, or null. The editor opens on a
 * merge, so the human may have tidied its text for a while; anything else
 * since then stands in the way.
 */
function unmergeRefusal(store: Store, trace: KbMergeTrace): string | null {
  const { survivor, other, revMerged } = trace;
  const now = entry(store, survivor);
  if (now.rev !== revMerged) {
    const until = revision(store, survivor, revMerged).createdAt + UNMERGE_WINDOW_MS;
    const others = store.value<number>(
      `SELECT count(*) FROM kb_revisions WHERE entry_id = ? AND rev > ?
         AND NOT (author = 'human' AND created_at <= ?
                  AND change IN ('edited', 'replaced_section', 'appended_section', 'restored', 'checked', 'unchecked',
                                 'to_memory', 'to_document'))`,
      survivor,
      revMerged,
      until,
    );
    if (others) return `${name(survivor)} changed since the merge`;
  }
  const gone = entry(store, other);
  if (gone.supersededBy !== survivor) return `${name(other)} is no longer merged into ${name(survivor)}`;
  // Their pair would come back between a document and a memory, which nothing settles.
  if (gone.kind !== now.kind) return `${name(survivor)} is now a ${now.kind}`;
  return null;
}

export const canUnmerge = (store: Store, trace: KbMergeTrace) => unmergeRefusal(store, trace) === null;

/** Takes back a merge: both entries, their sources and their pairs as they were. Returns their revisions. */
export function unmerge(store: Store, trace: KbMergeTrace, author: Author): Revs {
  return store.write(() => {
    const refusal = unmergeRefusal(store, trace);
    if (refusal) throw invalid(refusal);
    const { survivor, other, revBefore, owner } = trace;
    checkAuthor(trace.verifiedBy);
    // An owner that went to the trash or to another project since: the entry stays where the merge put it.
    const back = store.get(`SELECT id FROM ${tableOf(owner.level)} WHERE id = ? AND deleted_at IS NULL`, owner.id);
    const ids = back ? ownerIds(store, owner) : null;
    if (ids?.projectId === entry(store, survivor).projectId) setOwner(store, survivor, ids);
    const now = Date.now();
    const old = revision(store, survivor, revBefore);
    const rev = revise(store, survivor, old, { change: "restored", note: `rev ${revBefore}`, author, now });
    setVerified(store, survivor, trace.verifiedAt, trace.verifiedBy);
    for (const link of trace.copied) store.run("DELETE FROM kb_links WHERE id = ? AND entry_id = ?", link, survivor);
    const revived = makeLive(store, other, author);
    restorePairs(store, survivor, other, trace.pairs);
    return { [survivor]: rev, [other]: revived.rev };
  });
}
