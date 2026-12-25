import type { LucideIcon } from "lucide-react";
import { Plus } from "lucide-react";
import type { ReactNode, Ref } from "react";
import { IconButton, Segmented } from "../components/controls";
import { Badge, type Tone } from "../components/marks";
import { Column, type Figure, Figures, groupKeys, Item, type MenuOpener, Page, Region } from "../components/page";
import {
  type TopicColumn,
  TopicGroup,
  type TopicRow,
  type TopicSort,
  TopicTable,
  TopicTableRow,
} from "../components/table";
import { useStrings } from "../strings";
import { type Question, Questions } from "./topic";

/**
 * One line of what needs the reader, at most five. A line about one record
 * names it and opens it; a line about several counts them and filters the
 * table. The app decides which, the design only draws it.
 */
export type Attention = {
  id: string;
  icon: LucideIcon;
  text: string;
  detail?: string;
  badge?: { tone: Tone; text: string };
};

export type TopicFilter = "open" | "overdue" | "week" | "all" | "closed";

export type TopicGroupData = {
  id: string;
  /** Absent for a list of its own, without a head row. */
  title?: string;
  done: number;
  total: number;
  progress: string;
  open: boolean;
  rows: TopicRow[];
};

export type WeekLine = { id: string; icon: LucideIcon; text: string; onOpen: () => void };

type ProjectPageProps = {
  head: ReactNode;
  /** At most four, and each one filters or opens what it counts. */
  figures?: Figure[];
  attention: Attention[];
  onAttention: (id: string) => void;
  /** The Overview's last 7 days, one line per count. A line filters or opens what it counts. */
  week?: WeekLine[];
  /** Above everything: the record is gone. */
  notice?: ReactNode;
  /** In place of the whole Overview while the project has no topic. */
  start?: ReactNode;
  /** The questions as the app draws them, in place of `questions`. */
  asks?: ReactNode;
  questions: Question[];
  questionsMore?: ReactNode;
  onQuestion: (id: string) => void;
  onAnswered: (id: string) => void;
  description?: ReactNode;
  descriptionEnd?: ReactNode;
  /** `Knowledge`, with what is known here. */
  knowledge: ReactNode;
  /** Under the knowledge: transcripts. */
  shelf?: ReactNode;
  groups: TopicGroupData[];
  topicCount?: number;
  /** In place of the table: no topic yet, or none under this filter. */
  empty?: ReactNode;
  sort?: TopicSort;
  onSort?: (column: TopicSort["column"]) => void;
  onNewTopic?: () => void;
  newTopicKeys?: string;
  /** Beside the filter: back to the tree's order. */
  tools?: ReactNode;
  /** In the table, above its rows: the topic being named. */
  adding?: ReactNode;
  topicsRef?: Ref<HTMLDivElement>;
  /** Set from an Overview line: a chip in the place of the segments. */
  chip?: ReactNode;
  filter: TopicFilter;
  onFilter: (filter: TopicFilter) => void;
  onToggleGroup: (id: string) => void;
  /** The due segments are there once a topic has a date. */
  dated?: boolean;
  onTopic: (id: string, event: { newTab: boolean }) => void;
  onTopicMenu?: (id: string, at: Parameters<MenuOpener>[0]) => void;
};

const DATED = ["open", "overdue", "week", "all", "closed"] as const;
const UNDATED = ["open", "all", "closed"] as const;

/** A column nobody fills is not drawn. */
function columnsOf(groups: TopicGroupData[]): TopicColumn[] {
  const rows = groups.flatMap((group) => group.rows);
  return (["state", "entries", "questions", "person", "due"] as const).filter((column) =>
    rows.some((row) => row[column]),
  );
}

/** A project and an epic share this page. */
export function ProjectPage(props: ProjectPageProps) {
  const t = useStrings();
  /** Nothing to do first: in one column, that is said after the topics. */
  const clear = !props.start && props.attention.length === 0;
  return (
    <Page head={props.head}>
      {props.notice && <div className="a-page-notice">{props.notice}</div>}
      {props.figures && <Figures items={props.figures} />}
      <div className="a-columns a-project">
        <Column scroll="project.side" className="a-project-side">
          <Column className={clear ? "a-project-first a-project-clear" : "a-project-first"}>
            {props.start ?? (
              <Region title={t("overview.attention")} fold="overview">
                {props.attention.length === 0 && <p className="a-quiet">{t("overview.clear")}</p>}
                <div className="a-items">
                  {props.attention.map((line) => (
                    <Item
                      key={line.id}
                      icon={line.icon}
                      text={line.text}
                      detail={line.detail}
                      end={line.badge && <Badge tone={line.badge.tone}>{line.badge.text}</Badge>}
                      onOpen={() => props.onAttention(line.id)}
                    />
                  ))}
                </div>
              </Region>
            )}
          </Column>
          <Column className="a-project-rest">
            <Column>
              {props.week && props.week.length > 0 && (
                <Region title={t("overview.week")} fold="week">
                  <div className="a-items">
                    {props.week.map((line) => (
                      <Item key={line.id} icon={line.icon} text={line.text} onOpen={line.onOpen} />
                    ))}
                  </div>
                </Region>
              )}
              {props.asks}
              {props.questions.length > 0 && (
                <Questions
                  items={props.questions}
                  more={props.questionsMore}
                  onOpen={props.onQuestion}
                  onAnswered={props.onAnswered}
                />
              )}
            </Column>
            <Column className="a-project-shelf">
              {props.description && (
                <Region title={t("section.description")} fold="description" end={props.descriptionEnd}>
                  <div className="a-prose">{props.description}</div>
                </Region>
              )}
              {props.knowledge}
              {props.shelf}
            </Column>
          </Column>
        </Column>
        <Column scroll="project.topics" className="a-project-topics" ref={props.topicsRef}>
          <Region
            title={t("section.topics")}
            fold="topics"
            count={props.topicCount}
            end={
              <>
                {props.chip ?? (
                  <Segmented
                    label={t("section.topics")}
                    value={props.filter}
                    onChange={props.onFilter}
                    options={(props.dated === false ? UNDATED : DATED).map((value) => ({
                      value,
                      label: t(`table.filter.${value}`),
                    }))}
                  />
                )}
                {props.tools}
                {props.onNewTopic && (
                  <IconButton
                    icon={Plus}
                    compact
                    label={t("topic.new")}
                    keys={props.newTopicKeys ?? "Ctrl+T"}
                    onClick={props.onNewTopic}
                  />
                )}
              </>
            }
          >
            {props.adding && <div className="a-table-new">{props.adding}</div>}
            {props.empty ??
              (props.topicCount === 0 ? (
                <p className="a-quiet">{t("table.none")}</p>
              ) : (
                <TopicTable columns={columnsOf(props.groups)} sort={props.sort} onSort={props.onSort}>
                  {props.groups.map((group) => (
                    <section key={group.id} aria-label={group.title ?? t("section.topics")} onKeyDown={groupKeys}>
                      {group.title !== undefined && (
                        <TopicGroup
                          {...group}
                          title={group.title}
                          unread={group.rows.some(({ unread }) => unread)}
                          onToggle={() => props.onToggleGroup(group.id)}
                        />
                      )}
                      {(group.open || group.title === undefined) &&
                        group.rows.map((row) => (
                          <TopicTableRow
                            key={row.id}
                            row={row}
                            onOpen={(event) => props.onTopic(row.id, event)}
                            onMenu={props.onTopicMenu && ((at) => props.onTopicMenu?.(row.id, at))}
                          />
                        ))}
                    </section>
                  ))}
                </TopicTable>
              ))}
          </Region>
        </Column>
      </div>
    </Page>
  );
}
