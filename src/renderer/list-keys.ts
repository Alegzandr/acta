/** The keys of lists: a list with its reader beside it, and the rows of a page. */
import { useEffect, useRef } from "react";

/** Whether the page has room for its reader, as list.css decides it. An empty list has no reader to measure. */
export function readerShown(): boolean {
  const page = document.querySelector(".a-page");
  return page !== null && page.clientWidth >= 960 && page.clientHeight >= 560;
}

/** J, K and the arrows move the choice and Enter opens it, from the list, its search or nowhere in particular. */
export function keyMove(e: KeyboardEvent): 1 | -1 | "open" | null {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing) return null;
  const from = e.target instanceof Element ? e.target : null;
  const searching = from?.closest(".a-list-tools") != null;
  if (from !== document.body && !searching && !from?.closest(".a-item, .a-list-scroll")) return null;
  // What is typed in there is not a search.
  if (from?.closest("[data-keys=own]")) return null;
  if (document.querySelector("dialog[open], .a-menu")) return null;
  if (e.key === "ArrowDown" || (e.key === "j" && !searching)) return 1;
  if (e.key === "ArrowUp" || (e.key === "k" && !searching)) return -1;
  return e.key === "Enter" ? "open" : null;
}

interface Choosing {
  /** The rows, top to bottom. */
  ids: number[];
  chosenId: number | null;
  onChoose(id: number): void;
  /** Enter on the row. */
  onOpen(id: number): void;
}

/** The row chosen in a list with a reader: moved by the keys, and replaced by its neighbour when it goes. */
export function useChoice({ ids, chosenId, onChoose, onOpen }: Choosing): number | null {
  const place = useRef(0);
  const found = chosenId === null ? -1 : ids.indexOf(chosenId);
  const at = found >= 0 ? found : Math.max(0, Math.min(place.current, ids.length - 1));
  useEffect(() => {
    place.current = at;
  }, [at]);
  // Each render's keys see that render's list.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const move = keyMove(e);
      const id = ids[at];
      if (move === null || id === undefined) return;
      e.preventDefault();
      if (move === "open") return onOpen(id);
      const next = ids[at + move];
      if (next === undefined) return;
      onChoose(next);
      const typing = e.target instanceof HTMLInputElement;
      requestAnimationFrame(() => {
        const row = document.querySelector<HTMLElement>(".a-list-scroll [aria-current]");
        row?.scrollIntoView({ block: "nearest" });
        if (!typing) row?.focus({ preventScroll: true });
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return ids[at] ?? null;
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
