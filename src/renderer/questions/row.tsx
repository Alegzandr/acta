import { Check, Ellipsis } from "lucide-react";
import { useRef } from "react";
import type { Question } from "../../core/model.ts";
import { useApp } from "../context.ts";
import { IconButton, Item, UnreadDot } from "../design/index.ts";
import { Markdown } from "../markdown.tsx";
import { useTicks } from "../record/ticks.ts";
import { GLYPHS, Joined, useQuestion } from "./use-question.tsx";

interface Props {
  question: Question;
  unread?: boolean | undefined;
  /** Its place among the open questions of its owner, and how many they are. */
  at?: { index: number; count: number } | undefined;
  /** Said when the list mixes owners: "in Topic Embed the terminal". */
  where?: string;
  /** On the page of the person asked: not said again. */
  known?: boolean;
  editing: boolean;
  /** It came back with its draft: it does not take the keyboard. */
  quiet?: boolean;
  onEdit(editing: boolean): void;
}

/** A question with its menu, its keys and its editor. */
export function QuestionRow({ question, unread, at, where, known, editing, quiet, onEdit }: Props) {
  const { t } = useApp();
  const box = useRef<HTMLDivElement>(null);
  const { facts, editor, canEdit, answer, openMenu, layer } = useQuestion(question, { at, box, onEdit });
  const { id, status, projectId } = question;
  const ticks = useTicks(projectId);
  return (
    <div ref={box}>
      {editing && canEdit ? (
        editor(quiet)
      ) : (
        <Item
          icon={GLYPHS[status]}
          text={question.text}
          wrap
          focusKey={`question:${id}`}
          detail={<Joined parts={[where, !known && facts.asked, facts.byDate, facts.closedText, facts.logged]} />}
          detailWraps
          end={unread && <UnreadDot label={t("tree.unread")} />}
          actions={
            <>
              {status === "open" && (
                <IconButton
                  icon={Check}
                  compact
                  tabIndex={-1}
                  label={t("question.mark_answered")}
                  keys="A"
                  onClick={answer}
                />
              )}
              <IconButton
                icon={Ellipsis}
                compact
                tabIndex={-1}
                label={t("common.more")}
                aria-haspopup="menu"
                onClick={(e) => openMenu(e.currentTarget)}
              />
            </>
          }
          onOpen={() => canEdit && onEdit(true)}
          onMenu={openMenu}
        />
      )}
      {!editing && status === "answered" && question.answer && (
        <div className="a-question-answer a-prose">
          <Markdown
            text={question.answer}
            projectId={projectId}
            onTick={canEdit ? ticks({ kind: "answer", id }) : undefined}
          />
        </div>
      )}
      {layer}
    </div>
  );
}
