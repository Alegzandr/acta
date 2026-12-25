import { Ellipsis, Pencil } from "lucide-react";
import { type ReactNode, useState } from "react";
import type { Epic, Project } from "../../core/model.ts";
import { shortId } from "../../core/model.ts";
import type { Scope } from "../../core/store/questions.ts";
import { longTime } from "../../shared/i18n/time.ts";
import { Files, useFiles } from "../attach/strip.tsx";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { GettingStarted, IconButton, PageHead, ProjectPage as ProjectScreen } from "../design/index.ts";
import { useLeftDrafts } from "../drafts.ts";
import { authorInline } from "../format.ts";
import { FromImport } from "../imports/from.tsx";
import { useImportNotice } from "../imports/notice.tsx";
import { Markdown } from "../markdown.tsx";
import { usePlaces } from "../places.ts";
import { QuestionsSection, useEditing } from "../questions/section.tsx";
import { rename, saveText } from "../record/actions.ts";
import { allDone, useRecordHead } from "../record/facts.tsx";
import { Folds, useUnfold } from "../record/folds.tsx";
import { leftOpen, RecordPage, useKnowledge } from "../record/page-parts.tsx";
import { TextEdit, TitleEdit } from "../record/text-edit.tsx";
import { useTicks } from "../record/ticks.ts";
import { FRESH, type TableView } from "../record/topic-table.ts";
import { useOverview } from "../record/use-overview.tsx";
import { useTopics } from "../record/use-topics.tsx";
import { useView } from "../record/views.ts";
import { TranscriptsSection } from "../transcripts/section.tsx";
import { PageSessionButton } from "./session-button.tsx";
import { useStartSteps } from "./start-steps.ts";

export function ProjectPage({ id }: { id: number }) {
  const owner: Scope = { level: "project", id };
  return (
    <RecordPage owner={owner} query={useQuery("records.project", { id })}>
      {(project, notice) => (
        <Folds kind="project">
          <Loader owner={owner} projectId={id} record={project} notice={notice} />
        </Folds>
      )}
    </RecordPage>
  );
}

export function EpicPage({ id }: { id: number }) {
  const owner: Scope = { level: "epic", id };
  return (
    <RecordPage owner={owner} query={useQuery("records.epic", { id })}>
      {(epic, notice) => (
        <Folds kind="epic" own={{ id: shortId("epic", id), fold: "overview" }}>
          <Loader owner={owner} projectId={epic.projectId} record={epic} notice={notice} />
        </Folds>
      )}
    </RecordPage>
  );
}

interface LoaderProps {
  owner: Scope;
  projectId: number;
  record: Project | Epic;
  notice: ReactNode;
}

function Loader({ owner, projectId, record, notice }: LoaderProps) {
  const app = useApp();
  const { t, preferences, go } = app;
  const { language } = preferences;
  const { level, id } = owner;
  const place = shortId(level, id);
  const places = usePlaces();
  const tree = places.tree(projectId);
  const [naming, setNaming] = useState(false);
  const [describing, setDescribing] = useState<"typed" | "restored" | null>(null);
  const [view, setView] = useView<TableView>(`topics.${place}`, FRESH);
  const unfold = useUnfold(level);
  const questions = useEditing();
  const ticks = useTicks(projectId);
  const knowledge = useKnowledge(owner);
  const topics = useTopics({ owner, projectId, tree, view, onView: setView });
  const overview = useOverview({
    ...{ owner, projectId, view },
    onFilter: (patch) => {
      setView(patch);
      topics.reveal();
    },
  });

  useLeftDrafts(place, projectId, (fields) => {
    if (fields.includes("description")) setDescribing((now) => now ?? "restored");
    questions.restore(leftOpen(fields, "question"));
  });

  const progress =
    level === "project" ? tree?.project.progress : tree?.epics.find(({ epic }) => epic.id === id)?.epic.progress;
  const head = useRecordHead({
    record: {
      ...{ owner, projectId, epicId: level === "epic" ? id : null, status: null, dueOn: record.dueOn },
      report: "report" in record ? record.report : null,
      closed: progress !== undefined && allDone(progress),
    },
    onRename: () => setNaming(true),
    onDeleted: () => {
      if (level === "epic") return go({ page: "project", id: projectId });
      const next = places.trees.find(({ project }) => project.id !== id);
      if (next) go({ page: "project", id: next.project.id });
    },
  });
  useCommands(notice ? {} : { ...head.commands, ...overview.commands, "topic.new": { run: topics.add } });

  // A project holds none itself: they are on its topics and epics.
  const holder = level === "epic" ? ({ kind: "epic", id } as const) : null;
  const held = useFiles(holder ? [holder] : []);
  const files = holder ? held(holder) : [];

  const editing = describing && (
    <TextEdit
      label={t("section.description")}
      draftKey={`${place}.description`}
      projectId={projectId}
      stored={record.description}
      {...(holder && { filesTo: holder })}
      quiet={describing === "restored"}
      onSave={(text, base) =>
        saveText(app, { owner, projectId }, "description", { text, base, stored: record.description })
      }
      onClose={() => setDescribing(null)}
    />
  );
  const imported = useImportNotice(level === "project" ? projectId : null);
  const startSteps = useStartSteps(level === "project" ? tree : undefined, place);
  const { toCheck, commands: _, ...lines } = overview;
  return (
    <>
      <ProjectScreen
        head={
          <PageHead
            crumbs={
              level === "epic"
                ? [
                    {
                      label: places.title({ level: "project", id: projectId }),
                      onOpen: () => go({ page: "project", id: projectId }),
                    },
                  ]
                : undefined
            }
            meta={
              <>
                <FromImport record={{ kind: level, id }} />
                {t("meta.record", {
                  id: place,
                  when: longTime(language, record.updatedAt),
                  author: authorInline(t, record.updatedBy),
                })}
              </>
            }
            title={
              naming ? (
                <TitleEdit
                  label={t("tree.rename")}
                  value={record.title}
                  needed={t("topic.needs_title")}
                  onSave={(title) => rename(app, { owner, projectId }, record.title, title)}
                  onClose={() => setNaming(false)}
                />
              ) : (
                // biome-ignore lint/a11y/noStaticElementInteractions: F2 and the menu do the same
                <span onDoubleClick={() => setNaming(true)}>{record.title}</span>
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
        notice={notice || imported}
        {...lines}
        figures={topics.isEmpty ? undefined : lines.figures}
        start={topics.isEmpty ? <GettingStarted steps={startSteps} /> : undefined}
        asks={<QuestionsSection owner={owner} projectId={projectId} editing={questions} />}
        questions={[]}
        onQuestion={() => {}}
        onAnswered={() => {}}
        description={
          editing ||
          ((record.description || files.length > 0) && (
            <>
              {record.description && (
                <Markdown
                  text={record.description}
                  projectId={projectId}
                  onTick={notice ? undefined : ticks({ kind: "description", owner })}
                />
              )}
              <Files files={files} />
            </>
          ))
        }
        descriptionEnd={
          !describing && (
            <IconButton
              icon={Pencil}
              compact
              label={`${t("common.edit")}: ${t("section.description")}`}
              onClick={() => {
                unfold("description");
                setDescribing("typed");
              }}
            />
          )
        }
        knowledge={knowledge.items}
        shelf={level === "epic" && <TranscriptsSection owner={owner} />}
        knowledgeMore={
          (knowledge.more || toCheck > 0) && (
            <>
              {knowledge.more}
              {toCheck > 0 && (
                <button type="button" className="a-fold-row" onClick={() => go({ page: "knowledge", owner })}>
                  {t("overview.to_check", { n: toCheck })}
                </button>
              )}
            </>
          )
        }
        onKnowledge={knowledge.open}
        {...topics.props}
      />
      {head.layer}
      {topics.layer}
    </>
  );
}
