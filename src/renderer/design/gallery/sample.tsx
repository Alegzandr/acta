import {
  CircleCheck,
  CircleHelp,
  CirclePause,
  CirclePlus,
  Clock,
  ClockAlert,
  FolderOpen,
  Hourglass,
  Palette as PaletteIcon,
  Signpost,
  SquareTerminal,
  UserRound,
} from "lucide-react";
import { useState } from "react";
import { DueText, type Status, StatusBadge, StatusGlyph } from "../components/marks";
import { Palette, type PaletteGroup } from "../components/overlay";
import { AddFact, Fact, PageHead, PageState, SessionButton } from "../components/page";
import type { TopicRow, TopicSort } from "../components/table";
import type { TimelineDay } from "../components/timeline";
import { ProjectPage, type TopicFilter } from "../screens/project";
import { type EntryFilter, Knowledge, type Question, TopicPage } from "../screens/topic";
import { useStrings } from "../strings";
import { SampleStart } from "./asks";

const nothing = () => {};
const CLAUDE = { kind: "claude", name: "Claude Code" } as const;
const ALEXANDRE = { kind: "human", name: "Alexandre" } as const;

const DAYS: TimelineDay[] = [
  {
    label: "Today",
    entries: [
      {
        id: "e9",
        kind: "progress",
        unread: true,
        author: CLAUDE,
        time: "15:12",
        fullTime: "24 Dec 2026, 15:12",
        body: (
          <p>
            Resize now reflows the grid; the last row is still cut when the panel is under 12 rows. The cause is in{" "}
            <code>grid.reflow</code>, which counts the prompt line twice.
          </p>
        ),
      },
      {
        id: "e8",
        kind: "progress",
        unread: true,
        author: CLAUDE,
        time: "14:40",
        fullTime: "24 Dec 2026, 14:40",
        body: <p>Scrollback keeps its position across a resize. Covered by 6 new tests.</p>,
      },
      {
        id: "e7",
        kind: "decision",
        author: ALEXANDRE,
        time: "14:05",
        fullTime: "24 Dec 2026, 14:05",
        body: (
          <p>
            One terminal session per project. Navigating never restarts it; <strong>Restart here</strong> does.
          </p>
        ),
      },
      {
        id: "e6",
        kind: "event",
        time: "14:02",
        fullTime: "24 Dec 2026, 14:02",
        text: "Status set to Active by Alexandre",
        status: "active",
      },
    ],
  },
  {
    label: "Yesterday",
    entries: [
      {
        id: "e5",
        kind: "discussion",
        author: ALEXANDRE,
        time: "18:20",
        fullTime: "23 Dec 2026, 18:20",
        body: <p>Check the ConPTY minimum before the release.</p>,
      },
      {
        id: "e4",
        kind: "progress",
        author: CLAUDE,
        time: "16:31",
        fullTime: "23 Dec 2026, 16:31",
        body: (
          <>
            <p>ConPTY spike merged. What it settled:</p>
            <ul>
              <li>the minimum is Windows 10 1809;</li>
              <li>the shell starts in the project's folder;</li>
              <li>output is read on its own thread, 8 KB at a time.</li>
            </ul>
          </>
        ),
      },
      {
        id: "e3",
        kind: "decision",
        author: CLAUDE,
        time: "11:02",
        fullTime: "23 Dec 2026, 11:02",
        body: <p>Keep scrollback in a ring buffer: resizing rewraps it, and memory stays flat over a long session.</p>,
      },
    ],
  },
  {
    label: "Monday 21 December",
    entries: [
      {
        id: "e2",
        kind: "progress",
        author: CLAUDE,
        time: "10:12",
        fullTime: "21 Dec 2026, 10:12",
        body: <p>First shell spawned on Windows, macOS and Linux.</p>,
      },
      {
        id: "e1",
        kind: "event",
        time: "09:02",
        fullTime: "21 Dec 2026, 09:02",
        text: "Claude Code created this topic",
        status: "draft",
      },
    ],
  },
];

const QUESTIONS: Question[] = [
  {
    id: "Q-3",
    text: "Can we keep the v1 export format until March, or must both formats ship together?",
    asked: "Marie",
    due: { text: "Overdue by 3 days", state: "late" },
  },
  {
    id: "Q-4",
    text: "Which Windows versions must the installer support, given that the terminal relies on ConPTY?",
    asked: "Legal team",
    due: { text: "Answer by 4 Jan", state: "later" },
    unread: true,
  },
];

export function SampleTopic() {
  const t = useStrings();
  const [filter, setFilter] = useState<EntryFilter>("all");
  const days = DAYS.map((d) => ({ ...d, entries: d.entries.filter((e) => filter === "all" || e.kind === filter) }));
  return (
    <TopicPage
      head={
        <PageHead
          crumbs={[
            { label: "Acta", onOpen: nothing },
            { label: "Terminal", onOpen: nothing },
          ]}
          id="T-5"
          title="Embed the terminal bound to the project"
          actions={<SessionButton state="working" onClick={nothing} />}
          facts={
            <>
              <Fact onEdit={nothing} tooltip={t("tree.set_status")} keys="S">
                <StatusBadge status="active" label={t("status.active")} />
              </Fact>
              <Fact onEdit={nothing} label={t("prop.due")}>
                <DueText due={{ text: "15 Jan 2027", state: "later" }} />
              </Fact>
              <Fact onEdit={nothing} icon={UserRound} label={t("prop.report_to")}>
                Marie
              </Fact>
              <Fact onEdit={nothing} icon={FolderOpen}>
                acta
              </Fact>
              <AddFact label={t("prop.add_due")} keys="D" onAdd={nothing} />
            </>
          }
        />
      }
      state={{
        body: (
          <p>
            Rendering and input work on Windows. Resize still drops the last row when the panel is short; the fix is in
            progress.
          </p>
        ),
        updated: "Updated 2 h ago",
      }}
      description={
        <p>
          Run Claude Code inside Acta, in the project directory, so the tracker and the agent share one window. Leaving
          the page must never stop a session.
        </p>
      }
      days={days.filter((d) => d.entries.length > 0)}
      newEntries={2}
      filter={filter}
      counts={{ all: 9, progress: 4, decision: 2, discussion: 1 }}
      onFilter={setFilter}
      onEntryMenu={nothing}
      questions={QUESTIONS}
      onQuestion={nothing}
      onAnswered={nothing}
      knowledge={
        <Knowledge
          items={[
            {
              id: "K-1",
              kind: "document",
              title: "Resize protocol",
              summary: "How the grid reflows; read before touching it",
              updated: "2 h ago",
              unread: true,
            },
            {
              id: "K-2",
              kind: "memory",
              title: "ConPTY minimum",
              summary: "Needs Windows 10 1809 or later",
              updated: "Mon",
            },
            {
              id: "K-3",
              kind: "memory",
              title: "One session per project",
              summary: "Navigating never restarts the terminal",
              updated: "Tue",
            },
          ]}
          more={t("kb.more_inherited.project", { n: 1, name: "Acta" })}
          onOpen={nothing}
        />
      }
    />
  );
}

export function SampleProject({ empty }: { empty?: boolean }) {
  const t = useStrings();
  const [filter, setFilter] = useState<TopicFilter>("open");
  const [sort, setSort] = useState<TopicSort | undefined>(undefined);
  const row = (id: string, title: string, status: Status, rest: Partial<TopicRow>): TopicRow => ({
    id,
    title,
    status,
    statusLabel: t(`status.${status}`),
    updated: "Mon",
    ...rest,
  });
  const group = (id: string, title: string, done: number, total: number, rows: TopicRow[]) => ({
    id,
    title,
    done,
    total,
    progress: t("table.group_progress", { done, total }),
    open: true,
    rows,
  });
  return (
    <ProjectPage
      head={
        <PageHead
          title="Acta"
          actions={<SessionButton onClick={nothing} />}
          facts={
            <>
              <Fact onEdit={nothing} icon={FolderOpen}>
                acta
              </Fact>
              <AddFact label={t("prop.add_due")} keys="D" onAdd={nothing} />
            </>
          }
        />
      }
      figures={
        empty
          ? undefined
          : [
              { id: "done", label: t("status.done"), value: 5, of: "/ 13" },
              { id: "blocked", label: t("status.blocked"), value: 1, onOpen: nothing },
              {
                id: "overdue",
                label: t("table.filter.overdue"),
                value: 1,
                pressed: filter === "overdue",
                onOpen: () => setFilter("overdue"),
              },
              { id: "questions", label: t("section.questions"), value: 6, onOpen: nothing },
            ]
      }
      attention={[
        {
          id: "blocked",
          icon: CirclePause,
          text: "Terminal scrollback",
          detail: "Waiting on the grid rewrite",
          badge: { tone: "warning", text: t("status.blocked") },
        },
        {
          id: "late",
          icon: ClockAlert,
          text: "Encrypted backups",
          detail: "Storage, due 22 Dec",
          badge: { tone: "danger", text: t("due.overdue", { n: 2 }) },
        },
        {
          id: "questions",
          icon: CircleHelp,
          text: "2 questions past their answer date",
          detail: "Oldest asked to Marie",
        },
        { id: "idle", icon: Hourglass, text: "3 active topics idle for 7 days" },
        { id: "inbox", icon: Clock, text: "3 notes in the inbox, oldest 12 days" },
      ]}
      onAttention={nothing}
      week={
        empty
          ? undefined
          : [
              { id: "done", icon: CircleCheck, text: t("overview.week.done", { n: 4 }), onOpen: nothing },
              { id: "decisions", icon: Signpost, text: t("overview.week.decisions", { n: 6 }), onOpen: nothing },
              { id: "new", icon: CirclePlus, text: t("overview.week.new", { n: 2 }), onOpen: nothing },
            ]
      }
      start={empty && <SampleStart />}
      questions={
        empty
          ? []
          : [
              {
                id: "Q-9",
                text: "Do we keep a free tier on the website?",
                asked: "Marie",
                due: { text: "Answer by 28 Dec", state: "later" },
              },
            ]
      }
      questionsMore={t("questions.more_project_overdue", { n: 5, late: 2 })}
      onQuestion={nothing}
      onAnswered={nothing}
      description={<p>A project tracker for Alexandre and a structured memory for Claude Code.</p>}
      knowledge={
        <Knowledge
          items={
            empty
              ? []
              : [
                  {
                    id: "K-7",
                    kind: "document",
                    title: "Architecture",
                    summary: "Processes, storage and who owns what",
                    updated: "Tue",
                  },
                  {
                    id: "K-8",
                    kind: "memory",
                    title: "Sample data",
                    summary: "Sample and test data uses the name Alexandre",
                    updated: "Mon",
                  },
                  {
                    id: "K-9",
                    kind: "memory",
                    title: "Commit style",
                    summary: "Imperative subject, no trailers",
                    updated: "Mon",
                  },
                ]
          }
          more={t("kb.more_project", { n: 2 })}
          onOpen={nothing}
        />
      }
      empty={empty && <PageState title={t("topic.empty.heading")} text={t("topic.empty_project")} />}
      topicCount={empty ? 0 : 8}
      sort={sort}
      onSort={(column) => setSort((now) => ({ column, descending: now?.column === column && !now.descending }))}
      onNewTopic={nothing}
      filter={filter}
      onFilter={setFilter}
      onToggleGroup={nothing}
      onTopic={nothing}
      groups={
        empty
          ? []
          : [
              group("none", t("tree.no_epic"), 0, 1, [
                row("t1", "Naming", "draft", { state: "Two candidates left", updated: "9 Nov" }),
              ]),
              group("core", "Core UI", 1, 3, [
                row("t2", "Sidebar tree", "active", {
                  state: "Sticky project row in review",
                  due: { text: "Fri", state: "later" },
                  updated: "1 h ago",
                }),
                row("t3", "Command palette", "planned", { questions: 1, unread: true }),
              ]),
              group("terminal", "Terminal", 1, 4, [
                row("t4", "Embed the terminal bound to the project", "active", {
                  state: "Rendering and input work on Windows. Resize still drops the last row",
                  questions: 2,
                  entries: 14,
                  person: "Marie",
                  due: { text: "15 Jan", state: "later" },
                  updated: "2 h ago",
                }),
                row("t5", "Terminal scrollback", "blocked", {
                  state: "Blocked on the grid rewrite",
                  due: { text: "Today", state: "today" },
                }),
                row("t6", "Links in terminal output", "planned", {
                  due: { text: "Tue", state: "later" },
                  updated: "12 Nov",
                }),
              ]),
              group("storage", "Storage", 2, 5, [
                row("t7", "Encrypted backups", "active", {
                  state: "Format 5 written; restore is next",
                  questions: 2,
                  person: "Legal team",
                  due: { text: "22 Dec", state: "late" },
                  updated: "Thu",
                }),
                row("t8", "Snapshot pruning", "planned", { updated: "3 Dec" }),
              ]),
            ]
      }
    />
  );
}

export function SamplePalette({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("term");
  const groups: PaletteGroup[] = [
    {
      label: "Topics",
      rows: [
        {
          id: "t4",
          lead: <StatusGlyph status="active" />,
          title: "Embed the terminal bound to the project",
          matches: [[10, 14]],
          path: "Acta / Terminal",
        },
        {
          id: "t5",
          lead: <StatusGlyph status="blocked" />,
          title: "Terminal scrollback",
          matches: [[0, 4]],
          path: "Acta / Terminal",
        },
        {
          id: "t6",
          lead: <StatusGlyph status="planned" />,
          title: "Links in terminal output",
          matches: [[9, 13]],
          path: "Acta / Terminal",
        },
      ],
    },
    {
      label: "Commands",
      rows: [
        { id: "c1", icon: SquareTerminal, title: "Show terminal", matches: [[5, 9]], path: "View", keys: "Ctrl `" },
        {
          id: "c2",
          icon: PaletteIcon,
          title: "Terminal text size: Larger",
          matches: [[0, 4]],
          path: "View",
          keys: "Ctrl Alt =",
        },
      ],
    },
  ];
  return (
    <Palette
      label="Search"
      placeholder="Search or run a command"
      query={query}
      groups={groups}
      hints={[
        { keys: "↵", label: "Open" },
        { keys: "Ctrl ↵", label: "Open in new tab" },
        { keys: "Esc", label: "Close" },
      ]}
      onQuery={setQuery}
      onPick={onClose}
      onClose={onClose}
    />
  );
}
