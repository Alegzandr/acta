/** What a commit, or the work not committed, did to a file (docs/design/components-repo.md 5.R.7). */
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { WireError } from "../../core/error.ts";
import type { Diff, DiffLine as Line } from "../../core/git/repo.ts";
import { type Folder, folderName } from "../../core/model.ts";
import type { FileDiff } from "../../core/on-disk.ts";
import { sizeText } from "../../shared/i18n/size.ts";
import type { DiffRoute } from "../../shared/route.ts";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import { Button, Code, Delta, DiffHunk, DiffLine, Notice, PageState, Viewer } from "../design/index.ts";
import { short } from "./details.tsx";
import { useFolder } from "./file.tsx";
import { markOf } from "./files.tsx";
import { useLive } from "./live.ts";
import { Rows } from "./rows.tsx";
import { nameOf } from "./tree.ts";
import { columnsOf, focusBody, NotShown } from "./viewer-parts.tsx";
import "./repo.css";

const CHANGES_MS = 5_000;
const LINE = 20;
const HUNK = 28;
/** Between a line and the hunk after it. */
const GAP = 8;

export function DiffPage({ route }: { route: DiffRoute }) {
  const { t } = useApp();
  const folder = useFolder(route.folder);
  if (folder === null) return <PageState title={nameOf(route.file.path)} text={t("viewer.gone")} />;
  return folder && <DiffOf folder={folder} route={route} />;
}

type Row = { hunk: string; gap: boolean } | { line: Line };

/** Hunks and their lines one after the other, and where each starts. */
export function diffRows({ hunks }: Pick<Diff, "hunks">) {
  const rows: Row[] = [];
  const starts = [0];
  let digits = 1;
  let widest = 0;
  const add = (row: Row, height: number) => {
    rows.push(row);
    starts.push((starts.at(-1) ?? 0) + height);
  };
  for (const { header, lines } of hunks) {
    const gap = rows.length > 0;
    add({ hunk: header, gap }, HUNK + (gap ? GAP : 0));
    for (const line of lines) {
      add({ line }, LINE);
      digits = Math.max(digits, String(Math.max(line.before ?? 0, line.after ?? 0)).length);
      widest = Math.max(widest, columnsOf(line.text));
    }
  }
  return { rows, starts, digits, widest };
}

function DiffOf({ folder, route }: { folder: Folder; route: DiffRoute }) {
  const { t, go, preferences } = useApp();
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
          why={t("viewer.read_failed", { name: nameOf(file.path), reason: error.message })}
          onRetry={() => void read()}
        />
      );
  } else if (diff?.binary) {
    const { before = null, after = null } = diff.sizes ?? {};
    const one = after ?? before;
    if (before !== null && after !== null) {
      content = notShown(t("diff.binary", { before: size(before), after: size(after) }));
    } else content = notShown(one === null ? t("viewer.binary") : t("diff.binary_one", { size: size(one) }));
  } else if (diff && diff.hunks.length === 0) {
    const { modes } = diff;
    const change = modes && ` ${t("diff.before")} ${modes.before}, ${t("diff.after")} ${modes.after}.`;
    content = notShown(t("diff.no_content") + (change ?? ""));
  } else if (drawn) {
    const { rows, starts, digits, widest } = drawn;
    content = (
      <Code digits={digits}>
        <Rows count={rows.length} height={LINE} starts={starts} minWidth={`calc(${widest + 2 * digits}ch + 96px)`}>
          {(i) => {
            const row = rows[i] as Row;
            if ("line" in row) {
              const { kind, before, after, text } = row.line;
              return (
                <DiffLine key={i} kind={kind} before={before} after={after}>
                  {text}
                </DiffLine>
              );
            }
            // In a box of its own: the design's margin would depend on the row drawn before it.
            return (
              <div key={i} style={{ paddingTop: row.gap ? GAP : 0 }}>
                <DiffHunk>{row.hunk}</DiffHunk>
              </div>
            );
          }}
        </Rows>
      </Code>
    );
  }
  const { inFolder } = diff ?? {};
  return (
    <div ref={body} className="r-view">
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
    </div>
  );
}
