import { useState } from "react";
import { daysBetween } from "../../core/date.ts";
import type { Progress, ProjectTree, TopicSummary } from "../../core/model.ts";
import { isOpen, shortId } from "../../core/model.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { longTime } from "../../shared/i18n/time.ts";
import type { Language } from "../../shared/preferences.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import {
  PageHead,
  PageState,
  ProjectPage as ProjectScreen,
  type TopicFilter,
  type TopicGroupData,
} from "../design/index.ts";
import { authorInline, today, topicRow } from "../format.ts";
import { Markdown } from "../markdown.tsx";
import { Loaded } from "./loaded.tsx";
import { PageSessionButton } from "./session-button.tsx";

const nothing = () => {};

export function ProjectPage({ id }: { id: number }) {
  const trees = useQuery("records.trees", null);
  const tree = trees.data?.find(({ project }) => project.id === id);
  return (
    <Loaded query={useQuery("records.project", { id })}>
      {(project) => <Record id={shortId("project", id)} record={project} groups={tree ? groupsOf(tree) : []} />}
    </Loaded>
  );
}

export function EpicPage({ id }: { id: number }) {
  const trees = useQuery("records.trees", null);
  const group = trees.data?.flatMap(({ epics }) => epics).find(({ epic }) => epic.id === id);
  return (
    <Loaded query={useQuery("records.epic", { id })}>
      {(epic) => (
        <Record
          id={shortId("epic", id)}
          record={epic}
          groups={
            group ? [{ id: `E-${id}`, title: epic.title, progress: group.epic.progress, topics: group.topics }] : []
          }
        />
      )}
    </Loaded>
  );
}

interface Group {
  id: string;
  title: string | null;
  progress: Progress;
  topics: TopicSummary[];
}

function groupsOf({ looseTopics, epics }: ProjectTree): Group[] {
  const counted = looseTopics.filter(({ status }) => status !== "dropped");
  const loose: Group = {
    id: "loose",
    title: null,
    progress: { done: counted.filter(({ status }) => status === "done").length, total: counted.length },
    topics: looseTopics,
  };
  const rest = epics.map(({ epic, topics }) => ({
    id: `E-${epic.id}`,
    title: epic.title,
    progress: epic.progress,
    topics,
  }));
  return looseTopics.length > 0 ? [loose, ...rest] : rest;
}

const FILTERS: Record<TopicFilter, (topic: TopicSummary) => boolean> = {
  all: () => true,
  open: ({ status }) => isOpen(status),
  closed: ({ status }) => !isOpen(status),
  overdue: ({ status, dueOn }) => isOpen(status) && dueOn !== null && daysBetween(today(), dueOn) < 0,
  week: ({ status, dueOn }) => {
    if (!isOpen(status) || !dueOn) return false;
    const days = daysBetween(today(), dueOn);
    return days >= 0 && days <= 7;
  },
};

function shownGroup(
  t: Translate,
  language: Language,
  group: Group,
  rows: TopicSummary[],
  open: boolean,
): TopicGroupData {
  const { done, total } = group.progress;
  return {
    id: group.id,
    title: group.title ?? t("tree.no_epic"),
    done,
    total,
    progress: t("table.group_progress", { done, total }),
    open,
    rows: rows.map((topic) => topicRow(t, language, topic)),
  };
}

interface RecordProps {
  id: string;
  record: { title: string; description: string; updatedAt: number; updatedBy: "human" | "claude" };
  groups: Group[];
}

function Record({ id, record, groups }: RecordProps) {
  const { t, preferences, go } = useApp();
  const { language } = preferences;
  const [filter, setFilter] = useState<TopicFilter>("open");
  const [closed, setClosed] = useState<string[]>([]);
  const shown = groups.map((group) =>
    shownGroup(t, language, group, group.topics.filter(FILTERS[filter]), !closed.includes(group.id)),
  );
  return (
    <ProjectScreen
      head={
        <PageHead
          meta={t("meta.record", {
            id,
            when: longTime(language, record.updatedAt),
            author: authorInline(t, record.updatedBy),
          })}
          title={record.title}
          actions={<PageSessionButton page={id} />}
        />
      }
      attention={[]}
      onAttention={nothing}
      questions={[]}
      onQuestion={nothing}
      onAnswered={nothing}
      description={record.description && <Markdown text={record.description} />}
      knowledge={[]}
      onKnowledge={nothing}
      groups={shown}
      empty={
        groups.every(({ topics }) => topics.length === 0) ? <PageState title={t("topic.empty.heading")} /> : undefined
      }
      topicCount={shown.reduce((n, { rows }) => n + rows.length, 0)}
      filter={filter}
      onFilter={setFilter}
      onToggleGroup={(key) =>
        setClosed((keys) => (keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key]))
      }
      onTopic={(topic) => go({ page: "topic", id: Number(topic) })}
    />
  );
}
