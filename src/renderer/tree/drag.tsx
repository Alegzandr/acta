/** Dragging a row to its place: what `Alt` with the arrows and "Move to epic" do, with the pointer. */
import type { ReactNode, PointerEvent as ReactPointerEvent, RefObject } from "react";
import type { ProjectTree } from "../../core/model.ts";
import { useApp } from "../context.ts";
import { moveTopic, reorderTo } from "../record/actions.ts";
import { useRowDragging } from "../row-drag.tsx";
import { type Drop, dropAt, type Laid, ownerOf, type TreeRow, titleOf } from "./model.ts";

interface Tree {
  trees: ProjectTree[];
  rows: TreeRow[];
  laid: Laid;
  box: RefObject<HTMLDivElement | null>;
}

export function useRowDrag({ trees, rows, laid, box }: Tree): {
  onPointerDown(e: ReactPointerEvent): void;
  stateOf(row: TreeRow): "source" | "target" | undefined;
  line: { top: number; depth: number } | null;
  chip: ReactNode;
} {
  const app = useApp();
  const scroller = () => box.current?.closest(".a-tree");
  const { onPointerDown, row, drop, chip } = useRowDragging<TreeRow, Drop>({
    rowAt(target) {
      const key = target.closest<HTMLElement>("[data-row]")?.dataset.row;
      const pressed = rows.find((one) => one.key === key);
      return pressed && ownerOf(pressed) ? pressed : null;
    },
    dropAt(row, { x, y }) {
      const view = scroller()?.getBoundingClientRect();
      const inside = view && x >= view.left && x <= view.right && y >= view.top && y <= view.bottom;
      return inside ? dropAt(trees, rows, laid, row, y - (box.current?.getBoundingClientRect().top ?? 0)) : null;
    },
    land(row, { epicId, index }) {
      const owner = ownerOf(row);
      if (row.kind === "topic" && epicId !== row.record.epicId) void moveTopic(app, row.record, epicId, index);
      else if (owner) void reorderTo(app, { owner, projectId: row.projectId }, index);
    },
    scroller,
    label: titleOf,
  });
  const show = drop?.show;
  return {
    onPointerDown,
    stateOf(one) {
      if (one.key === row?.key) return "source";
      return show && "onto" in show && rows[show.onto]?.key === one.key ? "target" : undefined;
    },
    line: show && "line" in show ? { top: show.line, depth: show.depth } : null,
    chip,
  };
}
