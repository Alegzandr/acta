/** Several rows of a list chosen at once, by key, as file managers do it. */
export interface Selection {
  chosen: readonly string[];
  /** Where Shift extends from: the last row clicked. */
  anchor: string | null;
  /** The row of the keyboard. */
  cursor: string | null;
}

export const NOTHING: Selection = { chosen: [], anchor: null, cursor: null };

export const click = (key: string): Selection => ({ chosen: [key], anchor: key, cursor: key });

export const toggle = ({ chosen }: Selection, key: string): Selection => ({
  chosen: chosen.includes(key) ? chosen.filter((one) => one !== key) : [...chosen, key],
  anchor: key,
  cursor: key,
});

export function extendTo(selection: Selection, rows: readonly string[], key: string): Selection {
  const to = rows.indexOf(key);
  if (to < 0) return selection;
  const anchor = selection.anchor !== null && rows.includes(selection.anchor) ? selection.anchor : key;
  const from = rows.indexOf(anchor);
  return { chosen: rows.slice(Math.min(from, to), Math.max(from, to) + 1), anchor, cursor: key };
}

/** One row up or down; with Shift, what is chosen follows. */
export function step(selection: Selection, rows: readonly string[], by: -1 | 1, extend: boolean): Selection {
  const at = selection.cursor === null ? -1 : rows.indexOf(selection.cursor);
  const next = at < 0 ? (by > 0 ? 0 : rows.length - 1) : Math.min(rows.length - 1, Math.max(0, at + by));
  const key = rows[next];
  if (key === undefined) return selection;
  if (!extend) return { ...selection, cursor: key };
  return extendTo({ ...selection, anchor: selection.anchor ?? rows[at] ?? key }, rows, key);
}

/** What a reload no longer lists is forgotten. */
export function retain(selection: Selection, rows: readonly string[]): Selection {
  const kept = (key: string | null) => (key !== null && rows.includes(key) ? key : null);
  return {
    chosen: selection.chosen.filter((key) => rows.includes(key)),
    anchor: kept(selection.anchor),
    cursor: kept(selection.cursor),
  };
}
