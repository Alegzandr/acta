import type { LucideIcon } from "lucide-react";
import { Plus } from "lucide-react";
import type { ReactNode } from "react";
import { IconButton, Segmented } from "../components/controls";
import { Badge, type Tone } from "../components/marks";
import { Column, type Figure, Figures, Item, Page, Region } from "../components/page";
import {
  type TopicColumn,
  TopicGroup,
  type TopicRow,
  type TopicSort,
  TopicTable,
  TopicTableRow,
} from "../components/table";
import { useStrings } from "../strings";
import { Knowledge, type KnowledgeItem, type Question, Questions } from "./topic";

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
  title: string;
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
  /** In place of the whole Overview while the project has no topic. */
  start?: ReactNode;
  questions: Question[];
  questionsMore?: ReactNode;
  onQuestion: (id: string) => void;
  onAnswered: (id: string) => void;
  description?: ReactNode;
  knowledge: KnowledgeItem[];
  knowledgeMore?: ReactNode;
  onKnowledge: (id: string) => void;
  /** An epic's page has one group; its head row is not drawn. */
  groups: TopicGroupData[];
  topicCount: number;
  /** In place of the table: no topic yet, or none under this filter. */
  empty?: ReactNode;
  sort?: TopicSort;
  onSort?: (column: TopicSort["column"]) => void;
  onNewTopic?: () => void;
  /** Set from an Overview line: a chip in the place of the segments. */
  chip?: ReactNode;
  filter: TopicFilter;
  onFilter: (filter: TopicFilter) => void;
  onToggleGroup: (id: string) => void;
  onTopic: (id: string, event: { newTab: boolean }) => void;
};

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
  return (
    <Page head={props.head}>
      {props.figures && <Figures items={props.figures} />}
      <div className="a-columns a-project">
        <Column scroll className="a-project-side">
          <Column>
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
            {props.week && props.week.length > 0 && (
              <Region title={t("overview.week")} fold="week">
                <div className="a-items">
                  {props.week.map((line) => (
                    <Item key={line.id} icon={line.icon} text={line.text} onOpen={line.onOpen} />
                  ))}
                </div>
              </Region>
            )}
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
              <Region title={t("section.description")} fold="description">
                <div className="a-prose">{props.description}</div>
              </Region>
            )}
            <Knowledge items={props.knowledge} more={props.knowledgeMore} onOpen={props.onKnowledge} />
          </Column>
        </Column>
        <Column className="a-project-topics">
          <Region
            title={t("section.topics")}
            count={props.topicCount}
            end={
              <>
                {props.chip ?? (
                  <Segmented
                    label={t("section.topics")}
                    value={props.filter}
                    onChange={props.onFilter}
                    options={(["open", "overdue", "week", "all", "closed"] as const).map((value) => ({
                      value,
                      label: t(`table.filter.${value}`),
                    }))}
                  />
                )}
                {props.onNewTopic && (
                  <IconButton icon={Plus} compact label={t("topic.new")} keys="Ctrl+T" onClick={props.onNewTopic} />
                )}
              </>
            }
          >
            {props.empty ??
              (props.topicCount === 0 ? (
                <p className="a-quiet">{t("table.none")}</p>
              ) : (
                <TopicTable columns={columnsOf(props.groups)} sort={props.sort} onSort={props.onSort}>
                  {props.groups.map((group) => (
                    <section key={group.id} aria-label={group.title}>
                      {props.groups.length > 1 && (
                        <TopicGroup {...group} onToggle={() => props.onToggleGroup(group.id)} />
                      )}
                      {(group.open || props.groups.length === 1) &&
                        group.rows.map((row) => (
                          <TopicTableRow key={row.id} row={row} onOpen={(event) => props.onTopic(row.id, event)} />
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
