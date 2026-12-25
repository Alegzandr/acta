/** What a person does to a document or a memory, each with what undoes it. */
import type { WireError } from "../../core/error.ts";
import { type KbEntry, type KbKind, type KbPairKind, type KbSummary, type Owner, shortId } from "../../core/model.ts";
import type { Result } from "../../shared/ipc.ts";
import { act } from "../act.ts";
import type { AppContext } from "../context.ts";
import { call, reload } from "../data.ts";
import { saveError } from "../disk-reason.ts";
import { passRowOn } from "../list-keys.ts";
import type { Places } from "../places.ts";
import { deleted, kbKindChange, kbMove, kbPairChange, kbTextChange } from "../steps.ts";
import { store } from "../store.ts";
import type { Change } from "../undo.ts";
import { type Draft, type Filters, NO_FILTERS } from "./model.ts";

/** An entry as its row or its page has it. */
export type Entry = Pick<KbSummary, "id" | "rev" | "kind" | "owner" | "title" | "state">;
type App = Pick<AppContext, "t" | "toast">;

/** What an undo expects is no longer so. */
const CHANGED = new Set<WireError["code"]>(["stale_revision", "invalid", "not_found", "parent_deleted"]);

/**
 * A change undone by what it wrote: each way is run again, and gives what the
 * other needs next. Done again, it expects the revisions its undo left, so
 * that nothing is vouched for, retired or merged that was not read.
 */
export function traced<T, U>(
  { t, toast }: App,
  projectId: number,
  written: T,
  { undo, redo }: { undo: (trace: T) => Promise<Result<U>>; redo: (left: U, trace: T) => Promise<Result<T>> },
): Change {
  let trace = written;
  let left: U;
  const settle = (result: Result<unknown>): boolean | null => {
    if ("ok" in result) return true;
    if (CHANGED.has(result.error.code)) return false;
    toast(t("error.save"), "error");
    return null;
  };
  return {
    projectId,
    undo: async () => {
      const undone = await undo(trace);
      if ("ok" in undone) left = undone.ok;
      return settle(undone);
    },
    redo: async () => {
      const again = await redo(left, trace);
      if ("ok" in again) trace = again.ok;
      return settle(again);
    },
  };
}

const revert = (trace: Parameters<typeof call<"kb.revertState">>[1]) => call("kb.revertState", trace);

export class KbActions {
  readonly #app: App;
  readonly #places: Places;
  constructor(app: App, places: Places) {
    this.#app = app;
    this.#places = places;
  }

  projectOf({ owner }: Pick<Entry, "owner">): number {
    return this.#places.get(owner)?.place.projectId ?? 0;
  }

  /** What was shown is vouched for, and nothing newer. */
  async verify(entry: Entry): Promise<void> {
    const { id, rev } = entry;
    const now = await call("kb.blobs", { id });
    const blobs = "ok" in now ? now.ok : [];
    await act(
      this.#app,
      "kb.verify",
      { id, expectedRev: rev, blobs },
      {
        change: (trace) =>
          traced(this.#app, this.projectOf(entry), trace, {
            undo: (was) => call("kb.unverify", was),
            // Taken back, the entry is at the revision the mark made.
            redo: (_, { rev }) => call("kb.verify", { id, expectedRev: rev, blobs }),
          }),
      },
    );
  }

  async retire(entry: Entry): Promise<void> {
    const { id, rev, kind } = entry;
    await act(
      this.#app,
      "kb.retire",
      { id, expectedRev: rev },
      {
        change: (trace) =>
          traced(this.#app, this.projectOf(entry), trace, {
            undo: revert,
            redo: (expectedRev) => call("kb.retire", { id, expectedRev }),
          }),
        done: () => this.#app.t(`kb.retired_toast.${kind}`),
      },
    );
  }

  /** Its icon and its place in the list say it. */
  async setKind(entry: Entry, kind: KbKind): Promise<void> {
    const { id, kind: before } = entry;
    await act(
      this.#app,
      "kb.setKind",
      { id, kind },
      { change: (now) => (now === null ? null : kbKindChange(this.projectOf(entry), id, before, kind)) },
    );
  }

  /** The notice that goes says it. */
  async makeLive(entry: Entry): Promise<void> {
    const { id, rev } = entry;
    await act(
      this.#app,
      "kb.makeLive",
      { id, expectedRev: rev },
      {
        change: (trace) =>
          traced(this.#app, this.projectOf(entry), trace, {
            undo: revert,
            redo: (expectedRev) => call("kb.makeLive", { id, expectedRev }),
          }),
      },
    );
  }

  /** `entry` takes the place of `old`. */
  async replace(entry: Entry, old: number): Promise<void> {
    const args = { by: entry.id, olds: [old] };
    const expected = { [entry.id]: entry.rev };
    await act(
      this.#app,
      "kb.replaceWith",
      { ...args, expected },
      {
        change: ([trace]) =>
          trace
            ? traced(this.#app, this.projectOf(entry), trace, {
                undo: revert,
                redo: async (rev) => {
                  const again = await call("kb.replaceWith", { ...args, expected: { ...expected, [old]: rev } });
                  return "ok" in again ? { ok: again.ok[0] ?? trace } : again;
                },
              })
            : null,
        done: () => this.#app.t("kb.replaced_toast", { id: shortId("kb", old) }),
      },
    );
  }

  /** The two are told apart for good. */
  async keepBoth(entry: Entry, other: number, kind: KbPairKind): Promise<void> {
    const pair = { a: entry.id, b: other, kind };
    await act(
      this.#app,
      "kb.setPairState",
      { ...pair, state: "distinct" },
      { change: () => kbPairChange(this.projectOf(entry), pair, "open", "distinct") },
    );
  }

  /** Returns whether it was written: the text of the survivor is then to be tidied. */
  async merge(entry: Entry, survivor: number, other: number): Promise<boolean> {
    const args = { survivor, other };
    const result = await act(this.#app, "kb.merge", args, {
      change: (trace) =>
        traced(this.#app, this.projectOf(entry), trace, {
          undo: (was) => call("kb.unmerge", was),
          redo: (expected) => call("kb.merge", { ...args, expected }),
        }),
      done: () => this.#app.t("kb.merged", { id: shortId("kb", survivor) }),
    });
    return "ok" in result;
  }

  move(entry: Entry, to: Owner): void {
    const { id, owner, kind } = entry;
    void act(
      this.#app,
      "kb.move",
      { id, owner: to },
      {
        change: () => kbMove(this.projectOf(entry), id, owner, to),
        done: () => this.#app.t(`kb.moved.${to.level}.${kind}`, { name: this.#places.title(to) }),
      },
    );
  }

  async remove(entry: Entry): Promise<boolean> {
    const record = { kind: "kb", id: entry.id } as const;
    passRowOn();
    const result = await act(this.#app, "trash.delete", record, {
      change: () => deleted(this.projectOf(entry), record),
      done: () => this.#app.t("kb.deleted"),
    });
    return "ok" in result;
  }

  /** "stale" when Claude Code changed the same part meanwhile: nothing is written then. */
  async save(
    { id, projectId }: KbEntry,
    base: number,
    text: Omit<Draft, "base">,
  ): Promise<"saved" | "stale" | "failed"> {
    const result = await act(
      this.#app,
      "kb.save",
      { id, base, ...text },
      {
        change: ({ rev, before }) => (rev === before ? null : kbTextChange(projectId, id, before, rev)),
        done: ({ merged }) => (merged ? this.#app.t("kb.save_merged") : null),
        failed: (error) => (error.code === "stale_revision" ? null : saveError(this.#app.t, error)),
      },
    );
    if ("ok" in result) return "saved";
    // What they wrote is to be shown.
    if (result.error.code !== "stale_revision") return "failed";
    reload();
    return "stale";
  }

  async restore({ id, projectId, rev: before }: KbEntry, rev: number, when: string): Promise<void> {
    await act(
      this.#app,
      "kb.restoreRevision",
      { id, rev },
      {
        change: (after) => kbTextChange(projectId, id, before, after),
        done: () => this.#app.t("history.restored", { datetime: when }),
      },
    );
  }

  async saveAsFile(id: number): Promise<void> {
    const { t, toast } = this.#app;
    // The entry may just have been deleted.
    const outcome = await window.acta.files.saveAs({ kind: "knowledge", id }).catch(() => undefined);
    if (outcome === null) return;
    if (outcome?.saved) toast(t("kb.saved_file", { name: outcome.name }));
    else toast(t("error.save"), "error");
  }
}

// ---- what the pages of an owner show, for as long as the app runs ----

export interface ListView {
  filters: Filters;
  query: string;
  chosen: number | null;
  /** Groups folded, by their owner (`E-2`). */
  folded: string[];
}
export const NEW_VIEW: ListView = { filters: NO_FILTERS, query: "", chosen: null, folded: [] };

/** By owner (`P-1`). */
export const listViews = store<Record<string, ListView>>({});

export function setView(owner: string, change: Partial<ListView>): void {
  const views = listViews.get();
  listViews.set({ ...views, [owner]: { ...NEW_VIEW, ...views[owner], ...change } });
}

/** The knowledge of a project under some filters, and nothing kept of the last search. */
export function showKnowledge(go: AppContext["go"], projectId: number, filters: Partial<Filters>): void {
  const owner: Owner = { level: "project", id: projectId };
  setView(shortId("project", projectId), { ...NEW_VIEW, filters: { ...NO_FILTERS, ...filters } });
  go({ page: "knowledge", owner });
}

export const reviewMemories = (go: AppContext["go"], projectId: number) =>
  showKnowledge(go, projectId, { kind: "memory", author: "agents" });

/** The project whose memories are being compared. */
export const scanning = store<number | null>(null);

/** Compares the memories of a project, some at a time: the store stays free for other writes between. */
export async function findDuplicates({ t, toast, go }: AppContext, projectId: number): Promise<void> {
  if (scanning.get() !== null) return;
  scanning.set(projectId);
  const pairs = new Set<string>();
  try {
    for (let offset: number | null = 0; offset !== null; ) {
      const page: Result<{ pairs: unknown[]; next: number | null }> = await call("kb.scanDuplicates", {
        projectId,
        offset,
      });
      if ("error" in page) return toast(t("error.save"), "error");
      for (const pair of page.ok.pairs) pairs.add(String(pair));
      offset = page.ok.next;
    }
  } finally {
    scanning.set(null);
  }
  if (pairs.size === 0) return toast(t("kb.scan_none"));
  toast(t("kb.scan_found", { n: pairs.size }), {
    label: t("kb.scan_show"),
    run: () => showKnowledge(go, projectId, { chip: "to_check" }),
  });
}

/** An entry to open in its editor or its history, where it is shown next. */
interface Opening {
  id: number;
  mode: "edit" | "history";
}
export const opening = store<Opening | null>(null);
/** Not shown by then, it is forgotten: it would open by surprise much later. */
const OPENING_MS = 3_000;
export function openNext(id: number, mode: Opening["mode"]): void {
  const next = { id, mode };
  opening.set(next);
  setTimeout(() => {
    if (opening.get() === next) opening.set(null);
  }, OPENING_MS);
}
