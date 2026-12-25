/**
 * A message as it will leave (ADR 0025): read, corrected, then opened as a
 * draft in Outlook or Teams, where the person sends it. What is typed is kept
 * as it comes.
 */
import { Plus, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { isAgent, type Owner } from "../../core/model.ts";
import type { Message, MessageText, Recipient } from "../../core/store/messages.ts";
import {
  cleanText,
  EMAIL_MAX,
  isEmail,
  messageLink,
  SUBJECT_MAX,
  TEXT_MAX,
  type Through,
} from "../../shared/message.ts";
import { ABOUT } from "../../shared/providers.ts";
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
  return <Form {...{ message, mailApp, onClose }} />;
}

const wordsOf = ({ channel, to, subject, text }: Message): MessageText => ({
  ...{ channel, to: to.map((one) => one.to), subject, text },
});
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * What is typed, kept as it comes. An agent may write the message again
 * meanwhile: what the person has not touched since the last save becomes the
 * agent's, what they have stays theirs, and `onRewritten` says it.
 */
function useWords(message: Message, onRewritten: () => void) {
  const { t, toast } = useApp();
  const [words, setWords] = useState(() => wordsOf(message));
  /** At once, for what is asked before the next draw. */
  const typed = useRef(words);
  /** As it is stored, and of which version. */
  const stored = useRef({ words, at: message.at });
  const change = useCallback((patch: Partial<MessageText> | ((now: MessageText) => Partial<MessageText>)) => {
    typed.current = { ...typed.current, ...(typeof patch === "function" ? patch(typed.current) : patch) };
    setWords(typed.current);
  }, []);
  const told = useRef(onRewritten);
  told.current = onRewritten;
  useEffect(() => {
    const { at, words: before } = stored.current;
    if (message.at === at) return;
    const now = wordsOf(message);
    const mine = Object.entries(typed.current).filter(
      ([name, value]) => !same(value, before[name as keyof MessageText]),
    );
    stored.current = { words: now, at: message.at };
    change({ ...now, ...Object.fromEntries(mine) });
    told.current();
  }, [message, change]);

  const known = useRef<Recipient[]>([]);
  known.current = message.to.map((one) => one.to);

  /** A failure is said. */
  const save = useCallback(async (): Promise<"kept" | "rewritten" | "failed"> => {
    const { at } = stored.current;
    const next = typed.current;
    if (same(next, stored.current.words)) return "kept";
    const result = await call("messages.edit", { id: message.id, at, ...next });
    if ("error" in result) {
      toast(saveError(t, result.error), "error");
      // Someone who was refused, or deleted meanwhile, does not hold back the rest.
      change(({ to }) => ({ to: to.filter((one) => known.current.includes(one)) }));
      return "failed";
    }
    if (result.ok) return "rewritten";
    if (stored.current.at === at) stored.current = { words: next, at };
    return "kept";
  }, [message.id, t, toast, change]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: after each thing typed
  useEffect(() => {
    const timer = setTimeout(() => void save(), SAVE_MS);
    return () => clearTimeout(timer);
  }, [words, save]);
  useEffect(() => {
    const leave = () => void save();
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [save]);
  return { words, change, save };
}

function Form({ message, mailApp, onClose }: { message: Message; mailApp: string; onClose(): void }) {
  const app = useApp();
  const { t, toast } = app;
  const { id, owner, opened } = message;
  const place = usePlaces().get(owner)?.place ?? { projectId: 0, epicId: null };
  const [adding, setAdding] = useState<Anchor | null>(null);
  const [pasted, setPasted] = useState(false);
  const [rewritten, setRewritten] = useState(false);
  /** Of the people without an address, by contact, until it is kept on them. */
  const [typed, setTyped] = useState<Record<number, string>>({});
  const { words, change, save } = useWords(message, () => setRewritten(true));
  const { channel, subject, text } = words;
  // Someone just added is drawn once their name is read.
  const to = words.to.flatMap((one) => message.to.find((person) => person.to === one) ?? []);

  const failed = useRef(false);
  const close = async () => {
    const result = await save();
    if (result === "rewritten") return;
    // Said the first time: the dialog never holds the person who cannot save.
    if (result === "failed" && !failed.current) {
      failed.current = true;
      return;
    }
    // What was typed is on the page behind.
    reload();
    onClose();
  };
  const setPeople = async (next: (now: Recipient[]) => Recipient[]) => {
    change(({ to }) => ({ to: next(to) }));
    if ((await save()) === "kept") reload();
  };
  const add = async (person: Person | null) => {
    if (!person) return;
    // An address typed where a name goes is someone who is no contact.
    const one =
      person.id ??
      (isEmail(person.name)
        ? person.name
        : await createContact(app, person.name, { projectId: place.projectId, epicId: null }));
    if (one !== null) await setPeople((now) => [...new Set([...now, one])]);
  };
  const remove = async () => {
    const undo = () => void act(app, "messages.putBack", { ...message, ...words, to });
    const result = await act(app, "messages.delete", { id });
    if (!("ok" in result)) return;
    toast(t("message.deleted"), { label: t("common.undo"), run: undo });
    onClose();
  };

  // One that is typed counts at once: it is being kept.
  const typedFor = (one: Recipient) => (typeof one === "number" ? (typed[one]?.trim() ?? "") : "");
  const addresses = to.flatMap(({ to: one, email }) => email ?? (isEmail(typedFor(one)) ? typedFor(one) : []));
  const wrong = to.some(({ to: one, email }) => !email && typedFor(one) !== "" && !isEmail(typedFor(one)));
  const outgoing = { to: addresses, subject, text };
  const main: Through = channel === "teams" ? "teams" : mailApp ? "mail" : "outlook_web";
  const link = messageLink(main, outgoing);
  const open = async (through: Through) => {
    const name = appName(t, through, mailApp);
    const { url, whole } = messageLink(through, outgoing);
    if (!url) return toast(t("message.too_long_at_all"), "error");
    // Not a text that another has just taken the place of.
    if ((await save()) !== "kept") return;
    if (!whole || through === "teams") await window.acta.copyText(cleanText(text));
    const done = await window.acta.openLink(url).catch(() => false);
    if (!done) return toast(t("message.open_failed", { app: name }), "error");
    setPasted(!whole);
    setRewritten(false);
    await act(app, "messages.opened", { id, through });
  };
  const copy = () => {
    void window.acta.copyText(cleanText(text));
    toast(t("common.copied"));
  };

  const ready = text.trim() !== "" && !wrong && link.url !== null && (channel === "mail" || addresses.length > 0);
  /** Not of the other channel, once it is changed. */
  const isOpened = opened && (opened === "teams") === (channel === "teams");
  const note = !link.url
    ? t("message.too_long_at_all")
    : isOpened
      ? t(pasted ? "message.opened_paste" : "message.opened_hint", { app: appName(t, opened, mailApp) })
      : channel === "teams" && addresses.length === 0
        ? t("message.teams_needs")
        : !link.whole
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
            onChange={(next) => change({ channel: next })}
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
                    <Address
                      id={one.to}
                      name={one.name}
                      typed={typed[one.to] ?? ""}
                      onType={(email) => setTyped((all) => ({ ...all, [one.to]: email }))}
                    />
                  ))}
                <IconButton
                  icon={X}
                  compact
                  label={t("common.pair", { label: t("attach.remove"), value: one.name })}
                  onClick={() => void setPeople((now) => now.filter((other) => other !== one.to))}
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
              onChange={(e) => change({ subject: e.target.value })}
            />
          </Labelled>
        )}
        <Labelled label={t("message.text")}>
          <TextArea
            data-autofocus
            aria-label={t("message.text")}
            maxLength={TEXT_MAX}
            value={text}
            onChange={(e) => change({ text: e.target.value })}
          />
        </Labelled>
        {rewritten && (
          <FieldNote tone="warning">
            {t("message.rewritten", { agent: isAgent(message.by) ? ABOUT[message.by].name : "" })}
          </FieldNote>
        )}
        <FieldNote>{note}</FieldNote>
      </DialogForm>
      {adding && (
        <PersonPicker
          label={t("message.add_person")}
          place={place}
          at={adding}
          current={null}
          without={words.to.filter((one) => typeof one === "number")}
          onPick={(person) => void add(person)}
          onClose={() => setAdding(null)}
        />
      )}
    </Dialog>
  );
}

interface AddressProps {
  id: number;
  name: string;
  typed: string;
  onType(email: string): void;
}

/** The address of a contact who has none yet, kept on the contact. */
function Address({ id, name, typed, onType }: AddressProps) {
  const app = useApp();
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
          onType(e.target.value);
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
