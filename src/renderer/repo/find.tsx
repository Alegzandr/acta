/**
 * Find in the viewer. The matches are known for the whole text; those of the
 * lines on screen are painted over them, without a change to the page.
 */
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { placesOf } from "../../core/files/find.ts";
import { useApp } from "../context.ts";
import { IconButton, TextField } from "../design/index.ts";
import "./find.css";

const TYPING_MS = 120;

export interface Found<M> {
  matches: M[];
  /** There are more, not looked for. */
  capped: boolean;
}

/** What is searched: lines, or a page of text. */
export interface Searched<M> {
  /** Changes with the text: it is searched again. */
  version: string;
  /** Null: not this time, another answer comes. */
  find: (query: string) => Promise<Found<M> | null> | Found<M>;
  /** The first match from where the reader is. */
  near: (matches: M[]) => number;
  /** Brings a match into view. */
  show: (match: M) => void;
  /** The matches on screen, as places of the page. `current` among them when it is there. */
  drawn: (matches: M[], at: number, length: number) => { all: Range[]; current: Range | undefined };
}

// One highlight for all the viewers of the window: each has its own ranges in it.
const all = new Highlight();
const currentOnes = new Highlight();
currentOnes.priority = 1;
CSS.highlights.set("a-find", all);
CSS.highlights.set("a-find-current", currentOnes);

export function useFind<M>(searched: Searched<M> | null) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<(Found<M> & { query: string; at: number }) | null>(null);
  const field = useRef<HTMLSpanElement>(null);
  const painted = useRef<Range[]>([]);
  const now = useRef({ searched, found, open });
  now.current = { searched, found, open };

  const clear = useCallback(() => {
    for (const range of painted.current) {
      all.delete(range);
      currentOnes.delete(range);
    }
    painted.current = [];
  }, []);
  /** Again after each change of what is drawn. */
  const paint = useCallback(() => {
    clear();
    const { searched, found, open } = now.current;
    if (!open || !searched || !found || found.matches.length === 0) return;
    const drawn = searched.drawn(found.matches, found.at, found.query.length);
    for (const range of drawn.all) (range === drawn.current ? currentOnes : all).add(range);
    painted.current = drawn.all;
  }, [clear]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what they paint is read from `now`
  useLayoutEffect(paint, [paint, found, open]);
  useEffect(() => clear, [clear]);

  const version = searched?.version;
  // Once the typing rests, and again for another text.
  useEffect(() => {
    if (!open || !query || version === undefined) return setFound(null);
    let stale = false;
    const again = now.current.found?.query === query;
    const timer = window.setTimeout(
      async () => {
        const { searched } = now.current;
        const result = await searched?.find(query);
        if (stale || !result || !searched) return;
        const { found } = now.current;
        const at = again && found ? Math.min(found.at, result.matches.length - 1) : searched.near(result.matches);
        setFound({ ...result, query, at: Math.max(0, at) });
        const match = result.matches[Math.max(0, at)];
        if (!again && match !== undefined) searched.show(match);
      },
      again ? 0 : TYPING_MS,
    );
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [open, query, version]);

  const step = (by: 1 | -1) => {
    if (!found || found.matches.length === 0) return;
    const at = (found.at + by + found.matches.length) % found.matches.length;
    setFound({ ...found, at });
    const match = found.matches[at];
    if (match !== undefined) searched?.show(match);
  };
  const start = () => {
    const selected = window.getSelection()?.toString() ?? "";
    // The field is there at once: the next key pressed is for it.
    flushSync(() => {
      setOpen(true);
      if (selected && !selected.includes("\n") && selected.length <= 200) setQuery(selected);
    });
    field.current?.querySelector("input")?.select();
  };

  return {
    open: open && searched !== null,
    start,
    paint,
    bar: (onClose: () => void) => (
      <FindBar
        ref={field}
        query={query}
        found={found}
        onQuery={setQuery}
        onStep={step}
        onClose={() => {
          setOpen(false);
          onClose();
        }}
      />
    ),
  };
}

interface FindBarProps {
  ref: React.Ref<HTMLSpanElement>;
  query: string;
  found: { matches: unknown[]; capped: boolean; at: number } | null;
  onQuery: (query: string) => void;
  onStep: (by: 1 | -1) => void;
  onClose: () => void;
}

function FindBar({ ref, query, found, onQuery, onStep, onClose }: FindBarProps): ReactNode {
  const { t, preferences } = useApp();
  const n = found?.matches.length ?? 0;
  const total = n.toLocaleString(preferences.language) + (found?.capped ? "+" : "");
  const place = !found ? "" : n === 0 ? t("viewer.find_none") : t("attach.position", { i: found.at + 1, n: total });
  return (
    <span ref={ref} className="r-find">
      <TextField
        placeholder={t("viewer.find")}
        aria-label={t("viewer.find")}
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") onStep(e.shiftKey ? -1 : 1);
          else if (e.key === "Escape") onClose();
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      />
      <span className="r-find-place a-num" role="status">
        {query && place}
      </span>
      <IconButton
        icon={ChevronUp}
        compact
        label={t("viewer.find_prev")}
        disabled={n === 0}
        onClick={() => onStep(-1)}
      />
      <IconButton
        icon={ChevronDown}
        compact
        label={t("viewer.find_next")}
        disabled={n === 0}
        onClick={() => onStep(1)}
      />
      <IconButton icon={X} compact label={t("common.close")} onClick={onClose} />
    </span>
  );
}

// ---- lines ----

export type LineMatch = readonly [row: number, column: number];

/** The first match on `row` or after it. */
export function fromRow(matches: readonly (readonly [row: number, ...rest: unknown[]])[], row: number): number {
  let [low, high] = [0, matches.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((matches[middle]?.[0] ?? 0) < row) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Those of the rows drawn in `box`. */
export function drawnLines(box: Element | null, matches: LineMatch[], at: number, length: number) {
  const ranges: Range[] = [];
  let current: Range | undefined;
  for (const line of box?.querySelectorAll<HTMLElement>("[data-row]") ?? []) {
    const row = Number(line.dataset.row);
    let i = fromRow(matches, row);
    if (matches[i]?.[0] !== row) continue;
    const words = new Words();
    // What is said after a line that is cut is in an element of its own.
    for (const node of line.querySelector(".a-code-text")?.childNodes ?? []) {
      const text = node instanceof HTMLElement && node.dataset.k !== undefined ? node.firstChild : node;
      if (text instanceof window.Text) words.add(text);
    }
    for (; matches[i]?.[0] === row; i++) {
      const column = matches[i]?.[1] ?? 0;
      if (column + length > words.text.length) break;
      const range = words.range(column, length);
      ranges.push(range);
      if (i === at) current = range;
    }
  }
  return { all: ranges, current };
}

/** A text that several nodes hold. */
class Words {
  text = "";
  private readonly nodes: { node: Text; start: number }[] = [];

  add(node: Text): void {
    this.nodes.push({ node, start: this.text.length });
    this.text += node.data;
  }

  range(from: number, length: number): Range {
    const range = document.createRange();
    range.setStart(...this.at(from));
    const [last, offset] = this.at(from + length - 1);
    range.setEnd(last, offset + 1);
    return range;
  }

  private at(place: number): [Text, number] {
    const { node, start } = this.nodes.findLast((one) => one.start <= place) as { node: Text; start: number };
    return [node, place - start];
  }
}

// ---- a page of text ----

const BLOCKS = "p, li, h1, h2, h3, h4, h5, h6, td, th, pre, blockquote, summary, dt, dd";

/** In a rendered page, across the styles of a block but never from one block to the next. */
export function findInPage(page: Element | null, query: string): Range[] {
  if (!page || !query) return [];
  const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  const ranges: Range[] = [];
  let block: Element | null = null;
  let words = new Words();
  const search = () => {
    for (const place of placesOf(words.text, query)) ranges.push(words.range(place, query.length));
    words = new Words();
  };
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const inside = node.parentElement?.closest(BLOCKS) ?? null;
    if (inside !== block) search();
    block = inside;
    words.add(node as Text);
  }
  search();
  return ranges;
}
