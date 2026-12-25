import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type Owner, ownerId, type Question } from "../../core/model.ts";
import { useApp } from "../context.ts";
import { call, useQuery } from "../data.ts";
import { Button, Icon, Region } from "../design/index.ts";
import { today } from "../format.ts";
import { useHeld } from "../list-keys.ts";
import { useUnfolded } from "../record/folds.tsx";
import { leftQuestions } from "./asked-draft.ts";
import { rollup, sameEditor, sectionOf } from "./model.ts";
import { QuestionRow } from "./row.tsx";

const NONE: Question[] = [];

interface Props {
  owner: Owner;
  projectId: number;
  /** Items being edited on the page, and those that came back with a draft. */
  editing: Editing;
}

/** The items of a page open in place, by id. `quiet`: they came back by themselves. */
export interface Editing {
  has(id: number): boolean;
  quiet(id: number): boolean;
  set(id: number, editing: boolean): void;
}

export function useEditing(): Editing & { restore(ids: number[]): void } {
  const [open, setOpen] = useState<ReadonlyMap<number, "typed" | "restored">>(new Map());
  return {
    has: (id) => open.has(id),
    quiet: (id) => open.get(id) === "restored",
    set: (id, editing) =>
      setOpen((now) => {
        const next = new Map(now);
        if (editing) next.set(id, "typed");
        else next.delete(id);
        return next;
      }),
    restore: (ids) => setOpen((now) => new Map([...ids.map((id) => [id, "restored"] as const), ...now])),
  };
}

/** Those left being corrected, wherever they are listed: each comes back open once. */
export function useLeftQuestions(questions: Question[], editing: ReturnType<typeof useEditing>): void {
  const seen = useRef(new Set<string>());
  const restore = useRef(editing.restore);
  restore.current = editing.restore;
  const owners = [...new Set(questions.map(({ owner, projectId }) => `${ownerId(owner)}:${projectId}`))].join(" ");
  useEffect(() => {
    for (const one of owners.split(" ").filter(Boolean)) {
      const [place = "", projectId] = one.split(":");
      if (seen.current.has(place)) continue;
      seen.current.add(place);
      void (async () => {
        await call("drafts.settle", { place, projectId: Number(projectId) });
        const left = await call("drafts.of", { place });
        if ("ok" in left) restore.current(await leftQuestions(place, Object.keys(left.ok)));
      })();
    }
  }, [owners]);
}

/** The questions of a page: six open ones, what is closed folded, and how many wait below. Nothing when there are none. */
export function QuestionsSection({ owner, projectId, editing }: Props) {
  const { t, go } = useApp();
  const stored = useQuery("questions.of", owner).data;
  const own = useHeld(stored ?? NONE, editing.has, sameEditor);
  const scope = useQuery("questions.find", {
    projectId,
    filter: { statuses: ["open"], ...(owner.level === "epic" && { epicId: owner.id }) },
  }).data;
  const unread = useQuery("seen.unread", null).data?.questions;
  const [closedShown, toggleClosed] = useUnfolded(`${ownerId(owner)}.closed`);
  if (!stored) return null;
  const { open, total, closed } = sectionOf(own);
  /** Their places in the store: one held here may be answered. */
  const places = stored.filter(({ status }) => status === "open").map(({ id }) => id);
  const below = owner.level === "topic" || !scope ? { open: 0, late: 0 } : rollup(owner, scope, today());
  if (total + closed.length + below.open === 0) return null;
  const all = () => go({ page: "questions", owner });
  const row = (question: Question) => (
    <QuestionRow
      key={question.id}
      question={question}
      unread={unread?.some(({ id }) => id === question.id)}
      at={places.includes(question.id) ? { index: places.indexOf(question.id), count: places.length } : undefined}
      editing={editing.has(question.id)}
      quiet={editing.quiet(question.id)}
      onEdit={(on) => editing.set(question.id, on)}
    />
  );
  const more = below.late > 0 ? "questions.more_epic_overdue" : "questions.more_epic";
  const moreProject = below.late > 0 ? "questions.more_project_overdue" : "questions.more_project";
  return (
    <Region title={t("section.questions")} fold="questions" count={total}>
      <div className="a-items">{open.map(row)}</div>
      {total > open.length && (
        <Button variant="ghost" compact onClick={all}>
          {t("common.show_all_n", { n: total })}
        </Button>
      )}
      {closed.length > 0 && (
        <>
          <button type="button" className="a-fold-row" aria-expanded={closedShown} onClick={toggleClosed}>
            <Icon of={closedShown ? ChevronDown : ChevronRight} />
            {t("questions.closed", { n: closed.length })}
          </button>
          {closedShown && <div className="a-items">{closed.map(row)}</div>}
        </>
      )}
      {below.open > 0 && (
        <button type="button" className="a-fold-row" onClick={all}>
          {t(owner.level === "epic" ? more : moreProject, { n: below.open, late: below.late })}
        </button>
      )}
    </Region>
  );
}
