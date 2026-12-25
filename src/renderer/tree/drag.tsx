/** Dragging a row to its place: what `Alt` with the arrows and "Move to epic" do, with the pointer. */
import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ProjectTree } from "../../core/model.ts";
import { useApp } from "../context.ts";
import { moveTopic, reorderTo } from "../record/actions.ts";
import { autoScroll, type Drop, dropAt, type Laid, ownerOf, type TreeRow, titleOf } from "./model.ts";

const THRESHOLD = 4;
const CHIP_OFFSET = 12;

/** The click that ends a drag opens no page. */
function swallowClick(): void {
  const swallow = (event: MouseEvent) => event.stopPropagation();
  window.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", swallow, true));
}

interface Drag {
  row: TreeRow;
  drop: Drop | null;
  /** Where the chip appears; it then follows the pointer by itself. */
  start: string;
}
interface Tree {
  trees: ProjectTree[];
  rows: TreeRow[];
  laid: Laid;
  box: RefObject<HTMLDivElement | null>;
}

export function useRowDrag(tree: Tree): {
  onPointerDown(e: ReactPointerEvent): void;
  stateOf(row: TreeRow): "source" | "target" | undefined;
  line: { top: number; depth: number } | null;
  chip: ReactNode;
} {
  const app = useApp();
  const [drag, setDrag] = useState<Drag | null>(null);
  const chip = useRef<HTMLDivElement>(null);
  const latest = useRef(tree);
  latest.current = tree;
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const land = (row: TreeRow, { epicId, index }: Drop) => {
    const owner = ownerOf(row);
    if (row.kind === "topic" && epicId !== row.record.epicId) void moveTopic(app, row.record, epicId, index);
    else if (owner) void reorderTo(app, { owner, projectId: row.projectId }, index);
  };

  function onPointerDown(e: ReactPointerEvent): void {
    const target = e.target as Element;
    const key = target.closest<HTMLElement>("[data-row]")?.dataset.row;
    const row = tree.rows.find((one) => one.key === key);
    if (e.button !== 0 || !row || !ownerOf(row) || target.closest("button, input")) return;
    const from = { x: e.clientX, y: e.clientY };
    let now: Drag | null = null;
    let pointer = from;
    let frame = 0;
    const beside = () => `${pointer.x + CHIP_OFFSET}px ${pointer.y + CHIP_OFFSET}px`;
    /** What is under the pointer now: the rows may have moved, scrolled or changed. */
    const look = () => {
      const { trees, rows, laid, box } = latest.current;
      const scroller = box.current?.closest(".a-tree")?.getBoundingClientRect();
      const top = box.current?.getBoundingClientRect().top ?? 0;
      const over = scroller && pointer.x >= scroller.left && pointer.x <= scroller.right;
      const inside = over && pointer.y >= scroller.top && pointer.y <= scroller.bottom;
      const drop = inside ? dropAt(trees, rows, laid, row, pointer.y - top) : null;
      document.body.dataset.dragging = drop ? "over" : "nowhere";
      if (!now || JSON.stringify(drop) === JSON.stringify(now.drop)) return;
      now = { ...now, drop };
      setDrag(now);
    };
    const scroll = () => {
      const scroller = latest.current.box.current?.closest(".a-tree");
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
      if (dropped.drop) land(dropped.row, dropped.drop);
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

  const show = drag?.drop?.show;
  return {
    onPointerDown,
    stateOf(row) {
      if (row.key === drag?.row.key) return "source";
      return show && "onto" in show && tree.rows[show.onto]?.key === row.key ? "target" : undefined;
    },
    line: show && "line" in show ? { top: show.line, depth: show.depth } : null,
    chip: drag && (
      <div className="w-drag" data-floating aria-hidden>
        <div className="w-chip a-truncate" ref={chip} style={{ translate: drag.start }}>
          {titleOf(drag.row)}
        </div>
      </div>
    ),
  };
}
