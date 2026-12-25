import { X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { shortId } from "../../core/model.ts";
import { act } from "../act.ts";
import { AttachButton, TrayDrop, TrayFiles, useShown, useTray } from "../attach/strip.tsx";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Button, Composer, FieldNote, Filter, IconButton } from "../design/index.ts";
import { saveError } from "../disk-reason.ts";
import { useDraft } from "../drafts.ts";
import { type Early, EarlyField, Editor, type EditorHandle } from "../editor.tsx";
import type { Anchor } from "../markdown/popover.tsx";
import { type Person, pickedOf } from "../people.ts";
import { PersonPicker } from "../pickers/person-field.tsx";
import { usePlaces } from "../places.ts";
import { created } from "../steps.ts";
import { useDictation } from "../voice/use-dictation.tsx";

interface Props {
  projectId: number;
  /** Where the text is kept until it is saved: `P-1.inbox`, `capture`, `capture.about_7`. */
  draftKey: string;
  /** The question the note answers, which its chip can leave out. */
  answers?: number | null;
  onAnswers?(none: null): void;
  autoFocus?: boolean;
  /** Before Report to: the project of a quick capture. */
  tools?: ReactNode;
  minLines?: number;
  onSaved?(): void;
  /** At each change of the text, and of its files. */
  onTyped?(): void;
  /** Esc. The text stays as a draft. */
  onLeave?(): void;
  /** What was typed before the form was there. */
  early?: Early;
}

/** A note being written, in the inbox and in quick capture. */
export function NoteForm(props: Props) {
  // The next note opens on nothing.
  const [turn, setTurn] = useState(0);
  return (
    <Fields
      key={turn}
      {...props}
      autoFocus={props.autoFocus || turn > 0}
      onSaved={() => {
        if (props.onSaved) props.onSaved();
        else setTurn(turn + 1);
      }}
    />
  );
}

function Fields({
  projectId,
  draftKey,
  answers = null,
  onAnswers,
  autoFocus,
  tools,
  minLines,
  onSaved,
  onTyped,
  onLeave,
  early: given,
}: Props) {
  const app = useApp();
  const { t } = app;
  const places = usePlaces();
  const draft = useDraft(draftKey, "", projectId);
  const tray = useTray(null, draftKey);
  const { files } = useShown(tray);
  const typed = useRef(onTyped);
  typed.current = onTyped;
  useEffect(() => {
    if (files.length > 0) typed.current?.();
  }, [files]);
  const editor = useRef<EditorHandle>(null);
  const own = useRef("");
  const early = given ?? own;
  const [empty, setEmpty] = useState<boolean | null>(null);
  const [person, setPerson] = useState<Person | null>(null);
  const [picking, setPicking] = useState<Anchor | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const saving = useRef(false);
  const place = { projectId, epicId: null };
  const box = useRef<HTMLDivElement>(null);
  const asked = useQuery("questions.question", { id: answers ?? 0 }).data;
  const voice = useDictation({
    box,
    place: () => editor.current?.dictate(draft.late) ?? null,
    focus: () => editor.current?.focus(),
  });

  const save = async () => {
    if (!(await voice.finish())) return;
    const text = editor.current?.value().trim();
    if (!text || saving.current) return;
    saving.current = true;
    const input = { projectId, text, reportTo: pickedOf(person), answers };
    const result = await act(app, "notes.capture", input, {
      change: (id) => created(projectId, { kind: "note", id }),
      failed: (error) => {
        if (error.code !== "out_of_scope") return saveError(t, error);
        setRefused(t("contact.out_of_scope", { name: person?.name ?? "" }));
        return null;
      },
    });
    saving.current = false;
    if (!("ok" in result)) return;
    void tray.commit({ kind: "note", id: result.ok });
    draft.done();
    onSaved?.();
  };

  const label = asked
    ? t("capture.answer_to", { text: asked.text })
    : t("inbox.placeholder", { project: places.title({ level: "project", id: projectId }) });
  if (draft.initial === undefined) {
    if (!autoFocus) return null;
    return (
      <div data-keys="own">
        <EarlyField early={early} label={label} onCancel={onLeave} />
      </div>
    );
  }
  const nothing = empty ?? !draft.initial.trim();
  return (
    <div ref={box} data-keys="own" {...voice.box}>
      <TrayDrop tray={tray}>
        <Composer
          editor={
            <>
              <Editor
                ref={editor}
                initial={draft.initial}
                early={early}
                label={label}
                placeholder={label}
                projectId={projectId}
                minLines={minLines ?? 2}
                autoFocus={autoFocus ?? false}
                onChange={() => {
                  const text = editor.current?.value() ?? "";
                  setEmpty(!text.trim());
                  draft.typed(text);
                  onTyped?.();
                }}
                onSave={() => void save()}
                {...(onLeave && { onCancel: onLeave })}
              />
              <TrayFiles tray={tray} />
            </>
          }
          tools={
            <>
              {tools}
              <AttachButton tray={tray} />
              {voice.button}
              {answers !== null && (
                <span className="a-chip-group">
                  <span className="a-chip" data-set="">
                    {t("capture.answer_chip", { id: shortId("question", answers) })}
                  </span>
                  {onAnswers && (
                    <IconButton icon={X} compact label={t("common.clear")} onClick={() => onAnswers(null)} />
                  )}
                </span>
              )}
              <Filter
                label={t("prop.report_to")}
                value={person?.name}
                clearLabel={t("common.clear")}
                onOpen={(at) => setPicking(at.getBoundingClientRect())}
                onClear={() => setPerson(null)}
              />
            </>
          }
          submit={
            <Button variant={onLeave ? "primary" : undefined} disabled={nothing} onClick={() => void save()}>
              {t("inbox.add")}
            </Button>
          }
        />
      </TrayDrop>
      {voice.line}
      {refused && <FieldNote>{refused}</FieldNote>}
      {picking && (
        <PersonPicker
          label={t("prop.report_to")}
          place={place}
          at={picking}
          current={person}
          onPick={(next) => {
            setRefused(null);
            setPerson(next);
          }}
          onClose={() => setPicking(null)}
        />
      )}
    </div>
  );
}
