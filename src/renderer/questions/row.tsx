import { Check, CircleCheck, CircleDot, CircleHelp, CircleSlash, Ellipsis, Folder, Layers } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { type Owner, ownerId, type Place, type Question } from "../../core/model.ts";
import { dateText } from "../../shared/i18n/time.ts";
import { QUESTION_MAX } from "../../shared/limits.ts";
import { type CommandHandlers, useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { Button, DueText, FieldNote, IconButton, Item, Labelled, UnreadDot } from "../design/index.ts";
import { useDraft } from "../drafts.ts";
import { authorInline, due } from "../format.ts";
import type { Anchor } from "../markdown/popover.tsx";
import { Markdown } from "../markdown.tsx";
import type { Person } from "../people.ts";
import { type Choice, Choose } from "../pickers/choose.tsx";
import { DatePicker } from "../pickers/date-picker.tsx";
import { PersonField } from "../pickers/person-field.tsx";
import { ownerRoute, topicsOf, usePlaces } from "../places.ts";
import { TextEdit } from "../record/text-edit.tsx";
import { type MenuAction, useMenu } from "../vault/use-menu.tsx";
import { drop, editAnswer, markAnswered, move, remove, reopen, reorder, revise, setExpected } from "./actions.ts";
import { cleanText, counter } from "./model.ts";

const GLYPHS = { open: CircleHelp, answered: CircleCheck, dropped: CircleSlash };

interface Props {
  question: Question;
  unread?: boolean;
  /** Its place among the open questions of its owner, and how many they are. */
  at?: { index: number; count: number };
  /** Said when the list mixes owners: "in Topic Embed the terminal". */
  where?: string;
  editing: boolean;
  /** It came back with its draft: it does not take the keyboard. */
  quiet?: boolean;
  onEdit(editing: boolean): void;
}

/** A question with its menu, its keys and its editor. */
export function QuestionRow({ question, unread, at, where, editing, quiet, onEdit }: Props) {
  const app = useApp();
  const { t, go, preferences } = app;
  const { language } = preferences;
  const places = usePlaces();
  const [menu, openMenu] = useMenu();
  const [dating, setDating] = useState<Anchor | null>(null);
  const [moving, setMoving] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const { id, status, owner, projectId, expectedOn, askedTo } = question;
  const open = status === "open";

  const row = () => box.current?.querySelector<HTMLElement>(".a-item") ?? (box.current as HTMLElement);
  const moves = (): Choice[] => {
    const tree = places.tree(projectId);
    if (!tree) return [];
    const epicId = places.get(owner)?.place.epicId ?? null;
    const near: Owner[] = [
      ...(owner.level === "topic" ? [owner] : []),
      ...(epicId === null ? [] : [{ level: "epic" as const, id: epicId }]),
      { level: "project", id: projectId },
    ];
    const known = new Set(near.map(ownerId));
    // What is above it first, then the rest of the project.
    const rest: Owner[] = [
      ...tree.epics.map(({ epic }) => ({ level: "epic" as const, id: epic.id })),
      ...topicsOf(tree).map((topic) => ({ level: "topic" as const, id: topic.id })),
    ];
    return [...near, ...rest.filter((one) => !known.has(ownerId(one)))]
      .filter((one) => ownerId(one) !== ownerId(owner))
      .map((to) => ({
        id: ownerId(to),
        title: places.title(to),
        detail: places.path(to),
        icon: { project: Folder, epic: Layers, topic: CircleDot }[to.level],
        run: () => void move(app, question, to),
      }));
  };
  const openMove = () => setMoving(true);
  const openDate = () => setDating(row().getBoundingClientRect());
  const step = (by: -1 | 1) => {
    const to = (at?.index ?? 0) + by;
    if (at && to >= 0 && to < at.count) reorder(app, question, at.index, to);
  };

  const handlers: CommandHandlers = {
    "question.delete": { run: () => remove(app, question) },
    "question.edit": { run: () => onEdit(true), disabled: status === "dropped" },
    ...(open
      ? {
          "question.answer": { run: () => void markAnswered(app, question) },
          "question.date": { run: openDate },
          "question.date_clear": { run: () => void setExpected(app, question, null), disabled: !expectedOn },
          "question.drop": { run: () => void drop(app, question) },
          "question.move": { run: openMove },
          "record.reorder_up": { run: () => step(-1) },
          "record.reorder_down": { run: () => step(1) },
        }
      : { "question.reopen": { run: () => void reopen(app, question) } }),
  };
  useCommands(handlers, box);

  const actions = (): MenuAction[] =>
    open
      ? [
          { label: t("question.mark_answered"), keys: "A", run: () => void markAnswered(app, question) },
          { label: t("common.edit"), keys: "E", run: () => onEdit(true) },
          { label: t("question.set_date"), keys: "D", run: openDate },
          ...(expectedOn
            ? [{ label: t("question.clear_date"), run: () => void setExpected(app, question, null) }]
            : []),
          { label: t("question.drop"), run: () => void drop(app, question) },
          { label: t("question.move"), keys: "M", run: openMove },
          "line",
          { label: t("common.delete"), keys: "Del", danger: true, run: () => remove(app, question) },
        ]
      : [
          { label: t("question.reopen"), run: () => void reopen(app, question) },
          ...(status === "answered" ? [{ label: t("question.edit_answer"), keys: "E", run: () => onEdit(true) }] : []),
          "line",
          { label: t("common.delete"), keys: "Del", danger: true, run: () => remove(app, question) },
        ];

  const asked = askedTo && (
    <button type="button" className="a-link-quiet" onClick={() => go({ page: "contact", id: askedTo.id })}>
      {t("question.asked", { name: askedTo.name })}
    </button>
  );
  const day = (at: number | null) => dateText(language, new Date(at ?? question.updatedAt));
  const expected = open ? due(t, language, expectedOn) : undefined;
  const closedText =
    !open &&
    t(status === "answered" ? "question.answered_by" : "question.dropped_by", {
      date: day(question.resolvedAt),
      author: authorInline(t, question.resolvedBy ?? question.updatedBy),
    });
  const logged = question.decisionEntryId !== null && owner.level === "topic" && (
    <button type="button" className="a-link-quiet" onClick={() => go(ownerRoute(owner))}>
      {t("question.logged")}
    </button>
  );
  const byDate = expected && (
    <>
      {t("question.by", { date: dateText(language, new Date(`${expectedOn}T00:00:00`)) })}
      {expected.state !== "later" && (
        <>
          {" "}
          <DueText due={{ ...expected, tooltip: undefined }} />
        </>
      )}
    </>
  );

  let shown: ReactNode;
  if (editing && open) shown = <QuestionEditor question={question} quiet={quiet} onClose={() => onEdit(false)} />;
  else if (editing && status === "answered") {
    shown = (
      <TextEdit
        label={t("question.edit_answer")}
        draftKey={`${ownerId(owner)}.question_${id}`}
        projectId={projectId}
        stored={question.answer ?? ""}
        quiet={quiet}
        onSave={(text) => editAnswer(app, question, text)}
        onClose={() => onEdit(false)}
      />
    );
  } else {
    shown = (
      <Item
        icon={GLYPHS[status]}
        text={question.text}
        wrap
        focusKey={`question:${id}`}
        detail={<Joined parts={[where, asked, byDate, closedText, logged]} />}
        detailWraps
        end={unread && <UnreadDot label={t("tree.unread")} />}
        actions={
          <>
            {open && (
              <IconButton
                icon={Check}
                compact
                tabIndex={-1}
                label={t("question.mark_answered")}
                keys="A"
                onClick={() => void markAnswered(app, question)}
              />
            )}
            <IconButton
              icon={Ellipsis}
              compact
              tabIndex={-1}
              label={t("common.more")}
              aria-haspopup="menu"
              onClick={(e) => openMenu(e.currentTarget, question.text, actions())}
            />
          </>
        }
        onOpen={() => status !== "dropped" && onEdit(true)}
        onMenu={(anchor) => openMenu(anchor, question.text, actions())}
      />
    );
  }
  return (
    <div ref={box}>
      {shown}
      {!editing && status === "answered" && question.answer && (
        <div className="a-question-answer a-prose">
          <Markdown text={question.answer} />
        </div>
      )}
      {menu}
      {moving && <Choose label={t("question.move")} choices={moves()} onClose={() => setMoving(false)} />}
      {dating && (
        <DatePicker
          label={t("question.field.by")}
          at={dating}
          current={expectedOn}
          onPick={(to) => void setExpected(app, question, to)}
          onClose={() => setDating(null)}
        />
      )}
    </div>
  );
}

/** What there is of the parts, with a comma between. */
function Joined({ parts }: { parts: ReactNode[] }) {
  const some = parts.filter(Boolean);
  if (some.length === 0) return null;
  return some.map((part, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: a fixed order, and nothing kept between draws
    <span key={i}>
      {i > 0 && ", "}
      {part}
    </span>
  ));
}

interface EditorProps {
  question: Question;
  quiet: boolean | undefined;
  onClose(): void;
}

function QuestionEditor({ question, quiet, onClose }: EditorProps) {
  const app = useApp();
  const { t, preferences } = app;
  const { owner, projectId, id } = question;
  const draft = useDraft(`${ownerId(owner)}.question_${id}`, question.text, projectId);
  const place: Place = usePlaces().get(owner)?.place ?? { projectId, epicId: null };
  const [typed, setTyped] = useState<string | null>(null);
  const [person, setPerson] = useState<Person | null>(question.askedTo);
  const [day, setDay] = useState(question.expectedOn);
  const [dating, setDating] = useState<Anchor | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const saving = useRef(false);
  if (draft.initial === undefined) return null;
  const text = typed ?? draft.initial;
  const close = () => {
    draft.done();
    onClose();
  };
  const save = async () => {
    if (saving.current || !text.trim()) return;
    saving.current = true;
    const result = await revise(app, question, { text: cleanText(text), askedTo: person, expectedOn: day });
    saving.current = false;
    if (result === "saved") close();
    else if (result === "person") setRefused(t("contact.out_of_scope", { name: person?.name ?? "" }));
  };
  const count = counter(text);
  return (
    <form
      className="a-question-edit"
      data-keys="own"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented) {
          e.stopPropagation();
          close();
        } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          void save();
        }
      }}
    >
      <textarea
        ref={quiet ? undefined : focusEnd}
        className="a-question-text"
        aria-label={t("common.edit")}
        maxLength={QUESTION_MAX}
        rows={1}
        value={text}
        onChange={(e) => {
          const next = e.target.value.replace(/\n/g, " ");
          setTyped(next);
          draft.typed(next);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (!e.shiftKey && !e.ctrlKey && !e.metaKey) void save();
        }}
      />
      {count !== null && <FieldNote>{t("question.counter", { n: count })}</FieldNote>}
      <div className="a-question-fields">
        <Labelled label={t("question.field.asked")}>
          <PersonField
            label={t("question.field.asked")}
            place={place}
            value={person}
            error={refused}
            onChange={(next) => {
              setRefused(null);
              setPerson(next);
            }}
            onEnter={() => void save()}
          />
        </Labelled>
        <Labelled label={t("question.field.by")}>
          <button
            type="button"
            className="a-field a-select"
            aria-label={t("question.field.by")}
            onClick={(e) => setDating(e.currentTarget.getBoundingClientRect())}
          >
            <span className="a-truncate">
              {day ? dateText(preferences.language, new Date(`${day}T00:00:00`)) : t("due.none")}
            </span>
          </button>
        </Labelled>
      </div>
      <div className="a-question-actions">
        <Button variant="ghost" compact onClick={close}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" variant="primary" compact disabled={!text.trim()}>
          {t("common.save")}
        </Button>
      </div>
      {dating && (
        <DatePicker
          label={t("question.field.by")}
          at={dating}
          current={day}
          onPick={setDay}
          onClose={() => setDating(null)}
        />
      )}
    </form>
  );
}

const focusEnd = (field: HTMLTextAreaElement | null) => {
  if (!field || field.dataset.started) return;
  field.dataset.started = "true";
  field.focus();
  field.setSelectionRange(field.value.length, field.value.length);
};
