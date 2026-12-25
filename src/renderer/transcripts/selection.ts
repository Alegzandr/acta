/** From a selection in the page to the lines of a transcript: most of them may not be drawn. */
import { excerpt, type Spot, type TranscriptText } from "./model.ts";

/** How many lines are drawn at once: the children of the text's box. */
export const BLOCK = 50;

/** Where an end of the selection is in the text. */
function spotOf(box: Element, node: Node, offset: number): Spot {
  if (node === box) return { row: offset * BLOCK, column: 0 };
  const line = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>("[data-row]");
  const words = line?.querySelector("p");
  if (!line || !words) {
    // Between two lines, or in a block that is not drawn.
    const block = [...box.children].findIndex((one) => one.contains(node));
    return { row: block * BLOCK + offset, column: 0 };
  }
  const row = Number(line.dataset.row);
  const range = document.createRange();
  range.selectNodeContents(words);
  const side = range.comparePoint(node, offset);
  if (side < 0) return { row, column: 0 };
  if (side === 0) range.setEnd(node, offset);
  return { row, column: range.toString().length };
}

/** What is selected of the text, and only of it: a title above it is left out. Null without any. */
export function chosenText(box: Element, text: TranscriptText): string | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const { startContainer, startOffset, endContainer, endOffset } = range;
  if (!range.intersectsNode(box)) return null;
  // It may start above the text, and three clicks on the last line end after it.
  const from = box.contains(startContainer) ? spotOf(box, startContainer, startOffset) : { row: 0, column: 0 };
  const to = box.contains(endContainer) ? spotOf(box, endContainer, endOffset) : { row: text.lines.length, column: 0 };
  // A name alone is copied as any text.
  if (from.row === to.row && from.column === to.column) return null;
  return excerpt(text, from, to);
}
