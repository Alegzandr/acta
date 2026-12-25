/**
 * A selection over lines of which only those around the view are drawn. The
 * browser keeps it as long as its two ends stay in the page, which `Rows` sees
 * to; what lies between them is read again when it is copied.
 */
import { type ClipboardEvent, type RefObject, useCallback } from "react";

/** A row of the list, and a character of its text. */
export interface Spot {
  row: number;
  column: number;
}

const elementOf = (node: Node | null) => (node instanceof Element ? node : (node?.parentElement ?? null));

function spotOf(box: Element, node: Node, offset: number): Spot | null {
  const line = elementOf(node)?.closest<HTMLElement>("[data-row]");
  if (!line || !box.contains(line)) return null;
  const row = Number(line.dataset.row);
  const text = line.querySelector(".a-code-text") ?? line;
  const range = document.createRange();
  range.selectNodeContents(text);
  const side = range.comparePoint(node, offset);
  if (side < 0) return { row, column: 0 };
  if (side === 0) range.setEnd(node, offset);
  return { row, column: range.toString().length };
}

/** The rows a selection in `box` starts and ends on: they stay drawn. */
export function selectedRows(box: Element): number[] {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return [];
  const rows = [selection.anchorNode, selection.focusNode].flatMap((node) => {
    const line = elementOf(node)?.closest<HTMLElement>("[data-row]");
    return line && box.contains(line) ? [Number(line.dataset.row)] : [];
  });
  return [...new Set(rows)].sort((a, b) => a - b);
}

/** Copies a selection of more than one row with what was not drawn of it. */
export function useSpanCopy(box: RefObject<HTMLElement | null>, copy: (from: Spot, to: Spot) => void) {
  return useCallback(
    (e: ClipboardEvent) => {
      const selection = window.getSelection();
      if (!box.current || !selection || selection.rangeCount === 0 || selection.isCollapsed) return;
      const { startContainer, startOffset, endContainer, endOffset } = selection.getRangeAt(0);
      const from = spotOf(box.current, startContainer, startOffset);
      const to = spotOf(box.current, endContainer, endOffset);
      if (!from || !to || from.row === to.row) return;
      e.preventDefault();
      copy(from, to);
    },
    [box, copy],
  );
}

/** The text between two spots of rows held in memory. */
export function spanOf(rows: number, textOf: (row: number) => string, from: Spot, to: Spot): string {
  const lines: string[] = [];
  for (let row = from.row; row <= Math.min(to.row, rows - 1); row++) lines.push(textOf(row));
  const last = lines.length - 1;
  if (from.row + last === to.row) lines[last] = lines[last]?.slice(0, to.column) ?? "";
  if (lines.length > 0) lines[0] = lines[0]?.slice(from.column) ?? "";
  return lines.join("\n");
}
