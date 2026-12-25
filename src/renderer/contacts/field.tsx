import { useEffect, useRef, useState } from "react";
import type { Contact } from "../../core/model.ts";
import { length } from "../../core/text.ts";
import { ADDRESS_MAX, DETAIL_MAX, NAME_MAX } from "../../shared/limits.ts";
import { EMAIL_MAX, isEmail } from "../../shared/message.ts";
import { useApp } from "../context.ts";
import { FieldNote, TextArea, TextField } from "../design/index.ts";
import { useDraft } from "../drafts.ts";
import { returnFocus } from "../list-keys.ts";
import { type ContactField, saveField } from "./actions.ts";

const MAX: Record<ContactField, number> = {
  name: NAME_MAX,
  jobTitle: DETAIL_MAX,
  company: DETAIL_MAX,
  email: EMAIL_MAX,
  addressNote: ADDRESS_MAX,
};
const COUNTER_FROM = 400;

/** The place of a field's draft: `C-3.job_title`. */
export const DRAFT_FIELDS: Record<ContactField, string> = {
  name: "name",
  jobTitle: "job_title",
  company: "company",
  email: "email",
  addressNote: "address_note",
};

interface Props {
  contact: Contact;
  field: ContactField;
  label: string;
  placeholder?: string;
  /** It came back with its draft: the keyboard stays where it is. */
  quiet: boolean;
  onClose(): void;
}

/**
 * A detail of a contact typed in its place. Enter saves it, and so does going
 * on to something else, but never over what it does not show: a draft that
 * came back, or a value changed since, waits for Enter.
 */
export function FieldEdit({ contact, field, label, placeholder, quiet, onClose }: Props) {
  const app = useApp();
  const { t } = app;
  const stored = contact[field] ?? "";
  const draft = useDraft(`C-${contact.id}.${DRAFT_FIELDS[field]}`, stored, null);
  const [typed, setTyped] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const over = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const long = field === "addressNote";
  const ready = draft.initial !== undefined;
  useEffect(() => {
    if (!ready || quiet) return;
    const input = box.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
    input?.focus();
    if (!long) input?.select();
  }, [ready, quiet, long]);
  if (draft.initial === undefined) return null;
  const text = typed ?? draft.initial;

  const close = (saved?: string) => {
    over.current = true;
    draft.done(saved);
    // A row or a pencil near it would take the next key for something else.
    returnFocus(box.current, long ? undefined : [`[data-field=${field}]`, ".a-head-actions button"]);
    onClose();
  };
  const save = async () => {
    if (over.current) return;
    if (field === "name" && !text.trim()) return setError(t("contact.name_required"));
    if (field === "email" && text.trim() && !isEmail(text.trim())) return setError(t("contact.email_invalid"));
    if (text.trim() === stored.trim()) return close();
    over.current = true;
    if (await saveField(app, contact, field, text)) close(text);
    else over.current = false;
  };
  const leave = () => {
    if (over.current || contact.deletedAt !== null || !document.hasFocus()) return;
    if (typed === null) {
      if (!draft.restored) close();
    } else if (!draft.restored && stored === draft.base) void save();
  };

  const common = {
    ...{ "aria-label": label, placeholder, value: text, maxLength: MAX[field] },
    onChange: (e: { target: { value: string } }) => {
      setError(null);
      setTyped(e.target.value);
      draft.typed(e.target.value);
    },
    onBlur: leave,
  };
  const count = length(text);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys of the field inside
    <div
      ref={box}
      className="a-field-open"
      data-keys="own"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") close();
        else if (e.key === "Enter" && (!long || e.ctrlKey || e.metaKey)) void save();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {long ? <TextArea rows={3} {...common} /> : <TextField invalid={error !== null} {...common} />}
      {long && count > COUNTER_FROM && <FieldNote>{t("contact.address_counter", { n: count })}</FieldNote>}
      {stored !== draft.base && <FieldNote>{t("conflict.notice")}</FieldNote>}
      {error && <FieldNote tone="danger">{error}</FieldNote>}
    </div>
  );
}
