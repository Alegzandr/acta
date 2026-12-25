/**
 * Rows of known heights, drawn only around what is seen. Their numbers may go
 * past what a page can be tall: the scrollbar is then a scale of the whole,
 * while the wheel and the keys still move by lines.
 */
import { type ReactNode, type Ref, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { selectedRows } from "./selection.ts";

/** Chromium lays nothing out past 33,554,432 px. */
const TALLEST = 16_000_000;
const AROUND = 16;
/** Few enough to be drawn at once: a selection can then run over all of them. */
const WHOLE = 400;

export interface Range {
  from: number;
  to: number;
}
/** `kept`: rows further away, where a selection starts or ends. */
export interface Drawn extends Range {
  kept: readonly number[];
}
const NONE: readonly number[] = [];

export interface RowsHandle {
  /** Scrolls the row into view by the least amount, to the top, or to the middle unless it is there already. */
  show(row: number, place?: "nearest" | "top" | "middle"): void;
  seen(): Range;
}

interface Props {
  count: number;
  height: number;
  /** Rows taller than the others: where each row starts, and where the last one ends. */
  starts?: number[];
  children: (row: number, drawn: Drawn) => ReactNode;
  onDrawn?: (drawn: Drawn) => void;
  /** What a row is, and where it is now: rows added above then leave those on screen in place. */
  anchor?: { key: (row: number) => string; find: (key: string) => number };
  minWidth?: string;
  ref?: Ref<RowsHandle>;
}

function scrollerOf(element: HTMLElement): HTMLElement {
  for (let at = element.parentElement; at; at = at.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
  }
  return document.documentElement;
}

export function Rows({ count, height, starts, children, onDrawn, anchor, minWidth, ref }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ from: 0, to: Math.min(count, WHOLE), shift: 0, kept: NONE });

  const startOf = (row: number) => starts?.[row] ?? row * height;
  const total = startOf(count);
  const tall = Math.min(total, TALLEST);
  const rowAt = (y: number) => {
    if (!starts) return Math.floor(y / height);
    let low = 0;
    let high = count;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if ((starts[middle] ?? 0) <= y) low = middle;
      else high = middle - 1;
    }
    return low;
  };

  // The live one: listeners outlive the render that made them.
  const self = useRef({ y: 0, set: -1, held: null as { key: string; rest: number } | null });
  const now = {
    scroller: () => scrollerOf(box.current as HTMLElement),
    /** The box's own place in what scrolls. */
    offset(scroller: HTMLElement) {
      const top = (box.current?.getBoundingClientRect().top ?? 0) - scroller.getBoundingClientRect().top;
      return top + scroller.scrollTop - scroller.clientTop;
    },
    /** Pixels of rows for one of the scrollbar. */
    ratio: (seen: number) => (total > tall ? (total - seen) / Math.max(1, tall - seen) : 1),
    scrollTo(y: number) {
      const scroller = now.scroller();
      const seen = scroller.clientHeight;
      self.current.y = Math.max(0, Math.min(y, total - seen));
      scroller.scrollTop = Math.round(self.current.y / now.ratio(seen) + now.offset(scroller));
      self.current.set = scroller.scrollTop;
      now.draw();
    },
    draw() {
      if (!box.current) return;
      const scroller = now.scroller();
      const seen = scroller.clientHeight;
      const at = Math.max(0, scroller.scrollTop - now.offset(scroller));
      // A place set to the pixel is not read back from a scrollbar that rounds it.
      if (scroller.scrollTop !== self.current.set || total <= tall) self.current.y = at * now.ratio(seen);
      self.current.set = scroller.scrollTop;
      const { y } = self.current;
      const first = Math.min(rowAt(y), Math.max(0, count - 1));
      self.current.held = anchor && y > 0 && count > 0 ? { key: anchor.key(first), rest: y - startOf(first) } : null;
      const whole = count <= WHOLE;
      const from = whole ? 0 : Math.max(0, first - AROUND);
      const to = whole ? count : Math.min(count, rowAt(y + seen) + 1 + AROUND);
      // Under a scaled scrollbar the rows may start above the box.
      const shift = at + startOf(from) - y;
      const held = whole ? NONE : selectedRows(box.current).filter((row) => row < count && (row < from || row >= to));
      setView((v) => {
        const kept = held.join() === v.kept.join() ? v.kept : held;
        const same = v.from === from && v.to === to && v.shift === shift && v.kept === kept;
        return same ? v : { from, to, shift, kept };
      });
    },
  };
  const latest = useRef(now);
  latest.current = now;

  // biome-ignore lint/correctness/useExhaustiveDependencies: what changes is read from `latest`
  useLayoutEffect(() => {
    const scroller = latest.current.scroller();
    const draw = () => latest.current.draw();
    const onWheel = (e: WheelEvent) => {
      if (total <= tall || e.ctrlKey || e.deltaY === 0) return;
      e.preventDefault();
      latest.current.scrollTo(self.current.y + (e.deltaMode === 1 ? e.deltaY * height : e.deltaY));
    };
    const onKey = (e: KeyboardEvent) => {
      const page = scroller.clientHeight - height;
      const by = { ArrowDown: height, ArrowUp: -height, PageDown: page, PageUp: -page, " ": page }[e.key];
      if (total <= tall || by === undefined || e.target !== scroller || e.ctrlKey || e.altKey || e.metaKey) return;
      e.preventDefault();
      latest.current.scrollTo(self.current.y + by);
    };
    scroller.addEventListener("scroll", draw, { passive: true });
    scroller.addEventListener("wheel", onWheel, { passive: false });
    scroller.addEventListener("keydown", onKey);
    const sizes = new ResizeObserver(draw);
    sizes.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", draw);
      scroller.removeEventListener("wheel", onWheel);
      scroller.removeEventListener("keydown", onKey);
      sizes.disconnect();
    };
  }, [total > tall]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: again whenever the rows are others
  useLayoutEffect(() => {
    const { held } = self.current;
    const row = held && anchor ? anchor.find(held.key) : -1;
    const y = row === -1 ? self.current.y : startOf(row) + (held?.rest ?? 0);
    if (Math.abs(y - self.current.y) >= 1) latest.current.scrollTo(y);
    else latest.current.draw();
  }, [count, total, anchor]);

  useImperativeHandle(
    ref,
    (): RowsHandle => ({
      show(row, place = "nearest") {
        const seen = latest.current.scroller().clientHeight;
        const { y } = self.current;
        const [top, bottom] = [startOf(row), startOf(row + 1)];
        if (place === "middle") {
          if (top < y || bottom > y + seen) latest.current.scrollTo(top - (seen - height) / 2);
        } else if (place === "top" || top < y) latest.current.scrollTo(top);
        else if (bottom > y + seen) latest.current.scrollTo(bottom - seen);
      },
      seen() {
        const { y } = self.current;
        return { from: rowAt(y), to: Math.min(count, rowAt(y + latest.current.scroller().clientHeight) + 1) };
      },
    }),
  );

  const drawn = useMemo(
    () => ({ from: Math.min(view.from, count), to: Math.min(view.to, count), kept: view.kept }),
    [view.from, view.to, view.kept, count],
  );
  useLayoutEffect(() => {
    onDrawn?.(drawn);
  }, [onDrawn, drawn]);

  const above = drawn.kept.filter((row) => row < drawn.from);
  const below = drawn.kept.filter((row) => row >= drawn.to && row < count);
  const rows = above.map((row) => children(row, drawn));
  for (let row = drawn.from; row < drawn.to; row++) rows.push(children(row, drawn));
  rows.push(...below.map((row) => children(row, drawn)));
  // The kept ones above take room: the others stay where they were.
  const lead = above.reduce((sum, row) => sum + startOf(row + 1) - startOf(row), 0);
  return (
    <div ref={box} role="presentation" style={{ display: "flow-root", height: tall, minWidth, overflowAnchor: "none" }}>
      <div style={{ marginTop: view.shift - lead }}>{rows}</div>
    </div>
  );
}
