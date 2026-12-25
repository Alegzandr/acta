import {
  Bot,
  CircleCheck,
  CircleHelp,
  CirclePlus,
  CornerDownRight,
  Layers,
  type LucideIcon,
  MessageSquare,
  Undo2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { isAgent, type Note, type ProjectTree, shortId } from "../../core/model.ts";
import type { FilingPlace } from "../../core/store/filing.ts";
import { compactTime, longTime } from "../../shared/i18n/time.ts";
import { ABOUT } from "../../shared/providers.ts";
import { Files, MovedFiles, TrayDrop, useFiles, useTray } from "../attach/strip.tsx";
import { NoteForm } from "../capture/note-form.tsx";
import { useKeyNames } from "../commands/hints.ts";
import { iconOf } from "../commands/icons.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { usePaged, useQuery } from "../data.ts";
import {
  Button,
  Filter,
  IconButton,
  InboxPage as InboxScreen,
  type MenuOpener,
  Page,
  PageHead,
  PageState,
} from "../design/index.ts";
import { useLeftDrafts } from "../drafts.ts";
import { authorInline } from "../format.ts";
import { FromImport } from "../imports/from.tsx";
import { editNote, file, removeNote, reportNote, unfile } from "../inbox/actions.ts";
import { destinations, outcome, reportPeople } from "../inbox/model.ts";
import { useChoice } from "../list-keys.ts";
import type { Anchor } from "../markdown/popover.tsx";
import { Markdown } from "../markdown.tsx";
import { usePane } from "../pane.ts";
import { found } from "../pickers/choose.tsx";
import { PersonPicker } from "../pickers/person-field.tsx";
import { ownerRoute, usePlaces } from "../places.ts";
import { useEditing } from "../questions/section.tsx";
import { leftOpen } from "../record/page-parts.tsx";
import { TextEdit } from "../record/text-edit.tsx";
import { useTicks } from "../record/ticks.ts";
import { useView } from "../record/views.ts";
import { sendToPage } from "../sessions.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { bring } from "../workbench/bench.ts";
import { Loaded } from "./loaded.tsx";

/** Destinations drawn at once: typing finds the others. */
const PLACES = 40;
/** A long note is read beside the list, not in it. */
const ROW_CHARS = 400;

const ICONS: Record<FilingPlace["kind"], LucideIcon> = {
  answer: CircleCheck,
  topic: CirclePlus,
  epic: Layers,
  entry: MessageSquare,
  question: CircleHelp,
};

export function InboxPage({ id }: { id: number }) {
  const { t } = useApp();
  const tree = usePlaces().tree(id);
  const project = useQuery("records.project", { id });
  if (project.error?.code === "not_found") {
    return (
      <Page head={<PageHead title={t("tree.inbox")} />}>
        <PageState title={t("deleted.notice.project")} />
      </Page>
    );
  }
  return <Loaded query={project}>{() => tree && <Inbox projectId={id} tree={tree} />}</Loaded>;
}

interface View {
  filter: "open" | "filed";
  chosen: number | null;
  person: number | null;
}

function Inbox({ projectId, tree }: { projectId: number; tree: ProjectTree }) {
  const app = useApp();
  const keyName = useKeyNames();
  const pane = usePane();
  const { t, preferences, go } = app;
  const { language } = preferences;
  const place = shortId("project", projectId);
  const places = usePlaces();
  const [view, setView] = useView<View>(`inbox.${place}`, { filter: "open", chosen: null, person: null });
  const [pages, setPages] = useState(1);
  const [reading, setReading] = useState(false);
  const [query, setQuery] = useState("");
  const [picking, setPicking] = useState<{ note: Note; at: Anchor } | null>(null);
  const [menu, openMenu] = useMenu();
  const editing = useEditing();
  const isOpen = view.filter === "open";
  const { data, error } = usePaged(isOpen ? "notes.inbox" : "notes.filed", { id: projectId }, pages);

  useLeftDrafts(place, projectId, (fields) => editing.restore(leftOpen(fields, "note")));

  const listed = data?.items ?? [];
  const people = reportPeople(listed);
  // Once no listed note is for them, the filter has nothing to hold.
  const person = people.find(({ id }) => id === view.person) ?? null;
  const notes = person ? listed.filter(({ reportTo }) => reportTo?.id === person.id) : listed;
  const choose = (chosen: number) => {
    setView({ chosen });
    setQuery("");
  };
  const at = useChoice({
    ids: notes.map(({ id }) => id),
    chosenId: view.chosen,
    onChoose: choose,
    onOpen: () => {
      if (pane.hasReader()) pane.find("[data-file-field]")?.focus();
      else setReading(true);
    },
  });
  const note = notes.find(({ id }) => id === at);
  const held = useFiles(note ? [{ kind: "note", id: note.id }] : []);
  const files = note ? held({ kind: "note", id: note.id }) : [];
  const answers = useAnswer(projectId, note);

  const titleOf = (owner: Parameters<typeof places.get>[0]) => places.get(owner)?.title;
  const detail = (one: Note): ReactNode => {
    const filed = outcome(t, one, titleOf);
    return [
      compactTime(language, one.filedAt ?? one.createdAt),
      filed.text,
      one.filedBy !== null && isAgent(one.filedBy) && t("inbox.by_agent", { agent: ABOUT[one.filedBy].name }),
      one.reportTo && t("report.to", { name: one.reportTo.name }),
      one.answersId !== null && isOpen && t("inbox.answers", { id: shortId("question", one.answersId) }),
    ]
      .filter(Boolean)
      .join(" · ");
  };

  const edit = (one: Note) => {
    choose(one.id);
    editing.set(one.id, true);
    if (!pane.hasReader()) setReading(true);
  };
  const fileFrom = (one: Note) => {
    choose(one.id);
    if (!pane.hasReader()) setReading(true);
    requestAnimationFrame(() => pane.find("[data-file-field]")?.focus());
  };
  const report = (one: Note, from: Parameters<MenuOpener>[0]) => setPicking({ note: one, at: anchorOf(from) });
  /** The reader, where it took the place of the list. */
  const row = () =>
    pane.find(reading && !pane.hasReader() ? ".a-reader" : ".a-list-scroll [aria-current]") ?? document.body;
  useCommands(
    note
      ? {
          "note.delete": { run: () => removeNote(app, note) },
          ...(isOpen
            ? {
                "note.edit": { run: () => edit(note) },
                "note.file": { run: () => fileFrom(note) },
                "note.make_topic": { run: () => void file(app, note, { kind: "topic", epicId: null }) },
                "record.report": { run: () => report(note, row()) },
              }
            : { "note.unfile": { run: () => unfile(app, note) } }),
        }
      : {},
    pane.scope,
  );

  const noteMenu = (id: string, from: Parameters<MenuOpener>[0]) => {
    const one = notes.find((each) => each.id === Number(id));
    if (!one) return;
    choose(one.id);
    const remove = {
      label: t("common.delete"),
      icon: iconOf("record.delete"),
      danger: true,
      keys: keyName("Delete"),
      run: () => removeNote(app, one),
    };
    openMenu(
      from,
      t("tree.inbox"),
      isOpen
        ? [
            {
              ...{ label: t("inbox.make_topic"), icon: iconOf("note.make_topic"), keys: "T" },
              run: () => void file(app, one, { kind: "topic", epicId: null }),
            },
            { label: t("inbox.file_to"), icon: iconOf("note.file"), keys: "F", run: () => fileFrom(one) },
            { label: t("common.edit"), icon: iconOf("record.edit"), keys: "E", run: () => edit(one) },
            { label: t("cmd.report_set"), icon: iconOf("record.report"), keys: "R", run: () => report(one, from) },
            ...(one.reportTo
              ? [
                  {
                    label: t("cmd.report_clear"),
                    icon: iconOf("record.report_clear"),
                    run: () => reportNote(app, one, null),
                  },
                ]
              : []),
            "line",
            remove,
          ]
        : [{ label: t("cmd.unfile"), icon: iconOf("note.unfile"), run: () => unfile(app, one) }, "line", remove],
    );
  };

  const triage = async () => {
    if ((await sendToPage(place, "/acta:triage")) === "busy") app.toast(t("inbox.file_busy"));
    bring("terminal");
  };

  const where = note && isOpen ? found(destinations(t, tree, answers), query).slice(0, PLACES) : [];
  const more = data !== undefined && data.items.length < data.total;
  const filed = note && !isOpen ? outcome(t, note, titleOf) : null;
  const corrected = note !== undefined && isOpen && editing.has(note.id);
  if (error) return <Loaded query={{ data: undefined, error }}>{() => null}</Loaded>;
  return (
    <>
      <InboxScreen
        head={
          <PageHead
            crumbs={[{ label: tree.project.title, onOpen: () => go({ page: "project", id: projectId }) }]}
            meta={t("inbox.count", { n: tree.project.inbox })}
            title={t("tree.inbox")}
            actions={
              <Button icon={Bot} variant="primary" disabled={tree.project.inbox === 0} onClick={() => void triage()}>
                {t("inbox.file")}
              </Button>
            }
          />
        }
        composer={<NoteForm projectId={projectId} draftKey={`${place}.inbox`} />}
        filter={view.filter}
        onFilter={(filter) => {
          setView({ filter, chosen: null });
          setPages(1);
          setReading(false);
        }}
        filters={
          people.length > 0 && (
            <Filter
              label={t("prop.report_to")}
              value={person?.name}
              clearLabel={t("filter.clear")}
              onOpen={(from) =>
                openMenu(from, t("prop.report_to"), [
                  {
                    ...{ label: t("report.filter.anyone"), checked: !person },
                    run: () => setView({ person: null }),
                  },
                  ...people.map(({ id, name, count }) => ({
                    ...{ label: name, keys: String(count), checked: id === person?.id },
                    run: () => setView({ person: id }),
                  })),
                ])
              }
              onClear={() => setView({ person: null })}
            />
          )
        }
        notes={notes.map((one) => ({ id: String(one.id), text: one.text.slice(0, ROW_CHARS), detail: detail(one) }))}
        selected={String(at)}
        onSelect={(id) => {
          choose(Number(id));
          if (!pane.hasReader()) setReading(true);
        }}
        onMenu={noteMenu}
        more={
          more && (
            <Button variant="ghost" compact onClick={() => setPages(pages + 1)}>
              {t("common.show_more")}
            </Button>
          )
        }
        reading={{ on: reading && note !== undefined, back: t("tree.inbox"), onBack: () => setReading(false) }}
        note={
          note && {
            editing: corrected,
            body: corrected ? (
              <TextEdit
                key={note.id}
                label={t("common.edit")}
                draftKey={`${place}.note_${note.id}`}
                projectId={projectId}
                stored={note.text}
                required
                filesTo={{ kind: "note", id: note.id }}
                quiet={editing.quiet(note.id)}
                onSave={(text) => editNote(app, note, text)}
                onClose={() => editing.set(note.id, false)}
              />
            ) : (
              <NoteText key={note.id} note={note} open={isOpen} />
            ),
            meta: (
              <span>
                {t("common.by", { when: longTime(language, note.createdAt), author: authorInline(t, note.author) })}
                {note.reportTo && ` · ${t("report.to", { name: note.reportTo.name })}`}
                <FromImport record={{ kind: "note", id: note.id }} before=" · " />
              </span>
            ),
            actions: filed && (
              <>
                {filed.owner && (
                  <IconButton
                    icon={CornerDownRight}
                    label={t("common.open")}
                    onClick={() => filed.owner && go(ownerRoute(filed.owner))}
                  />
                )}
                <IconButton icon={Undo2} label={t("cmd.unfile")} onClick={() => unfile(app, note)} />
              </>
            ),
            attachments: filed ? (
              <>
                <p className="a-quiet">{detail(note)}</p>
                <MovedFiles noteId={note.id} />
              </>
            ) : (
              !corrected && <Files files={files} />
            ),
            ...(isOpen && !corrected && { onEdit: () => edit(note) }),
            onDelete: () => removeNote(app, note),
          }
        }
        filing={
          note && isOpen && !corrected
            ? {
                query,
                onQuery: setQuery,
                destinations: where.map(({ id, title, detail: path, to }) => ({
                  ...{ id, icon: ICONS[to.kind], title, path },
                  ...(id === "topic" && { keys: "T" }),
                })),
                onFile: (id) => {
                  const to = where.find((one) => one.id === id)?.to;
                  if (!to) return;
                  setQuery("");
                  void file(app, note, to);
                },
              }
            : undefined
        }
      />
      {menu}
      {picking && (
        <PersonPicker
          label={t("prop.report_to")}
          place={{ projectId, epicId: null }}
          at={picking.at}
          current={picking.note.reportTo}
          onPick={(next) => reportNote(app, picking.note, next)}
          onClose={() => setPicking(null)}
        />
      )}
    </>
  );
}

/** What is dropped on an open note is attached to it at once. */
function NoteText({ note: { id, text, projectId }, open }: { note: Note; open: boolean }) {
  const owner = { kind: "note", id } as const;
  const tray = useTray(owner);
  const ticks = useTicks(projectId);
  const body = <Markdown text={text} projectId={projectId} onTick={open ? ticks(owner) : undefined} />;
  return open ? (
    <TrayDrop tray={tray} atRest={owner}>
      {body}
    </TrayDrop>
  ) : (
    body
  );
}

const anchorOf = (at: Parameters<MenuOpener>[0]): Anchor =>
  at instanceof HTMLElement ? at.getBoundingClientRect() : { left: at.x, top: at.y, bottom: at.y };

/** The question a note answers, while it can still be answered. */
function useAnswer(projectId: number, note: Note | undefined): { id: number; text: string } | null {
  const { data } = useQuery("questions.find", { projectId });
  const question = data?.find(({ id }) => id === note?.answersId);
  return question ? { id: question.id, text: question.text } : null;
}
