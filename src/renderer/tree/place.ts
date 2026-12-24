/** Where the tree is scrolled, which row has the keyboard, and going to the row of the page in front. */
import { type RefObject, useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import type { ProjectTree } from "../../core/model.ts";
import type { Preferences } from "../../shared/preferences.ts";
import { type Route, sameRoute } from "../../shared/route.ts";
import { anchored, type Folds, type Laid, placeOf, revealed, type Seen, scrollTo, type TreeRow } from "./model.ts";

type Box = RefObject<HTMLDivElement | null>;
const scrollerOf = (box: Box) => box.current?.closest<HTMLElement>(".a-tree") ?? null;
/** `.a-tree` starts with this much space, above the first row. */
const PAD = 4;
const seenOf = (scroller: HTMLElement): Seen => ({ top: scroller.scrollTop - PAD, height: scroller.clientHeight });

/** What is in view. Rows that come or go above it do not move it. */
export function useSeen(box: Box, rows: TreeRow[], laid: Laid, ready: boolean): Seen {
  const [seen, setSeen] = useState<Seen>({ top: 0, height: 800 });
  const before = useRef({ rows, laid });
  useLayoutEffect(() => {
    const scroller = scrollerOf(box);
    if (!ready || !scroller) return;
    const read = () => setSeen(seenOf(scroller));
    read();
    scroller.addEventListener("scroll", read, { passive: true });
    const sizes = new ResizeObserver(read);
    sizes.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", read);
      sizes.disconnect();
    };
  }, [box, ready]);
  useLayoutEffect(() => {
    const scroller = scrollerOf(box);
    if (scroller && before.current.rows !== rows && scroller.scrollTop > 0) {
      scroller.scrollTop = anchored(before.current, rows, laid, scroller.scrollTop - PAD) + PAD;
    }
    before.current = { rows, laid };
  }, [box, rows, laid]);
  return seen;
}

function showRow(box: Box, rows: TreeRow[], laid: Laid, index: number): void {
  const scroller = scrollerOf(box);
  const top = scroller && scrollTo(rows, laid, index, seenOf(scroller));
  if (scroller && top !== null) scroller.scrollTop = top === 0 ? 0 : top + PAD;
}

/** A row asked for that did not come by then is not waited for. */
const COMES_MS = 1000;

export interface Cursor {
  /** The row that has the keyboard, or had it last. */
  cursor: string | null;
  at: number;
  setCursor(key: string): void;
  focusRow(key: string): void;
}
export function useCursor(rows: TreeRow[], laid: Laid, box: Box): Cursor {
  const [key, setKey] = useState<string | null>(null);
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const wanted = useRef<{ key: string; until: number } | null>(null);
  const last = useRef(0);
  const found = rows.findIndex((row) => row.key === key);
  // The row that took the place of one that is gone.
  const at = found >= 0 ? found : Math.min(last.current, rows.length - 1);
  const hadFocus = box.current?.contains(document.activeElement);
  useLayoutEffect(() => {
    last.current = Math.max(0, at);
    // The row, or the field in it, went away with the keyboard.
    if (hadFocus && document.activeElement === document.body) {
      box.current?.querySelector<HTMLElement>(`[data-row="${rows[at]?.key}"] > *`)?.focus({ preventScroll: true });
    }
    if (!wanted.current) return;
    const { key: asked, until } = wanted.current;
    const index = rows.findIndex((row) => row.key === asked);
    if (index < 0 && performance.now() < until) return;
    wanted.current = null;
    if (index < 0) return;
    showRow(box, rows, laid, index);
    const row = box.current?.querySelector<HTMLElement>(`[data-row="${asked}"] > *`);
    row?.focus({ preventScroll: true });
  });
  return {
    cursor: rows[at]?.key ?? null,
    at,
    setCursor: setKey,
    focusRow(next) {
      wanted.current = { key: next, until: performance.now() + COMES_MS };
      setKey(next);
      draw();
    },
  };
}

interface Reveal {
  trees: ProjectTree[];
  folds: Folds;
  route: Route | null;
  rows: TreeRow[];
  laid: Laid;
  box: Box;
  unfold(patch: Partial<Preferences>): void;
  onFound(key: string): void;
}
/** Each page opened, from anywhere, shows its row: once, so that what is folded after stays so. */
export function useReveal({ trees, folds, route, rows, laid, box, unfold, onFound }: Reveal): void {
  const done = useRef<Route | null>(null);
  const wanted = useRef<string | null>(null);
  useEffect(() => {
    if (sameRoute(done.current, route)) return;
    const { key, path } = placeOf(trees, route);
    // A record just made is not in the tree yet.
    const awaited = route?.page === "project" || route?.page === "epic" || route?.page === "topic";
    if (awaited && path.length === 0) return;
    done.current = route;
    wanted.current = key;
    const next = revealed(trees, folds, route);
    if (next) unfold({ ...next });
  }, [trees, folds, route, unfold]);
  useEffect(() => {
    if (!wanted.current) return;
    const index = rows.findIndex((row) => row.key === wanted.current);
    if (index < 0) return;
    const key = wanted.current;
    wanted.current = null;
    if (box.current?.contains(document.activeElement)) return;
    onFound(key);
    // The pointer is choosing there: nothing moves under it.
    if (!scrollerOf(box)?.matches(":hover")) showRow(box, rows, laid, index);
  });
}
