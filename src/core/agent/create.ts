/**
 * `create`: topics, epics, notes, entries, questions and contacts, from words
 * or from the inbox. Everything is checked first, then written in one
 * transaction: a bad item writes nothing.
 */
import type { IsoDate } from "../date.ts";
import { ActaError, invalid } from "../error.ts";
import {
  type ContactLevel,
  type Note,
  noteFate,
  type Owner,
  ownerId,
  type Place,
  type Priority,
  type RecordRef,
  refId,
  shortId,
} from "../model.ts";
import { attachments } from "../store/attachments.ts";
import { addNote, dismissNotes, fileNotes, note, noteToEntry } from "../store/notes.ts";
import { createContact, NAME_MAX, place, setReportTo } from "../store/people.ts";
import { ask, QUESTION_MAX } from "../store/questions.ts";
import { createEpic, createTopic, epic, setDue, topic } from "../store/records.ts";
import { collapse, length } from "../text.ts";
import {
  type Agent,
  checkOwner,
  checkProject,
  entryId,
  epicArg,
  idOf,
  projectOf,
  refusal,
  topicArg,
  word,
} from "./agent.ts";
import type { Args, CreateItem } from "./args.ts";
import { dueAck, dueArg } from "./due.ts";
import { levelArg, levelWord, personArg } from "./people.ts";
import { BUDGET, checkLength, clip, clipLine, FENCE_COST, fenced, finish, LIMIT, plural } from "./render.ts";
import { parseOwner } from "./session.ts";
import { priorityArg } from "./timeline.ts";

type Field = Exclude<keyof CreateItem, "kind">;
const FIELDS = {
  topic: ["title", "description", "epic", "from_notes", "due", "priority", "report_to"],
  epic: ["title", "description", "from_notes", "due", "report_to"],
  note: ["title", "description", "report_to"],
  entry: ["topic", "from_notes"],
  question: ["title", "asked_to", "due", "owner"],
  contact: ["title", "level"],
} satisfies Record<string, Field[]>;
type Kind = keyof typeof FIELDS;
/** In the order a refusal names them. */
const ALL_FIELDS: Field[] = [
  ...(["title", "description", "epic", "topic", "from_notes"] as const),
  ...(["due", "priority", "asked_to", "owner", "report_to", "level"] as const),
];

/** A record that exists, or an item of the same call by its index. */
type Ref = { id: number } | { item: number };

type Plan =
  | {
      kind: "topic";
      title: string;
      description: string;
      notes: Note[];
      due: IsoDate | null;
      priority: Priority | null;
      reportTo: Ref | null;
      epic: Ref | null;
    }
  | { kind: "epic"; title: string; description: string; notes: Note[]; due: IsoDate | null; reportTo: Ref | null }
  | { kind: "note"; text: string; reportTo: Ref | null }
  | { kind: "question"; owner: Owner; text: string; askedTo: Ref | null; due: IsoDate | null }
  | { kind: "contact"; name: string; level: ContactLevel }
  | { kind: "entry"; topicId: number; notes: Note[] };

export interface Created {
  created: { kind: Kind; id: string }[];
  dismissed: string[];
  ack: string;
}

export const create = (agent: Agent, args: Args["create"]) => createItems(agent, args).ack;

export function createItems(agent: Agent, { items = [], dismiss = [] }: Args["create"]): Created {
  const { store, session } = agent;
  const projectId = projectOf(agent);
  if (items.length === 0 && dismiss.length === 0) throw invalid("nothing to do: pass items, dismiss or both");
  if (items.length > LIMIT.createItems)
    throw invalid(`${items.length} items; the limit is ${LIMIT.createItems} per call`);
  const count = items.reduce((sum, item) => sum + (item.from_notes?.length ?? 0), dismiss.length);
  if (count > LIMIT.createNotes) throw invalid(`${count} notes; the limit is ${LIMIT.createNotes} per call`);

  const planner = new Planner(agent, projectId, items);
  const plans = items.map((item, i) => planner.plan(item, `item ${i + 1}`));
  const dismissed = dismiss.map((id) => planner.openNote(id, "dismiss").id);

  const { acks, carried, created } = store.write(() => {
    const done = apply(agent, projectId, plans);
    dismissNotes(store, dismissed, session.author);
    return done;
  });
  const ids = (notes: number[]) => notes.map((id) => shortId("note", id)).join(" ");
  const say = (withNotes: boolean) => {
    const parts = acks.map(({ text, notes }) => (withNotes && notes.length > 0 ? `${text} (${ids(notes)})` : text));
    if (dismissed.length > 0) parts.push(`dismissed ${withNotes ? ids(dismissed) : plural(dismissed.length, "note")}`);
    return `ok ${parts.join(" · ")}`;
  };
  const full = say(true);
  const text = length(full) <= BUDGET.create ? full : say(false);
  const ack =
    carried.length === 0
      ? finish(text, BUDGET.create)
      : fenced({ head: text, body: carried.join("\n") }, BUDGET.create + FENCE_COST + 160);
  return { created, dismissed: dismissed.map((id) => shortId("note", id)), ack };
}

/** Says which item a refusal is about. */
function about<T>(what: string, read: () => T): T {
  try {
    return read();
  } catch (error) {
    throw error instanceof ActaError ? invalid(`${what}: ${refusal(error)}`) : error;
  }
}

class Planner {
  readonly #agent: Agent;
  readonly #projectId: number;
  readonly #kinds: string[];
  readonly #used = new Set<number>();

  constructor(agent: Agent, projectId: number, items: CreateItem[]) {
    this.#agent = agent;
    this.#projectId = projectId;
    this.#kinds = items.map((item) => word(item.kind) ?? "");
  }

  /** A note of the inbox, used once in the call. */
  openNote(id: string, what: string): Note {
    const noteId = idOf("note", id);
    if (noteId === null) throw invalid(`${what}: ${clip(id, 20)} is not a note id`);
    const name = shortId("note", noteId);
    const found = note(this.#agent.store, noteId);
    checkProject(this.#agent, found.projectId, name);
    if (this.#used.has(noteId)) throw invalid(`${what}: ${name} is used twice in this call`);
    const gone = goneTo(found);
    if (gone) {
      throw invalid(
        `${what}: ${name} is already ${gone}; update(id="${name}", status="open") puts it back in the inbox`,
      );
    }
    this.#used.add(noteId);
    return found;
  }

  /** `@k`: an item of this call, of the kind wanted. */
  #item(text: string, kind: Kind, refused: string): Ref {
    const k = /^@\+?(\d+)$/.exec(text)?.[1];
    if (!k || this.#kinds[Number(k) - 1] !== kind) {
      throw invalid(`${refused} must name ${kind === "epic" ? "an" : "a"} ${kind} item of this call (@1 is item 1)`);
    }
    return { item: Number(k) - 1 };
  }

  #person(text: string | undefined, at: Place, what: string): Ref | null {
    const asked = text?.trim();
    if (asked === undefined) return null;
    if (asked.startsWith("@")) return this.#item(asked, "contact", `${what}: ${clip(asked, 20)}`);
    const id = about(what, () => personArg(this.#agent, asked, at, what));
    return id === null ? null : { id };
  }

  plan(item: CreateItem, what: string): Plan {
    const agent = this.#agent;
    const given = word(item.kind) ?? "";
    if (!Object.hasOwn(FIELDS, given)) {
      throw invalid(`${what}: kind must be topic, epic, note, entry, question or contact`);
    }
    const kind = given as Kind;
    const allowed: Field[] = FIELDS[kind];
    const extra = ALL_FIELDS.find((name) => isGiven(item, name) && !allowed.includes(name));
    if (extra) {
      const article = kind === "epic" || kind === "entry" ? "an" : "a";
      throw invalid(`${what}: ${article} ${kind} takes only ${allowed.join(", ")}, not ${extra}`);
    }
    const notes = (item.from_notes ?? []).map((id) => this.openNote(id, what));
    const title = item.title?.trim() ?? "";
    // A contact of its epic may be named, not only those of the project.
    const epicId = kind === "topic" && item.epic !== undefined ? idOf("epic", item.epic) : null;
    const reportTo = this.#person(item.report_to, { projectId: this.#projectId, epicId }, what);
    const due = item.due === undefined ? null : about(what, () => dueArg(item.due ?? ""));

    switch (kind) {
      case "topic":
      case "epic": {
        if (!title) throw invalid(`${what}: a ${kind} needs a title`);
        checkLength(`${what} title`, title, LIMIT.title);
        if (item.description !== undefined) {
          checkLength(`${what} description`, item.description, LIMIT.description);
        }
        // Else the user's words, from the notes.
        const description = item.description ?? clip(notes.map((n) => n.text.trim()).join("\n\n"), LIMIT.description);
        const record = { title, description, notes, due, reportTo };
        if (kind === "epic") return { kind, ...record };
        const priority = about(what, () => priorityArg(item.priority)) ?? null;
        return { kind, ...record, priority, epic: this.#epic(item.epic?.trim(), what) };
      }
      case "question": {
        if (!title) throw invalid(`${what}: a question needs its text in title`);
        checkLength(`${what} title`, title, QUESTION_MAX);
        const owner = item.owner === undefined ? agent.session.focus : parseOwner(item.owner);
        if (!owner) {
          throw invalid(
            `${what}: ${item.owner === undefined ? "pass owner (no focus)" : "owner must be T-n, E-n or P-n"}`,
          );
        }
        if (item.owner !== undefined) checkOwner(agent, owner);
        const at = place(agent.store, { kind: owner.level, id: owner.id });
        return { kind, owner, text: title, askedTo: this.#person(item.asked_to, at, what), due };
      }
      case "contact": {
        const name = collapse(title);
        if (!name) throw invalid(`${what}: a contact needs its name in title`);
        about(what, () => checkLength("a person", name, NAME_MAX));
        const level =
          item.level === undefined
            ? { projectId: this.#projectId, epicId: null }
            : about(what, () => levelArg(agent, item.level ?? ""));
        return { kind, name, level };
      }
      case "note": {
        const more = item.description?.trim();
        const text = more ? `${title}\n\n${more}` : title;
        if (!text) throw invalid(`${what}: a note needs its text in title`);
        checkLength(`${what} note`, text, LIMIT.note);
        return { kind, text, reportTo };
      }
      case "entry": {
        if (item.topic === undefined) throw invalid(`${what}: an entry needs topic="T-n"`);
        const topicId = topicArg(agent, item.topic);
        if (notes.length === 0) {
          throw invalid(`${what}: an entry comes from notes; for your own text call log`);
        }
        return { kind, topicId, notes };
      }
    }
  }

  #epic(text: string | undefined, what: string): Ref | null {
    if (text === undefined) return null;
    if (text.startsWith("@")) return this.#item(text, "epic", `${what}: epic ${clip(text, 20)}`);
    return { id: epicArg(this.#agent, text) };
  }
}

const isGiven = (item: CreateItem, name: Field) =>
  name === "title"
    ? !!item.title?.trim()
    : name === "from_notes"
      ? !!item.from_notes?.length
      : item[name] !== undefined;

function goneTo(found: Note): string | null {
  const fate = noteFate(found);
  switch (fate.kind) {
    case "open":
      return null;
    case "dismissed":
      return "dismissed";
    case "topic":
      return `filed in ${shortId("topic", fate.id)}`;
    case "epic":
      return `filed as ${shortId("epic", fate.id)}`;
    case "answered":
      return `filed as the answer to ${shortId("question", fate.id)}`;
    case "asked":
      return `filed as ${shortId("question", fate.id)}`;
  }
}

interface Applied {
  /** What to say of each item, and the notes it took. */
  acks: { text: string; notes: number[] }[];
  carried: string[];
  created: Created["created"];
}

function apply({ store, session }: Agent, projectId: number, plans: Plan[]): Applied {
  const { author } = session;
  const made = new Map<Plan, number>();
  // Contacts and epics first, so that any item can name them.
  for (const plan of plans) if (plan.kind === "contact") made.set(plan, createContact(store, plan, author));
  for (const plan of plans) if (plan.kind === "epic") made.set(plan, createEpic(store, { ...plan, projectId }, author));
  const idIn = (ref: Ref | null): number | null => {
    if (!ref) return null;
    if ("id" in ref) return ref.id;
    const plan = plans[ref.item];
    return (plan && made.get(plan)) ?? null;
  };
  const report = (record: RecordRef, to: Ref | null) => {
    if (to) setReportTo(store, { record, contactId: idIn(to) }, author);
  };

  const carried: string[] = [];
  const created: Created["created"] = [];
  const write = (plan: Plan): { text: string; notes: number[] } => {
    switch (plan.kind) {
      case "topic":
      case "epic": {
        const { kind, due, reportTo } = plan;
        const notes = plan.notes.map((n) => n.id);
        const epicId = plan.kind === "topic" ? idIn(plan.epic) : null;
        // A topic made of notes is a proposal that the user refines.
        const status = notes.length > 0 ? "draft" : "planned";
        const id = made.get(plan) ?? createTopic(store, { ...plan, projectId, epicId, status }, author);
        const name = shortId(kind, id);
        created.push({ kind, id: name });
        if (due) setDue(store, { record: { level: kind, id }, dueOn: due }, author);
        report({ kind, id }, reportTo);
        const moved = movedFiles(store, notes);
        fileNotes(store, { notes, to: { level: kind, id } }, author);
        carried.push(...carriedLine(store, { kind, id }, reportTo !== null, plan.notes));
        const draft = kind === "topic" && status === "draft" ? " draft" : "";
        return { text: `${name}${draft}${epicId === null ? "" : ` in ${shortId("epic", epicId)}`}${moved}`, notes };
      }
      case "note": {
        const id = addNote(store, { projectId, text: plan.text }, author);
        created.push({ kind: "note", id: shortId("note", id) });
        report({ kind: "note", id }, plan.reportTo);
        return { text: shortId("note", id), notes: [] };
      }
      case "contact": {
        const id = shortId("contact", made.get(plan) ?? 0);
        created.push({ kind: "contact", id });
        return { text: `created ${id} ${clipLine(plan.name, 40)} (${levelWord(plan.level)})`, notes: [] };
      }
      case "question": {
        const { owner, text, due } = plan;
        const askedTo = idIn(plan.askedTo);
        const id = shortId("question", ask(store, { owner, text, askedTo, expectedOn: due }, author));
        created.push({ kind: "question", id });
        const parts = [`${id} (${ownerId(owner)})`];
        if (plan.askedTo && askedTo !== null) {
          // So that the agent never says it created someone Acta knew.
          const how = "item" in plan.askedTo ? "created in this call" : "existing contact";
          parts.push(`asked ${shortId("contact", askedTo)} (${how})`);
        }
        if (due) parts.push(dueAck(due, session.today(), { set: "by", cleared: "" }));
        return { text: parts.join(" · "), notes: [] };
      }
      case "entry": {
        const { topicId } = plan;
        const target = { kind: "topic", id: topicId } as const;
        const had = topic(store, topicId).report.to !== null;
        const notes = plan.notes.map((n) => n.id);
        const moved = movedFiles(store, notes);
        // Each keeps its note's words, author and files.
        for (const id of notes)
          created.push({ kind: "entry", id: entryId(noteToEntry(store, { id, topicId }, author)) });
        carried.push(...carriedLine(store, target, had, plan.notes));
        return { text: `${refId(target)} +${plural(notes.length, "entry", "entries")}${moved}`, notes };
      }
    }
  };
  const acks = plans.map(write);
  return { acks, carried, created };
}

/**
 * Where the contacts named by the notes went (request 19), by their ids:
 * `T-51 report to C-3; N-5 named C-7, not carried`. `kept`: the record had its
 * own before.
 */
function carriedLine(store: Agent["store"], target: RecordRef, kept: boolean, notes: Note[]): string[] {
  const named = notes.flatMap((n) => (n.reportTo ? [{ note: n.id, contact: n.reportTo.id }] : []));
  if (named.length === 0) return [];
  const now = (target.kind === "topic" ? topic : epic)(store, target.id).report.to?.id;
  const left = named
    .filter(({ contact }) => contact !== now)
    .map(({ note, contact }) => `${shortId("note", note)} named ${shortId("contact", contact)}`);
  const to = now === undefined ? "" : ` ${kept ? "keeps" : "report to"} ${shortId("contact", now)}`;
  return [`${refId(target)}${to}${left.length > 0 ? `; ${left.join(", ")}, not carried` : ""}`];
}

function movedFiles(store: Agent["store"], notes: number[]): string {
  const files = attachments(
    store,
    notes.map((id) => ({ kind: "note" as const, id })),
  ).length;
  return files === 0 ? "" : ` (${plural(files, "file")} moved)`;
}
