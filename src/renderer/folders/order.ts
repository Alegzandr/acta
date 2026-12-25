/** Where a dragged folder lands among the page's own, whose rows are of any height. */

export interface Laid {
  id: number;
  top: number;
  bottom: number;
}
export interface FolderDrop {
  /** Among the others, counted without the one that moves. */
  index: number;
  /** The row that shows the line, and on which side of it. */
  beside: number;
  side: "before" | "after";
}

/** `y` in the same measure as `rows`, the page's own from top to bottom. Null outside them, and where it already is. */
export function folderDrop(rows: Laid[], id: number, y: number): FolderDrop | null {
  const [first, last] = [rows[0], rows.at(-1)];
  if (!first || !last || y < first.top || y > last.bottom) return null;
  const from = rows.findIndex((row) => row.id === id);
  // The gap the pointer is the closest to: `gap` rows are above it.
  const gap = rows.filter(({ top, bottom }) => y > (top + bottom) / 2).length;
  if (from === -1 || gap === from || gap === from + 1) return null;
  const next = rows[gap];
  return {
    index: gap > from ? gap - 1 : gap,
    ...(next ? { beside: next.id, side: "before" } : { beside: last.id, side: "after" }),
  };
}
