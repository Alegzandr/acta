/**
 * What the renderer may ask of the store, by name. Each entry takes the store
 * and one plain argument; the app always writes as the human. A domain module
 * adds its functions here and nowhere else.
 */

import type { KbPairKind, KbPairState, Owner } from "./model.ts";
import * as kb from "./store/kb.ts";
import { links } from "./store/kb-links.ts";
import * as kbPairs from "./store/kb-pairs.ts";
import * as kbStates from "./store/kb-states.ts";
import * as records from "./store/records.ts";
import type { Store } from "./store/store.ts";
import * as timeline from "./store/timeline.ts";

type Id = { id: number };
type Listed = { offset?: number; limit?: number };
type Input<F> = F extends (store: Store, input: infer I, ...rest: never[]) => unknown ? I : never;

export const queries = {
  "records.trees": (s: Store, _: null) => records.trees(s),
  "records.project": (s: Store, a: Id) => records.project(s, a.id),
  "records.epic": (s: Store, a: Id) => records.epic(s, a.id),
  "records.topic": (s: Store, a: Id) => records.topic(s, a.id),
  "timeline.entries": (s: Store, a: Id & { filter?: timeline.EntryFilter; offset?: number }) =>
    timeline.entries(s, a.id, a.filter, a.offset === undefined ? {} : { offset: a.offset }),
  "timeline.inbox": (s: Store, a: Id & { offset?: number }) =>
    timeline.inbox(s, a.id, a.offset === undefined ? {} : { offset: a.offset }),
  "kb.entry": (s: Store, a: Id) => kb.entry(s, a.id),
  "kb.list": (s: Store, a: { owner: Owner; filter?: kb.KbFilter } & Listed) => kb.rollup(s, a.owner, a.filter, a),
  "kb.scope": (s: Store, a: { owner: Owner; filter?: kb.KbFilter } & Listed) => kb.scope(s, a.owner, a.filter, a),
  "kb.counts": (s: Store, a: { owner: Owner }) => kb.counts(s, a.owner),
  "kb.history": (s: Store, a: Id & Listed) => kb.history(s, a.id, a),
  "kb.revision": (s: Store, a: Id & { rev: number }) => kb.revision(s, a.id, a.rev),
  "kb.links": (s: Store, a: Id) => links(s, a.id),
  "kb.pairs": (s: Store, a: Id) => kbPairs.pairsOf(s, a.id),
  "kb.flags": (s: Store, a: { ids: number[] }) => kbPairs.flags(s, a.ids),
  "kb.canUnmerge": (s: Store, a: kbStates.KbMergeTrace) => kbStates.canUnmerge(s, a),
};

const checked = <T>(s: Store, id: number, action: () => T): T => kbPairs.thenRecheck(s, "human", action, () => id);

export const commands = {
  "records.createProject": (s: Store, a: Input<typeof records.createProject>) => records.createProject(s, a, "human"),
  "records.createEpic": (s: Store, a: Input<typeof records.createEpic>) => records.createEpic(s, a, "human"),
  "records.createTopic": (s: Store, a: Input<typeof records.createTopic>) => records.createTopic(s, a, "human"),
  "records.updateTopic": (s: Store, a: Id & { patch: records.TopicPatch }) =>
    records.updateTopic(s, a.id, a.patch, "human"),
  "timeline.log": (s: Store, a: Input<typeof timeline.log>) => timeline.log(s, a, "human"),
  "timeline.addNote": (s: Store, a: Input<typeof timeline.addNote>) => timeline.addNote(s, a, "human"),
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
  "kb.move": (s: Store, a: Id & { owner: Owner }) => checked(s, a.id, () => kb.move(s, a.id, a.owner, "human")),
  "kb.restoreRevision": (s: Store, a: Id & { rev: number }) =>
    checked(s, a.id, () => kb.restoreRevision(s, a.id, a.rev, "human")),
  "kb.verify": (s: Store, a: Id & { expectedRev?: number; blobs?: kbStates.KbBlob[] }) =>
    kbStates.verify(s, a.id, "human", a),
  "kb.unverify": (s: Store, a: kbStates.KbVerifyTrace) => kbStates.unverify(s, a),
  "kb.retire": (s: Store, a: Id & { expectedRev?: number; reason?: string }) => kbStates.retire(s, a.id, "human", a),
  "kb.makeLive": (s: Store, a: Id) => kbStates.makeLive(s, a.id, "human"),
  "kb.replaceWith": (s: Store, a: { by: number; olds: number[] }) => kbStates.replaceWith(s, a.by, a.olds, "human"),
  "kb.revertState": (s: Store, a: kbStates.KbStateTrace) => kbStates.revertState(s, a, "human"),
  "kb.merge": (s: Store, a: { survivor: number; other: number }) => kbStates.merge(s, a.survivor, a.other, "human"),
  "kb.unmerge": (s: Store, a: kbStates.KbMergeTrace) => kbStates.unmerge(s, a, "human"),
  "kb.clearBranch": (s: Store, a: Id) => kbStates.clearBranch(s, a.id, "human"),
  "kb.restoreBranch": (s: Store, a: kbStates.KbBranchTrace) => kbStates.restoreBranch(s, a, "human"),
  "kb.setPairState": (s: Store, a: { a: number; b: number; kind: KbPairKind; state: KbPairState }) =>
    kbPairs.setPairState(s, a.a, a.b, a.kind, a.state, "human"),
  "kb.scanDuplicates": (s: Store, a: { projectId: number; offset?: number }) =>
    kbPairs.scanDuplicates(s, a.projectId, "human", a.offset),
};

export const api = { ...queries, ...commands };
export type Api = typeof api;
export type ApiName = keyof Api;

export const isApiName = (name: unknown): name is ApiName => typeof name === "string" && Object.hasOwn(api, name);
export const isCommand = (name: ApiName) => Object.hasOwn(commands, name);
