/** The keys of lists: a list with its reader beside it, and the rows of a page. */
import { useEffect, useRef } from "react";
import { type Pane, useHasReader, usePane } from "./pane.ts";

/** J, K and the arrows move the choice and Enter opens it, from the list, its search or nowhere in particular. */
export function keyMove(e: KeyboardEvent, pane: Pick<Pane, "find" | "isFront">): 1 | -1 | "open" | null {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing) return null;
  const from = e.target instanceof Element ? e.target : null;
  // Two lists can be side by side.
  if (from === document.body ? !pane.isFront() : !from || !pane.find(".a-page")?.contains(from)) return null;
  const searching = from?.closest(".a-list-tools") != null;
  if (from !== document.body && !searching && !from?.closest(".a-item, .a-list-scroll")) return null;
  // What is typed in there is not a search.
  if (from?.closest("[data-keys=own]")) return null;
  if (document.querySelector("dialog[open], .a-menu")) return null;
  if (e.key === "ArrowDown" || (e.key === "j" && !searching)) return 1;
  if (e.key === "ArrowUp" || (e.key === "k" && !searching)) return -1;
  if (e.key !== "Enter") return null;
  // A button in the list does its own.
  return from?.closest("button, a, [role=button]")?.matches(":not(.a-item)") ? null : "open";
}

/** A group of a list that folds, by the key of its header (`data-group-head`), and its rows. */
export interface ListedGroup {
  key: string;
  open: boolean;
  ids: number[];
}
type Stop = { head: string } | { id: number };

/** Where the arrows stop, top to bottom: each header, then its rows while it is open. */
export const stopsOf = (groups: readonly ListedGroup[]): Stop[] =>
  groups.flatMap(({ key, open, ids }) => [{ head: key }, ...(open ? ids.map((id) => ({ id })) : [])]);

interface Move {
  groups: readonly ListedGroup[];
  /** The header with the focus, else the row chosen. */
  from: { head: string } | { id: number };
  by: 1 | -1;
  /** J, K and the arrows of the search go from row to row. */
  rowsOnly: boolean;
}

/** The stop after `from`. A row of a folded group is where its header is. */
export function nextStop({ groups, from, by, rowsOnly }: Move): Stop | undefined {
  const stops = stopsOf(groups);
  const place = (one: Stop) =>
    stops.findIndex((stop) =>
      "head" in one ? "head" in stop && stop.head === one.head : "id" in stop && stop.id === one.id,
    );
  let at = place(from);
  if (at < 0 && "id" in from) {
    const holder = groups.find(({ ids }) => ids.includes(from.id));
    if (holder) at = place({ head: holder.key });
  }
  const ahead = by > 0 ? stops.slice(at + 1) : stops.slice(0, Math.max(at, 0)).reverse();
  return ahead.find((stop) => !rowsOnly || "id" in stop);
}

interface Choosing {
  /** The rows, top to bottom. */
  ids: number[];
  /** The same by group, when its groups fold. */
  groups?: ListedGroup[];
  chosenId: number | null;
  onChoose(id: number): void;
  /** Enter on the row. */
  onOpen(id: number): void;
  /** The reader has taken the place of the list. */
  reading?: boolean;
  /** Draws the rest of a list cut short: the next header is further down. */
  onMore?(): void;
}

/**
 * The items of a list, with those being corrected as and where they were last
 * there: an agent that files or answers one meanwhile does not take its editor away.
 */
export function useHeld<T extends { id: number }>(
  items: T[],
  /** Those whose editor is open. */
  isEdited: (id: number) => boolean,
  /** Whether it is still what the editor opened on. */
  same: (now: T, before: T) => boolean = () => true,
): T[] {
  const last = useRef(new Map<number, { item: T; at: number }>());
  for (const id of last.current.keys()) if (!isEdited(id)) last.current.delete(id);
  const gone = new Map(last.current);
  for (const [at, item] of items.entries()) {
    const before = last.current.get(item.id);
    if (!isEdited(item.id) || (before && !same(item, before.item))) continue;
    last.current.set(item.id, { item, at });
    gone.delete(item.id);
  }
  if (gone.size === 0) return items;
  const shown = items.filter(({ id }) => !gone.has(id));
  for (const { item, at } of [...gone.values()].sort((a, b) => a.at - b.at)) shown.splice(at, 0, item);
  return shown;
}

/**
 * The row chosen in a list with a reader: moved by the keys, and replaced by
 * its neighbour when it goes. One whose group is folded stays chosen while the
 * reader shows it: hidden there too, no key may act on it.
 */
export function useChoice({ ids, groups, chosenId, onChoose, onOpen, reading, onMore }: Choosing): number | null {
  const pane = usePane();
  const hasReader = useHasReader();
  const place = useRef(0);
  const found = chosenId === null ? -1 : ids.indexOf(chosenId);
  let at = found;
  if (at < 0) {
    const near = Math.max(0, Math.min(place.current, ids.length - 1));
    const shut = new Set(groups?.flatMap((group) => (group.open ? [] : group.ids)));
    at = ids.findIndex((id, i) => i >= near && !shut.has(id));
    if (at < 0) at = ids.findLastIndex((id, i) => i < near && !shut.has(id));
  }
  const id = ids[at];
  const folded = id !== undefined && groups?.some((group) => !group.open && group.ids.includes(id));
  const shown = folded && !hasReader && !reading ? undefined : id;
  useEffect(() => {
    place.current = Math.max(0, at);
  }, [at]);
  // Each render's keys see that render's list.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const move = keyMove(e, pane);
      if (move === null) return;
      if (move === "open") {
        if (shown === undefined) return;
        e.preventDefault();
        return onOpen(shown);
      }
      const typing = e.target instanceof HTMLInputElement;
      let next = ids[at + move];
      if (groups) {
        const head = document.activeElement?.closest<HTMLElement>("[data-group-head]")?.dataset.groupHead;
        // With nothing chosen, all is folded: the walk starts above the first header.
        const from = head !== undefined ? { head } : { id: id ?? -1 };
        const rowsOnly = typing || !e.key.startsWith("Arrow");
        const stop = nextStop({ groups, from, by: move, rowsOnly });
        if (stop && "head" in stop) {
          e.preventDefault();
          const reach = () => {
            const header = pane.find(`.a-list-scroll [data-group-head="${stop.head}"]`);
            header?.focus({ preventScroll: true });
            header?.scrollIntoView({ block: "nearest" });
            return header !== null;
          };
          if (!reach() && onMore) {
            onMore();
            requestAnimationFrame(reach);
          }
          return;
        }
        next = stop?.id;
      }
      if (id !== undefined || next !== undefined) e.preventDefault();
      if (next === undefined) return;
      onChoose(next);
      requestAnimationFrame(() => {
        const row = pane.find(".a-list-scroll .a-item[aria-current]");
        row?.scrollIntoView({ block: "nearest" });
        if (!typing) row?.focus({ preventScroll: true });
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return shown ?? null;
}

/**
 * The row that holds an element, the one with the focus by default, when
 * `within` holds it: from elsewhere on the page, the keys are the page's.
 */
export const focusedRow =
  (prefix: string, within: () => HTMLElement | null) =>
  (from: Element | null = document.activeElement): HTMLElement | null => {
    const row = from?.closest<HTMLElement>(`[data-focus^="${prefix}:"]`) ?? null;
    return row && within()?.contains(row) ? row : null;
  };

const ROW = "[data-focus]";
/** Where a row has its neighbours: its section, or the whole of a page whose sections are one list. */
const around = (row: Element) => row.closest("[data-one-list]") ?? row.closest(".a-region, .a-page");
const nothingFocused = () => document.activeElement === document.body || document.activeElement === null;

/** Before the row with the focus goes: its neighbour takes the focus once it is gone. */
export function passRowOn(): void {
  const focused = document.activeElement;
  // A list with a reader beside it: the reader's own rows are no neighbours.
  const list = focused?.closest(".a-list-scroll");
  const rowsAre = list ? ".a-item" : ROW;
  const row = focused?.closest<HTMLElement>(rowsAre);
  if (!row) return;
  const rows = [...((list ?? around(row))?.querySelectorAll<HTMLElement>(rowsAre) ?? [])];
  const at = rows.indexOf(row);
  const near = [...rows.slice(at + 1), ...rows.slice(0, at).reverse()];
  const look = (tries: number) => {
    if (row.isConnected) {
      if (tries > 0) setTimeout(() => look(tries - 1), 50);
    } else if (nothingFocused()) near.find((one) => one.isConnected)?.focus();
  };
  look(20);
}

/** On a page just opened, once its rows are read. */
export function focusWhenThere(selector: string, tries = 20): void {
  setTimeout(() => {
    const row = document.querySelector<HTMLElement>(selector);
    if (row) {
      row.focus();
      row.scrollIntoView({ block: "center" });
    } else if (tries > 0) focusWhenThere(selector, tries - 1);
  }, 50);
}

/** Before an editor closes: the row it was in, or the pencil that opened it, takes the focus. */
export function returnFocus(
  from: Element | null | undefined,
  /** What to focus instead, first of these in the reader that is there. */
  inReader?: string[],
): void {
  if (!from?.contains(document.activeElement)) return;
  const reader = from.closest(".a-reader");
  const above: Element[] = [];
  for (let at = from.parentElement; at && !at.matches(".a-page"); at = at.parentElement) above.push(at);
  setTimeout(() => {
    if (!nothingFocused()) return;
    if (inReader) {
      const found = inReader.map((selector) => reader?.querySelector<HTMLElement>(selector)).find(Boolean);
      return found?.focus();
    }
    for (const at of above) {
      if (!at.isConnected) continue;
      const to = at.matches(ROW) ? at : at.querySelector(`${ROW}, .a-region-end button`);
      if (to instanceof HTMLElement) return to.focus();
      if (at.matches(".a-region")) return;
    }
  }, 50);
}

/** The arrows go from one row of a page to the next, once one has the focus. */
export function useRowKeys(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      const row = e.target instanceof HTMLElement && e.target.dataset.focus !== undefined ? e.target : null;
      if (by === 0 || !row) return;
      const rows = [...(around(row)?.querySelectorAll<HTMLElement>("[data-focus]") ?? [])];
      const next = rows[rows.indexOf(row) + by];
      if (!next) return;
      e.preventDefault();
      next.focus();
      next.scrollIntoView({ block: "nearest" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
