import { useRef, useState } from "react";
import { ownerId, type Place, type Question } from "../../core/model.ts";
import { dateText } from "../../shared/i18n/time.ts";
import { QUESTION_MAX } from "../../shared/limits.ts";
import { useApp } from "../context.ts";
import { Button, FieldNote, Labelled } from "../design/index.ts";
import { useDraft } from "../drafts.ts";
import type { Anchor } from "../markdown/popover.tsx";
import type { Person } from "../people.ts";
import { DatePicker } from "../pickers/date-picker.tsx";
import { PersonField } from "../pickers/person-field.tsx";
import { usePlaces } from "../places.ts";
import { revise } from "./actions.ts";
import { cleanText, counter } from "./model.ts";

interface EditorProps {
  question: Question;
  quiet: boolean | undefined;
  onClose(): void;
}

/** An open question corrected in place: its words, whom it is asked of and by when. */
export function QuestionEditor({ question, quiet, onClose }: EditorProps) {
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
