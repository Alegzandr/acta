/**
 * Imports, parts, undos, restores, deletes, purges and edits by hand over a
 * small project, in random order (fixed seeds). After every step:
 *
 * - every undone import in the trash can still come back, by doing what its
 *   row says and nothing else (no purge);
 * - a purge does what its preview said;
 * - a value set by hand is never changed by an import, its undo or its restore;
 * - a key, or the derived one it stands for, names one record;
 * - a value that Claude Code wrote is known as its own;
 * - what was deleted for good stays out of the imports it was of.
 */
import { expect, test } from "vitest";
import { refId, type Status } from "../src/core/model.ts";
import { fieldHash, importInTrash, purgedKeys } from "../src/core/store/imports.ts";
import { undoPlan, undoRows } from "../src/core/store/imports-undo.ts";
import { purge, purgePreview } from "../src/core/store/purge.ts";
import { createEpic, updateTopic } from "../src/core/store/records.ts";
import { ref } from "./fill-world.ts";
import { isHeld, Play, seedsOr } from "./imports-play.ts";

const COLUMNS = ["title", "status", "state"] as const;
type Column = (typeof COLUMNS)[number];
const STATUSES = ["planned", "active", "blocked", "done"] as const;
/** A value of a topic: `<topic>.<column>`. */
type Cell = `${number}.${Column}`;
const topicOf = (cell: Cell) => Number.parseInt(cell, 10);

class Topics extends Play {
  /** What the person wrote last. */
  readonly hand = new Map<Cell, string>();
  /** What each import wrote and no undo has found gone. */
  wrote: { importId: number; cell: Cell; value: string }[] = [];
  /** Every value an import ever wrote. */
  readonly ever = new Set<string>();
  /** What an undone import wrote and its undo had to leave. */
  readonly left = new Map<Cell, { by: number; value: string }>();
  /** The keys of topics deleted for good. */
  readonly gone: { importId: number; key: string }[] = [];

  constructor(seed: number) {
    super(seed);
    createEpic(this.w.store, { projectId: this.w.project, title: "Mine" }, "human");
    this.w.topicOf("Mine");
  }

  /** Every topic's values, in the trash or not. */
  cells(): Map<Cell, string> {
    const rows = this.w.store.all<Record<Column, string> & { id: number }>(
      "SELECT id, title, status, state FROM topics",
    );
    return new Map(
      rows.flatMap((row) => COLUMNS.map((column) => [`${row.id}.${column}` as Cell, row[column]] as const)),
    );
  }

  live = (table: "topics" | "epics") => this.ids(`SELECT id FROM ${table} WHERE deleted_at IS NULL`);

  // ---- actions ----

  #topicLine(): string {
    // Few names, so that imports meet.
    const n = this.roll(3);
    const status = STATUSES[this.roll(4)];
    const line = [
      // Keyed by its title.
      `topic "Topic ${n}" · ${status}`,
      `topic "Topic ${n}" · ${status} [k:${n}]`,
      `topic "Name ${this.roll(3)}" · ${status} [k:${n}]`,
    ][this.roll(3)] as string;
    return this.roll(3) === 0 ? `${line}\n  state: State ${this.next()}` : line;
  }

  /** Gives a topic without a key of its source one, if there is any. */
  #adoption(): string | null {
    const free = this.pick(
      this.ids(
        `SELECT id FROM topics WHERE deleted_at IS NULL
           AND id NOT IN (SELECT record_id FROM import_keys WHERE kind = 'topic' AND NOT derived)`,
      ),
    );
    return free === undefined ? null : `topic = T-${free} [k:${this.roll(3)}]`;
  }

  #outline(isPart: boolean): string {
    const adoption = isPart && this.roll(3) === 0 ? this.#adoption() : null;
    if (adoption) return adoption;
    const lines: string[] = [];
    for (let left = this.roll(3); left >= 0; left--) {
      const n = this.roll(2);
      const kind = this.roll(6);
      if (kind === 4) {
        lines.push(this.#adoption() ?? "");
        continue;
      }
      if (kind === 5) {
        lines.push(this.#topicLine());
        continue;
      }
      lines.push(
        [`epic "Epic ${n}" [e:${n}]`, `epic "Epic ${n}"`, `epic = [e:${n}]`, `epic = E-${1 + this.roll(3)} [e:${n}]`][
          kind
        ] as string,
      );
      if (this.roll(4) > 0) lines.push(`  ${this.#topicLine().replaceAll("\n", "\n  ")}`);
    }
    return lines.filter(Boolean).join("\n");
  }

  async write(batch?: number): Promise<void> {
    const before = this.cells();
    const written = await this.written(() => this.#outline(batch !== undefined), batch);
    if (!written) return;
    const { id, outline } = written;
    this.did(batch === undefined ? "import" : "part", `I-${id}:\n${outline}`);
    for (const [cell, value] of this.cells()) {
      if (before.get(cell) === value) continue;
      this.check(!this.hand.has(cell), () => `${cell} was set by hand, and is ${value}`);
      this.left.delete(cell);
      this.ever.add(`${cell}=${value}`);
      this.wrote = this.wrote.filter((w) => w.importId !== id || w.cell !== cell);
      this.wrote.push({ importId: id, cell, value });
    }
  }

  undo(): void {
    const id = this.imports().find(({ undoneAt }) => undoneAt === null)?.id;
    if (id === undefined) return;
    const live = this.live("topics");
    const own = this.ids(
      `SELECT record_id AS id FROM import_items WHERE import_id = ${id} AND kind = 'topic' AND action = 'created'`,
    );
    for (const one of this.wrote.filter((w) => w.importId === id && !own.includes(topicOf(w.cell)))) {
      if (live.includes(topicOf(one.cell))) this.wrote.splice(this.wrote.indexOf(one), 1);
      else this.left.set(one.cell, { by: id, value: one.value });
    }
    // As the person does, without the snapshot.
    const { store } = this.w;
    this.check(undoRows(store, id, undoPlan(store, id).preview, "human"), () => `I-${id} moved`);
    this.did("undo", `I-${id}`);
  }

  async restoreRow(): Promise<void> {
    const row = this.pick(this.w.rows());
    if (!row) return;
    const { restored, refused } = await this.w.restore(row.record);
    this.log.push(`tried ${refId(row.record)}: ${refused[0]?.why ?? "back"}`);
    this.check(
      isHeld(row) === (restored.length === 0),
      () => `${refId(row.record)} shows ${JSON.stringify(row.above)}`,
    );
    if (restored.length === 0) return;
    this.did("restore", refId(row.record));
    if (row.record.kind !== "import") return;
    const now = this.cells();
    for (const [cell, { by, value }] of this.left) {
      if (by === row.record.id && now.get(cell) === value) this.left.delete(cell);
    }
  }

  delete(): void {
    const kind = this.roll(4) === 0 ? "epic" : "topic";
    const ids =
      kind === "topic" && this.roll(2) === 0
        ? // One of the import that is undone next.
          this.ids(
            `SELECT t.id FROM topics t JOIN import_items i ON i.kind = 'topic' AND i.record_id = t.id
             WHERE t.deleted_at IS NULL AND i.import_id = (SELECT max(id) FROM imports WHERE undone_at IS NULL)`,
          )
        : this.live(`${kind}s`);
    const id = this.pick(ids);
    if (id === undefined) return;
    this.w.trash({ kind, id });
    this.did("delete", refId({ kind, id }));
  }

  purge(): void {
    // An import purged leaves little to look at.
    const all = this.roll(4) === 0;
    const row = this.pick(this.rows().filter(({ kind }) => all || kind !== "import"));
    if (!row) return;
    const named = this.w.store.all<{ id: number; importId: number; key: string }>(
      "SELECT record_id AS id, import_id AS importId, key FROM import_items WHERE kind = 'topic' AND key IS NOT NULL",
    );
    const goes = purgePreview(this.w.store, [row]);
    const done = purge(this.w.store, [row]);
    this.check(
      (goes.chosen.length === 0) === done.skipped.length > 0,
      () => `the preview of ${refId(row)} said ${JSON.stringify(goes)}, the purge ${JSON.stringify(done)}`,
    );
    if (Object.keys(done.counts).length === 0) return;
    this.did("purge", refId(row));
    const stay = this.ids("SELECT id FROM topics");
    const isGone = (cell: Cell) => !stay.includes(topicOf(cell));
    for (const map of [this.hand, this.left]) for (const cell of map.keys()) if (isGone(cell)) map.delete(cell);
    this.wrote = this.wrote.filter(({ cell }) => !isGone(cell));
    this.gone.push(...named.filter(({ id }) => !stay.includes(id)));
  }

  /** A new value, or one an import had written that an undo took back. */
  edit(): void {
    const id = this.pick(this.live("topics"));
    if (id === undefined) return;
    const column = COLUMNS[this.roll(3)] as Column;
    const cell: Cell = `${id}.${column}`;
    const fresh = this.next();
    const known = [...this.ever].flatMap((one) => (one.startsWith(`${cell}=`) ? [one.slice(cell.length + 1)] : []));
    const now = this.cells().get(cell);
    const values = [...(column === "status" ? STATUSES : [`By hand ${fresh}`]), ...known].filter(
      // The same as an import wrote and still holds cannot be told from it.
      (value) => value !== now && !this.wrote.some((w) => w.cell === cell && w.value === value),
    );
    const value = this.pick(values);
    if (value === undefined) return;
    updateTopic(this.w.store, id, column === "status" ? { status: value as Status } : { [column]: value }, "human");
    this.left.delete(cell);
    this.did("edit", `${cell}: ${value}`);
    this.hand.set(cell, value);
  }

  move(): void {
    const [id, epicId] = [this.pick(this.live("topics")), this.pick(this.live("epics"))];
    if (id === undefined || epicId === undefined) return;
    updateTopic(this.w.store, id, { epicId }, "human");
    this.did("move", `T-${id} to E-${epicId}`);
  }

  async step(): Promise<void> {
    // Undos and restores come in runs, as with a wrong first fill.
    const again = this.roll(2) === 0;
    const action = again && this.last === "undo" ? 7 : again && this.last === "restore" ? 13 : this.roll(24);
    if (action < 4) await this.write();
    else if (action < 7) {
      // Any of them, for the refusals too, but mostly one still there.
      const all = this.roll(4) === 0;
      const into = this.pick(this.imports().filter(({ undoneAt }) => all || undoneAt === null));
      if (into) await this.write(into.id);
    } else if (action < 13) this.undo();
    else if (action < 17) await this.restoreRow();
    else if (action < 19) this.delete();
    else if (action < 21) this.purge();
    else if (action < 23) this.edit();
    else this.move();
  }

  // ---- what must hold ----

  holds(): void {
    const { w } = this;
    w.whole();
    const cells = this.cells();
    for (const [cell, value] of this.hand) {
      this.check(cells.get(cell) === value, () => `${cell} was ${value}, set by hand, and is ${cells.get(cell)}`);
    }

    const names = new Map<string, string>();
    for (const { key, base, kind, id, fields } of w.keys()) {
      for (const name of [key, base]) {
        if (name === null) continue;
        const of = names.get(name) ?? `${kind} ${id}`;
        this.check(of === `${kind} ${id}`, () => `${name} is ${of} and ${kind} ${id}`);
        names.set(name, of);
      }
      if (kind !== "topic") continue;
      for (const column of COLUMNS) {
        const cell: Cell = `${id}.${column}`;
        const value = cells.get(cell) as string;
        const isKnown = fields[column] === undefined || fields[column] === fieldHash(value);
        this.check(
          isKnown || this.hand.has(cell) || this.left.has(cell),
          () => `${cell} is ${value}, not known as Claude Code's`,
        );
      }
    }

    const marks = purgedKeys(w.store, w.project);
    const all = this.imports();
    for (const { importId, key } of this.gone) {
      const isLive = all.some(({ id, undoneAt }) => id === importId && undoneAt === null);
      this.check(
        !isLive || marks.has(fieldHash(key)) || names.has(key),
        () => `${key} of I-${importId} was deleted for good, and is not marked`,
      );
    }
    for (const { id } of all) if (importInTrash(w.store, id) === "waiting") this.comesBack(ref("import", id));
  }
}

test("any order keeps every import restorable, and the person's values", { timeout: 600_000 }, async () => {
  const done: Record<string, number> = {};
  for (const seed of seedsOr([1, 2, 5, 7, 13, 22, 28, 31])) {
    const play = new Topics(seed);
    for (let step = 0; step < 40; step++) {
      await play.step();
      play.holds();
    }
    play.w.store.close();
    for (const [action, times] of Object.entries(play.done)) done[action] = (done[action] ?? 0) + times;
  }
  // Every action took place.
  for (const action of ["import", "part", "undo", "restore", "delete", "purge", "edit", "move"]) {
    expect(done[action], JSON.stringify(done)).toBeGreaterThan(2);
  }
});
