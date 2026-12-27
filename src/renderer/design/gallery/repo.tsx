import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Ellipsis,
  FileDiff,
  FolderSymlink,
  FolderTree,
  GitBranch,
  GitGraph,
  Search,
} from "lucide-react";
import { useState } from "react";
import {
  ChangedFile,
  CommitDetails,
  CommitRow,
  CommitsView,
  Delta,
  type GraphLine,
  type GraphRow,
  type Ref,
} from "../components/commits";
import { Button, Icon, IconButton, TextField } from "../components/controls";
import { FileNote, FileRow, type GitMark, ToolView } from "../components/files";
import { Sheet, TabStrip } from "../components/shell";
import { Code, DiffHunk, DiffLine, Viewer } from "../components/viewer";
import { useStrings } from "../strings";

const nothing = () => {};

const through = (lane: number, mine = false): GraphLine => ({ part: "through", lane, mine });
const into = (lane: number, mine = false): GraphLine => ({ part: "in", lane, mine });
const out = (lane: number, mine = false): GraphLine => ({ part: "out", lane, mine });

type SampleCommit = {
  graph: GraphRow;
  subject: string;
  author: string;
  date?: string;
  hash?: string;
  refs?: Ref[];
};

const COMMITS: SampleCommit[] = [
  { graph: { lane: 0, node: "changes", lines: [out(0)] }, subject: "", author: "3" },
  {
    graph: { lane: 0, node: "head", mine: true, lines: [into(0), out(0, true)] },
    subject: "Fix resize on DPI change",
    author: "Alexandre",
    date: "2 h ago",
    hash: "a1b2c3d",
    refs: [{ name: "main", kind: "branch", head: true, upstream: "main and origin/main" }],
  },
  {
    graph: { lane: 0, node: "merge", mine: true, lines: [into(0, true), out(0, true), out(1)] },
    subject: "Merge branch scrollback",
    author: "Claude Code",
    date: "5 h ago",
    hash: "9f8e7d6",
  },
  {
    graph: { lane: 1, node: "commit", lines: [into(1), out(1), through(0, true)] },
    subject: "Keep 10,000 lines of scrollback",
    author: "Claude Code",
    date: "6 h ago",
    hash: "4c3b2a1",
    refs: [{ name: "scrollback", kind: "branch" }],
  },
  {
    graph: { lane: 0, node: "commit", mine: true, lines: [into(0, true), out(0, true), through(1)] },
    subject: "Add the PTY reader",
    author: "Alexandre",
    date: "Yesterday",
    hash: "77aa001",
  },
  {
    graph: { lane: 1, node: "commit", lines: [into(1), out(0), through(0, true)] },
    subject: "Measure the cell once a font",
    author: "Claude Code",
    date: "Yesterday",
    hash: "31d0c9e",
  },
  {
    graph: { lane: 0, node: "commit", mine: true, lines: [into(0, true), out(0, true)] },
    subject: "Release 0.5.0",
    author: "Alexandre",
    date: "12 Nov 2026",
    hash: "5e6f7a8",
    refs: [{ name: "v0.5.0", kind: "tag" }],
  },
];

export function SampleCommits() {
  const t = useStrings();
  const [selected, setSelected] = useState(1);
  const [opened, setOpened] = useState(false);
  const [width, setWidth] = useState<number | undefined>(undefined);
  const modified: GitMark = { letter: "M", word: t("files.status.modified") };
  return (
    <Sheet
      label={t("view.commits")}
      strip={
        <TabStrip
          label={t("view.commits")}
          active="commits"
          onSelect={nothing}
          onClose={nothing}
          tabs={[
            { id: "commits", title: t("view.commits"), icon: GitGraph, view: true },
            { id: "files", title: t("view.files"), icon: FolderTree, view: true },
          ]}
        >
          <IconButton icon={Ellipsis} compact label={t("common.more")} />
        </TabStrip>
      }
    >
      <CommitsView
        opened={opened}
        onBack={() => setOpened(false)}
        detailsWidth={width}
        onResize={(delta) => setWidth((now) => Math.min(520, Math.max(300, (now ?? 400) - delta)))}
        onResetWidth={() => setWidth(undefined)}
        tools={
          <>
            <button type="button" className="a-chip">
              <Icon of={GitBranch} />
              {t("commits.all_branches")}
              <Icon of={ChevronDown} />
            </button>
            <TextField icon={Search} placeholder={t("commits.filter_placeholder")} />
          </>
        }
        details={
          <CommitDetails
            subject="Fix resize on DPI change"
            body="The grid used logical pixels when the window moved to another screen. It now asks the window for its scale at each resize."
            author="Alexandre"
            date="22 Dec 2026, 14:05"
            committer={t("commits.committed_by", { name: "Claude Code" })}
            hash="a1b2c3d4e5f60718293a4b5c6d7e8f9012345678"
            onCopyHash={nothing}
            parents={["9f8e7d6"]}
            onParent={nothing}
            refs={COMMITS[1]?.refs ?? []}
            filesTitle={t("commits.files_changed", { n: 3 })}
            added={42}
            removed={7}
          >
            <ChangedFile
              mark={modified}
              name="grid.ts"
              folder="src/terminal"
              size={<Delta added={30} removed={5} />}
              onOpen={nothing}
            />
            <ChangedFile
              mark={{ letter: "A", word: t("files.status.added") }}
              name="scale.ts"
              folder="src/terminal"
              size={<Delta added={12} removed={0} />}
              onOpen={nothing}
            />
            <ChangedFile
              mark={modified}
              name="package.json"
              folder=""
              size={<Delta added={0} removed={2} />}
              onOpen={nothing}
            />
          </CommitDetails>
        }
      >
        {COMMITS.map((commit, i) => (
          <CommitRow
            key={commit.hash ?? "changes"}
            {...commit}
            subject={commit.subject || t("commits.uncommitted")}
            lanes={2}
            label={`${t("commits.commit")}, ${commit.hash}, ${commit.subject}, ${commit.author}`}
            selected={i === selected}
            onOpen={() => {
              setSelected(i);
              setOpened(true);
            }}
          />
        ))}
      </CommitsView>
    </Sheet>
  );
}

export function SampleFiles() {
  const t = useStrings();
  const modified: GitMark = { letter: "M", word: t("files.status.modified") };
  const untracked: GitMark = { letter: "U", word: t("files.status.untracked") };
  return (
    <Sheet
      label={t("view.files")}
      strip={
        <TabStrip
          label={t("view.files")}
          active="files"
          onSelect={nothing}
          onClose={nothing}
          tabs={[
            { id: "files", title: t("view.files"), icon: FolderTree, view: true },
            { id: "commits", title: t("view.commits"), icon: GitGraph, view: true },
          ]}
        >
          <IconButton icon={Ellipsis} compact label={t("common.more")} />
        </TabStrip>
      }
    >
      <ToolView tools={<TextField icon={Search} placeholder={t("files.filter_placeholder")} />}>
        <div role="tree" aria-label={t("view.files")}>
          <FileRow name=".github" open={false} onOpen={nothing} />
          <FileRow name="assets" icon={FolderSymlink} open={false} onOpen={nothing} />
          <FileRow name="src" open onOpen={nothing} />
          <FileRow name="core" depth={1} open={false} onOpen={nothing} />
          <FileRow name="terminal" depth={1} open onOpen={nothing} />
          <FileRow name="fixtures" depth={2} open onOpen={nothing} />
          <FileNote depth={3}>{t("files.empty_folder")}</FileNote>
          <FileRow name="grid.ts" depth={2} mark={modified} selected focused onOpen={nothing} />
          <FileRow name="pty.ts" depth={2} onOpen={nothing} />
          <FileRow
            name="session.ts"
            depth={2}
            mark={{ letter: "C", word: t("files.status.conflict") }}
            onOpen={nothing}
          />
          <FileRow name="scale.ts" depth={2} mark={untracked} onOpen={nothing} />
          <FileRow name="node_modules" open={false} dim onOpen={nothing} />
          <FileRow name="CLAUDE.md" onOpen={nothing} />
          <FileRow name="package.json" mark={modified} onOpen={nothing} />
          <FileRow name={<mark>README.md</mark>} path="docs/design" onOpen={nothing} />
        </div>
      </ToolView>
    </Sheet>
  );
}

export function SampleDiff() {
  const t = useStrings();
  return (
    <Viewer
      folder="acta"
      path="src/terminal/grid.ts"
      facts={
        <>
          {t("files.status.modified")}
          <Delta added={30} removed={5} />
        </>
      }
      tools={
        <>
          <IconButton icon={ChevronUp} compact label={t("diff.prev_change")} keys="Shift+F7" />
          <IconButton icon={ChevronDown} compact label={t("diff.next_change")} keys="F7" />
          <IconButton icon={ArrowUp} compact label={t("attach.prev")} keys="Alt+Up" />
          <IconButton icon={ArrowDown} compact label={t("attach.next")} keys="Alt+Down" />
          <Button variant="ghost" icon={FileDiff}>
            {t("diff.open_current")}
          </Button>
          <IconButton icon={Ellipsis} compact label={t("common.more")} />
        </>
      }
    >
      <Code digits={3}>
        <DiffHunk>@@ -40,7 +40,9 @@ resize(size: Size): void</DiffHunk>
        <DiffLine kind="context" before={40} after={40}>
          {"    const cols = Math.floor(size.width / this.cell.width);"}
        </DiffLine>
        <DiffLine kind="removed" before={41}>
          {"    const rows = Math.floor(size.height / this.cell.height);"}
        </DiffLine>
        <DiffLine kind="added" after={41}>
          {"    const scale = this.window.scaleFactor();"}
        </DiffLine>
        <DiffLine kind="added" after={42}>
          {"    const rows = Math.floor((size.height * scale) / this.cell.height);"}
        </DiffLine>
        <DiffLine kind="context" before={42} after={43}>
          {"    this.pty.resize(cols, rows);"}
        </DiffLine>
        <DiffLine kind="context" before={43} after={44}>
          {"  }"}
        </DiffLine>
        <DiffHunk>@@ -112,4 +114,5 @@ reflow(cols: number, rows: number): void</DiffHunk>
        <DiffLine kind="context" before={112} after={114}>
          {"    for (const line of this.lines) {"}
        </DiffLine>
        <DiffLine kind="removed" before={113}>
          {"      height += line.wrapped ? 1 : 2;"}
        </DiffLine>
        <DiffLine kind="added" after={115}>
          {"      // The prompt is one line, wrapped or not."}
        </DiffLine>
        <DiffLine kind="added" after={116}>
          {"      height += 1;"}
        </DiffLine>
        <DiffLine kind="context" before={114} after={117}>
          {"    }"}
        </DiffLine>
      </Code>
    </Viewer>
  );
}
