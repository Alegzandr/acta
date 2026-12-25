/** What the tests that play imports in random order share: fixed seeds, a log to read when one fails, and the way back from the trash. */
import { refId, type TrashItem, type TrashRef } from "../src/core/model.ts";
import { importRecord, imports } from "../src/core/store/imports.ts";
import { importAbove, reboundTo } from "../src/core/store/imports-restore.ts";
import { undoPlan, undoRows } from "../src/core/store/imports-undo.ts";
import type { Store } from "../src/core/store/store.ts";
import { restoreMany } from "../src/core/store/trash.ts";
import { isTrashed, trashedAbove } from "../src/core/store/trash-rows.ts";
import { held, ownWorld, type World } from "./fill-world.ts";

export class Play {
  readonly w: World = ownWorld();
  readonly log: string[];
  /** How often each action did something. */
  readonly done: Record<string, number> = {};
  #seed: number;
  #serial = 0;

  constructor(seed: number) {
    this.#seed = Math.imul(seed + 1, 0x9e37_79b1) | 1;
    this.log = [`seed ${seed}`];
  }

  /** Below `n` (xorshift). */
  roll(n: number): number {
    this.#seed ^= this.#seed << 13;
    this.#seed ^= this.#seed >>> 17;
    this.#seed ^= this.#seed << 5;
    return (this.#seed >>> 8) % n;
  }

  /** A number of its own. */
  next = () => ++this.#serial;

  pick = <T>(of: readonly T[]): T | undefined => (of.length === 0 ? undefined : of[this.roll(of.length)]);

  did(action: string, what: string): void {
    this.done[action] = (this.done[action] ?? 0) + 1;
    this.log.push(`${action} ${what}`);
  }

  /** The first word of the last line of the log. */
  get last(): string | undefined {
    return this.log.at(-1)?.split(/[ :]/)[0];
  }

  check(ok: boolean, what: () => string): void {
    if (!ok) throw new Error(`${this.log.join("\n")}\n${what()}`);
  }

  ids = (sql: string) => this.w.store.all<{ id: number }>(sql).map(({ id }) => id);

  imports = () => imports(this.w.store, this.w.project);

  rows = () => this.w.rows().map(({ record }) => record);

  /** Dry runs until Acta takes an outline, then its write. The import it went to, or null. */
  async written(outline: () => string, batch?: number): Promise<{ id: number; outline: string } | null> {
    for (let tries = 0; tries < 8; tries++) {
      const text = outline();
      const { code } = await this.w.call({ outline: text, ...(batch !== undefined && { batch: `I-${batch}` }) });
      if (code === null) continue;
      const done = await this.w.call({ confirm: code });
      this.check(!done.isRefused, () => `${text}\n${done.text}`);
      return { id: batch ?? (this.imports()[0]?.id as number), outline: text };
    }
    return null;
  }

  /** Every undone import in the trash, or the given row, comes back by doing what the rows say and nothing else. */
  comesBack(row: TrashRef): void {
    const path: string[] = [];
    const only = new Error("only tried");
    try {
      this.w.store.write(() => {
        comeBack(this.w.store, row, path);
        throw only;
      });
    } catch (error) {
      if (error !== only) path.push(String(error));
    }
    this.check(path.at(-1) === "back", () => `${refId(row)} cannot come back:\n${path.join("\n")}`);
  }
}

/** What a row waits for, without listing the whole trash. */
function waitsFor(store: Store, row: TrashRef) {
  const above = row.kind === "import" ? importAbove(store, row.id) : trashedAbove(store, row);
  const rebound = row.kind === "import" ? reboundTo(store, row.id) : null;
  return { first: above.at(-1), rebound };
}

function comeBack(store: Store, row: TrashRef, path: string[]): void {
  while (path.length < 60) {
    if (!isTrashed(store, row)) {
      // Restored, maybe with another.
      path.push("back");
      return;
    }
    const { first, rebound } = waitsFor(store, row);
    path.push(`${refId(row)}: ${first ? refId(first) : (rebound ?? "free")}`);
    if (first) comeBack(store, first, path);
    else if (rebound !== null) {
      const { projectId } = importRecord(store, rebound);
      for (const { id, undoneAt } of imports(store, projectId)) {
        if (undoneAt !== null || id < rebound) continue;
        if (!undoRows(store, id, undoPlan(store, id).preview, "human")) throw new Error(`I-${id} moved`);
        path.push(`undo I-${id}`);
      }
    } else {
      const { restored } = restoreMany(store, [row], "human");
      if (restored.length !== 1) throw new Error("its row offered to restore it");
    }
  }
  path.push("in circles");
}

export const isHeld = (row: TrashItem) => held(row) !== null;

/** `ACTA_ORDER_SEEDS=100,900` runs those instead, for a longer search. */
export function seedsOr(seeds: readonly number[]): readonly number[] {
  const range = process.env.ACTA_ORDER_SEEDS?.split(",").map(Number);
  if (!range) return seeds;
  const [from = 0, to = 0] = range;
  return Array.from({ length: to - from }, (_, i) => from + i);
}
