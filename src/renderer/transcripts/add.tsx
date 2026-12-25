/** "Add a transcript": a text pasted, or a file dropped or chosen, then its title, its day and who was there. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { ActaError, WireError } from "../../core/error.ts";
import { type ContactSummary, ownerId, type Place } from "../../core/model.ts";
import type { ParsedTranscript } from "../../core/transcript.ts";
import { act } from "../act.ts";
import { useApp } from "../context.ts";
import { call, useQuery } from "../data.ts";
import {
  Button,
  Dialog,
  DialogForm,
  DropZone,
  FieldNote,
  Labelled,
  Select,
  TextField,
  TextPreview,
} from "../design/index.ts";
import { type Draft, useDraft } from "../drafts.ts";
import { today } from "../format.ts";
import type { Anchor } from "../markdown/popover.tsx";
import { type Person, pickedOf } from "../people.ts";
import { DatePicker } from "../pickers/date-picker.tsx";
import { usePlaces } from "../places.ts";
import { transcriptAdded } from "../steps.ts";
import { type AddDraft, draftText, draftTitle, readDraft } from "./draft.ts";
import { meetingDay } from "./meeting-day.ts";
import {
  ACCEPT,
  dayText,
  defaultTitle,
  FILE_MAX,
  matchSpeakers,
  readable,
  refusalText,
  type Speaker,
  samePerson,
  TITLE_MAX,
  withPerson,
} from "./model.ts";
import { type Adding, adding } from "./open.ts";
import { PeoplePopover } from "./people.tsx";
import "./transcripts.css";

/** Mounted once. */
export function AddTranscriptLayer() {
  const asked = adding.use();
  return asked && <AddTranscript {...asked} onClose={() => adding.set(null)} />;
}

const PREVIEW_LINES = 8;
const NOBODY: ContactSummary[] = [];
type Parsed = { ok: ParsedTranscript } | { error: Pick<WireError, "data"> };
const refused = (data: ActaError["data"]): Parsed => ({ error: { data } });

/** Refused by its name, then by its size, before it is read. */
async function parseFile(file: File): Promise<Parsed> {
  if (!readable(file.name)) return refused({ problem: "unsupported" });
  if (file.size > FILE_MAX) return refused({ problem: "tooLarge", limit: FILE_MAX });
  try {
    return await call("transcripts.parseFile", { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
  } catch {
    // Gone since, a folder, or held by another program.
    return refused({});
  }
}

/** Opens on what was typed the last time and neither added nor given up. */
function AddTranscript({ owner, file, onClose }: Adding & { onClose(): void }) {
  const place = usePlaces().get(owner)?.place ?? { projectId: 0, epicId: null };
  const { data, error } = useQuery("people.visible", place);
  const draft = useDraft(`${ownerId(owner)}.transcript`, "", place.projectId || null, draftTitle);
  const visible = data ?? (error ? NOBODY : undefined);
  // Once open it stays, even while the contacts are read again.
  const [left, setLeft] = useState<AddDraft | null>(null);
  if (left === null) {
    if (draft.initial !== undefined && visible !== undefined) setLeft(readDraft(draft.initial, visible));
    return null;
  }
  return <AddForm {...{ owner, place, visible: visible ?? NOBODY, draft, left, onClose }} {...(file && { file })} />;
}

interface FormProps extends Adding {
  place: Place;
  visible: ContactSummary[];
  draft: Draft;
  /** What the draft held as the dialog opened. */
  left: AddDraft;
  onClose(): void;
}

function AddForm({ owner, file, place, visible, draft, left, onClose }: FormProps) {
  const app = useApp();
  const { t, go, preferences } = app;
  const { language } = preferences;
  const [read, setRead] = useState<{ parsed: ParsedTranscript; file: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [typed, setTyped] = useState(left.title);
  const [picked, setPicked] = useState(left.day);
  /** Chosen by hand. */
  const [people, setPeople] = useState(left.people);
  /** Speakers of this text whom the person took off. */
  const [takenOff, setTakenOff] = useState<Person[]>([]);
  const [open, setOpen] = useState<{ kind: "day" | "people"; at: Anchor } | null>(null);
  const [saving, setSaving] = useState(false);
  const titleBox = useRef<HTMLDivElement>(null);
  const reading = useRef(0);

  const found = useMemo(() => read && meetingDay(read.file, read.parsed.text, today()), [read]);
  const day = picked ?? found ?? today();
  const title = typed ?? (read ? defaultTitle(t, language, read.file, day) : "");
  const speakers = matchSpeakers(read?.parsed.speakers ?? [], visible);
  const has = (list: readonly Person[], person: Person) => list.some((one) => samePerson(one, person));
  const present = speakers
    .flatMap(({ contact }) => contact ?? [])
    .filter((contact) => !has(takenOff, contact))
    .reduce<Person[]>(withPerson, []);
  const all = people.reduce(withPerson, present);
  // A title taken from a file is worth keeping, as the file is not.
  const named = typed ?? (read?.file ? title : null);
  const { typed: keep } = draft;
  const kept = draftText({ title: named, day: picked, people }, visible);
  // Not before something is typed: what could not be read now may be there the next time.
  const last = useRef(kept);
  useEffect(() => {
    if (last.current !== kept) keep(kept);
    last.current = kept;
  }, [keep, kept]);
  const giveUp = () => {
    draft.done();
    onClose();
  };
  const ready = read !== null && title.trim() !== "" && !saving;

  /** The last one asked for wins; a refusal keeps the text there is. */
  const take = async (parsing: Promise<Parsed>, name: string | null, size = 0) => {
    const turn = ++reading.current;
    const result = await parsing;
    if (turn !== reading.current) return;
    if ("error" in result) return setError(refusalText(t, language, result.error, size));
    setError(null);
    setTakenOff([]);
    setRead({ parsed: result.ok, file: name });
  };
  const takeFile = (one: File | undefined) => one && void take(parseFile(one), one.name, one.size);
  const chooseFile = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ACCEPT;
    input.onchange = () => takeFile(input.files?.[0]);
    input.click();
  };
  const latest = useRef(takeFile);
  latest.current = takeFile;
  useEffect(() => latest.current(file), [file]);

  const paste = useRef((_: ClipboardEvent) => {});
  paste.current = (e) => {
    if (e.target instanceof HTMLInputElement) return;
    const pasted = e.clipboardData?.files[0];
    const text = e.clipboardData?.getData("text/plain") ?? "";
    if (text.trim()) void take(call("transcripts.parsePasted", { text }), null);
    else takeFile(pasted);
    e.preventDefault();
  };
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => paste.current(e);
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);
  // The zone and its button go once there is a text: the title takes the keyboard.
  const shown = read !== null;
  useEffect(() => {
    if (shown) titleBox.current?.querySelector("input")?.focus();
  }, [shown]);

  const add = async () => {
    if (!ready) return;
    setSaving(true);
    const input = {
      ...{ owner, title: title.trim(), metOn: day, source: read.file ?? "", text: read.parsed.text },
      people: all.flatMap((person) => pickedOf(person) ?? []),
    };
    const result = await act(app, "transcripts.import", input, {
      change: ({ id, made }) => transcriptAdded(place.projectId, id, made),
    });
    setSaving(false);
    if (!("ok" in result)) return;
    giveUp();
    go({ page: "transcript", id: result.ok.id });
  };
  const put = (person: Person) => {
    setTakenOff((off) => off.filter((one) => !samePerson(one, person)));
    setPeople((now) => withPerson(now, person));
  };

  return (
    <Dialog label={t("transcript.add")} onClose={() => (open ? setOpen(null) : giveUp())}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a file can be dropped anywhere on the dialog */}
      <div
        className="r-over"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          takeFile(e.dataTransfer.files[0]);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void add();
        }}
      >
        <DialogForm
          title={t("transcript.add")}
          onSubmit={() => void add()}
          actions={
            <>
              <Button onClick={giveUp}>{t("common.cancel")}</Button>
              <Button type="submit" variant="primary" disabled={!ready}>
                {t("transcript.add_button")}
              </Button>
            </>
          }
        >
          {read ? (
            <TextPreview
              name={read.file ?? undefined}
              lines={read.parsed.text.split("\n", PREVIEW_LINES)}
              count={t("transcript.lines", { n: read.parsed.lines })}
              replace={
                <Button variant="ghost" compact onClick={chooseFile}>
                  {t("transcript.replace")}
                </Button>
              }
            />
          ) : (
            <DropZone
              hint={t("transcript.drop_hint")}
              choose={t("transcript.choose_file")}
              onChoose={chooseFile}
              onDrop={() => {}}
            />
          )}
          {error && <FieldNote tone="danger">{error}</FieldNote>}
          <div ref={titleBox}>
            <Labelled label={t("transcript.title")}>
              <TextField
                aria-label={t("transcript.title")}
                maxLength={TITLE_MAX}
                value={title}
                onChange={(e) => setTyped(e.target.value)}
              />
            </Labelled>
          </div>
          <Labelled label={t("transcript.date")}>
            <Select
              label={t("transcript.date")}
              value={dayText(language, day)}
              onOpen={(at) => setOpen({ kind: "day", at: at.getBoundingClientRect() })}
            />
          </Labelled>
          <Labelled label={t("transcript.people")}>
            <Select
              label={t("transcript.people")}
              value={all.map(({ name }) => name).join(", ")}
              onOpen={(at) => setOpen({ kind: "people", at: at.getBoundingClientRect() })}
            />
          </Labelled>
          {speakers.length > 0 && <Speakers speakers={speakers} there={(person) => has(all, person)} onAdd={put} />}
        </DialogForm>
        {open?.kind === "day" && (
          <DatePicker
            label={t("transcript.date")}
            at={open.at}
            current={day}
            onPick={(next) => next && setPicked(next)}
            onClose={() => setOpen(null)}
          />
        )}
        {open?.kind === "people" && (
          <PeoplePopover
            at={open.at}
            place={place}
            people={all}
            onAdd={put}
            onTakeOff={(person) => {
              setPeople((now) => now.filter((one) => !samePerson(one, person)));
              setTakenOff((off) => [...off, person]);
            }}
            onClose={() => setOpen(null)}
          />
        )}
      </div>
    </Dialog>
  );
}

interface SpeakersProps {
  speakers: Speaker[];
  there(person: Person): boolean;
  onAdd(person: Person): void;
}

/** "In the transcript: …". One without a contact is named, never made one. */
function Speakers({ speakers, there, onAdd }: SpeakersProps) {
  const { t } = useApp();
  const [before, after] = t("transcript.speakers_found", { names: "\n" }).split("\n");
  return (
    <p className="r-speakers">
      {before}
      {speakers.map(({ name, contact }, i) => (
        <span key={name} data-unknown={contact ? undefined : ""}>
          {i > 0 && ", "}
          {contact && !there(contact) ? (
            <button type="button" onClick={() => onAdd(contact)}>
              {name}
            </button>
          ) : (
            name
          )}
          {!contact && ` (${t("transcript.not_a_contact")})`}
        </span>
      ))}
      {after}
    </p>
  );
}
