/**
 * Attached files for the agent (ADR 0012, 10). Lists give names and sizes; the
 * content of one only when it is asked for with the `attachment` tool: lines
 * of a text, the text of a PDF, or one image.
 */
import { invalid } from "../error.ts";
import { type Attachment, type AttachOwner, type FileKind, shortId } from "../model.ts";
import type { ModelImage } from "../readers/image.ts";
import type { PdfText } from "../readers/pdf.ts";
import { attachment, attachments, content } from "../store/attachments.ts";
import type { Store } from "../store/store.ts";
import { type Agent, checkProject, idOf, projectOf } from "./agent.ts";
import type { Args } from "./args.ts";
import { BUDGET, clip, clipLine, cutLines, Fence, finish, Text, wrapLines } from "./render.ts";

// ---- in lists ----

/** `210 B`, `3.4 KB`, `12 MB`. */
export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const [value, unit] = bytes < 1024 * 1024 ? [bytes / 1024, "KB"] : [bytes / 1024 / 1024, "MB"];
  return `${value < 9.95 ? value.toFixed(1) : Math.round(value)} ${unit}`;
}

/** `210B`, `3.4K`, `12M`. */
const shortSize = (bytes: number) => sizeLabel(bytes).replace(/ (\w).*/, "$1");

/** ` · files: A-4 plan.pdf 2.1M, A-5 IMG_2041.jpg 3.4M +1`. Names are stored text. */
export function filesSegment(files: readonly Attachment[], shown: number): string {
  if (files.length === 0) return "";
  const names = files
    .slice(0, shown)
    .map((f) => `${shortId("attachment", f.id)} ${clipLine(f.name, 40)} ${shortSize(f.size)}`);
  return ` · files: ${names.join(", ")}${files.length > shown ? ` +${files.length - shown}` : ""}`;
}

export type FilesOf = (id: number) => Attachment[];

/** The files of many records of one kind, read at once. */
export function filesByOwner(store: Store, kind: AttachOwner["kind"], ids: readonly number[]): FilesOf {
  const all = Map.groupBy(
    attachments(
      store,
      ids.map((id) => ({ kind, id })),
    ),
    (f) => f.owner.id,
  );
  return (id) => all.get(id) ?? [];
}

export const filesOf = (store: Store, kind: AttachOwner["kind"], id: number) => filesByOwner(store, kind, [id])(id);

/** In every `--json`. */
export const filesJson = (files: readonly Attachment[]) =>
  files.map(({ id, name, size }) => ({ id: shortId("attachment", id), name, size }));

// ---- the attachment tool ----

/**
 * What parses a file from anywhere. The server gives one that runs apart and
 * can be stopped: a damaged file must not cost it more than an answer.
 */
export interface FileReaders {
  pdf(bytes: Buffer, pages: { from: number; to: number; chars: number }): Promise<PdfText | null>;
  image(bytes: Buffer, side: number): Promise<ModelImage | null>;
}

export interface FileAnswer {
  text: string;
  image?: { data: Uint8Array; mediaType: string };
}

const KINDS: Record<FileKind, { word: string; is: string; option?: "lines" | "pages" | "size"; takes?: string }> = {
  text: { word: "text", is: "text (use lines)", option: "lines", takes: "text files" },
  pdf: { word: "PDF", is: "a PDF (use pages)", option: "pages", takes: "PDFs" },
  image: { word: "image", is: "an image", option: "size", takes: "images" },
  other: { word: "file", is: "binary" },
};

/** Lines of a text kept from one read: more than any budget shows. */
const KEPT_LINES = 400;

/** `3-5` or `3`, from 1. */
export function rangeArg(text: string, what: string, like = "3-5"): [from: number, to: number] {
  const [, first, last] = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(text) ?? [];
  const from = Number(first);
  const to = Number(last ?? first);
  if (!(from >= 1 && from <= to)) throw invalid(`${what} must look like ${like}`);
  return [from, to];
}

const brief = (head: string, name: string): FileAnswer => ({
  text: finish(`${head}\n${new Fence().wrap(name)}`, 600),
});

export async function readAttachment(
  agent: Agent,
  args: Args["attachment"],
  readers: FileReaders,
): Promise<FileAnswer> {
  projectOf(agent);
  const { store } = agent;
  const id = idOf("attachment", args.id);
  if (id === null) throw invalid(`${clip(args.id, 20)} is not a file id (A-n)`);
  const file = attachment(store, id);
  const name = shortId("attachment", id);
  checkProject(agent, file.projectId, name);
  for (const { option, takes } of Object.values(KINDS)) {
    if (option && args[option] !== undefined && KINDS[file.kind].option !== option) {
      throw invalid(`${option} applies to ${takes}; ${name} is ${KINDS[file.kind].is}`);
    }
  }
  const head = `${name} · ${KINDS[file.kind].word} · ${sizeLabel(file.size)}`;
  const title = `Name: ${clipLine(file.name, 200)}`;
  switch (file.kind) {
    case "text":
      return { text: textPart(name, content(store, { id }).toString("utf8"), { head, title, lines: args.lines }) };
    case "pdf":
      return pdfPart(readers, store, file, { head, title, pages: args.pages });
    case "image":
      return imagePart(readers, store, file, { head, title, size: args.size });
    case "other":
      return brief(`${head} · binary, not readable here`, title);
  }
}

interface About {
  head: string;
  title: string;
}

function textPart(name: string, body: string, { head, title, lines }: About & { lines: string | undefined }): string {
  const all = wrapLines(body);
  const [from, to] = lines === undefined ? [1, all.length] : rangeArg(lines, "lines");
  if (from > Math.max(1, all.length)) throw invalid(`${name} has ${all.length} lines`);
  const what =
    lines === undefined ? `${all.length} lines` : `lines ${from}-${Math.min(to, all.length)} of ${all.length}`;
  const part = all.slice(from - 1, Math.min(to, from - 1 + KEPT_LINES));
  return cutLines({ head: `${head} · ${what}`, title, part, first: from, total: all.length }, BUDGET.kbRead);
}

/** Characters read from a PDF: a little more than the budget shows. */
const PDF_CHARS = BUDGET.kbRead + 2_000;
const PDF_PAGES = 30;

async function pdfPart(
  readers: FileReaders,
  store: Store,
  file: Attachment,
  { head, title, pages }: About & { pages: string | undefined },
): Promise<FileAnswer> {
  const [from, last] = pages === undefined ? [1, PDF_PAGES] : rangeArg(pages, "pages");
  const read = await readers.pdf(content(store, { id: file.id }), { from, to: last, chars: PDF_CHARS });
  if (!read) return brief(`${head} · could not read this PDF`, title);
  const { count, texts } = read;
  if (from > count) throw invalid(`${shortId("attachment", file.id)} has ${count} pages`);
  const to = Math.min(last, count);
  if (texts.length > to - from && texts.every((t) => !t.trim())) {
    const none =
      from === 1 && to === count
        ? "no text layer (scanned images); not readable here"
        : `no text in pages ${from}-${to}`;
    return brief(`${head} · ${count} pages · ${none}`, title);
  }
  const out = new Text(BUDGET.kbRead - 90);
  out.clipped(`${head} · ${count} pages`);
  out.openFence();
  out.clipped(title);
  const fits = (text: string, page: number) =>
    [`--- page ${page} ---`, ...wrapLines(text).filter((l) => l.trim())].every((l) => out.line(l));
  const cut = texts.findIndex((text, i) => !fits(text, from + i));
  const end = pages === undefined ? count : to;
  const readTo = from + texts.length - 1;
  const foot =
    cut >= 0
      ? `\n[cut in page ${from + cut}: read on with pages="${from + cut}-${end}"]`
      : readTo < end
        ? `\n[pages ${from}-${readTo} of ${count}: more with pages="${readTo + 1}-${end}"]`
        : "";
  return { text: finish(out.finish() + foot, BUDGET.kbRead) };
}

/** Pixels of the longer side: enough to read a screenshot, and what a model sees at most. */
const IMAGE_SIDE = { default: 1_092, full: 1_568 };

async function imagePart(
  readers: FileReaders,
  store: Store,
  file: Attachment,
  { head, title, size }: About & { size: string | undefined },
): Promise<FileAnswer> {
  const wanted = size?.trim().toLowerCase() ?? "default";
  if (wanted !== "full" && wanted !== "default") throw invalid("size must be full (or omitted)");
  const image = await readers.image(content(store, { id: file.id }), IMAGE_SIDE[wanted]);
  if (!image) return brief(`${head} · could not decode this image here`, title);
  const { pixels } = file;
  const line = [
    shortId("attachment", file.id),
    "image",
    ...(pixels ? [`${pixels.width}x${pixels.height}`] : []),
    sizeLabel(file.size),
    `sent ${image.width}x${image.height}`,
  ].join(" · ");
  const { data, mediaType } = image;
  return { text: finish(`${line}\n${new Fence().wrap(title)}`, BUDGET.kbRead), image: { data, mediaType } };
}
