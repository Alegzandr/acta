import { Copy, TextSelect } from "lucide-react";
import {
  type ClipboardEvent,
  memo,
  type Ref,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { useKeys } from "../commands/hints.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { type TranscriptLine, TranscriptRow } from "../design/index.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { excerpt, type Part, type Spot, type TranscriptMatch, type TranscriptText } from "./model.ts";

const BLOCK = 50;
/** Two lines each, about what a sentence takes. */
const GUESSED = BLOCK * 56;
/** How far from view a block is drawn. */
const NEAR = "1500px";
const PARTS: Record<Part, string> = { speaker: ".a-line-speaker", words: "p" };

export interface LinesHandle {
  focus(): void;
  /** The first line in view. */
  seen(): number;
  /** Scrolls by the least amount that shows the line. */
  show(row: number): void;
  /** The matches among the lines that are drawn. */
  drawn(matches: readonly TranscriptMatch[], at: number, length: number): { all: Range[]; current: Range | undefined };
}

interface LinesProps {
  text: TranscriptText;
  label: string;
  /** After more lines are in the page. */
  onDrawn(): void;
  ref: Ref<LinesHandle>;
}

/**
 * Up to 20,000 lines, drawn by blocks as the reader comes near them. A block
 * drawn once stays: a selection may hold it. What a selection copies comes
 * from the text, as the blocks in its middle may never have been drawn.
 */
export const Lines = memo(function Lines({ text, label, onDrawn, ref }: LinesProps) {
  const { t } = useApp();
  const keys = useKeys();
  const { lines, timed } = text;
  const blocks = useMemo(
    () => Array.from({ length: Math.ceil(lines.length / BLOCK) }, (_, i) => lines.slice(i * BLOCK, (i + 1) * BLOCK)),
    [lines],
  );
  const box = useRef<HTMLElement>(null);
  const [draws] = useState(() => new Map<number, () => void>());
  const [menu, openMenu] = useMenu();

  /** Before anything is asked of their lines. */
  const draw = (...wanted: number[]) =>
    flushSync(() => {
      for (const block of wanted) draws.get(block)?.();
    });
  const rowOf = (row: number) => box.current?.children[Math.floor(row / BLOCK)]?.children[row % BLOCK];

  useImperativeHandle(ref, () => ({
    focus: () => box.current?.focus({ preventScroll: true }),
    seen() {
      const all = [...(box.current?.children ?? [])];
      const top = Math.max(0, box.current?.closest(".a-region")?.getBoundingClientRect().top ?? 0);
      const block = all.findIndex((one) => one.getBoundingClientRect().bottom > top);
      const row = [...(all[block]?.children ?? [])].findIndex((one) => one.getBoundingClientRect().bottom > top);
      return Math.max(0, block) * BLOCK + Math.max(0, row);
    },
    show(row) {
      const block = Math.floor(row / BLOCK);
      // Its neighbours too, so that nothing around it changes height once it is in place.
      draw(block - 1, block, block + 1);
      rowOf(row)?.scrollIntoView({ block: "nearest" });
    },
    drawn(matches, at, length) {
      const all: Range[] = [];
      let current: Range | undefined;
      matches.forEach(([row, column, part], i) => {
        const node = rowOf(row)?.querySelector(PARTS[part])?.firstChild;
        if (!node) return;
        const range = document.createRange();
        range.setStart(node, column);
        range.setEnd(node, column + length);
        all.push(range);
        if (i === at) current = range;
      });
      return { all, current };
    },
  }));

  const chosen = () => (box.current ? chosenText(box.current, text) : null);
  const selectAll = () => {
    draw(0, blocks.length - 1);
    const [first, last] = [rowOf(0)?.querySelector("p"), rowOf(lines.length - 1)?.querySelector("p")];
    if (first && last) window.getSelection()?.setBaseAndExtent(first, 0, last, last.childNodes.length);
  };
  useCommands({ "edit.select_all": { run: selectAll } }, box);
  const onCopy = (e: ClipboardEvent) => {
    const copied = chosen();
    if (!copied) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", copied);
  };

  return (
    <>
      <section
        ref={box}
        aria-label={label}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a text is read, and chosen whole, with the keyboard
        tabIndex={0}
        onCopy={onCopy}
        onKeyDown={(e) => {
          if (e.key.toLowerCase() !== "a" || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
          e.preventDefault();
          selectAll();
        }}
        onContextMenu={(e) => {
          const copied = chosen();
          e.preventDefault();
          openMenu({ x: e.clientX, y: e.clientY }, label, [
            {
              ...{ label: t("md.copy"), icon: Copy, keys: keys("edit.copy"), disabled: !copied },
              run: () => copied && void window.acta.copyText(copied),
            },
            { label: t("cmd.select_all"), icon: TextSelect, keys: keys("edit.select_all"), run: selectAll },
          ]);
        }}
      >
        {blocks.map((block, i) => (
          <Block key={block[0]?.id} at={i} lines={block} timed={timed} draws={draws} onDrawn={onDrawn} />
        ))}
      </section>
      {menu}
    </>
  );
});

interface BlockProps {
  at: number;
  lines: TranscriptLine[];
  timed: boolean;
  /** Where each block says how to have it drawn. */
  draws: Map<number, () => void>;
  onDrawn(): void;
}

const Block = memo(function Block({ at, lines, timed, draws, onDrawn }: BlockProps) {
  const [near, setNear] = useState(at === 0);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    draws.set(at, () => setNear(true));
    return () => void draws.delete(at);
  }, [at, draws]);
  useLayoutEffect(() => {
    if (near) onDrawn();
  }, [near, onDrawn]);
  useEffect(() => {
    if (near || !box.current) return;
    // `scrollMargin`: the text scrolls in its own region on a wide page.
    const options: IntersectionObserverInit & { scrollMargin: string } = { rootMargin: NEAR, scrollMargin: NEAR };
    const observer = new IntersectionObserver((seen) => {
      if (seen.some(({ isIntersecting }) => isIntersecting)) setNear(true);
    }, options);
    observer.observe(box.current);
    return () => observer.disconnect();
  }, [near]);
  return (
    <div ref={box} className="r-block" style={near ? undefined : { height: GUESSED }}>
      {near && lines.map((line) => <TranscriptRow key={line.id} line={line} timed={timed} />)}
    </div>
  );
});

// ---- the selection ----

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

/** What is selected of the text; null without any. */
function chosenText(box: Element, text: TranscriptText): string | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const { startContainer, startOffset, endContainer, endOffset } = selection.getRangeAt(0);
  if (!box.contains(startContainer)) return null;
  const from = spotOf(box, startContainer, startOffset);
  // Three clicks on the last line end after the text.
  const inside = box.contains(endContainer);
  const to = inside ? spotOf(box, endContainer, endOffset) : { row: text.lines.length, column: 0 };
  // A name alone is copied as any text.
  if (from.row === to.row && from.column === to.column) return null;
  return excerpt(text, from, to);
}
