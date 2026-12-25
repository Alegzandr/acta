/** My week: one list for all projects, of what is late, what is due and which answers are awaited. */
import { Folder, Layers } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import type { IsoDate } from "../../core/date.ts";
import { type Owner, ownerId, type ProjectTree, type Question } from "../../core/model.ts";
import { useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import {
  Badge,
  Button,
  Column,
  DueText,
  Item,
  Page,
  PageHead,
  PageState,
  PriorityBadge,
  Region,
  StatusGlyph,
  UnreadDot,
} from "../design/index.ts";
import { due, today } from "../format.ts";
import { focusedRow, useHeld } from "../list-keys.ts";
import { ownerRoute, usePlaces } from "../places.ts";
import { sameEditor } from "../questions/model.ts";
import { QuestionRow } from "../questions/row.tsx";
import { useEditing, useLeftQuestions } from "../questions/section.tsx";
import { type RecordRow, useRecordRows } from "../record/record-rows.tsx";
import { NO_RECORD } from "../tree/model.ts";
import { type WeekRow, weekOf } from "../week/model.ts";
import { Loaded } from "./loaded.tsx";

/** Rows of a section before "Show all". */
const LISTED = 100;

export function WeekPage() {
  const trees = useQuery("records.trees", null);
  const questions = useQuery("questions.open", null);
  return (
    <Loaded query={trees}>
      {(all) => <Loaded query={questions}>{(open) => <Week trees={all} questions={open} />}</Loaded>}
    </Loaded>
  );
}

/**
 * A row that goes, or to another section, leaves the keyboard where it was: on
 * it, or on the one that takes its place. Returns what says that the editor closing was of a row.
 */
function useKeptFocus(box: RefObject<HTMLElement | null>, sections: string[][]): (key: string) => void {
  const last = useRef<string | null>(null);
  const keys = sections.flat();
  const before = useRef(keys);
  useEffect(() => {
    const rowOf = (e: FocusEvent) => {
      const row = (e.target as Element).closest<HTMLElement>("[data-focus]");
      return row && box.current?.contains(row) ? row : null;
    };
    const onIn = (e: FocusEvent) => {
      last.current = rowOf(e)?.dataset.focus ?? null;
    };
    const onOut = (e: FocusEvent) => {
      const row = rowOf(e);
      // Chromium says so before it takes the row away, which is not leaving it.
      setTimeout(() => {
        if (row?.isConnected && !row.contains(document.activeElement) && last.current === row.dataset.focus) {
          last.current = null;
        }
      });
    };
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    return () => {
      document.removeEventListener("focusin", onIn);
      document.removeEventListener("focusout", onOut);
    };
  }, [box]);
  const now = sections.map((section) => section.join()).join("|");
  // biome-ignore lint/correctness/useExhaustiveDependencies: `now` stands for `keys`, new at each render
  useEffect(() => {
    const old = before.current;
    before.current = keys;
    const at = last.current === null ? -1 : old.indexOf(last.current);
    if (at < 0 || (document.activeElement && document.activeElement !== document.body)) return;
    for (const key of [...old.slice(at), ...old.slice(0, at).reverse()]) {
      const row = keys.includes(key) && box.current?.querySelector<HTMLElement>(`[data-focus="${key}"]`);
      if (row) return row.focus();
    }
  }, [now]);
  return (key) => {
    if (box.current?.contains(document.activeElement)) last.current = key;
  };
}

/** The date each question had when its editor opened. */
function useDatesKept(questions: Question[], isEdited: (id: number) => boolean): ReadonlyMap<number, IsoDate | null> {
  const [kept, setKept] = useState<ReadonlyMap<number, IsoDate | null>>(new Map());
  const edited = questions.filter(({ id }) => isEdited(id));
  if (edited.length === kept.size && edited.every(({ id }) => kept.has(id))) return kept;
  const next = new Map(edited.map(({ id, expectedOn }) => [id, kept.has(id) ? (kept.get(id) ?? null) : expectedOn]));
  setKept(next);
  return next;
}

interface SectionProps {
  title: string;
  count: number;
  /** Its first `n` rows. */
  children: (n: number) => ReactNode;
}

function Section({ title, count, children }: SectionProps) {
  const { t } = useApp();
  const [all, setAll] = useState(false);
  if (count === 0) return null;
  return (
    <Region title={title} count={count}>
      <div className="a-items r-rows" data-many={all || undefined}>
        {children(all ? count : LISTED)}
      </div>
      {!all && count > LISTED && (
        <Button variant="ghost" onClick={() => setAll(true)}>
          {t("common.show_all_n", { n: count })}
        </Button>
      )}
    </Region>
  );
}

const questionKey = ({ id }: Question) => `question:${id}`;
const keyOf = (owner: Owner) => `record:${ownerId(owner)}`;

function Week({ trees, questions }: { trees: ProjectTree[]; questions: Question[] }) {
  const app = useApp();
  const { t, go, preferences } = app;
  const { language } = preferences;
  const places = usePlaces();
  const unread = useQuery("seen.unread", null).data;
  const editing = useEditing();
  const box = useRef<HTMLDivElement>(null);
  const focused = useMemo(() => focusedRow("record", () => box.current), []);
  const rows = useRecordRows(
    (owner) => box.current?.querySelector<HTMLElement>(`[data-focus="${keyOf(owner)}"]`) ?? box.current,
  );
  const held = useHeld(questions, editing.has, sameEditor);
  const now = today();
  const kept = useDatesKept(held, editing.has);
  const { late, soon, waiting } = useMemo(() => weekOf(trees, held, now, kept), [trees, held, now, kept]);
  const drafted = useQuery("drafts.questionPlaces", null).data;
  useLeftQuestions(
    questions.filter(({ owner }) => drafted?.includes(ownerId(owner))),
    editing,
  );

  const keyOfRow = (row: WeekRow) => ("record" in row ? keyOf(row.record.owner) : questionKey(row.question));
  const keepFocus = useKeptFocus(box, [late.map(keyOfRow), soon.map(keyOfRow), waiting.map(questionKey)]);

  // With the focus on a row, the commands are for it.
  useCommands((at) => {
    const found = [...late, ...soon].find((row) => "record" in row && keyOf(row.record.owner) === at.dataset.focus);
    return found && "record" in found ? rows.commands(found.record) : NO_RECORD;
  }, focused);

  const dateOf = (on: WeekRow["on"] | null) => {
    const date = due(t, language, on);
    return date ? <DueText due={date} /> : null;
  };
  /** "Acta / Terminal / ", for what is written after it. */
  const above = (owner: Owner) => places.path(owner).slice(0, -places.title(owner).length);
  const record = (one: RecordRow) => {
    const { owner, title, status, priority, dueOn } = one;
    return (
      <Item
        key={ownerId(owner)}
        focusKey={keyOf(owner)}
        {...(status === null
          ? { icon: owner.level === "epic" ? Layers : Folder }
          : { lead: <StatusGlyph status={status} label={t(`status.${status}`)} /> })}
        text={title}
        naming={rows.naming(one)}
        detail={above(owner).slice(0, -3)}
        end={
          <>
            {owner.level === "topic" && unread?.topics.includes(owner.id) && <UnreadDot label={t("tree.unread")} />}
            {priority && <PriorityBadge priority={priority} label={t(`priority.${priority}`)} />}
            {status === "blocked" && <Badge tone="warning">{t("status.blocked")}</Badge>}
            {dateOf(dueOn)}
          </>
        }
        onOpen={() => go(ownerRoute(owner))}
        onMenu={(at) => rows.openMenu(one, at)}
      />
    );
  };
  const question = (one: Question) => (
    <QuestionRow
      key={`Q-${one.id}`}
      question={one}
      where={
        <>
          {above(one.owner)}
          <button type="button" className="a-link-quiet" onClick={() => go(ownerRoute(one.owner))}>
            {places.title(one.owner)}
          </button>
        </>
      }
      date={dateOf(one.expectedOn)}
      unread={unread?.questions.some(({ id }) => id === one.id)}
      editing={editing.has(one.id)}
      quiet={editing.quiet(one.id)}
      onEdit={(on) => {
        // Saved with another date, its row is elsewhere.
        if (!on) keepFocus(questionKey(one));
        editing.set(one.id, on);
      }}
    />
  );
  const section = (title: string, list: WeekRow[]) => (
    <Section title={title} count={list.length}>
      {(n) => list.slice(0, n).map((row) => ("record" in row ? record(row.record) : question(row.question)))}
    </Section>
  );

  const dated = late.length + soon.length > 0;
  return (
    <Page
      head={
        <PageHead title={t("week.title")} meta={dated && t("week.meta", { late: late.length, soon: soon.length })} />
      }
    >
      {dated || waiting.length > 0 ? (
        <Column ref={box} scroll="week" oneList>
          {section(t("week.late"), late)}
          {section(t("week.soon"), soon)}
          <Section title={t("week.waiting")} count={waiting.length}>
            {(n) => waiting.slice(0, n).map(question)}
          </Section>
        </Column>
      ) : (
        <PageState title={t("week.empty")} text={t("week.empty_body")} />
      )}
      {rows.layer}
    </Page>
  );
}
