import { Check, Ellipsis, Pencil } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { type Owner, ownerId, type Question } from "../../core/model.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import {
  Button,
  Fact,
  groupKeys,
  IconButton,
  Item,
  ListGroup,
  ListPage,
  Page,
  PageHead,
  PageState,
  Reader,
  Region,
  Segmented,
  StatusBadge,
  ToolLine,
  UnreadDot,
} from "../design/index.ts";
import { today } from "../format.ts";
import { useGroupFolds } from "../group-folds.ts";
import { FromImport } from "../imports/from.tsx";
import { useChoice, useHeld } from "../list-keys.ts";
import { Markdown } from "../markdown.tsx";
import { usePane } from "../pane.ts";
import { ownerRoute, type Places, usePlaces } from "../places.ts";
import { FILTERS, isOverdue, pageOf, type QuestionFilter, sameEditor } from "../questions/model.ts";
import { NEW_QUESTIONS, type QuestionsView, questionsView } from "../questions/open.ts";
import { type Editing, useEditing, useLeftQuestions } from "../questions/section.tsx";
import { GLYPHS, Joined, useQuestion } from "../questions/use-question.tsx";
import { GoneState, useSeen } from "../record/page-parts.tsx";
import { useTicks } from "../record/ticks.ts";
import { useView } from "../record/views.ts";
import { Loaded } from "./loaded.tsx";

export function QuestionsPage({ owner }: { owner: Owner }) {
  const { t } = useApp();
  const places = usePlaces();
  const place = places.get(owner)?.place;
  if (!place) {
    // Nothing is said until the tree is there.
    if (places.trees.length === 0) return null;
    return (
      <Page head={<PageHead title={t("section.questions")} />}>
        <GoneState owner={owner} />
      </Page>
    );
  }
  return <Scope owner={owner} projectId={place.projectId} places={places} />;
}

function Scope({ owner, projectId, places }: { owner: Owner; projectId: number; places: Places }) {
  const filter =
    owner.level === "project" ? {} : owner.level === "epic" ? { epicId: owner.id } : { owner: { ...owner } };
  return (
    <Loaded query={useQuery("questions.find", { projectId, filter })}>
      {(all) => <Questions owner={owner} projectId={projectId} places={places} all={all} />}
    </Loaded>
  );
}

const LABELS = {
  open: "table.filter.open",
  overdue: "table.filter.overdue",
  closed: "table.filter.closed",
  all: "table.filter.all",
} as const;

interface Props {
  owner: Owner;
  projectId: number;
  places: Places;
  all: Question[];
}

function Questions({ owner, projectId, places, all: stored }: Props) {
  const { t, go } = useApp();
  const pane = usePane();
  const [view, setView] = useView<QuestionsView>(questionsView(owner), NEW_QUESTIONS);
  const [reading, setReading] = useState(false);
  const editing = useEditing();
  useLeftQuestions(stored, editing);
  const all = useHeld(stored, (id) => id === view.chosen && editing.has(id), sameEditor);
  const unread = useQuery("seen.unread", null).data?.questions;
  const now = today();
  const anyLate = all.some((question) => isOverdue(question, now));
  // The last late one was answered: there is nothing left to filter by.
  const filter: QuestionFilter = view.filter === "overdue" && !anyLate ? "open" : view.filter;
  const groups = pageOf(all, filter, now, (one) => places.get(one)?.order ?? 0);
  const shown = groups.flatMap(({ questions }) => questions);
  // The late ones are one list, without headers.
  const listed = groups.flatMap(({ owner, questions }) =>
    owner ? [{ key: ownerId(owner), ids: questions.map(({ id }) => id) }] : [],
  );
  const folds = useGroupFolds({
    ...{ keys: listed.map(({ key }) => key), folded: view.folded },
    onFold: (folded) => setView({ folded }),
  });
  const choose = (chosen: number) => setView({ chosen });
  const at = useChoice({
    ids: shown.map(({ id }) => id),
    groups: listed.length > 0 ? folds.stops(listed) : undefined,
    reading,
    chosenId: view.chosen,
    onChoose: choose,
    onOpen: (id) => {
      if (!pane.hasReader()) return setReading(true);
      const question = shown.find((one) => one.id === id);
      if (question) go(ownerRoute(question.owner));
    },
  });
  const chosen = shown.find(({ id }) => id === at);
  const edited = chosen && chosen.status !== "dropped" && editing.has(chosen.id) ? chosen.id : null;
  // One that came back open by itself is held like one that was chosen.
  useEffect(() => {
    if (edited !== null) setView({ chosen: edited });
  }, [edited, setView]);
  const open = stored.filter(({ status }) => status === "open").length;
  const name = places.title(owner);
  const counts = [
    t("count.questions_open", { n: open }),
    t("count.questions_closed", { n: stored.length - open }),
  ].join(", ");

  const head = (
    <PageHead
      crumbs={[
        {
          label: places.title({ level: "project", id: projectId }),
          onOpen: () => go({ page: "project", id: projectId }),
        },
        ...(owner.level === "project" ? [] : [{ label: name, onOpen: () => go(ownerRoute(owner)) }]),
      ]}
      meta={counts}
      title={t("section.questions")}
      actions={
        owner.level !== "project" && (
          <Button variant="ghost" onClick={() => go({ page: "questions", owner: { level: "project", id: projectId } })}>
            {t("questions.whole_project")}
          </Button>
        )
      }
    />
  );
  if (all.length === 0) {
    return (
      <Page head={head}>
        <PageState title={t("questions.empty")} />
      </Page>
    );
  }
  const none = {
    open: t("questions.none_open", { name }),
    overdue: t("questions.none_overdue"),
    closed: t("questions.none_closed"),
    all: "",
  }[filter];
  return (
    <ListPage
      head={head}
      reading={{ on: reading && chosen !== undefined, back: t("section.questions"), onBack: () => setReading(false) }}
      tools={
        <ToolLine>
          <Segmented
            label={t("section.questions")}
            value={filter}
            onChange={(next) => {
              setView({ filter: next, chosen: null });
              setReading(false);
            }}
            options={FILTERS.filter((one) => one !== "overdue" || anyLate).map((value) => ({
              ...{ value, label: t(LABELS[value]) },
            }))}
          />
        </ToolLine>
      }
      detail={
        chosen && (
          <QuestionReader
            key={chosen.id}
            question={chosen}
            at={positionOf(all, chosen)}
            editing={editing}
            onShow={() => {
              // Drawn at once: what opens next hangs from it.
              if (!pane.hasReader()) flushSync(() => setReading(true));
            }}
          />
        )
      }
    >
      {shown.length === 0 && <p className="a-quiet">{none}</p>}
      {groups.map(({ owner: group, questions }) => (
        // biome-ignore lint/a11y/noStaticElementInteractions: the keys of its header and its rows
        <section key={group ? ownerId(group) : "late"} onKeyDown={groupKeys}>
          {group && (
            <ListGroup
              title={places.label(t, group)}
              count={questions.length}
              fold={folds.header(
                ownerId(group),
                questions.some(({ id }) => unread?.some((one) => one.id === id)),
              )}
            />
          )}
          <div className="a-items">
            {(!group || folds.isOpen(ownerId(group))) &&
              questions.map((question) => (
                <Row
                  key={question.id}
                  question={question}
                  where={group ? undefined : t("question.in", { level: places.label(t, question.owner) })}
                  unread={unread?.some(({ id }) => id === question.id) ?? false}
                  selected={question.id === at}
                  onChoose={() => choose(question.id)}
                  onOpen={() => {
                    choose(question.id);
                    if (!pane.hasReader()) setReading(true);
                  }}
                  onEdit={() => {
                    choose(question.id);
                    editing.set(question.id, true);
                    if (!pane.hasReader()) setReading(true);
                  }}
                />
              ))}
          </div>
        </section>
      ))}
    </ListPage>
  );
}

/** Its place among the open ones of its owner, which is what the keys move it in. */
function positionOf(all: Question[], question: Question) {
  if (question.status !== "open") return undefined;
  const own = all
    .filter(({ owner, status }) => status === "open" && ownerId(owner) === ownerId(question.owner))
    .sort((a, b) => a.position - b.position || a.id - b.id);
  return { index: own.indexOf(question), count: own.length };
}

interface RowProps {
  question: Question;
  where: string | undefined;
  unread: boolean;
  selected: boolean;
  onChoose(): void;
  onOpen(): void;
  onEdit(): void;
}

function Row({ question, where, unread, selected, onChoose, onOpen, onEdit }: RowProps) {
  const { t } = useApp();
  const box = useRef<HTMLDivElement>(null);
  const { facts, openMenu, layer } = useQuestion(question, { box, keys: "none", onEdit });
  return (
    <div ref={box}>
      <Item
        icon={GLYPHS[question.status]}
        text={question.text}
        wrap
        detail={<Joined parts={[where, facts.asked, facts.byDate, facts.closedText]} />}
        detailWraps
        selected={selected}
        end={unread && <UnreadDot label={t("tree.unread")} />}
        onOpen={onOpen}
        onMenu={(from) => {
          onChoose();
          openMenu(from);
        }}
      />
      {layer}
    </div>
  );
}

interface ReaderProps {
  question: Question;
  at: { index: number; count: number } | undefined;
  editing: Editing;
  onShow(): void;
}

/** A question read beside the list, with where the work it waits for stands. */
function QuestionReader({ question, at, editing, onShow }: ReaderProps) {
  const { t, go } = useApp();
  const places = usePlaces();
  const box = useRef<HTMLDivElement>(null);
  const { id, status, owner, projectId } = question;
  const ticks = useTicks(projectId);
  useSeen({ kind: "question", id }, question.updatedAt, box);
  const topic = useQuery("records.topic", { id: owner.level === "topic" ? owner.id : 0 }).data;
  const waiting = useQuery("notes.answering", { id }).data ?? [];
  const { facts, editor, canEdit, answer, openMenu, layer } = useQuestion(question, {
    ...{ at, box, keys: "page" as const },
    onEdit: (on) => editing.set(id, on),
    onShow,
  });
  const corrected = canEdit && editing.has(id);
  return (
    <div ref={box}>
      {corrected && status === "open" ? (
        <div className="a-reader">{editor(editing.quiet(id))}</div>
      ) : (
        <Reader
          title={question.text}
          facts={
            <>
              <Fact>{t(`question.state.${status}`)}</Fact>
              {facts.asked && <Fact>{facts.asked}</Fact>}
              {facts.byDate && <Fact>{facts.byDate}</Fact>}
              {facts.closedText && <Fact>{facts.closedText}</Fact>}
              {facts.logged && <Fact>{facts.logged}</Fact>}
              <Fact onEdit={() => go(ownerRoute(owner))}>{places.path(owner)}</Fact>
              <FromImport record={{ kind: "question", id: question.id }} fact />
            </>
          }
          actions={
            <>
              {status === "open" && (
                <Button icon={Check} onClick={answer}>
                  {t("question.mark_answered")}
                </Button>
              )}
              {canEdit && (
                <IconButton
                  icon={Pencil}
                  label={t(status === "open" ? "common.edit" : "question.edit_answer")}
                  keys="E"
                  onClick={() => editing.set(id, true)}
                />
              )}
              <IconButton
                icon={Ellipsis}
                label={t("common.more")}
                aria-haspopup="menu"
                onClick={(e) => openMenu(e.currentTarget)}
              />
            </>
          }
        >
          {corrected
            ? editor(editing.quiet(id))
            : question.answer && (
                <Markdown
                  text={question.answer}
                  projectId={projectId}
                  onTick={status === "answered" ? ticks({ kind: "answer", id }) : undefined}
                />
              )}
          {waiting.length > 0 && (
            <Region
              title={t("question.answer_waiting")}
              end={
                <Button variant="ghost" compact onClick={() => go({ page: "inbox", id: projectId })}>
                  {t("question.file_answer")}
                </Button>
              }
            >
              {waiting.map((note) => (
                <Markdown key={note.id} text={note.text} projectId={projectId} />
              ))}
            </Region>
          )}
          {topic && (
            <Region
              title={places.label(t, owner)}
              end={<StatusBadge status={topic.status} label={t(`status.${topic.status}`)} />}
            >
              {topic.state ? (
                <Markdown text={topic.state} projectId={projectId} onTick={ticks({ kind: "state", owner })} />
              ) : (
                <p className="a-quiet">{t("state.empty")}</p>
              )}
            </Region>
          )}
        </Reader>
      )}
      {layer}
    </div>
  );
}
