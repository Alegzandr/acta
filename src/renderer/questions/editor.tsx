import { useRef, useState } from "react";
import type { IsoDate } from "../../core/date.ts";
import { ownerId, type Place, type Question } from "../../core/model.ts";
import { dateText } from "../../shared/i18n/time.ts";
import { QUESTION_MAX } from "../../shared/limits.ts";
import { useApp } from "../context.ts";
import { Button, FieldNote, Labelled } from "../design/index.ts";
import { useDraft } from "../drafts.ts";
import { returnFocus } from "../list-keys.ts";
import type { Anchor } from "../markdown/popover.tsx";
import type { Person } from "../people.ts";
import { DatePicker } from "../pickers/date-picker.tsx";
import { PersonField } from "../pickers/person-field.tsx";
import { usePlaces } from "../places.ts";
import { placeInField } from "../voice/field-place.ts";
import { useDictation } from "../voice/use-dictation.tsx";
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
  const [person, setPerson] = useState<Person | null | undefined>(undefined);
  /** The one of the last key, which this drawing may not have. */
  const asked = useRef<Person | null | undefined>(undefined);
  const [picked, setPicked] = useState<IsoDate | null | undefined>(undefined);
  const [dating, setDating] = useState<Anchor | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const saving = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const words = useRef<HTMLTextAreaElement>(null);
  const voice = useDictation({
    box: form,
    place: () => words.current && placeInField(words.current, draft.late),
    focus: () => words.current?.focus(),
  });
  if (draft.initial === undefined) return null;
  const text = typed ?? draft.initial;
  const day = picked === undefined ? question.expectedOn : picked;
  const close = () => {
    draft.done();
    returnFocus(form.current);
    onClose();
  };
  const save = async () => {
    if (!(await voice.finish()) || saving.current || !form.current) return;
    // With the last words said, which this drawing may not have.
    const wording = cleanText(words.current?.value ?? text);
    if (!wording) return;
    saving.current = true;
    const result = await revise(app, question, {
      ...(wording !== draft.base && wording !== question.text && { text: wording }),
      ...(asked.current !== undefined && { askedTo: asked.current }),
      ...(picked !== undefined && { expectedOn: picked }),
    });
    saving.current = false;
    if (result === "saved") close();
    else if (result === "person") setRefused(t("contact.out_of_scope", { name: asked.current?.name ?? "" }));
  };
  const count = counter(text);
  return (
    <form
      ref={form}
      className="a-question-edit"
      data-keys="own"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      {...voice.box}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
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
        ref={(field) => {
          words.current = field;
          if (!quiet) focusEnd(field);
        }}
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
      {question.text !== draft.base && (
        <FieldNote>
          {t("conflict.notice")} {question.text}
        </FieldNote>
      )}
      <div className="a-question-fields">
        <Labelled label={t("question.field.asked")}>
          <PersonField
            label={t("question.field.asked")}
            place={place}
            value={person === undefined ? question.askedTo : person}
            error={refused}
            onChange={(next) => {
              setRefused(null);
              asked.current = next;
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
      {voice.line}
      <div className="a-question-actions">
        {voice.button}
        <Button
          variant="ghost"
          compact
          onClick={() => {
            voice.drop();
            close();
          }}
        >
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
          onPick={setPicked}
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
