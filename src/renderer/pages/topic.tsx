import { useState } from "react";
import type { EntryKind, Topic } from "../../core/model.ts";
import { shortId } from "../../core/model.ts";
import { longTime } from "../../shared/i18n/time.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { type EntryFilter, Fact, PageHead, StatusBadge, TopicPage as TopicScreen } from "../design/index.ts";
import { authorInline, due, timelineDays } from "../format.ts";
import { Markdown } from "../markdown.tsx";
import { Loaded } from "./loaded.tsx";
import { PageSessionButton } from "./session-button.tsx";

const nothing = () => {};

export function TopicPage({ id }: { id: number }) {
  return <Loaded query={useQuery("records.topic", { id })}>{(topic) => <Loader topic={topic} />}</Loaded>;
}

function Loader({ topic }: { topic: Topic }) {
  const { t, preferences, go } = useApp();
  const { language } = preferences;
  const [filter, setFilter] = useState<EntryFilter>("all");
  const kinds: EntryKind[] = filter === "all" ? [] : [filter];
  const timeline = useQuery("timeline.entries", { id: topic.id, filter: { kinds, includeSystem: true } });
  const project = useQuery("records.project", { id: topic.projectId }).data;
  const epic = useQuery("records.trees", null)
    .data?.flatMap(({ epics }) => epics)
    .find((group) => group.epic.id === topic.epicId)?.epic;
  const dueOn = due(t, language, topic.dueOn);
  const updated = longTime(language, topic.updatedAt);
  return (
    <TopicScreen
      head={
        <PageHead
          crumbs={
            project && [
              { label: project.title, onOpen: () => go({ page: "project", id: project.id }) },
              ...(epic ? [{ label: epic.title, onOpen: () => go({ page: "epic", id: epic.id }) }] : []),
            ]
          }
          meta={t("meta.record", {
            id: shortId("topic", topic.id),
            when: updated,
            author: authorInline(t, topic.updatedBy),
          })}
          title={topic.title}
          actions={<PageSessionButton page={shortId("topic", topic.id)} />}
          facts={
            <>
              <Fact>
                <StatusBadge status={topic.status} label={t(`status.${topic.status}`)} />
              </Fact>
              {dueOn && (
                <Fact label={t("prop.due")} tooltip={dueOn.tooltip}>
                  {dueOn.text}
                </Fact>
              )}
              {topic.report.to && <Fact label={t("prop.report_to")}>{topic.report.to.name}</Fact>}
            </>
          }
        />
      }
      state={
        topic.state
          ? {
              body: <Markdown text={topic.state} />,
              updated: t("state.updated", {
                when: longTime(language, topic.stateUpdatedAt ?? topic.updatedAt),
                author: authorInline(t, topic.stateUpdatedBy ?? topic.updatedBy),
              }),
            }
          : undefined
      }
      description={topic.description && <Markdown text={topic.description} />}
      days={timelineDays(t, language, timeline.data?.items ?? [], {
        body: ({ text }) => <Markdown text={text} />,
        names: {},
        seenAt: null,
      })}
      filter={filter}
      counts={{ all: 0, progress: 0, decision: 0, discussion: 0 }}
      onFilter={setFilter}
      onEntryMenu={nothing}
      questions={[]}
      onQuestion={nothing}
      onAnswered={nothing}
      knowledge={[]}
      onKnowledge={nothing}
    />
  );
}
