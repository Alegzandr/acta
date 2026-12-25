/** What a commit, or the work not committed, did to a file (docs/design/components-repo.md 5.R.7). */

import { ChevronDown, ChevronUp, Ellipsis } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { WireError } from "../../core/error.ts";
import { placesOf } from "../../core/files/find.ts";
import type { ChangedFile } from "../../core/git/repo.ts";
import { type Folder, folderName } from "../../core/model.ts";
import type { FileDiff, ImageChange, ImageSide } from "../../core/on-disk.ts";
import { sizeText } from "../../shared/i18n/size.ts";
import type { DiffRoute } from "../../shared/route.ts";
import { useKeys } from "../commands/hints.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import {
  Button,
  Code,
  Delta,
  DiffHunk,
  DiffLine,
  IconButton,
  ImageDiff,
  Notice,
  PageState,
  Viewer,
} from "../design/index.ts";
import { readReason } from "../disk-reason.ts";
import { DiffText, useDiffColours } from "./colours.tsx";
import { changesIn, type DiffRow, diffRows, GAP, LINE, textOf } from "./diff-rows.ts";
import { useFolder } from "./file.tsx";
import { fileCommands, useFileActions, useFileMenu } from "./file-menu.tsx";
import { markOf } from "./files.tsx";
import { drawnLines, type Found, fromRow, type LineMatch, type Searched, useFind } from "./find.tsx";
import { isMod } from "./frame.tsx";
import { short } from "./history.ts";
import { useLive } from "./live.ts";
import { Rows, type RowsHandle } from "./rows.tsx";
import { type Spot, spanOf, useSpanCopy } from "./selection.ts";
import { nameOf } from "./tree.ts";
import { focusBody, NotShown, usePageKeys } from "./viewer-parts.tsx";
import "./repo.css";

const CHANGES_MS = 5_000;
/** Lines left above a change that is gone to. */
const ABOVE = 3;
const FOUND_MAX = 10_000;

/** The next file is another page: it starts from what the one before knew. */
let lastList: { key: string; files: ChangedFile[] } = { key: "", files: [] };

/** The other files of the same commit, or of the work not committed, in the order they are listed. */
function useSiblings(folder: number, commit: string | null): ChangedFile[] {
  const key = `${folder}:${commit}`;
  const [files, setFiles] = useState<ChangedFile[]>(lastList.key === key ? lastList.files : []);
  useEffect(() => {
    let stale = false;
    void (async () => {
      const result =
        commit === null ? await call("git.uncommitted", { folder }) : await call("git.details", { folder, id: commit });
      if (stale || !("ok" in result)) return;
      const all = "files" in result.ok ? result.ok.files : result.ok;
      lastList = { key, files: all.filter(({ isDir }) => !isDir) };
      setFiles(lastList.files);
    })();
    return () => {
      stale = true;
    };
  }, [folder, commit, key]);
  return files;
}

export function DiffPage({ route }: { route: DiffRoute }) {
  const { t } = useApp();
  const folder = useFolder(route.folder);
  if (folder === null) return <PageState title={nameOf(route.file.path)} text={t("viewer.gone")} />;
  return folder && <DiffOf folder={folder} route={route} />;
}

function DiffOf({ folder, route }: { folder: Folder; route: DiffRoute }) {
  const { t, go, preferences, toast } = useApp();
  const keys = useKeys();
  const { commit, file, from } = route;
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const [error, setError] = useState<WireError | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const read = useCallback(async () => {
    const result = await call("git.diff", { folder: folder.id, commit, file });
    if ("ok" in result) {
      setDiff((now) => (JSON.stringify(now) === JSON.stringify(result.ok) ? now : result.ok));
      setError(null);
    } else setError(result.error);
  }, [folder.id, commit, file]);
  useEffect(() => void read(), [read]);
  // A commit never changes.
  useLive(CHANGES_MS, () => commit === null && read());
  const ready = diff !== null;
  useEffect(() => {
    if (ready) focusBody(body.current);
  }, [ready]);

  const drawn = useMemo(() => diff && diffRows(diff), [diff]);
  const rowsHandle = useRef<RowsHandle>(null);
  const rows = drawn?.rows;
  const actions = useFileActions(folder, from, "diff");
  const { open: openMenu, menu } = useFileMenu(actions, true, "diff");
  const { inFolder } = diff ?? {};
  const target = inFolder ? { path: inFolder, isDir: false, changed: true, gone: file.kind === "D" } : null;

  const drawing = useRef(0);
  const searched = useMemo(
    (): Searched<LineMatch> | null =>
      rows
        ? {
            // Other rows each time: their counts stay when a line is only edited.
            version: String(++drawing.current),
            find(query): Found<LineMatch> {
              const all = rows.flatMap((row, i) =>
                "line" in row ? placesOf(row.line.text, query).map((at): LineMatch => [i, at]) : [],
              );
              return { matches: all.slice(0, FOUND_MAX), capped: all.length > FOUND_MAX };
            },
            near: (matches) => fromRow(matches, rowsHandle.current?.seen().from ?? 0) % Math.max(1, matches.length),
            show: ([row]) => rowsHandle.current?.show(row, "middle"),
            drawn: (matches, at, length) => drawnLines(body.current, matches, at, length),
          }
        : null,
    [rows],
  );
  const find = useFind(searched);
  const colours = useDiffColours(route, diff);
  const { paint } = find;
  // The words of the lines are in other nodes then.
  // biome-ignore lint/correctness/useExhaustiveDependencies: after the colours are drawn
  useLayoutEffect(paint, [paint, colours]);

  // The change gone to last, as long as it is on screen; else what is on screen.
  const changes = useMemo(() => changesIn(rows ?? []), [rows]);
  const reached = useRef(-1);
  const goToChange = (by: 1 | -1) => {
    const seen = rowsHandle.current?.seen();
    if (!seen) return;
    const last = reached.current;
    const start = last >= seen.from && last < seen.to ? last : by > 0 ? seen.from - 1 : seen.to;
    const next = by > 0 ? changes.find((row) => row > start) : changes.findLast((row) => row < start);
    if (next === undefined) return;
    reached.current = next;
    rowsHandle.current?.show(Math.max(0, next - ABOVE), "top");
  };
  const siblings = useSiblings(folder.id, commit);
  const place = siblings.findIndex(({ path }) => path === file.path);
  const goToFile = (by: 1 | -1) => {
    const next = place === -1 ? undefined : siblings[place + by];
    return next && { run: () => go({ page: "diff", folder: folder.id, commit, file: next, from }) };
  };
  const startFind = () => {
    setAll(false);
    find.start();
  };
  useCommands({
    ...fileCommands(actions, target, true, "diff"),
    "viewer.find": rows && rows.length > 0 ? { run: startFind } : undefined,
    "diff.next_change": changes.length > 0 ? { run: () => goToChange(1) } : undefined,
    "diff.prev_change": changes.length > 0 ? { run: () => goToChange(-1) } : undefined,
    "diff.next_file": goToFile(1),
    "diff.prev_file": goToFile(-1),
    "diff.open_current": target && !target.gone ? { run: () => void openCurrent(target.path) } : undefined,
  });
  /** Of an old commit, the file may be gone since. */
  const openCurrent = async (path: string) => {
    const result = await call("files.exists", { folder: folder.id, path });
    if ("ok" in result && result.ok) actions.open(path);
    else toast(t("viewer.gone"), "error");
  };

  const [all, setAll] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const copy = useCallback(
    (from: Spot, to: Spot) => {
      if (rows) window.acta.copyText(spanOf(rows.length, (row) => textOf(rows[row] as DiffRow), from, to));
    },
    [rows],
  );
  const onCopy = useSpanCopy(box, copy);
  usePageKeys((e) => {
    const key = e.key.toLowerCase();
    const mod = isMod(e) && !e.shiftKey && !e.altKey;
    if (mod && key === "a" && rows) setAll(true);
    else if (mod && key === "c" && all && rows) window.acta.copyText(rows.map(textOf).join("\n"));
    else if (key === "escape" && all) setAll(false);
    else return false;
    return true;
  });

  const size = (bytes: number) => sizeText(preferences.language, bytes);
  const notShown = (why: string) => <NotShown path={file.path} why={why} />;

  let content: ReactNode = null;
  if (error) {
    content =
      error.data.problem === "not_downloaded" ? (
        notShown(t("diff.not_downloaded"))
      ) : (
        <NotShown
          path={file.path}
          why={t("viewer.read_failed", { name: nameOf(file.path), reason: readReason(t, error) }).trim()}
          onRetry={() => void read()}
        />
      );
  } else if (diff?.binary) {
    const { before = null, after = null } = diff.sizes ?? {};
    const one = after ?? before;
    const words =
      before !== null && after !== null
        ? t("diff.binary", { before: size(before), after: size(after) })
        : one === null
          ? t("viewer.binary")
          : t("diff.binary_one", { size: size(one) });
    content = isImage(file.path) ? (
      <Images
        {...{ folder: folder.id, commit, file, version: `${before}:${after}:${diff.stamp}` }}
        other={notShown(words)}
      />
    ) : (
      notShown(words)
    );
  } else if (diff && diff.hunks.length === 0) {
    const { modes } = diff;
    const change = modes && ` ${t("diff.before")} ${modes.before}, ${t("diff.after")} ${modes.after}.`;
    content = notShown(t("diff.no_content") + (change ?? ""));
  } else if (drawn) {
    const { rows, starts, digits, widest } = drawn;
    const minWidth = `calc(${widest + 2 * digits}ch + 96px)`;
    content = (
      <div ref={box} className="r-view" onCopy={onCopy}>
        <Code digits={digits}>
          <Rows ref={rowsHandle} count={rows.length} height={LINE} {...{ starts, minWidth }} onDrawn={find.paint}>
            {(i) => {
              const row = rows[i] as DiffRow;
              if ("line" in row) {
                const { kind, before, after } = row.line;
                return (
                  <DiffLine key={i} row={i} kind={kind} before={before} after={after}>
                    <DiffText colours={colours} line={row.line} />
                  </DiffLine>
                );
              }
              // In a box of its own: the design's margin would depend on the row drawn before it.
              return (
                <div key={i} data-row={i} style={{ paddingTop: row.gap ? GAP : 0 }}>
                  <DiffHunk>{row.hunk}</DiffHunk>
                </div>
              );
            }}
          </Rows>
        </Code>
      </div>
    );
  }
  const tools = (
    <>
      {changes.length > 0 && (
        <>
          <IconButton
            {...{ icon: ChevronUp, compact: true, label: t("diff.prev_change"), keys: keys("diff.prev_change") }}
            onClick={() => goToChange(-1)}
          />
          <IconButton
            {...{ icon: ChevronDown, compact: true, label: t("diff.next_change"), keys: keys("diff.next_change") }}
            onClick={() => goToChange(1)}
          />
        </>
      )}
      {target && (
        <IconButton
          {...{ icon: Ellipsis, compact: true, label: t("common.more") }}
          aria-haspopup="menu"
          onClick={(e) => void openMenu(target, e.currentTarget)}
        />
      )}
    </>
  );
  return (
    <div ref={body} className="r-view" data-all={all ? "" : undefined} onPointerDown={() => setAll(false)}>
      <Viewer
        folder={folderName(folder)}
        path={file.path}
        facts={
          <>
            <span>{commit ? short(commit) : t("commits.uncommitted")}</span>
            <span>{markOf(t, file.kind, file.from).word}</span>
            {diff && <Delta added={diff.added} removed={diff.removed} />}
          </>
        }
        find={find.open && find.bar(() => body.current?.querySelector<HTMLElement>(".a-code")?.focus())}
        tools={tools}
        notice={
          diff?.truncated && (
            <Notice
              actions={
                file.kind !== "D" &&
                inFolder && (
                  <Button
                    variant="ghost"
                    compact
                    onClick={() => go({ page: "file", folder: folder.id, path: inFolder, from })}
                  >
                    {t("diff.open_file")}
                  </Button>
                )
              }
            >
              {t("diff.truncated")}
            </Notice>
          )
        }
      >
        {content}
      </Viewer>
      {menu}
    </div>
  );
}

// ---- images ----

const isImage = (path: string) => /\.(png|jpe?g|gif|webp|bmp)$/i.test(path);

interface ImagesProps {
  folder: number;
  commit: string | null;
  file: ChangedFile;
  /** Changes with the file on the disk. */
  version: string;
  /** Shown when it is not an image after all. */
  other: ReactNode;
}

/** Both versions, side by side. */
function Images({ folder, commit, file, version, other }: ImagesProps) {
  const { t } = useApp();
  const [shown, setShown] = useState<ImageChange | "none" | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when the file changed
  useEffect(() => {
    let stale = false;
    void call("git.images", { folder, commit, file }).then((result) => {
      if (!stale) setShown(("ok" in result && result.ok) || "none");
    });
    return () => {
      stale = true;
    };
  }, [folder, commit, file, version]);
  if (shown === null) return null;
  if (shown === "none") return other;
  const { before, after } = shown;
  return (
    <ImageDiff
      before={before && <Version side={before} name={t("diff.before")} />}
      after={after && <Version side={after} name={t("diff.after")} />}
      beforeLabel={t("diff.before")}
      afterLabel={t("diff.after")}
    />
  );
}

function Version({ side, name }: { side: ImageSide; name: string }) {
  const { t, preferences } = useApp();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
    if (!side.bytes) return;
    const made = URL.createObjectURL(new Blob([side.bytes as BlobPart], { type: side.type }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [side]);
  const size = sizeText(preferences.language, side.size);
  if (!side.bytes) return <p className="r-image-note">{t("viewer.too_large", { size })}</p>;
  if (failed) return <p className="r-image-note">{t("viewer.image_failed")}</p>;
  return (
    <>
      <span className="r-image">
        {url && <img src={url} alt={name} width={side.width} height={side.height} onError={() => setFailed(true)} />}
      </span>
      <span className="r-image-note a-num">{`${side.width} x ${side.height}, ${size}`}</span>
    </>
  );
}
