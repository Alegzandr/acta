import { useEffect, useRef, useState } from "react";
import type { AttachOwner } from "../../core/model.ts";
import { AttachButton, TrayDrop, TrayFiles, useFiles, useTray } from "../attach/strip.tsx";
import { useApp } from "../context.ts";
import { Button, Composer, Notice } from "../design/index.ts";
import { useDraft } from "../drafts.ts";
import { EarlyField, Editor, type EditorHandle } from "../editor.tsx";
import { returnFocus } from "../list-keys.ts";
import { Markdown } from "../markdown.tsx";
import { useDictation } from "../voice/use-dictation.tsx";

interface Props {
  label: string;
  /** Where its draft is kept: `T-42.description`. */
  draftKey: string;
  projectId: number;
  /** What is stored now, which Claude Code may change meanwhile. */
  stored: string;
  /** An entry or a note cannot be left empty. */
  required?: boolean;
  role?: "lead";
  /** The record that files added here go to. Without it, none can be. */
  filesTo?: AttachOwner;
  /** It came back by itself: the keyboard stays where it is. */
  quiet?: boolean;
  /** `base`: the version the text replaces. Whether it was written. */
  onSave(text: string, base: string): Promise<boolean>;
  onClose(): void;
}

/** A text corrected in place. Nothing typed is lost: it is kept as a draft until saved or given up. */
export function TextEdit(props: Props) {
  const { label, draftKey, projectId, stored, required, role, filesTo, quiet, onSave, onClose } = props;
  const { t } = useApp();
  const draft = useDraft(draftKey, stored, projectId);
  const tray = useTray(filesTo ?? null, draftKey);
  const files = useFiles(filesTo ? [filesTo] : []);
  const editor = useRef<EditorHandle>(null);
  const early = useRef("");
  const { base } = draft;
  const [theirs, setTheirs] = useState(false);
  const [empty, setEmpty] = useState(false);
  const saving = useRef(false);

  const box = useRef<HTMLDivElement>(null);
  const voice = useDictation({
    box,
    place: () => editor.current?.dictate(draft.late) ?? null,
    focus: () => editor.current?.focus(),
  });
  const close = (text?: string) => {
    draft.done(text);
    returnFocus(box.current);
    onClose();
  };
  const giveUp = () => {
    voice.drop();
    tray.discard();
    close();
  };
  const saved = (text?: string) => {
    if (filesTo) void tray.commit(filesTo);
    close(text);
  };
  const save = async () => {
    if (!(await voice.finish())) return;
    const text = editor.current?.value();
    if (text === undefined || saving.current) return;
    if (required && !text.trim()) return setEmpty(true);
    // Not touched, whatever was written meanwhile.
    if (text.trim() === stored.trim() || text.trim() === base.trim()) return saved();
    saving.current = true;
    const written = await onSave(text, base);
    saving.current = false;
    if (written) saved(text);
  };

  if (draft.initial === undefined) {
    if (quiet) return null;
    return (
      <div ref={box} className="a-text-edit" data-keys="own">
        <EarlyField
          early={early}
          label={label}
          onCancel={() => {
            returnFocus(box.current);
            onClose();
          }}
        />
      </div>
    );
  }
  const changed = stored !== base;
  const composer = (
    <Composer
      editor={
        <>
          <Editor
            ref={editor}
            early={early}
            initial={draft.initial}
            label={label}
            role={role}
            projectId={projectId}
            minLines={3}
            autoFocus={!quiet}
            onChange={() => {
              setEmpty(false);
              draft.typed(editor.current?.value() ?? "");
            }}
            onSave={() => void save()}
            onCancel={giveUp}
          />
          {filesTo && <TrayFiles tray={tray} files={files(filesTo)} />}
        </>
      }
      tools={
        <>
          {filesTo && <AttachButton tray={tray} />}
          {voice.button}
        </>
      }
      submit={
        <>
          <Button variant="ghost" compact onClick={giveUp}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" compact disabled={empty} onClick={() => void save()}>
            {t("common.save")}
          </Button>
        </>
      }
    />
  );
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a double click inside selects a word and opens nothing
    <div ref={box} className="a-text-edit" data-keys="own" onDoubleClick={(e) => e.stopPropagation()} {...voice.box}>
      {filesTo ? <TrayDrop tray={tray}>{composer}</TrayDrop> : composer}
      {voice.line}
      {changed && (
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
                  draft.rebase(stored, editor.current?.value() ?? "");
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
      )}
      {changed && theirs && <Markdown text={stored} projectId={projectId} />}
    </div>
  );
}

interface TitleProps {
  label: string;
  value: string;
  /** Said under it when it is left empty. */
  needed: string;
  max?: number;
  placeholder?: string;
  /** Whether it was written: if not, the field stays. `gone`: the field went away, maybe with its record. */
  onSave(title: string, gone: boolean): Promise<boolean>;
  /** `leaving`: the focus went elsewhere by itself. */
  onClose(leaving: boolean): void;
}

/** A name typed in its place. Enter and leaving the field keep it, or the page, or Acta; Esc does not. */
export function TitleEdit({ label, value, needed, max, placeholder, onSave, onClose }: TitleProps) {
  const { toast } = useApp();
  const [title, setTitle] = useState(value);
  // Not touched, it does not undo what an agent named it meanwhile.
  const [opened] = useState(value);
  const over = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const end = async (keep: boolean, leaving: boolean, gone = false) => {
    if (over.current) return;
    const text = title.trim();
    if (keep && !text && !leaving) return toast(needed, "error");
    over.current = true;
    if (keep && text && text !== opened && text !== value && !(await onSave(text, gone))) over.current = false;
    else onClose(leaving);
  };
  // A tab changed or closed by its key takes the field away without a blur, and so does the end of Acta.
  const go = useRef(() => {});
  go.current = () => {
    if (title.trim() && title.trim() !== opened) void end(true, true, true);
  };
  useEffect(() => {
    const leaving = () => go.current();
    window.addEventListener("beforeunload", leaving);
    return () => {
      window.removeEventListener("beforeunload", leaving);
      leaving();
    };
  }, []);
  return (
    <input
      ref={field}
      type="text"
      className="a-title-edit"
      data-keys="own"
      aria-label={label}
      placeholder={placeholder}
      spellCheck={false}
      maxLength={max}
      value={title}
      onChange={(e) => setTitle(e.target.value)}
      onBlur={() => void end(true, true)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") void end(true, false);
        else if (e.key === "Escape") void end(false, false);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    />
  );
}
