import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Segmented } from "../components/controls";
import { Column, Item, Page, Region } from "../components/page";
import { TopicGroup, type TopicRow, TopicTable, TopicTableRow } from "../components/table";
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
  tone?: "warning";
  text: string;
  detail?: string;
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

type ProjectPageProps = {
  head: ReactNode;
  attention: Attention[];
  onAttention: (id: string) => void;
  /** The Overview's "Last 7 days" line, under what needs the reader. */
  week?: string;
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
  filter: TopicFilter;
  onFilter: (filter: TopicFilter) => void;
  onToggleGroup: (id: string) => void;
  onTopic: (id: string, event: { newTab: boolean }) => void;
};

/** A project and an epic share this page. */
export function ProjectPage(props: ProjectPageProps) {
  const t = useStrings();
  return (
    <Page head={props.head}>
      <div className="a-columns a-project">
        <Column scroll className="a-project-side">
          <Column>
            <Region title={t("overview.attention")}>
              {props.attention.length === 0 && <p className="a-quiet">{t("overview.clear")}</p>}
              <div className="a-items">
                {props.attention.map((line) => (
                  <Item
                    key={line.id}
                    icon={line.icon}
                    tone={line.tone}
                    text={line.text}
                    detail={line.detail}
                    onOpen={() => props.onAttention(line.id)}
                  />
                ))}
              </div>
              {props.week && <p className="a-region-more">{props.week}</p>}
            </Region>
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
              <Region title={t("section.description")}>
                <div className="a-prose">{props.description}</div>
              </Region>
            )}
            <Knowledge items={props.knowledge} more={props.knowledgeMore} onOpen={props.onKnowledge} />
          </Column>
        </Column>
        <Column scroll>
          <Region
            title={t("section.topics")}
            count={props.topicCount}
            end={
              <Segmented
                label={t("section.topics")}
                value={props.filter}
                onChange={props.onFilter}
                options={(["open", "overdue", "week", "all", "closed"] as const).map((value) => ({
                  value,
                  label: t(`table.filter.${value}`),
                }))}
              />
            }
          >
            <TopicTable>
              {props.groups.map((group) => (
                <section key={group.id} aria-label={group.title}>
                  {props.groups.length > 1 && <TopicGroup {...group} onToggle={() => props.onToggleGroup(group.id)} />}
                  {(group.open || props.groups.length === 1) &&
                    group.rows.map((row) => (
                      <TopicTableRow key={row.id} row={row} onOpen={(event) => props.onTopic(row.id, event)} />
                    ))}
                </section>
              ))}
            </TopicTable>
          </Region>
        </Column>
      </div>
    </Page>
  );
}
