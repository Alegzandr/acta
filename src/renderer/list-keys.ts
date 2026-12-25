/** The keys of lists: a list with its reader beside it, and the rows of a page. */
import { useEffect, useRef } from "react";
import { type Pane, usePane } from "./pane.ts";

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

interface Choosing {
  /** The rows, top to bottom. */
  ids: number[];
  /** With those of folded groups: one of them stays the choice, and the keys start from its place. */
  listed?: number[];
  chosenId: number | null;
  onChoose(id: number): void;
  /** Enter on the row. */
  onOpen(id: number): void;
}

/** The row that the keys go to from `from`, which may be folded away. */
export function rowBeside(ids: number[], listed: number[], from: number, by: 1 | -1): number | undefined {
  const at = listed.indexOf(from);
  const shown = new Set(ids);
  const isShown = (id: number) => shown.has(id);
  return by > 0 ? listed.slice(at + 1).find(isShown) : listed.slice(0, Math.max(0, at)).findLast(isShown);
}

/** The row chosen in a list with a reader: moved by the keys, and replaced by its neighbour when it goes. */
export function useChoice({ ids, listed = ids, chosenId, onChoose, onOpen }: Choosing): number | null {
  const pane = usePane();
  const place = useRef(0);
  const isFolded = chosenId !== null && !ids.includes(chosenId) && listed.includes(chosenId);
  const found = chosenId === null ? -1 : ids.indexOf(chosenId);
  const at = found >= 0 ? found : Math.max(0, Math.min(place.current, ids.length - 1));
  useEffect(() => {
    place.current = at;
  }, [at]);
  const current = isFolded ? chosenId : (ids[at] ?? null);
  // Each render's keys see that render's list.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const move = keyMove(e, pane);
      if (move === null || current === null) return;
      e.preventDefault();
      if (move === "open") return onOpen(current);
      const next = rowBeside(ids, listed, current, move);
      if (next === undefined) return;
      onChoose(next);
      const typing = e.target instanceof HTMLInputElement;
      requestAnimationFrame(() => {
        const row = pane.find(".a-list-scroll [aria-current]");
        row?.scrollIntoView({ block: "nearest" });
        if (!typing) row?.focus({ preventScroll: true });
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return current;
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
const nothingFocused = () => document.activeElement === document.body || document.activeElement === null;

/** Before the row with the focus goes: its neighbour takes the focus once it is gone. */
export function passRowOn(): void {
  const focused = document.activeElement;
  // A list with a reader beside it: the reader's own rows are no neighbours.
  const list = focused?.closest(".a-list-scroll");
  const rowsAre = list ? ".a-item" : ROW;
  const row = focused?.closest<HTMLElement>(rowsAre);
  if (!row) return;
  const rows = [...((list ?? row.closest(".a-region, .a-page"))?.querySelectorAll<HTMLElement>(rowsAre) ?? [])];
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
  const around: Element[] = [];
  for (let at = from.parentElement; at && !at.matches(".a-page"); at = at.parentElement) around.push(at);
  setTimeout(() => {
    if (!nothingFocused()) return;
    if (inReader) {
      const found = inReader.map((selector) => reader?.querySelector<HTMLElement>(selector)).find(Boolean);
      return found?.focus();
    }
    for (const at of around) {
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
      const rows = [...(row.closest(".a-region, .a-page")?.querySelectorAll<HTMLElement>("[data-focus]") ?? [])];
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
