import { Check, CircleHelp, FileText, Pin } from "lucide-react";
import type { ReactNode } from "react";
import { IconButton, Segmented } from "../components/controls";
import { type Due, DueText, UnreadDot } from "../components/marks";
import { Column, Item, type MenuOpener, Page, Region } from "../components/page";
import { Timeline, type TimelineDay } from "../components/timeline";
import { useStrings } from "../strings";

export type Question = {
  id: string;
  text: string;
  asked?: string;
  due?: Due;
  unread?: boolean;
};

export type KnowledgeItem = {
  id: string;
  kind: "document" | "memory";
  title: string;
  summary?: string;
  updated: string;
  unread?: boolean;
};

export type EntryFilter = "all" | "progress" | "decision" | "discussion";

type TopicPageProps = {
  head: ReactNode;
  /** Above everything: the topic is gone. */
  notice?: ReactNode;
  /** Rendered Markdown; absent while Claude Code has written none. */
  state?: { body: ReactNode; updated: ReactNode };
  description?: ReactNode;
  descriptionEnd?: ReactNode;
  days: TimelineDay[];
  /** How many entries of the page carry the unread mark. */
  newEntries?: number;
  filter: EntryFilter;
  counts: Record<EntryFilter, number>;
  onFilter: (filter: EntryFilter) => void;
  onEntryMenu: (id: string, anchor: Parameters<MenuOpener>[0]) => void;
  /** Under the entries: the older ones. */
  older?: ReactNode;
  /** The questions as the app draws them, in place of `questions`. */
  asks?: ReactNode;
  questions: Question[];
  onQuestion: (id: string) => void;
  onAnswered: (id: string) => void;
  knowledge: KnowledgeItem[];
  /** "1 more from project Acta": a link to what is inherited. */
  knowledgeMore?: ReactNode;
  onKnowledge: (id: string) => void;
  /** Transcripts and whatever else the topic holds; absent when empty. */
  children?: ReactNode;
};

export function TopicPage(props: TopicPageProps) {
  const t = useStrings();
  return (
    <Page head={props.head}>
      {props.notice && <div className="a-page-notice">{props.notice}</div>}
      <div className="a-columns a-topic">
        <Column className="a-topic-main">
          <div className="a-brief">
            <Region title={t("section.state")} end={props.state?.updated}>
              {props.state ? (
                <div className="a-prose" data-role="lead">
                  {props.state.body}
                </div>
              ) : (
                <p className="a-quiet">{t("state.empty")}</p>
              )}
            </Region>
            {props.description && (
              <Region title={t("section.description")} fold="description" end={props.descriptionEnd}>
                <div className="a-prose">{props.description}</div>
              </Region>
            )}
          </div>
          <div className="a-topic-log" data-scroll="topic.timeline">
            <Region
              title={t("section.timeline")}
              fold="timeline"
              count={props.newEntries ? t("timeline.new", { n: props.newEntries }) : undefined}
              end={
                <Segmented
                  label={t("section.timeline")}
                  value={props.filter}
                  onChange={props.onFilter}
                  options={[
                    { value: "all", label: t("timeline.all") },
                    { value: "progress", label: t("entry.progress") },
                    { value: "decision", label: t("entry.decisions"), count: props.counts.decision },
                    { value: "discussion", label: t("entry.discussion"), count: props.counts.discussion },
                  ]}
                />
              }
            >
              {props.days.length > 0 ? (
                <Timeline days={props.days} onMenu={props.onEntryMenu} />
              ) : (
                <p className="a-quiet">{t("timeline.empty")}</p>
              )}
              {props.older}
            </Region>
          </div>
        </Column>
        <Column scroll="topic.side" className="a-topic-side">
          {props.asks && <div className="a-topic-asks">{props.asks}</div>}
          {props.questions.length > 0 && (
            <div className="a-topic-asks">
              <Questions items={props.questions} onOpen={props.onQuestion} onAnswered={props.onAnswered} />
            </div>
          )}
          <div className="a-topic-shelf">
            <Knowledge items={props.knowledge} more={props.knowledgeMore} onOpen={props.onKnowledge} />
            {props.children}
          </div>
        </Column>
      </div>
    </Page>
  );
}

const late = (question: Question) => question.due?.state === "late";

type QuestionsProps = {
  items: Question[];
  more?: ReactNode;
  onOpen: (id: string) => void;
  onAnswered: (id: string) => void;
};

export function Questions({ items, more, onOpen, onAnswered }: QuestionsProps) {
  const t = useStrings();
  return (
    <Region title={t("section.questions")} fold="questions" count={items.length}>
      <div className="a-items">
        {items.map((question) => (
          <Item
            key={question.id}
            icon={CircleHelp}
            text={question.text}
            wrap
            detail={
              <>
                {question.asked && t("question.asked", { name: question.asked })}
                {question.asked && question.due && (late(question) ? " " : ", ")}
                {question.due && <DueText due={question.due} />}
              </>
            }
            end={question.unread && <UnreadDot label={t("tree.unread")} />}
            actions={
              <IconButton
                icon={Check}
                compact
                label={t("question.mark_answered")}
                keys="A"
                onClick={() => onAnswered(question.id)}
              />
            }
            onOpen={() => onOpen(question.id)}
          />
        ))}
      </div>
      {more && <div className="a-region-more">{more}</div>}
    </Region>
  );
}

type KnowledgeProps = { items: KnowledgeItem[]; more?: ReactNode; onOpen: (id: string) => void };

export function Knowledge({ items, more, onOpen }: KnowledgeProps) {
  const t = useStrings();
  return (
    <Region title={t("section.knowledge")} fold="knowledge" count={items.length}>
      {items.length === 0 && <p className="a-quiet">{t("kb.empty")}</p>}
      <div className="a-items">
        {items.map((entry) => (
          <Item
            key={entry.id}
            icon={entry.kind === "document" ? FileText : Pin}
            text={entry.title}
            detail={entry.summary}
            end={
              <>
                {entry.unread && <UnreadDot label={t("tree.unread")} />}
                {entry.updated}
              </>
            }
            onOpen={() => onOpen(entry.id)}
          />
        ))}
      </div>
      {more && <div className="a-region-more">{more}</div>}
    </Region>
  );
}
