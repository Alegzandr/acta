/** A file of a linked folder as it is on the disk (docs/design/components-repo.md 5.R.4), read-only. */

import { Ellipsis, FileDiff, History } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { WireError } from "../../core/error.ts";
import type { FileView, Line } from "../../core/files/content.ts";
import type { ChangedFile } from "../../core/git/repo.ts";
import { type Folder, folderName } from "../../core/model.ts";
import { sizeText } from "../../shared/i18n/size.ts";
import { namedPath } from "../../shared/named-files.ts";
import { type FileRoute, sameRoute } from "../../shared/route.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { call, useQuery } from "../data.ts";
import {
  Button,
  Code,
  CodeLine,
  FileNote,
  IconButton,
  Notice,
  PageState,
  Segmented,
  TextField,
  Viewer,
} from "../design/index.ts";
import { readReason } from "../disk-reason.ts";
import { Markdown } from "../markdown.tsx";
import { LineText, useFileColours } from "./colours.tsx";
import { fileCommands, useFileActions, useFileMenu } from "./file-menu.tsx";
import { markOf } from "./files.tsx";
import { drawnLines, findInPage, fromRow, type LineMatch, type Searched, useFind } from "./find.tsx";
import { isMod } from "./frame.tsx";
import { useLive } from "./live.ts";
import { type Drawn, Rows, type RowsHandle } from "./rows.tsx";
import { type Spot, useSpanCopy } from "./selection.ts";
import { wantedLine } from "./state.ts";
import { nameOf, parentOf } from "./tree.ts";
import { focusBody, NotShown, usePageKeys } from "./viewer-parts.tsx";
import "./repo.css";

const FILE_MS = 2_000;
const INDEXING_MS = 200;
const GIT_MS = 5_000;
const MB = 1024 * 1024;
const COPY_MAX = 16 * MB;
/** A Markdown file is rendered up to the first by itself, up to the second when asked. */
const MARKDOWN = { self: 2 * MB, asked: 32 * MB };
/** Lines read at once, and how many such blocks are kept. */
const BLOCK = 1_000;
const BLOCKS = 32;
/** `--height` of a line of code in the design. */
const LINE = 20;

export function useFolder(id: number): Folder | null | undefined {
  const { data, error } = useQuery("folders.all", null);
  return error ? null : data && (data.find((folder) => folder.id === id) ?? null);
}

export function FilePage({ route }: { route: FileRoute }) {
  const { t } = useApp();
  const folder = useFolder(route.folder);
  if (folder === null) return <PageState title={nameOf(route.path)} text={t("viewer.gone")} />;
  return folder && <FileOf folder={folder} path={route.path} page={route.from} />;
}

interface FileProps {
  folder: Folder;
  path: string;
  page: string | null;
}

/** The file now, looked at again while it is seen. One that disappears keeps what was read of it. */
function useFile(folder: number, path: string) {
  const [view, setView] = useState<FileView | null>(null);
  const [error, setError] = useState<WireError | null>(null);
  const reading = useRef(false);
  const read = useCallback(async () => {
    if (reading.current) return;
    reading.current = true;
    const result = await call("files.view", { folder, path });
    reading.current = false;
    if ("ok" in result) {
      setView((now) => (JSON.stringify(now) === JSON.stringify(result.ok) ? now : result.ok));
      setError(null);
    } else setError((now) => (JSON.stringify(now) === JSON.stringify(result.error) ? now : result.error));
  }, [folder, path]);
  useEffect(() => void read(), [read]);
  useLive(FILE_MS, read);
  const indexing = view?.kind === "text" && !view.done;
  // biome-ignore lint/correctness/useExhaustiveDependencies: again after each answer while the lines are counted
  useEffect(() => {
    if (!indexing) return;
    const timer = window.setTimeout(read, INDEXING_MS);
    return () => window.clearTimeout(timer);
  }, [indexing, view, read]);
  return { view, error, read, gone: view !== null && error?.data.problem === "ENOENT" };
}

/** What git says of the file. `inRepo`: its folder has a history. */
function useChange(folder: number, path: string) {
  const [state, setState] = useState<{ inRepo: boolean; change: ChangedFile | null }>({ inRepo: false, change: null });
  const read = async () => {
    const result = await call("git.change", { folder, path });
    // Git was slow or busy: what it said before stands.
    if ("error" in result && result.error.data.problem !== "not_a_repository") return;
    const next = "ok" in result ? { inRepo: true, change: result.ok } : { inRepo: false, change: null };
    setState((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again for another file
  useEffect(() => void read(), [folder, path]);
  useLive(GIT_MS, read);
  return state;
}

const isMarkdown = (path: string) => /\.(md|markdown)$/i.test(path);

function FileOf({ folder, path, page }: FileProps) {
  const { t, go, preferences, toast } = useApp();
  const { language } = preferences;
  const { view, error, read, gone } = useFile(folder.id, path);
  const { inRepo, change } = useChange(folder.id, path);
  const actions = useFileActions(folder, page, "file");
  const { open: openMenu, menu } = useFileMenu(actions, inRepo, "file");
  const [source, setSource] = useState(false);
  const [askedLarge, setAskedLarge] = useState(false);
  const [actual, setActual] = useState(false);
  const [goingTo, setGoingTo] = useState(false);
  const [all, setAll] = useState(false);
  const rows = useRef<RowsHandle>(null);
  const body = useRef<HTMLDivElement>(null);
  const ready = view !== null;
  useEffect(() => {
    if (ready) focusBody(body.current);
  }, [ready]);

  const text = view?.kind === "text" ? view : null;
  const markdown = text !== null && isMarkdown(path);
  const large = markdown && text.size > MARKDOWN.self && !askedLarge;
  const rendered = markdown && !source && !large && text.size <= MARKDOWN.asked;

  async function copyAll(size: number) {
    if (size > COPY_MAX) return toast(t("viewer.copy_too_large", { size: sizeText(language, size) }), "error");
    const result = await call("files.text", { folder: folder.id, path, max: COPY_MAX });
    if ("ok" in result && result.ok !== null) window.acta.copyText(result.ok);
    else toast(t("viewer.read_failed", { name: nameOf(path), reason: "" }).trim(), "error");
  }

  const article = useRef<HTMLElement>(null);
  /** Changes when the rendered page is another. */
  const [drawing, setDrawing] = useState(0);
  const { generation = 0, size: length = 0 } = text ?? {};
  /** Of its own: the same file may be open twice. */
  const viewer = useId();
  const lines = useMemo(
    (): Searched<LineMatch> => ({
      version: `${path}:${generation}:${length}`,
      async find(query) {
        const result = await call("files.find", { folder: folder.id, path, generation, query, viewer });
        return "ok" in result ? result.ok : null;
      },
      near: (matches) => fromRow(matches, rows.current?.seen().from ?? 0) % Math.max(1, matches.length),
      show: ([row]) => rows.current?.show(row, "middle"),
      drawn: (matches, at, length) => drawnLines(body.current, matches, at, length),
    }),
    [folder.id, path, generation, length, viewer],
  );
  const inPage = useMemo(
    (): Searched<Range> => ({
      version: String(drawing),
      find: (query) => ({ matches: findInPage(article.current, query), capped: false }),
      near(matches) {
        const top = article.current?.parentElement?.getBoundingClientRect().top ?? 0;
        return Math.max(
          0,
          matches.findIndex((match) => match.getBoundingClientRect().top >= top),
        );
      },
      show: (match) => match.startContainer.parentElement?.scrollIntoView({ block: "center" }),
      drawn: (matches, at) => ({ all: matches, current: matches[at] }),
    }),
    [drawing],
  );
  const lineFind = useFind(text && !rendered ? lines : null);
  const pageFind = useFind(text && rendered ? inPage : null);
  const find = rendered ? pageFind : lineFind;
  const focusText = () => body.current?.querySelector<HTMLElement>(".a-code, .r-document")?.focus();

  const asked = wantedLine.use();
  const isHere = asked !== null && sameRoute(asked.route, { page: "file", folder: folder.id, path, from: page });
  const wanted = isHere ? asked.line : null;
  const noLines = error !== null || (view !== null && (view.kind !== "text" || view.size === 0));
  const [marked, setMarked] = useState<number | null>(null);
  useEffect(() => {
    if (wanted === null) return;
    if (noLines) return wantedLine.set(null);
    if (!text) return;
    if (rendered) return setSource(true);
    // Its lines are still being counted.
    if (!rows.current || (text.lines < wanted && !text.done)) return;
    const row = Math.min(wanted, text.lines) - 1;
    rows.current.show(row, "middle");
    setMarked(row);
    wantedLine.set(null);
  }, [wanted, text, rendered, noLines]);
  // Closed before it could show it.
  const waits = useRef(isHere);
  waits.current = isHere;
  useEffect(
    () => () => {
      if (waits.current) wantedLine.set(null);
    },
    [],
  );

  const target = { path, isDir: false, changed: change !== null, gone };
  const startFind = () => {
    setAll(false);
    find.start();
  };
  useCommands({
    ...fileCommands(actions, target, inRepo, "file"),
    "viewer.find": text ? { run: startFind } : undefined,
    "viewer.go_to_line": text && !rendered ? { run: () => setGoingTo(true) } : undefined,
    "viewer.source": rendered ? { run: () => setSource(true) } : undefined,
    "viewer.rendered":
      markdown && source && !large && text.size <= MARKDOWN.asked ? { run: () => setSource(false) } : undefined,
    "viewer.fit": view?.kind === "image" && actual ? { run: () => setActual(false) } : undefined,
    "viewer.actual": view?.kind === "image" && !actual ? { run: () => setActual(true) } : undefined,
  });

  const copySpan = async (from: Spot, to: Spot) => {
    const spot = ({ row, column }: Spot) => ({ line: row, column });
    const asked = { folder: folder.id, path, generation, from: spot(from), to: spot(to) };
    const result = await call("files.span", asked);
    if ("ok" in result) {
      const span = result.ok;
      if ("text" in span) window.acta.copyText(span.text);
      else toast(t(span.problem === "changed" ? "viewer.selection_changed" : "viewer.selection_too_large"), "error");
    } else toast(t("viewer.read_failed", { name: nameOf(path), reason: readReason(t, result.error) }).trim(), "error");
  };

  usePageKeys((e) => {
    const key = e.key.toLowerCase();
    if (isMod(e) && !e.shiftKey && !e.altKey) {
      if (key === "a" && text && !rendered) setAll(true);
      else if (key === "c" && all && text) void copyAll(text.size);
      else return false;
      return true;
    }
    if (key === "0" && !e.altKey && view?.kind === "image") setActual(!actual);
    else if (key === "escape" && all) setAll(false);
    else return false;
    return true;
  });

  const startOver = () => {
    setAll(false);
    setMarked(null);
  };
  const size = view ? sizeText(language, view.size) : "";
  const facts = () => {
    if (text) return text.done ? `${t("viewer.lines", { n: text.lines })}, ${size}` : size;
    return view?.kind === "image" ? `${view.width} x ${view.height}, ${size}` : size;
  };
  const tools = (
    <>
      {goingTo && (
        <GoToLine
          onClose={() => {
            setGoingTo(false);
            focusText();
          }}
          onGo={(n) => text && rows.current?.show(Math.min(n, text.lines) - 1, "top")}
        />
      )}
      {change && !gone && (
        <span className="r-roomy">
          <Button variant="ghost" compact icon={FileDiff} onClick={() => void actions.showChanges(path)}>
            {t("files.show_changes")}
          </Button>
        </span>
      )}
      {view?.kind === "image" && (
        <Segmented
          label={t("attach.view")}
          value={actual ? "actual" : "fit"}
          options={[
            { value: "fit", label: t("attach.fit") },
            { value: "actual", label: t("attach.actual") },
          ]}
          onChange={(value) => setActual(value === "actual")}
        />
      )}
      {markdown && !large && text.size <= MARKDOWN.asked && (
        <Segmented
          label={t("attach.view")}
          value={source ? "source" : "rendered"}
          options={[
            { value: "rendered", label: t("viewer.rendered") },
            { value: "source", label: t("viewer.source") },
          ]}
          onChange={(value) => setSource(value === "source")}
        />
      )}
      {inRepo && <IconButton icon={History} compact label={t("files.history")} onClick={() => actions.history(path)} />}
      <IconButton
        icon={Ellipsis}
        compact
        label={t("common.more")}
        aria-haspopup="menu"
        onClick={(e) => void openMenu(target, e.currentTarget)}
      />
    </>
  );

  const notice = gone ? (
    <Notice tone="warning">{t("viewer.gone")}</Notice>
  ) : (
    large && (
      <Notice
        actions={
          text.size <= MARKDOWN.asked && (
            <Button variant="ghost" compact onClick={() => setAskedLarge(true)}>
              {t("viewer.show_rendered")}
            </Button>
          )
        }
      >
        {t("viewer.large_markdown")}
      </Notice>
    )
  );

  let content: ReactNode = null;
  if (error && !gone) {
    const why =
      error.data.problem === "outside"
        ? t("files.link_outside")
        : t("viewer.read_failed", { name: nameOf(path), reason: readReason(t, error) }).trim();
    content = <NotShown path={path} why={why} onRetry={() => void read()} />;
  } else if (view) {
    const open = { actions, program: view.program };
    switch (view.kind) {
      case "text":
        content =
          view.size === 0 ? (
            <PageState title={nameOf(path)} text={t("viewer.empty")} />
          ) : rendered ? (
            <Rendered
              folder={folder.id}
              path={path}
              article={article}
              onDrawn={() => setDrawing((n) => n + 1)}
              version={`${text?.generation}-${text?.size}`}
              onOpenPath={(named) => {
                const target = namedPath(folder.path, parentOf(path), named);
                if (target) go({ page: "file", folder: folder.id, path: target, from: page });
              }}
            />
          ) : (
            <Text
              folder={folder.id}
              path={path}
              view={view}
              rows={rows}
              marked={marked}
              onDrawn={lineFind.paint}
              onCopySpan={(from, to) => void copySpan(from, to)}
            />
          );
        break;
      case "image":
        content = <Picture folder={folder.id} path={path} view={view} actual={actual} />;
        break;
      case "too_large":
        content = <NotShown path={path} why={t("viewer.too_large", { size })} open={open} />;
        break;
      case "not_utf8":
        content = <NotShown path={path} why={t("viewer.not_utf8")} open={open} />;
        break;
      case "binary":
        content = <NotShown path={path} why={t("viewer.binary")} open={open} />;
        break;
      default:
        // A device or a pipe: nothing is offered for it.
        content = <NotShown path={path} why={t("viewer.binary")} />;
    }
  }
  return (
    <div ref={body} className="r-view" data-all={all ? "" : undefined} onPointerDown={startOver}>
      <Viewer
        folder={folderName(folder)}
        path={path}
        facts={
          view && (
            <>
              {facts()}
              {change && !gone && <span>{markOf(t, change.kind, change.from).word}</span>}
            </>
          )
        }
        find={find.open && find.bar(focusText)}
        tools={tools}
        notice={notice}
      >
        {content}
        {text && !text.done && !rendered && <FileNote>{t("viewer.indexing", { n: text.lines })}</FileNote>}
      </Viewer>
      {menu}
    </div>
  );
}

function GoToLine({ onGo, onClose }: { onGo: (line: number) => void; onClose: () => void }) {
  const { t } = useApp();
  const field = useRef<HTMLSpanElement>(null);
  useEffect(() => field.current?.querySelector("input")?.focus(), []);
  return (
    <span ref={field} className="r-goto">
      <TextField
        inputMode="numeric"
        placeholder={t("viewer.go_to_line")}
        aria-label={t("viewer.go_to_line")}
        onBlur={onClose}
        onKeyDown={(e) => {
          const line = Number(e.currentTarget.value.trim());
          if (e.key === "Enter" && Number.isSafeInteger(line) && line > 0) onGo(line);
          if (e.key !== "Enter" && e.key !== "Escape") return;
          e.preventDefault();
          onClose();
        }}
      />
    </span>
  );
}

// ---- text ----

type TextView = Extract<FileView, { kind: "text" }>;

interface Block {
  generation: number;
  lines: Line[];
  /** The file's size when its last line was in it: that line may have grown since. */
  end?: number;
}

interface TextProps {
  folder: number;
  path: string;
  view: TextView;
  rows: RefObject<RowsHandle | null>;
  /** The line a link led to. */
  marked: number | null;
  /** After other lines are in the page, or other words in them. */
  onDrawn: () => void;
  onCopySpan: (from: Spot, to: Spot) => void;
}

function Text({ folder, path, view, rows, marked, onDrawn, onCopySpan }: TextProps) {
  const { t } = useApp();
  const blocks = useRef(new Map<number, Block>());
  const asked = useRef(new Set<string>());
  const [range, setRange] = useState<Drawn>({ from: 0, to: 0, kept: [] });
  const [drawn, redraw] = useState(0);
  const { generation, lines, size, widest } = view;
  const colours = useFileColours(folder, path, generation, size);
  const now = useRef({ generation, range });
  now.current = { generation, range };
  // biome-ignore lint/correctness/useExhaustiveDependencies: after each of these is drawn
  useLayoutEffect(onDrawn, [onDrawn, range, drawn, generation, colours]);

  // An answer of an earlier render still counts, as long as the text is the same.
  useEffect(() => {
    const first = Math.floor(range.from / BLOCK);
    const last = Math.floor(Math.max(range.from, range.to - 1) / BLOCK);
    for (let n = first; n <= last && lines > 0; n++) {
      const expected = Math.min(BLOCK, lines - n * BLOCK);
      const block = blocks.current.get(n);
      const fresh = block?.generation === generation && (block.end === undefined || block.end === size);
      const key = `${generation}:${size}:${n}`;
      if ((fresh && block.lines.length >= expected) || asked.current.has(key)) continue;
      asked.current.add(key);
      void call("files.lines", { folder, path, generation, from: n * BLOCK, count: BLOCK }).then((result) => {
        asked.current.delete(key);
        // None: the file changed in between, and the next look at it says so.
        if (now.current.generation !== generation || !("ok" in result) || result.ok.length === 0) return;
        const isLast = n * BLOCK + result.ok.length >= lines;
        blocks.current.set(n, { generation, lines: result.ok, ...(isLast && { end: size }) });
        const seen = Math.floor(now.current.range.from / BLOCK);
        const far = [...blocks.current.keys()].sort((a, b) => Math.abs(b - seen) - Math.abs(a - seen));
        // A selection holds on to the text of its two ends.
        const held = new Set(now.current.range.kept.map((row) => Math.floor(row / BLOCK)));
        for (const old of far.slice(0, Math.max(0, far.length - BLOCKS))) {
          if (!held.has(old)) blocks.current.delete(old);
        }
        redraw((count) => count + 1);
      });
    }
  }, [folder, path, generation, lines, size, range]);

  const digits = String(lines).length;
  const box = useRef<HTMLDivElement>(null);
  const onCopy = useSpanCopy(box, onCopySpan);
  return (
    <div ref={box} className="r-view" onCopy={onCopy}>
      <Code digits={digits}>
        <Rows ref={rows} count={lines} height={LINE} minWidth={`calc(${widest + digits}ch + 64px)`} onDrawn={setRange}>
          {(i) => {
            const line = blocks.current.get(Math.floor(i / BLOCK))?.lines[i % BLOCK];
            return (
              <CodeLine key={i} number={i + 1} row={i} marked={i === marked}>
                {line && <LineText colours={colours} row={i} text={line.text} cut={line.cut ?? false} />}
                {line?.cut && <span className="r-cut">{t("viewer.line_cut")}</span>}
              </CodeLine>
            );
          }}
        </Rows>
      </Code>
    </div>
  );
}

// ---- Markdown ----

interface RenderedProps {
  folder: number;
  path: string;
  /** The page, once there is one, and after each change of it. */
  article: RefObject<HTMLElement | null>;
  onDrawn: () => void;
  /** Changes with the file. */
  version: string;
  onOpenPath: (path: string) => void;
}

function Rendered({ folder, path, article, onDrawn, version, onOpenPath }: RenderedProps) {
  const { t } = useApp();
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when the file changed
  useEffect(() => {
    let stale = false;
    void call("files.text", { folder, path, max: MARKDOWN.asked }).then((result) => {
      if (stale) return;
      const read = "ok" in result ? result.ok : null;
      if (read !== null) setText(read);
      setFailed(read === null);
    });
    return () => {
      stale = true;
    };
  }, [folder, path, version, tries]);
  const told = useRef(onDrawn);
  told.current = onDrawn;
  const ready = text !== null;
  // Code gets its colours, and pictures their place, after the text.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once the page is there
  useEffect(() => {
    if (!article.current) return;
    let timer = 0;
    const changes = new MutationObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => told.current(), 100);
    });
    told.current();
    changes.observe(article.current, { childList: true, characterData: true, subtree: true });
    return () => {
      window.clearTimeout(timer);
      changes.disconnect();
    };
  }, [ready]);
  const latest = useRef(onOpenPath);
  latest.current = onOpenPath;
  const open = useCallback((named: string) => latest.current(named), []);
  if (failed && text === null) {
    const why = t("viewer.read_failed", { name: nameOf(path), reason: "" }).trim();
    return <NotShown path={path} why={why} onRetry={() => setTries(tries + 1)} />;
  }
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region is read with the keyboard
    <section className="r-document a-selectable" tabIndex={0} aria-label={nameOf(path)}>
      {text !== null && (
        <article ref={article}>
          <Markdown text={text} role="document" onOpenPath={open} />
        </article>
      )}
    </section>
  );
}

// ---- images ----

type ImageView = Extract<FileView, { kind: "image" }>;

function Picture({ folder, path, view, actual }: { folder: number; path: string; view: ImageView; actual: boolean }) {
  const { t } = useApp();
  const [shown, setShown] = useState<{ url: string; stamp: string } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const { stamp, type, width, height } = view;
  useEffect(() => {
    let stale = false;
    void call("files.image", { folder, path }).then((result) => {
      if (stale) return;
      if (!("ok" in result) || result.ok === null) return setFailed(stamp);
      setShown({ url: URL.createObjectURL(new Blob([result.ok as BlobPart], { type })), stamp });
    });
    return () => {
      stale = true;
    };
  }, [folder, path, stamp, type]);
  // The one before is let go when another takes its place.
  useEffect(() => () => URL.revokeObjectURL(shown?.url ?? ""), [shown]);
  if (failed === stamp) return <NotShown path={path} why={t("viewer.image_failed")} />;
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region is read with the keyboard
    <section className="r-picture" data-actual={actual || undefined} tabIndex={0} aria-label={nameOf(path)}>
      {shown && (
        <img src={shown.url} width={width} height={height} alt={nameOf(path)} onError={() => setFailed(stamp)} />
      )}
    </section>
  );
}
