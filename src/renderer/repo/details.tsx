/** What a commit, or the work not committed, holds: read beside the list. */
import { useEffect, useRef, useState } from "react";
import type { WireError } from "../../core/error.ts";
import type { ChangedFile as Change, CommitDetails as Details } from "../../core/git/repo.ts";
import type { Folder } from "../../core/model.ts";
import { clockTime, dateText } from "../../shared/i18n/time.ts";
import { useApp } from "../context.ts";
import { call } from "../data.ts";
import { ChangedFile, CommitDetails, Delta, PageState, type Ref, tip } from "../design/index.ts";
import { markOf } from "./files.tsx";
import { useSlow } from "./frame.tsx";
import { short } from "./history.ts";
import { useLive } from "./live.ts";
import { Rows } from "./rows.tsx";
import { nameOf, parentOf } from "./tree.ts";

/** The row under the cursor: a commit's id, or the work not committed. */
export type Pick = string;
export const CHANGES: Pick = "changes";

type Shown = { pick: Pick; error?: WireError; commit?: Details; files?: Change[] };

const REST_MS = 150;
const CHANGES_MS = 5_000;
/** Commits kept, and the files they changed all together. */
const KEPT = { commits: 100, files: 20_000 };

/** Read once the cursor rests on it. What was shown stays until the answer. */
function useDetails(folder: number, pick: Pick | null, changed: number | null): Shown | null {
  const [shown, setShown] = useState<Shown | null>(null);
  const cache = useRef(new Map<Pick, Shown>());
  const wanted = useRef(pick);
  wanted.current = pick;

  async function read(of: Pick): Promise<void> {
    let next: Shown;
    if (of === CHANGES) {
      const result = await call("git.uncommitted", { folder });
      next = { pick: of, ...("ok" in result ? { files: result.ok } : { error: result.error }) };
    } else {
      const result = await call("git.details", { folder, id: of });
      next = {
        pick: of,
        ...("ok" in result ? { commit: result.ok, files: result.ok.files } : { error: result.error }),
      };
      // A commit never changes.
      if (!next.error) cache.current.set(of, next);
      let files = [...cache.current.values()].reduce((sum, kept) => sum + (kept.files?.length ?? 0), 0);
      for (const [oldest, kept] of cache.current) {
        if (cache.current.size <= KEPT.commits && files <= KEPT.files) break;
        cache.current.delete(oldest);
        files -= kept.files?.length ?? 0;
      }
    }
    if (wanted.current === of) setShown((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when these change
  useEffect(() => {
    if (pick === null) return setShown(null);
    const known = cache.current.get(pick);
    if (known) return setShown(known);
    const timer = window.setTimeout(() => void read(pick), REST_MS);
    return () => window.clearTimeout(timer);
  }, [folder, pick, pick === CHANGES && changed]);
  useLive(CHANGES_MS, () => pick === CHANGES && read(CHANGES));
  return shown;
}

interface PaneProps {
  folder: Folder;
  page: string;
  pick: Pick | null;
  changed: number | null;
  refs: Ref[];
  onParent: (id: string) => void;
}

export function DetailsPane({ folder, page, pick, changed, refs, onParent }: PaneProps) {
  const { t, go, preferences } = useApp();
  const shown = useDetails(folder.id, pick, changed);
  const slow = useSlow(pick !== null && shown?.pick !== pick);
  if (pick === null || !shown || slow) return slow && <PageState title={t("files.loading")} />;
  if (shown.error || !shown.files) {
    return <PageState title={t("commits.failed", { message: shown.error?.message ?? "" })} />;
  }
  const { commit, files } = shown;
  const list = (
    <Rows count={files.length} height={28}>
      {(i) => {
        const file = files[i] as Change;
        const mark = markOf(t, file.kind, file.from);
        return (
          <div key={file.path} className="r-changed" {...tip(file.from ? mark.word : file.path)}>
            <ChangedFile
              mark={mark}
              name={nameOf(file.path)}
              folder={parentOf(file.path)}
              size={sizeOf(file, commit !== undefined, t("diff.binary_short"))}
              onOpen={() => {
                if (file.isDir) return;
                go({ page: "diff", folder: folder.id, commit: commit?.id ?? null, file, from: page });
              }}
            />
          </div>
        );
      }}
    </Rows>
  );
  const added = files.reduce((sum, { stats }) => sum + (stats?.added ?? 0), 0);
  const removed = files.reduce((sum, { stats }) => sum + (stats?.removed ?? 0), 0);
  const title = t("commits.files_changed", { n: files.length });
  if (!commit) {
    return (
      <div className="a-commit-read">
        <h2 className="a-commit-title">{t("commits.uncommitted")}</h2>
        <h3 className="a-commit-files">
          {title}
          <Delta added={added} removed={removed} />
        </h3>
        <div className="a-items">{list}</div>
      </div>
    );
  }
  const { parents } = commit;
  const [first] = parents;
  const when = { date: dateText(preferences.language, new Date(commit.time)), time: clockTime(commit.time) };
  return (
    <CommitDetails
      subject={commit.subject}
      body={commit.body.trim() || undefined}
      author={commit.author}
      date={t("time.datetime", when)}
      committer={commit.committer !== commit.author ? t("commits.committed_by", { name: commit.committer }) : undefined}
      hash={commit.id}
      onCopyHash={() => window.acta.copyText(commit.id)}
      parents={parents.map(short)}
      onParent={(hash) => onParent(parents.find((id) => id.startsWith(hash)) ?? "")}
      refs={refs}
      filesTitle={title}
      added={added}
      removed={removed}
      note={first && parents.length > 1 ? t("diff.first_parent", { hash: short(first) }) : undefined}
    >
      {list}
    </CommitDetails>
  );
}

function sizeOf({ stats, kind }: Change, committed: boolean, binary: string) {
  if (stats) return <Delta {...stats} />;
  // Git does not count a file it does not know yet.
  return kind === "A" && !committed ? null : <span className="a-delta">{binary}</span>;
}
