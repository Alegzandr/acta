/** What `fill` answers: the dry run and the acknowledgement, under their budgets (ADR 0020, 2 and 6). */
import { IMPORT_KINDS, type ImportKind, importId, recordOfImport, refId, shortId } from "../../model.ts";
import type { Imported } from "../../store/imports-write.ts";
import { length } from "../../text.ts";
import { BUDGET, clip, defuse, finish, oneLine, plural } from "../render.ts";
import { MAX_RECORDS, type Problem } from "./parse.ts";
import { lineList, type Note, type Planned } from "./plan.ts";

/** Problems a dry run lists. */
const MAX_PROBLEMS = 8;
/** Longest folder a dry run names. */
const MAX_ROOT = 120;

const MANY: Partial<Record<ImportKind, string>> = { memory: "memories", entry: "entries" };
const counted = (kind: ImportKind, n: number) => plural(n, kind, MANY[kind]);

/**
 * Adds the problems that fit in `budget`, `reserve` characters held back, then
 * how many more there are. Returns how many it listed.
 */
function list(out: string[], notes: readonly Problem[], budget: number, reserve: number): number {
  const more = "+1000 more".length + 1;
  let used = out.reduce((n, line) => n + length(line) + 1, 0);
  for (const [i, { line, text }] of notes.entries()) {
    const said = line === 0 ? text : `line ${line}: ${text}`;
    used += length(said) + 1;
    if (i >= MAX_PROBLEMS || used + reserve + more > budget) {
      out.push(`+${notes.length - i} more`);
      return i;
    }
    out.push(said);
  }
  return notes.length;
}

/** An outline that does not parse. */
export function problemsText(problems: readonly Problem[]): string {
  const out = ["the outline has problems; nothing was checked further:"];
  list(out, problems, BUDGET.fillDryRun, 0);
  return finish(out.join("\n"), BUDGET.fillDryRun);
}

/** What a dry run says beside its plan. */
export interface DryRun {
  planned: Planned;
  /** What a mark `secrets checked` lets through. */
  waived: readonly Note[];
  /** The main checkout, when files are read from it and not from this worktree. */
  readFrom: string | null;
  /** The code to offer, when it can be written. */
  code: string | null;
  /** The outline lines whose file was marked checked with another text. */
  unseen: readonly number[];
  /** A first line, for a write that went stale. */
  head: string | null;
}

/** `3 contacts (1 existing: C-1)`. */
function countText({ plan, existingContacts }: Planned, kind: ImportKind, n: number): string {
  const text = counted(kind, n);
  if (kind === "project" && plan.link) {
    return `${text} (new, links this folder${plan.link.keepMemory ? ", auto memory stays on" : ""})`;
  }
  if (kind !== "contact" || existingContacts.length === 0) return text;
  const ids = existingContacts.slice(0, 3).map((id) => shortId("contact", id));
  if (existingContacts.length > 3) ids.push("...");
  return `${text} (${existingContacts.length} existing: ${ids.join(", ")})`;
}

/** The end of a folder names it best. */
function rootText(root: string): string {
  const chars = [...defuse(oneLine(root))];
  return chars.length <= MAX_ROOT ? chars.join("") : `...${chars.slice(3 - MAX_ROOT).join("")}`;
}

/** The answer, and the code it gives: none when a line marked checked has no room in it. */
export function dryRunText({ planned, waived, readFrom, code, unseen, head }: DryRun): {
  text: string;
  code: string | null;
} {
  const { plan, counts, rerunOf, unchanged, updated, kept, otherKeys, purged, notes } = planned;
  const out = head === null ? [] : [head];
  // In the order an outline reads; notes after questions, as in the app.
  const kinds = IMPORT_KINDS.flatMap((kind) => {
    const n = counts[kind];
    return n ? [countText(planned, kind, n)] : [];
  });
  const name = plan.batch === null ? "dry run" : `dry run for ${importId(plan.batch)}`;
  out.push([name, ...kinds].join(" · "));
  if (rerunOf !== null || unchanged > 0) {
    const of = rerunOf === null ? "" : `re-run of ${importId(rerunOf)}: `;
    const left = kept > 0 ? `, ${plural(kept, "field")} kept (edited in Acta since)` : "";
    out.push(`${of}${unchanged} unchanged, ${updated} updated${left}`);
  }
  if (otherKeys > 0) out.push(`${plural(otherKeys, "earlier key")} not in this outline: untouched`);
  if (purged > 0) out.push(`${purged} deleted for good in Acta: left out`);
  if (readFrom !== null) {
    out.push(`files are read from the main checkout ${rootText(readFrom)}, not from this worktree`);
  }

  const blocks = notes.filter((note) => note.blocking);
  const last = code === null ? withoutCode(planned, blocks, unseen) : `code ${code}`;
  // A mark whose lines have no room here is not told, so gives no code.
  const hidden = (line: number) =>
    `no code: the lines marked checked for line ${line} do not all fit here; write fewer of these files in one part, or leave it out`;
  const reserve = Math.max(length(last), waived.length > 0 ? hidden(MAX_RECORDS * 100).length : 0) + 1;
  // What the user must see first. A changed file before anything else, then
  // what blocks, then what an acknowledgement lets through.
  const isUnseen = ({ line }: Note) => unseen.includes(line);
  const must = [...waived.filter(isUnseen), ...blocks, ...waived.filter((note) => !isUnseen(note))];
  const others = notes.filter((note) => !note.blocking);
  const shown = list(out, [...must, ...others], BUDGET.fillDryRun, reserve);
  const untold = code === null ? undefined : must[shown];
  out.push(untold ? hidden(untold.line) : last);
  return { text: finish(out.join("\n"), BUDGET.fillDryRun), code: untold ? null : code };
}

/** Why there is no code, and what to do. */
function withoutCode({ purged }: Planned, blocks: readonly Note[], unseen: readonly number[]): string {
  if (unseen.length > 0) {
    return `no code: the file of ${clip(lineList(unseen), 60)} is not the one marked checked; tell the user what it says now, then dry-run again`;
  }
  const lines = [...new Set(blocks.map(({ line }) => line))];
  if (lines.length > 0) {
    const more = lines.length > 8 ? ` and ${lines.length - 8} more` : "";
    const s = lines.length === 1 ? "" : "s";
    return `no code: settle line${s} ${lines.slice(0, 8).join(", ")}${more}, then dry-run again`;
  }
  return purged > 0 ? "nothing to write" : "nothing to write: Acta already has all of it";
}

/** `T-40..T-80, T-90`; null when it takes more than `most` runs. `refs` are sorted by id. */
function ranges(refs: readonly { id: number; name: string }[], most: number): string | null {
  const runs: { first: string; last: string; end: number }[] = [];
  for (const { id, name } of refs) {
    const run = runs.at(-1);
    if (run && run.end + 1 === id) Object.assign(run, { last: name, end: id });
    else runs.push({ first: name, last: name, end: id });
  }
  if (runs.length > most) return null;
  return runs.map(({ first, last }) => (first === last ? first : `${first}..${last}`)).join(", ");
}

const GROUPS: ImportKind[][] = [["epic"], ["topic"], ["question"], ["note"], ["contact"], ["memory", "document"]];

/** `ok I-3 part 1 · E-1 · T-1..T-4 · undo in Acta: Imports, I-3`. `memory`: what became of auto memory, or empty. */
export function ackText(done: Imported, memory: string): string {
  const { importId: id, part, projectId, folderId, created, updated, adopted, kept } = done;
  const name = importId(id);
  const total = (ids: Imported["created"]) => Object.values(ids).reduce((n, list) => n + list.length, 0);
  const refs = (kinds: ImportKind[], ids: Imported["created"]) =>
    kinds
      .flatMap((kind) => (ids[kind] ?? []).map((id) => ({ id, name: refId(recordOfImport(kind, id)) })))
      .sort((a, b) => a.id - b.id);
  const entries = created.entry?.length ?? 0;
  let text = "";
  // With ids, then with counts alone if that is too long.
  for (const most of [4, 1, 0]) {
    const groups = GROUPS.flatMap((kinds) => {
      const news = refs(kinds, created);
      const olds = most > 0 ? refs(kinds, adopted) : [];
      const count = () =>
        kinds.length > 1 ? `${news.length} knowledge entries` : counted(kinds[0] as ImportKind, news.length);
      const parts = [
        ...(news.length > 0 ? [ranges(news, most) ?? count()] : []),
        ...(olds.length > 0 ? [`${ranges(olds, most) ?? olds.length} existing`] : []),
      ];
      return parts.length > 0 ? [parts.join(", ")] : [];
    });
    text = [
      `ok ${name} part ${part}`,
      ...(folderId === null ? [] : [`${shortId("project", projectId)} linked`]),
      ...groups,
      ...(entries > 0 ? [counted("entry", entries)] : []),
      ...(most === 0 && total(adopted) > 0 ? [`${total(adopted)} existing`] : []),
      ...(total(updated) > 0 ? [`${total(updated)} updated`] : []),
      ...(kept > 0 ? [`${kept} kept as edited in Acta`] : []),
      ...(memory ? [memory] : []),
      `undo in Acta: Imports, ${name}`,
    ].join(" · ");
    if (length(text) <= BUDGET.fillAck) break;
  }
  return finish(text, BUDGET.fillAck);
}
