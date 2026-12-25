/** The text of a document or a memory while it is written: what is typed is kept until it is saved or given up. */
import { type ReactNode, useRef, useState } from "react";
import type { KbEntry } from "../../core/model.ts";
import { length } from "../../core/text.ts";
import { useApp } from "../context.ts";
import { Button, Fact, FieldNote, Notice, Reader, TextField } from "../design/index.ts";
import { useDraft } from "../drafts.ts";
import { Editor, type EditorHandle } from "../editor.tsx";
import { Markdown } from "../markdown.tsx";
import { useDictation } from "../voice/use-dictation.tsx";
import type { KbActions } from "./actions.ts";
import { type Draft, draftAsNote, draftOf, readDraft, SUMMARY_MAX, sameText } from "./model.ts";

interface Props {
  entry: KbEntry;
  actions: KbActions;
  /** It came back by itself, with what was not saved: the keyboard stays where it is. */
  quiet: boolean;
  /** Under its row, in a narrow column. */
  compact?: boolean;
  onClose(): void;
}

export function EntryEditor(props: Props) {
  const { id, projectId } = props.entry;
  const draft = useDraft(`K-${id}.doc`, "", projectId, draftAsNote);
  if (draft.initial === undefined) return null;
  return (
    <Form
      entry={props.entry}
      quiet={props.quiet}
      compact={props.compact}
      left={readDraft(draft.initial)}
      onSave={(base, text) => props.actions.save(props.entry, base, text)}
      onClose={props.onClose}
      onType={(typed) => draft.typed(typed ? draftOf(typed) : "")}
      onLate={(said) => draft.late(draftOf(said))}
      onDone={draft.done}
    />
  );
}

interface FormProps {
  /** As it is stored; empty for one that is not yet. */
  entry: Pick<KbEntry, "kind" | "title" | "summary" | "body" | "rev" | "projectId">;
  quiet?: boolean;
  /** Under its row, in a narrow column. */
  compact?: boolean;
  /** Where the writing starts. */
  focus?: "summary" | "body";
  /** After "Editing". */
  facts?: ReactNode;
  /** "stale": the entry is no longer the one of `base`. */
  onSave(base: number, text: Omit<Draft, "base">): Promise<"saved" | "stale" | "failed">;
  onClose(): void;
  left: Draft | null;
  /** Null when it says what is stored. */
  onType(draft: Draft | null): void;
  /** With words that were dictated here, once this is gone. */
  onLate(draft: Draft): void;
  onDone(): void;
}

export function Form({
  entry,
  quiet = false,
  compact,
  focus = "body",
  facts,
  left,
  onSave,
  onType,
  onLate,
  onDone,
  onClose,
}: FormProps) {
  const { t } = useApp();
  const [start] = useState<Draft>(() => left ?? { ...entry, base: entry.rev });
  const [title, setTitle] = useState(start.title);
  const [summary, setSummary] = useState(start.summary);
  const [base, setBase] = useState(start.base ?? entry.rev);
  const [refused, setRefused] = useState<"doc.needs" | "doc.summary_too_long" | null>(null);
  const [conflict, setConflict] = useState(false);
  const [theirs, setTheirs] = useState(false);
  const [saving, setSaving] = useState(false);
  const body = useRef<EditorHandle>(null);
  const writing = useRef<HTMLDivElement>(null);
  const latest = useRef({ title, summary, base });
  latest.current = { title, summary, base };
  const voice = useDictation({
    box: writing,
    place: () => body.current?.dictate((text) => onLate({ ...latest.current, body: text })) ?? null,
    focus: () => body.current?.focus(),
  });

  const typed = (change: Partial<Draft> = {}) => {
    const text = { title, summary, body: body.current?.value() ?? start.body, base, ...change };
    setRefused(null);
    onType(sameText(text, entry) ? null : text);
  };
  const close = () => {
    onDone();
    onClose();
  };
  const giveUp = () => {
    voice.drop();
    close();
  };
  /** From the first press: the last words may still be on their way, and one save is enough. */
  const busy = useRef(false);
  const save = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      await saveNow();
    } finally {
      busy.current = false;
    }
  };
  const saveNow = async () => {
    if (!(await voice.finish()) || !writing.current) return;
    // As they are now: words were awaited.
    const { title, summary, base } = latest.current;
    const text = { title: title.trim(), summary: summary.trim(), body: body.current?.value() ?? start.body };
    if (!text.title || !text.summary) return setRefused("doc.needs");
    // One that was longer already may stay as it is.
    if (length(text.summary) > SUMMARY_MAX && text.summary !== entry.summary) return setRefused("doc.summary_too_long");
    setSaving(true);
    const outcome = await onSave(base, text);
    setSaving(false);
    if (outcome === "saved") close();
    else if (outcome === "stale") setConflict(true);
  };

  const count = length(summary.trim());
  const summaryLabel = t(`kb.summary.${entry.kind}`);
  const titleField = (
    <input
      type="text"
      className="a-title-edit"
      aria-label={t("doc.title")}
      placeholder={t("doc.title")}
      value={title}
      onChange={(e) => {
        setTitle(e.target.value);
        typed({ title: e.target.value });
      }}
    />
  );
  const buttons = (
    <>
      {voice.button}
      <Button variant="ghost" compact={compact} onClick={giveUp}>
        {t("common.cancel")}
      </Button>
      <Button variant="primary" compact={compact} disabled={saving} onClick={() => void save()}>
        {t("common.save")}
      </Button>
    </>
  );
  const notice = conflict && (
    <Notice
      tone="warning"
      actions={
        <>
          <Button variant="ghost" compact aria-pressed={theirs} onClick={() => setTheirs(!theirs)}>
            {t("conflict.theirs")}
          </Button>
          <Button
            variant="ghost"
            compact
            onClick={() => {
              setBase(entry.rev);
              typed({ base: entry.rev });
              setConflict(false);
              setTheirs(false);
            }}
          >
            {t("conflict.mine")}
          </Button>
        </>
      }
    >
      {t("conflict.notice")}
    </Notice>
  );
  const role = compact ? undefined : "document";
  const text = (
    <>
      {conflict && theirs && (
        <section className="r-theirs" aria-label={t("conflict.theirs")}>
          <p className="a-reader-summary">{entry.summary}</p>
          <Markdown text={entry.body} {...(role && { role })} projectId={entry.projectId} />
        </section>
      )}
      <div className="r-summary">
        <TextField
          aria-label={summaryLabel}
          placeholder={summaryLabel}
          autoFocus={!quiet && focus === "summary"}
          invalid={refused === "doc.summary_too_long"}
          value={summary}
          onChange={(e) => {
            setSummary(e.target.value);
            typed({ summary: e.target.value });
          }}
        />
        <span className="a-num" data-over={count > SUMMARY_MAX || undefined}>
          {count} / {SUMMARY_MAX}
        </span>
      </div>
      {refused && <FieldNote tone="danger">{t(refused)}</FieldNote>}
      <div ref={writing} {...voice.box}>
        <Editor
          ref={body}
          initial={start.body}
          label={t("doc.editing")}
          {...(role && { role })}
          projectId={entry.projectId}
          minLines={compact ? 3 : 6}
          autoFocus={!quiet && focus === "body"}
          onChange={() => typed()}
          onSave={() => void save()}
          onCancel={giveUp}
        />
        {voice.line}
      </div>
    </>
  );
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys of the fields in it
    <div
      className="r-form"
      data-compact={compact || undefined}
      data-keys="own"
      onKeyDown={(e) => {
        if (e.defaultPrevented || e.nativeEvent.isComposing) return;
        if (e.key === "Escape") giveUp();
        else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void save();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {compact ? (
        <>
          {titleField}
          {notice}
          {text}
          <div className="r-form-end">{buttons}</div>
        </>
      ) : (
        <Reader
          title={titleField}
          facts={
            <>
              <Fact>
                <span className="a-quiet">{t("doc.editing")}</span>
              </Fact>
              {facts}
            </>
          }
          actions={buttons}
          notice={notice}
        >
          {text}
        </Reader>
      )}
    </div>
  );
}
