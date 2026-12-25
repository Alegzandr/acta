import { Ellipsis, Pencil } from "lucide-react";
import { useMemo, useState } from "react";
import type { Entry, EntryKind, Topic } from "../../core/model.ts";
import { importId, shortId } from "../../core/model.ts";
import { longTime } from "../../shared/i18n/time.ts";
import { timelineArgs } from "../../shared/opening.ts";
import { Files, useFiles } from "../attach/strip.tsx";
import { iconOf } from "../commands/icons.ts";
import { useCommandItem } from "../commands/menu-item.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { usePaged, useQuery } from "../data.ts";
import {
  Button,
  type EntryFilter,
  IconButton,
  type MenuOpener,
  PageHead,
  TopicPage as TopicScreen,
} from "../design/index.ts";
import { useLeftDrafts } from "../drafts.ts";
import { useWhole } from "../first-frame.ts";
import { authorInline, importsIn, namedIn, timelineDays } from "../format.ts";
import { KnowledgeSection } from "../knowledge/section.tsx";
import { focusedRow } from "../list-keys.ts";
import { Markdown } from "../markdown.tsx";
import { MessagesSection } from "../messages/section.tsx";
import { usePane } from "../pane.ts";
import { usePlaces } from "../places.ts";
import { leftQuestions } from "../questions/asked-draft.ts";
import { QuestionsSection, useEditing } from "../questions/section.tsx";
import { deleteEntry, editEntry, rename, saveText } from "../record/actions.ts";
import { ownerOfTopic, topicClosed, useRecordHead } from "../record/facts.tsx";
import { Folds, useUnfold } from "../record/folds.tsx";
import { leftOpen, RecordPage, useSeen } from "../record/page-parts.tsx";
import { TextEdit, TitleEdit } from "../record/text-edit.tsx";
import { useTicks } from "../record/ticks.ts";
import { TranscriptsSection } from "../transcripts/section.tsx";
import { useMenu } from "../vault/use-menu.tsx";
import { PageSessionButton } from "./session-button.tsx";

export function TopicPage({ id }: { id: number }) {
  return (
    <RecordPage owner={ownerOfTopic(id)} query={useQuery("records.topic", { id })}>
      {(topic, notice) => (
        <Folds kind="topic">
          <Loader topic={topic} notice={notice} />
        </Folds>
      )}
    </RecordPage>
  );
}

type Written = Exclude<EntryKind, "system">;
const WRITTEN: Written[] = ["progress", "decision", "discussion"];

/** More than a screen shows under the head of a topic. */
const FIRST_ENTRIES = 6;

/** The entries, newest first, and what is done to each. */
function useTimeline(topic: Topic, live: boolean) {
  const app = useApp();
  const item = useCommandItem();
  const { t, preferences } = app;
  const { projectId } = topic;
  const [filter, setFilter] = useState<EntryFilter>("all");
  const [pages, setPages] = useState(1);
  const editing = useEditing();
  const ticks = useTicks(projectId);
  const pane = usePane();
  const [menu, openMenu] = useMenu();
  const kinds: EntryKind[] = filter === "all" ? [] : [filter];
  const { data } = usePaged("timeline.entries", timelineArgs(topic.id, kinds), pages);
  const count = (kind: Written) => ({ id: topic.id, filter: { kinds: [kind] } });
  const decisions = useQuery("timeline.entries", count("decision")).data?.total ?? 0;
  const discussions = useQuery("timeline.entries", count("discussion")).data?.total ?? 0;
  const whole = useWhole();
  const entries = data?.items ?? [];
  const people = useQuery("people.names", { uuids: namedIn(entries) }).data;
  const imports = useQuery("imports.names", { uuids: importsIn(entries) }).data ?? {};
  const names = {
    ...people,
    ...Object.fromEntries(Object.entries(imports).map(([uuid, id]) => [uuid, importId(id)])),
  };
  const seenAt = useSeen({ kind: "topic", id: topic.id }, topic.updatedAt);

  const files = useFiles(entries.map(({ id }) => ({ kind: "entry", id })));

  const body = (entry: Entry) =>
    editing.has(entry.id) ? (
      <TextEdit
        label={t("common.edit")}
        draftKey={`${shortId("topic", topic.id)}.entry_${entry.id}`}
        projectId={projectId}
        stored={entry.text}
        required
        filesTo={{ kind: "entry", id: entry.id }}
        quiet={editing.quiet(entry.id)}
        onSave={(text) => editEntry(app, projectId, entry, { kind: entry.kind as Written, text })}
        onClose={() => editing.set(entry.id, false)}
      />
    ) : (
      <>
        <Markdown
          text={entry.text}
          projectId={projectId}
          onTick={entry.kind === "system" || !live ? undefined : ticks({ kind: "entry", id: entry.id })}
        />
        <Files files={files({ kind: "entry", id: entry.id })} />
      </>
    );

  const copy = (id: number) => {
    const entry = entries.find((one) => one.id === id);
    if (!entry) return;
    void window.acta.copyText(entry.text);
    app.toast(t("common.copied"));
  };
  const entryMenu = (id: string, at: Parameters<MenuOpener>[0]) => {
    const entry = entries.find((one) => one.id === Number(id));
    if (!entry) return;
    const change = (kind: Written) => {
      if (kind !== entry.kind) void editEntry(app, projectId, entry, { kind, text: entry.text });
    };
    openMenu(at, t("common.more"), [
      item("entry.edit", { run: () => editing.set(entry.id, true) }),
      item("entry.copy_markdown", { run: () => copy(entry.id) }),
      {
        label: t("entry.change_type"),
        icon: iconOf("entry.type"),
        submenu: WRITTEN.map((kind) => ({
          label: t(`entry.${kind}`),
          checked: kind === entry.kind,
          run: () => change(kind),
        })),
      },
      "line",
      item("entry.delete", { run: () => deleteEntry(app, projectId, entry.id) }),
    ]);
  };

  // With the focus on an entry, the keys are for it.
  const row = useMemo(() => focusedRow("entry", () => pane.find(".a-page")), [pane]);
  const onEntry = (run: (id: number) => void) => ({
    run: () => {
      const id = Number(row()?.dataset.focus?.slice("entry:".length));
      if (entries.some((entry) => entry.id === id)) run(id);
    },
  });
  useCommands(
    {
      "entry.edit": onEntry((id) => editing.set(id, true)),
      "entry.copy_markdown": onEntry(copy),
      "entry.delete": onEntry((id) => deleteEntry(app, projectId, id)),
    },
    row,
  );

  const days = timelineDays(t, preferences.language, whole ? entries : entries.slice(0, FIRST_ENTRIES), {
    body,
    names,
    seenAt,
  });
  const more = whole && data !== undefined && data.items.length < data.total;
  return {
    menu,
    restore: editing.restore,
    props: {
      days,
      newEntries: days.reduce((n, day) => n + day.entries.filter(({ unread }) => unread).length, 0),
      filter,
      counts: { all: 0, progress: 0, decision: decisions, discussion: discussions },
      onFilter: (next: EntryFilter) => {
        setFilter(next);
        setPages(1);
      },
      onEntryMenu: entryMenu,
      older: more && (
        <Button variant="ghost" compact onClick={() => setPages(pages + 1)}>
          {t("timeline.older")}
        </Button>
      ),
    },
  };
}

type Field = "description" | "state";

function Loader({ topic, notice }: { topic: Topic; notice: React.ReactNode }) {
  const app = useApp();
  const { t, preferences, go } = app;
  const { language } = preferences;
  const { id, projectId, epicId } = topic;
  const owner = ownerOfTopic(id);
  const place = shortId("topic", id);
  const record = { owner, projectId };
  const places = usePlaces();
  const [naming, setNaming] = useState(false);
  const [open, setOpen] = useState<Partial<Record<Field, "typed" | "restored">>>({});
  const unfold = useUnfold("topic");
  const questions = useEditing();
  const timeline = useTimeline(topic, !notice);
  const ticks = useTicks(projectId);
  const onTick = (kind: Field) => (notice ? undefined : ticks({ kind, owner }));
  const files = useFiles([{ kind: "topic", id }])({ kind: "topic", id });

  useLeftDrafts(place, projectId, (fields) => {
    const texts = (["description", "state"] as const).filter((field) => fields.includes(field));
    setOpen((now) => ({ ...Object.fromEntries(texts.map((field) => [field, "restored"])), ...now }));
    void leftQuestions(place, fields).then(questions.restore);
    timeline.restore(leftOpen(fields, "entry"));
  });

  const head = useRecordHead({
    record: {
      ...record,
      ...{ epicId, status: topic.status, priority: topic.priority, dueOn: topic.dueOn, report: topic.report },
      closed: topicClosed(topic.status),
    },
    onRename: () => setNaming(true),
    onDeleted: () => go(epicId === null ? { page: "project", id: projectId } : { page: "epic", id: epicId }),
  });
  useCommands(notice ? {} : head.commands);

  const text = (field: Field, title: string) => {
    if (open[field]) {
      return (
        <TextEdit
          label={title}
          draftKey={`${place}.${field}`}
          projectId={projectId}
          stored={topic[field]}
          {...(field === "state" ? { role: "lead" as const } : { filesTo: { kind: "topic" as const, id } })}
          quiet={open[field] === "restored"}
          onSave={(next, base) => saveText(app, record, field, { text: next, base, stored: topic[field] })}
          onClose={() => setOpen((now) => ({ ...now, [field]: undefined }))}
        />
      );
    }
    if (field === "state")
      return topic.state && <Markdown text={topic.state} projectId={projectId} onTick={onTick("state")} />;
    if (!topic.description && files.length === 0) return null;
    return (
      <>
        {topic.description && (
          <Markdown text={topic.description} projectId={projectId} onTick={onTick("description")} />
        )}
        <Files files={files} />
      </>
    );
  };
  const edit = (field: Field, label: string) =>
    !open[field] &&
    !notice && (
      <IconButton
        icon={Pencil}
        compact
        label={t("common.pair", { label: t("common.edit"), value: label })}
        onClick={() => {
          unfold(field);
          setOpen((now) => ({ ...now, [field]: "typed" }));
        }}
      />
    );

  const crumbs = [
    { label: places.title({ level: "project", id: projectId }), onOpen: () => go({ page: "project", id: projectId }) },
    ...(epicId === null
      ? []
      : [{ label: places.title({ level: "epic", id: epicId }), onOpen: () => go({ page: "epic", id: epicId }) }]),
  ];
  const state = text("state", t("section.state"));
  return (
    <>
      <TopicScreen
        head={
          <PageHead
            still={Boolean(notice)}
            crumbs={crumbs}
            meta={t("meta.record", {
              id: place,
              when: longTime(language, topic.updatedAt),
              author: authorInline(t, topic.updatedBy),
            })}
            title={
              naming ? (
                <TitleEdit
                  label={t("tree.rename")}
                  value={topic.title}
                  needed={t("topic.needs_title")}
                  onSave={(title, gone) => rename(app, record, topic.title, title, gone)}
                  onClose={() => setNaming(false)}
                />
              ) : (
                // biome-ignore lint/a11y/noStaticElementInteractions: F2 and the menu do the same
                <span onDoubleClick={() => !notice && setNaming(true)}>{topic.title}</span>
              )
            }
            actions={
              <>
                <PageSessionButton page={place} />
                <IconButton icon={Ellipsis} label={t("common.more")} onClick={(e) => head.more(e.currentTarget)} />
              </>
            }
            facts={head.facts}
          />
        }
        notice={notice}
        state={
          state
            ? {
                body: state,
                updated: (
                  <>
                    {t("state.updated", {
                      when: longTime(language, topic.stateUpdatedAt ?? topic.updatedAt),
                      author: authorInline(t, topic.stateUpdatedBy ?? topic.updatedBy),
                    })}
                    {edit("state", t("section.state"))}
                  </>
                ),
              }
            : undefined
        }
        description={text("description", t("section.description"))}
        descriptionEnd={edit("description", t("section.description"))}
        {...timeline.props}
        {...(notice && { noDays: t("deleted.timeline") })}
        asks={
          <>
            {!notice && <MessagesSection owner={owner} />}
            <QuestionsSection owner={owner} projectId={projectId} editing={questions} />
          </>
        }
        questions={[]}
        onQuestion={() => {}}
        onAnswered={() => {}}
        knowledge={<KnowledgeSection owner={owner} live={!notice} />}
      >
        <TranscriptsSection owner={owner} />
      </TopicScreen>
      {head.layer}
      {timeline.menu}
    </>
  );
}
