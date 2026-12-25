/** A diff as the rows of one list. */
import type { Diff, DiffLine } from "../../core/git/repo.ts";

export const LINE = 20;
const HUNK = 28;
/** Between a line and the hunk after it. */
export const GAP = 8;

/** Columns as `.a-code` draws them: a tab is four. */
export const columnsOf = (text: string) => text.length + 3 * (text.split("\t").length - 1);

export type DiffRow = { hunk: string; gap: boolean } | { line: DiffLine };

/** The first row of each run of added and removed lines. */
export const changesIn = (rows: readonly DiffRow[]): number[] => {
  const isChange = (row: DiffRow | undefined) => row !== undefined && "line" in row && row.line.kind !== "context";
  return rows.flatMap((row, i) => (isChange(row) && !isChange(rows[i - 1]) ? [i] : []));
};

export const textOf = (row: DiffRow): string => ("line" in row ? row.line.text : row.hunk);

/** Hunks and their lines one after the other, and where each starts. */
export function diffRows({ hunks }: Pick<Diff, "hunks">) {
  const rows: DiffRow[] = [];
  const starts = [0];
  let digits = 1;
  let widest = 0;
  const add = (row: DiffRow, height: number) => {
    rows.push(row);
    starts.push((starts.at(-1) ?? 0) + height);
  };
  for (const { header, lines } of hunks) {
    const gap = rows.length > 0;
    add({ hunk: header, gap }, HUNK + (gap ? GAP : 0));
    for (const line of lines) {
      add({ line }, LINE);
      digits = Math.max(digits, String(Math.max(line.before ?? 0, line.after ?? 0)).length);
      widest = Math.max(widest, columnsOf(line.text));
    }
  }
  return { rows, starts, digits, widest };
}
