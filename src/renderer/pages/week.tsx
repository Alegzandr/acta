/** My week: one list for all projects, of what is late, what is due and which answers are awaited. */
import { Folder, Layers } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";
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
  Region,
  StatusGlyph,
  UnreadDot,
} from "../design/index.ts";
import { due, today } from "../format.ts";
import { focusedRow, useHeld } from "../list-keys.ts";
import { ownerRoute, usePlaces } from "../places.ts";
import { sameEditor } from "../questions/model.ts";
import { QuestionRow } from "../questions/row.tsx";
import { useEditing } from "../questions/section.tsx";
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

/** A row that goes, or to another section, leaves the keyboard where it was: on it, or on the one that takes its place. */
function useKeptFocus(box: RefObject<HTMLElement | null>, keys: string[]): void {
  const last = useRef<string | null>(null);
  const before = useRef(keys);
  useEffect(() => {
    const inside = (e: FocusEvent) => (box.current?.contains(e.target as Node) ? (e.target as HTMLElement) : null);
    const onIn = (e: FocusEvent) => {
      last.current = inside(e)?.closest<HTMLElement>("[data-focus]")?.dataset.focus ?? null;
    };
    // One that is taken away was not left.
    const onOut = (e: FocusEvent) => {
      if (inside(e)?.isConnected) last.current = null;
    };
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    return () => {
      document.removeEventListener("focusin", onIn);
      document.removeEventListener("focusout", onOut);
    };
  }, [box]);
  const now = keys.join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `now` stands for `keys`, new at each render
  useEffect(() => {
    const at = last.current === null ? -1 : before.current.indexOf(last.current);
    const old = before.current;
    before.current = keys;
    if (at < 0 || (document.activeElement && document.activeElement !== document.body)) return;
    const next = [...old.slice(at), ...old.slice(0, at).reverse()].find((key) => keys.includes(key));
    if (next) box.current?.querySelector<HTMLElement>(`[data-focus="${next}"]`)?.focus();
  }, [now]);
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
    (owner) =>
      box.current?.querySelector<HTMLElement>(`[data-focus="${keyOf(owner)}"]`) ?? (box.current as HTMLElement),
  );
  const held = useHeld(questions, editing.has, sameEditor);
  const now = today();
  const { late, soon, waiting } = useMemo(() => weekOf(trees, held, now), [trees, held, now]);

  const keyOfRow = (row: WeekRow) => ("record" in row ? keyOf(row.record.owner) : `question:${row.question.id}`);
  useKeptFocus(box, [...[...late, ...soon].map(keyOfRow), ...waiting.map(({ id }) => `question:${id}`)]);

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
    const { owner, title, status, dueOn } = one;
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
      onEdit={(on) => editing.set(one.id, on)}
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
