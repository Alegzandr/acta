/** What a question says and what is done to it, for a row of a page and for the reader of theirs. */
import { CircleCheck, CircleDot, CircleHelp, CircleSlash, Folder, Layers } from "lucide-react";
import { type ReactNode, type RefObject, useState } from "react";
import { type Owner, ownerId, type Question, topicsOf } from "../../core/model.ts";
import { dateText } from "../../shared/i18n/time.ts";
import { useCommandItem } from "../commands/menu-item.ts";
import { type CommandHandlers, useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { DueText, type MenuOpener } from "../design/index.ts";
import { authorInline, due } from "../format.ts";
import { focusWhenThere } from "../list-keys.ts";
import type { Anchor } from "../markdown/popover.tsx";
import { writeMessage } from "../messages/open.ts";
import { type Choice, Choose } from "../pickers/choose.tsx";
import { DatePicker } from "../pickers/date-picker.tsx";
import { ownerRoute, usePlaces } from "../places.ts";
import { TextEdit } from "../record/text-edit.tsx";
import { type MenuAction, useMenu } from "../vault/use-menu.tsx";
import { drop, editAnswer, markAnswered, move, remove, reopen, reorder, setExpected } from "./actions.ts";
import { QuestionEditor } from "./editor.tsx";

export const GLYPHS = { open: CircleHelp, answered: CircleCheck, dropped: CircleSlash };

interface Options {
  /** Its place among the open questions of its owner, and how many they are. */
  at?: { index: number; count: number } | undefined;
  /** Where it is drawn: its keys are for the focus inside. */
  box: RefObject<HTMLElement | null>;
  /** The question a page reads answers the keys from anywhere, its row in the list to none. */
  keys?: "inside" | "page" | "none";
  onEdit(editing: boolean): void;
  /** Shows it first, for what is corrected or picked there: a narrow list hides its reader. */
  onShow?: () => void;
}

export function useQuestion(question: Question, { at, box, keys = "inside", onEdit, onShow }: Options) {
  const app = useApp();
  const item = useCommandItem();
  const { t, go, preferences } = app;
  const { language } = preferences;
  const places = usePlaces();
  const [menu, openMenu] = useMenu();
  const [dating, setDating] = useState<Anchor | null>(null);
  const [moving, setMoving] = useState(false);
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
  const openMove = () => {
    onShow?.();
    setMoving(true);
  };
  const openDate = () => {
    onShow?.();
    setDating(row().getBoundingClientRect());
  };
  const step = (by: -1 | 1) => {
    const to = (at?.index ?? 0) + by;
    if (at && to >= 0 && to < at.count) reorder(app, question, at.index, to);
  };

  const write = { run: () => writeMessage(app, owner, id) };
  const handlers: CommandHandlers = {
    "question.delete": { run: () => remove(app, question) },
    "question.edit": {
      run: () => {
        onShow?.();
        onEdit(true);
      },
      disabled: status === "dropped",
    },
    ...(open
      ? {
          "question.answer": { run: () => void markAnswered(app, question) },
          "question.date": { run: openDate },
          "question.date_clear": { run: () => void setExpected(app, question, null), disabled: !expectedOn },
          "question.message": write,
          "question.drop": { run: () => void drop(app, question) },
          "question.move": { run: openMove },
          "record.reorder_up": { run: () => step(-1) },
          "record.reorder_down": { run: () => step(1) },
        }
      : { "question.reopen": { run: () => void reopen(app, question) } }),
  };
  useCommands(keys === "none" ? {} : handlers, keys === "inside" ? box : undefined);

  const end = ["line" as const, item("question.delete", { run: () => remove(app, question) })];
  const change = { run: () => onEdit(true) };
  const actions = (): MenuAction[] =>
    open
      ? [
          item("question.answer", { run: () => void markAnswered(app, question) }),
          item("question.date", { run: openDate }),
          ...(expectedOn ? [item("question.date_clear", { run: () => void setExpected(app, question, null) })] : []),
          item("question.message", write),
          item("question.drop", { run: () => void drop(app, question) }),
          "line",
          item("question.edit", change),
          item("question.move", { run: openMove }),
          ...end,
        ]
      : [
          item("question.reopen", { run: () => void reopen(app, question) }),
          ...(status === "answered" ? [item("question.edit", { ...change, label: t("question.edit_answer") })] : []),
          ...end,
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
  const showEntry = (entryId: number | null) => {
    go(ownerRoute(owner));
    focusWhenThere(`[data-focus="entry:${entryId}"]`);
  };
  const logged = question.decisionEntryId !== null && owner.level === "topic" && (
    <button type="button" className="a-link-quiet" onClick={() => showEntry(question.decisionEntryId)}>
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

  /** What takes its place while it is corrected: an open one whole, an answered one its answer. */
  const editor = (quiet: boolean | undefined): ReactNode =>
    open ? (
      <QuestionEditor question={question} quiet={quiet} onClose={() => onEdit(false)} />
    ) : (
      <TextEdit
        label={t("question.edit_answer")}
        draftKey={`${ownerId(owner)}.answer_${id}`}
        projectId={projectId}
        stored={question.answer ?? ""}
        quiet={quiet}
        onSave={(text) => editAnswer(app, question, text)}
        onClose={() => onEdit(false)}
      />
    );
  return {
    facts: { asked, byDate, closedText, logged },
    editor,
    canEdit: status !== "dropped",
    answer: () => void markAnswered(app, question),
    openMenu: (anchor: Parameters<MenuOpener>[0]) => openMenu(anchor, question.text, actions()),
    layer: (
      <>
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
      </>
    ),
  };
}

/** What there is of the parts, with a dot between. */
export function Joined({ parts }: { parts: ReactNode[] }) {
  const some = parts.filter(Boolean);
  if (some.length === 0) return null;
  return some.map((part, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: a fixed order, and nothing kept between draws
    <span key={i}>
      {i > 0 && " · "}
      {part}
    </span>
  ));
}
