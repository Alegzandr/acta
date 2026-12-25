/**
 * A message as it will leave (ADR 0025): read, corrected, then opened as a
 * draft in Outlook or Teams, where the person sends it. What is typed is kept
 * as it comes.
 */
import { Plus, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Owner } from "../../core/model.ts";
import type { Message, Recipient } from "../../core/store/messages.ts";
import {
  type Channel,
  EMAIL_MAX,
  isEmail,
  messageLink,
  SUBJECT_MAX,
  TEXT_MAX,
  type Through,
} from "../../shared/message.ts";
import { act } from "../act.ts";
import { createContact, saveField } from "../contacts/actions.ts";
import { useApp } from "../context.ts";
import { call, reload, useQuery } from "../data.ts";
import {
  Button,
  Dialog,
  DialogForm,
  FieldNote,
  IconButton,
  Labelled,
  Segmented,
  TextArea,
  TextField,
} from "../design/index.ts";
import { saveError } from "../disk-reason.ts";
import type { Anchor } from "../markdown/popover.tsx";
import type { Person } from "../people.ts";
import { PersonPicker } from "../pickers/person-field.tsx";
import { usePlaces } from "../places.ts";
import { appName, useMailApp } from "./app-name.ts";
import "./messages.css";

const SAVE_MS = 400;

interface Props {
  owner: Owner;
  id: number;
  onClose(): void;
}

export function MessageDialog({ owner, id, onClose }: Props) {
  const { data } = useQuery("messages.of", owner);
  const mailApp = useMailApp();
  const message = data?.find((one) => one.id === id);
  // Deleted meanwhile, or its page was.
  const gone = data !== undefined && !message;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  if (!message || mailApp === undefined) return null;
  // Written again by an agent, it is another text to read.
  return <Form key={message.at} {...{ message, mailApp, onClose }} />;
}

function Form({ message, mailApp, onClose }: { message: Message; mailApp: string; onClose(): void }) {
  const app = useApp();
  const { t, toast } = app;
  const { id, at, owner, to, opened } = message;
  const place = usePlaces().get(owner)?.place ?? { projectId: 0, epicId: null };
  const [channel, setChannel] = useState<Channel>(message.channel);
  const [subject, setSubject] = useState(message.subject);
  const [text, setText] = useState(message.text);
  const [adding, setAdding] = useState<Anchor | null>(null);
  const [pasted, setPasted] = useState(false);

  const people = to.map((one) => one.to);
  const now = { id, at, channel, to: people, subject, text };
  const latest = useRef(now);
  latest.current = now;
  const kept = useRef(JSON.stringify(now));
  /** False when it could not be kept, which is said. */
  const save = useCallback(
    async (recipients?: Recipient[]) => {
      const next = { ...latest.current, ...(recipients && { to: recipients }) };
      const said = JSON.stringify(next);
      if (said === kept.current) return true;
      kept.current = said;
      const result = await call("messages.edit", next);
      if ("ok" in result) return true;
      kept.current = "";
      toast(saveError(t, result.error), "error");
      return false;
    },
    [t, toast],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: after each thing typed
  useEffect(() => {
    const timer = setTimeout(() => void save(), SAVE_MS);
    return () => clearTimeout(timer);
  }, [channel, subject, text, save]);
  useEffect(() => {
    const leave = () => void save();
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [save]);

  const close = async () => {
    if (!(await save())) return;
    // What was typed is on the page behind.
    reload();
    onClose();
  };
  const setPeople = async (next: Recipient[]) => {
    if (await save(next)) reload();
  };
  const add = async (person: Person | null) => {
    if (!person) return;
    // An address typed where a name goes is someone who is no contact.
    const one =
      person.id ??
      (isEmail(person.name)
        ? person.name
        : await createContact(app, person.name, { projectId: place.projectId, epicId: null }));
    if (one !== null && !people.includes(one)) await setPeople([...people, one]);
  };
  const remove = async () => {
    const undo = () => void act(app, "messages.putBack", { ...message, channel, subject, text });
    const result = await act(app, "messages.delete", { id });
    if (!("ok" in result)) return;
    toast(t("message.deleted"), { label: t("common.undo"), run: undo });
    onClose();
  };

  const addresses = to.flatMap(({ email }) => email ?? []);
  const outgoing = { to: addresses, subject, text };
  const main: Through = channel === "teams" ? "teams" : mailApp ? "mail" : "outlook_web";
  const whole = messageLink(main, outgoing).whole;
  const open = async (through: Through) => {
    const name = appName(t, through, mailApp);
    const link = messageLink(through, outgoing);
    if (!(await save())) return;
    const paste = !link.whole || through === "teams";
    if (paste) await window.acta.copyText(text);
    const done = await window.acta.openLink(link.url).catch(() => false);
    if (!done) return toast(t("message.open_failed", { app: name }), "error");
    setPasted(!link.whole);
    await act(app, "messages.opened", { id, through });
  };
  const copy = () => {
    void window.acta.copyText(text);
    toast(t("common.copied"));
  };

  const ready = text.trim() !== "" && (channel === "mail" || addresses.length > 0);
  /** Not of the other channel, once it is changed. */
  const isOpened = opened && (opened === "teams") === (channel === "teams");
  const note = isOpened
    ? t(pasted ? "message.opened_paste" : "message.opened_hint", { app: appName(t, opened, mailApp) })
    : channel === "teams" && addresses.length === 0
      ? t("message.teams_needs")
      : !whole
        ? t("message.too_long")
        : t(channel === "teams" ? "message.teams_hint" : "message.hint");
  return (
    <Dialog size="wide" label={t("message.title")} onClose={() => (adding ? setAdding(null) : void close())}>
      <DialogForm
        title={t("message.title")}
        aside={
          <>
            <Button variant="ghost" onClick={() => void remove()}>
              {t("common.delete")}
            </Button>
            <Button variant="ghost" onClick={copy}>
              {t("message.copy")}
            </Button>
          </>
        }
        actions={
          <>
            <Button onClick={() => void close()}>{t("common.close")}</Button>
            {main === "mail" && (
              <Button disabled={!ready} onClick={() => void open("outlook_web")}>
                {t("message.outlook_web")}
              </Button>
            )}
            <Button variant="primary" disabled={!ready} onClick={() => void open(main)}>
              {t("message.open", { app: appName(t, main, mailApp) })}
            </Button>
          </>
        }
      >
        <div className="g-by">
          <Segmented
            label={t("message.by")}
            value={channel}
            options={[
              { value: "mail", label: t("message.mail") },
              { value: "teams", label: t("message.teams") },
            ]}
            onChange={setChannel}
          />
        </div>
        <Labelled label={t("message.to")}>
          <ul className="g-people">
            {to.map((one) => (
              <li key={one.to}>
                <span className="g-name a-truncate">{one.name}</span>
                {typeof one.to === "number" &&
                  (one.email ? (
                    <span className="g-address a-truncate">{one.email}</span>
                  ) : (
                    <Address id={one.to} name={one.name} />
                  ))}
                <IconButton
                  icon={X}
                  compact
                  label={`${t("attach.remove")}: ${one.name}`}
                  onClick={() => void setPeople(people.filter((other) => other !== one.to))}
                />
              </li>
            ))}
            <li>
              <Button
                variant="ghost"
                compact
                icon={Plus}
                onClick={(e) => setAdding(e.currentTarget.getBoundingClientRect())}
              >
                {t("message.add_person")}
              </Button>
            </li>
          </ul>
        </Labelled>
        {channel === "mail" && (
          <Labelled label={t("message.subject")}>
            <TextField
              aria-label={t("message.subject")}
              maxLength={SUBJECT_MAX}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
            />
          </Labelled>
        )}
        <Labelled label={t("message.text")}>
          <TextArea
            data-autofocus
            aria-label={t("message.text")}
            maxLength={TEXT_MAX}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </Labelled>
        <FieldNote>{note}</FieldNote>
      </DialogForm>
      {adding && (
        <PersonPicker
          label={t("message.add_person")}
          place={place}
          at={adding}
          current={null}
          without={people.filter((one) => typeof one === "number")}
          onPick={(person) => void add(person)}
          onClose={() => setAdding(null)}
        />
      )}
    </Dialog>
  );
}

/** The address of a contact who has none yet, kept on the contact. */
function Address({ id, name }: { id: number; name: string }) {
  const app = useApp();
  const [typed, setTyped] = useState("");
  const [wrong, setWrong] = useState(false);
  const label = app.t("message.address_of", { name });
  const save = async () => {
    const email = typed.trim();
    if (!email) return;
    if (!isEmail(email)) return setWrong(true);
    const contact = await call("people.contact", { id });
    if ("ok" in contact) await saveField(app, contact.ok, "email", email);
  };
  return (
    <span className="g-address">
      <TextField
        aria-label={label}
        placeholder={label}
        maxLength={EMAIL_MAX}
        invalid={wrong}
        value={typed}
        onChange={(e) => {
          setTyped(e.target.value);
          setWrong(false);
        }}
        onBlur={() => void save()}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          void save();
        }}
      />
      {wrong && <FieldNote tone="danger">{app.t("contact.email_invalid")}</FieldNote>}
    </span>
  );
}
