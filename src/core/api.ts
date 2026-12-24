/**
 * What the renderer may ask of the store, by name. Each entry takes the store
 * and one plain argument; the app always writes as the human. A domain module
 * adds its functions here and nowhere else.
 */

import * as records from "./store/records.ts";
import type { Store } from "./store/store.ts";
import * as timeline from "./store/timeline.ts";

type Id = { id: number };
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
};

export const commands = {
  "records.createProject": (s: Store, a: Input<typeof records.createProject>) => records.createProject(s, a, "human"),
  "records.createEpic": (s: Store, a: Input<typeof records.createEpic>) => records.createEpic(s, a, "human"),
  "records.createTopic": (s: Store, a: Input<typeof records.createTopic>) => records.createTopic(s, a, "human"),
  "records.updateTopic": (s: Store, a: Id & { patch: records.TopicPatch }) =>
    records.updateTopic(s, a.id, a.patch, "human"),
  "timeline.log": (s: Store, a: Input<typeof timeline.log>) => timeline.log(s, a, "human"),
  "timeline.addNote": (s: Store, a: Input<typeof timeline.addNote>) => timeline.addNote(s, a, "human"),
};

export const api = { ...queries, ...commands };
export type Api = typeof api;
export type ApiName = keyof Api;

export const isApiName = (name: unknown): name is ApiName => typeof name === "string" && Object.hasOwn(api, name);
export const isCommand = (name: ApiName) => Object.hasOwn(commands, name);
