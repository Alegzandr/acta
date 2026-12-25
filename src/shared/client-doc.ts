/**
 * The document a client reads (ADR 0024), as plain data: the page makes it and
 * shows it, the app's process writes the same one as Word or PDF. What is on
 * the preview is all there is in the file.
 */
import { classifyLink } from "./links.ts";

/** A `\n` in the text is a line break. */
export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  /** `http`, `https` or `mailto`. */
  href?: string;
}

interface Placed {
  /** Steps from the left, for what is inside a list. */
  indent?: number;
  quote?: boolean;
}

export type Block =
  | { kind: "heading"; level: 1 | 2 | 3; runs: Run[] }
  | ({ kind: "text"; runs: Run[]; quiet?: boolean } & Placed)
  /** `mark`: "•", "3.", "☐" or "☑". `list`: the numbered list it is in. */
  | ({ kind: "item"; mark: string; list?: number; runs: Run[] } & Placed)
  | ({ kind: "code"; text: string } & Placed)
  | { kind: "rule" }
  /** `widths`: shares of the page. The rows have as many cells as the head. */
  | { kind: "table"; head: Run[][]; widths: number[]; rows: Block[][][] };

export interface ClientDoc {
  title: string;
  /** Written in the file's properties. */
  author: string | null;
  language: "en" | "fr";
  blocks: Block[];
}

export const DOC_FORMATS = ["docx", "pdf"] as const;
export type DocFormat = (typeof DOC_FORMATS)[number];

/** Past these a document is no one's to read, and what comes is not from our page. */
const BLOCKS_MAX = 100_000;
const DEPTH_MAX = 4;
const INDENT_MAX = 16;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isFlag = (value: unknown) => value === undefined || typeof value === "boolean";
const isStep = (value: unknown, most: number) =>
  value === undefined || (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= most);
export const isClientLink = (url: string) => ["web", "mail"].includes(classifyLink(url).kind);

function isRun(value: unknown): value is Run {
  if (!isObject(value) || typeof value.text !== "string") return false;
  const { bold, italic, strike, code, href } = value;
  return (
    [bold, italic, strike, code].every(isFlag) &&
    (href === undefined || (typeof href === "string" && isClientLink(href)))
  );
}
const areRuns = (value: unknown): value is Run[] => Array.isArray(value) && value.every(isRun);

/** Whether `value`, that came from another process, is a document. */
export function isClientDoc(value: unknown): value is ClientDoc {
  if (!isObject(value) || typeof value.title !== "string") return false;
  if (value.author !== null && typeof value.author !== "string") return false;
  if (value.language !== "en" && value.language !== "fr") return false;
  let blocks = 0;
  const areBlocks = (value: unknown, depth: number): boolean =>
    Array.isArray(value) && value.every((one) => ++blocks <= BLOCKS_MAX && isBlock(one, depth));
  const isBlock = (block: unknown, depth: number): boolean => {
    if (!isObject(block)) return false;
    const placed = isStep(block.indent, INDENT_MAX) && isFlag(block.quote);
    switch (block.kind) {
      case "heading":
        return [1, 2, 3].includes(block.level as number) && areRuns(block.runs);
      case "text":
        return areRuns(block.runs) && isFlag(block.quiet) && placed;
      case "item":
        return typeof block.mark === "string" && isStep(block.list, BLOCKS_MAX) && areRuns(block.runs) && placed;
      case "code":
        return typeof block.text === "string" && placed;
      case "rule":
        return true;
      case "table": {
        const { head, widths, rows } = block;
        if (!Array.isArray(head) || !head.every(areRuns) || head.length === 0) return false;
        const columns = head.length;
        const sized =
          Array.isArray(widths) && widths.length === columns && widths.every((n) => Number.isFinite(n) && n > 0);
        const areCells = (row: unknown) =>
          Array.isArray(row) && row.length === columns && row.every((cell) => areBlocks(cell, depth + 1));
        return depth < DEPTH_MAX && sized && Array.isArray(rows) && rows.every(areCells);
      }
      default:
        return false;
    }
  };
  return areBlocks(value.blocks, 0);
}
