/** Dragging a row with the pointer. What may be dragged and where it can land is said by the list. */
import { type ReactNode, type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";

const THRESHOLD = 4;
const CHIP_OFFSET = 12;
const EDGE = 28;
const FASTEST = 12;

export interface Point {
  x: number;
  y: number;
}

/** What to scroll in a frame while something is dragged near an edge of the view: more the nearer. */
export function autoScroll(y: number, height: number): number {
  if (height <= 2 * EDGE) return 0;
  if (y < EDGE) return (-FASTEST * (EDGE - Math.max(0, y))) / EDGE;
  return y > height - EDGE ? (FASTEST * (Math.min(y, height) - (height - EDGE))) / EDGE : 0;
}

/** The click that ends a drag opens nothing. */
function swallowClick(): void {
  const swallow = (event: MouseEvent) => event.stopPropagation();
  window.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", swallow, true));
}

/** Read again at each move: the rows may have moved, scrolled or changed. */
interface List<Row, Drop> {
  /** The row pressed, when it can be dragged. */
  rowAt(target: Element): Row | null;
  /** Where it would land. Compared as JSON. */
  dropAt(row: Row, pointer: Point): Drop | null;
  land(row: Row, drop: Drop): void;
  /** What scrolls when the pointer comes to its edge. */
  scroller(): Element | null | undefined;
  /** What follows the pointer. */
  label(row: Row): ReactNode;
}

/** Esc, a release on nothing or the window losing the focus leaves everything as it was. */
export function useRowDragging<Row, Drop>(
  list: List<Row, Drop>,
): {
  onPointerDown(e: ReactPointerEvent): void;
  row: Row | null;
  drop: Drop | null;
  chip: ReactNode;
} {
  /** `start`: where the chip appears; it then follows the pointer by itself. */
  const [drag, setDrag] = useState<{ row: Row; drop: Drop | null; start: string } | null>(null);
  const chip = useRef<HTMLDivElement>(null);
  const latest = useRef(list);
  latest.current = list;
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  function onPointerDown(e: ReactPointerEvent): void {
    const target = e.target as Element;
    const row = e.button === 0 && !target.closest("button, input") ? list.rowAt(target) : null;
    if (row === null) return;
    const from = { x: e.clientX, y: e.clientY };
    let now: typeof drag = null;
    let pointer = from;
    let frame = 0;
    const beside = () => `${pointer.x + CHIP_OFFSET}px ${pointer.y + CHIP_OFFSET}px`;
    const look = () => {
      const drop = latest.current.dropAt(row, pointer);
      document.body.dataset.dragging = drop ? "over" : "nowhere";
      if (!now || JSON.stringify(drop) === JSON.stringify(now.drop)) return;
      now = { ...now, drop };
      setDrag(now);
    };
    const scroll = () => {
      const scroller = latest.current.scroller();
      if (scroller) {
        const { top, height } = scroller.getBoundingClientRect();
        const by = autoScroll(pointer.y - top, height);
        if (by !== 0) {
          scroller.scrollTop += by;
          look();
        }
      }
      frame = requestAnimationFrame(scroll);
    };
    const end = () => {
      cancelAnimationFrame(frame);
      delete document.body.dataset.dragging;
      now = null;
      setDrag(null);
      stop.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("blur", end);
      window.removeEventListener("keydown", onKey, true);
    };
    const onMove = (event: PointerEvent) => {
      if (event.buttons === 0) return end();
      pointer = { x: event.clientX, y: event.clientY };
      if (!now) {
        if (Math.hypot(pointer.x - from.x, pointer.y - from.y) < THRESHOLD) return;
        now = { row, drop: null, start: beside() };
        setDrag(now);
        frame = requestAnimationFrame(scroll);
      }
      if (chip.current) chip.current.style.translate = beside();
      look();
    };
    const onUp = () => {
      const dropped = now;
      end();
      if (!dropped) return;
      swallowClick();
      if (dropped.drop !== null) latest.current.land(dropped.row, dropped.drop);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !now) return;
      event.preventDefault();
      event.stopPropagation();
      end();
      // The button is still down.
      window.addEventListener("pointerup", swallowClick, { once: true });
    };
    stop.current?.();
    stop.current = end;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", end);
    window.addEventListener("keydown", onKey, true);
  }

  return {
    onPointerDown,
    row: drag?.row ?? null,
    drop: drag?.drop ?? null,
    chip: drag && (
      <div className="w-drag" data-floating aria-hidden>
        <div className="w-chip a-truncate" ref={chip} style={{ translate: drag.start }}>
          {list.label(drag.row)}
        </div>
      </div>
    ),
  };
}
