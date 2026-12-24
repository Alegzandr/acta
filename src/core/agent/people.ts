/**
 * People and questions in agent output (data.md requests 18, 19, 22). Names,
 * job titles, questions and answers are stored text: these lines go inside the
 * fence, and what Acta says outside it names a contact by its id only.
 */
import { dueState, type IsoDate } from "../date.ts";
import { invalid } from "../error.ts";
import {
  type Contact,
  type ContactLevel,
  type ContactRef,
  type ContactSummary,
  type EpicSummary,
  isOpen,
  isVisible,
  levelName,
  type Owner,
  ownerId,
  type Place,
  type Question,
  type Status,
  shortId,
  type TopicSummary,
} from "../model.ts";
import { contact, contactAny, contactsVisible, NAME_MAX } from "../store/people.ts";
import { questionsOf } from "../store/questions.ts";
import { epic } from "../store/records.ts";
import type { Store } from "../store/store.ts";
import { length, personKey } from "../text.ts";
import { type Agent, checkProject, idOf } from "./agent.ts";
import { shortDay } from "./due.ts";
import { checkLength, clip, clipLine, defuse, Fence, oneLine, shortDate } from "./render.ts";
import { parseOwner } from "./session.ts";

const PERSON = 20;
const QUESTION = 140;
const ANSWER = 100;
const BRIEF_LINE = 120;

export const personName = (name: string) => clipLine(name, PERSON);

/** On one line, cut at a word. */
export function cutWords(text: string, max: number): string {
  const flat = oneLine(text);
  if (length(flat) <= max) return flat;
  const kept = [...flat].slice(0, Math.max(0, max - 3)).join("");
  const space = kept.lastIndexOf(" ");
  return `${(space > kept.length / 2 ? kept.slice(0, space) : kept).trimEnd()}...`;
}

// ---- report to ----

/** ` · report Marie`, ` · report Marie (not yet)`, ` · reported Marie`. */
function reportSegment(to: ContactRef | null, reported: boolean, state: "open" | "done" | "dropped"): string {
  if (!to || (state === "dropped" && !reported)) return "";
  return ` · ${reported ? "reported" : "report"} ${personName(to.name)}${state === "done" && !reported ? " (not yet)" : ""}`;
}

const reportState = (status: Status) => (isOpen(status) ? "open" : status === "done" ? "done" : "dropped");
export const topicReport = (t: Pick<TopicSummary, "reportTo" | "reported" | "status">) =>
  reportSegment(t.reportTo, t.reported, reportState(t.status));
/** An epic with something left to do, or with nothing in it yet. */
export const isUnderWay = ({ progress: { done, total } }: Pick<EpicSummary, "progress">) => total === 0 || done < total;
export const epicReport = (e: EpicSummary) => reportSegment(e.reportTo, e.reported, isUnderWay(e) ? "open" : "done");
export const noteReport = (to: ContactRef | null) => reportSegment(to, false, "open");

/** ` · report to Marie (Head of legal, Acme)`, in the first line of a brief. */
export function reportHeader(store: Store, to: ContactRef | null, reported: boolean): string {
  if (!to) return "";
  const about = details(contactAny(store, to.id));
  const name = `${personName(to.name)}${about && ` (${about})`}`;
  return ` · ${reported ? "reported" : "report"} to ${clip(name, 40 + PERSON)}`;
}

// ---- questions ----

/** `overdue 3d`, `by today`, `by 12-04`: when the answer of an open question is expected. */
function expected(on: IsoDate | null, today: IsoDate): string {
  const state = dueState(on, today, true);
  if (on === null) return "";
  if (!("days" in state)) return "by today";
  if (state.state === "overdue") return `overdue ${state.days}d`;
  return state.days === 1 ? "by tomorrow" : `by ${shortDay(on, today)}`;
}

const line = (...parts: string[]) => parts.filter(Boolean).join(" · ");

/** `Q-12 open T-42 · Marie · overdue 3d · Can we keep...`, with the answer after an answered one. */
export function questionLine(q: Question, today: IsoDate): string {
  const open = q.status === "open";
  const closed = !open && q.resolvedAt !== null ? ` ${shortDate(q.resolvedAt)}` : "";
  const answer = q.status === "answered" && q.answer !== null ? ` -> ${cutWords(q.answer, ANSWER)}` : "";
  return line(
    `${shortId("question", q.id)} ${q.status}${closed} ${ownerId(q.owner)}`,
    q.askedTo ? personName(q.askedTo.name) : "",
    open ? expected(q.expectedOn, today) : "",
    cutWords(q.text, QUESTION) + answer,
  );
}

/** Its line in a brief: `Q-12 Marie · overdue 3d · Can we keep...`. */
export function questionBrief(q: Question, today: IsoDate): string {
  const who = q.askedTo ? ` ${personName(q.askedTo.name)}` : "";
  const head = line(shortId("question", q.id) + who, expected(q.expectedOn, today));
  return clip(line(head, cutWords(q.text, Math.max(0, BRIEF_LINE - length(head) - 3))), BRIEF_LINE);
}

/** `Questions 3 open, 1 overdue:`, or null. */
export function questionCount(open: Question[], today: IsoDate): string | null {
  if (open.length === 0) return null;
  const late = open.filter((q) => dueState(q.expectedOn, today, true).state === "overdue").length;
  return `Questions ${open.length} open${late > 0 ? `, ${late} overdue` : ""}:`;
}

/** An owner's own open questions, those expected first at the top. */
export const openQuestions = (store: Store, owner: Owner): Question[] =>
  questionsOf(store, owner)
    .filter((q) => q.status === "open")
    .sort((a, b) => ((a.expectedOn ?? "~") < (b.expectedOn ?? "~") ? -1 : a.expectedOn === b.expectedOn ? 0 : 1));

// ---- contacts ----

/** `E-3`, `P-1`, `all`: as an argument takes it. */
export const levelWord = (level: ContactLevel) => (level.projectId === null ? "all" : levelName(level));

export function levelArg(agent: Agent, text: string): ContactLevel {
  if (text.trim().toLowerCase() === "all") return { projectId: null, epicId: null };
  const owner = parseOwner(text);
  if (!owner || owner.level === "topic") throw invalid("level must be all, P-n or E-n");
  const level =
    owner.level === "project"
      ? { projectId: owner.id, epicId: null }
      : { projectId: epic(agent.store, owner.id).projectId, epicId: owner.id };
  checkProject(agent, level.projectId, levelWord(level));
  return level;
}

/** `Head of legal, Acme`. */
const details = ({ jobTitle, company }: Contact) => clipLine([jobTitle, company].filter(Boolean).join(", "), 40);

/** `C-3 Marie · Head of legal, Acme · E-3 · 2 open`. */
export const contactLine = (c: Contact, open = 0) =>
  line(
    `${shortId("contact", c.id)} ${clipLine(c.name, 80)}`,
    details(c),
    levelWord(c.level),
    open > 0 ? `${open} open` : "",
  );

/** Those whose name has a word of `key`, or all of it: `C-3 Marie`. */
export function nearContacts(all: ContactSummary[], key: string): string[] {
  const words = key.split(" ").filter((w) => Buffer.byteLength(w) >= 2);
  return all
    .filter(({ contact: { name } }) => {
      const own = personKey(name);
      return own.includes(key) || own.split(" ").some((w) => words.includes(w));
    })
    .slice(0, 5)
    .map(({ contact: c }) => `${shortId("contact", c.id)} ${personName(c.name)}`);
}

/** A name that names no contact, or several. `near` are stored names. */
export class UnknownPerson {
  readonly asked: string;
  readonly near: string[];

  constructor(asked: string, near: string[]) {
    this.asked = asked;
    this.near = near;
  }
}

/**
 * The contact that `text` names for a record at `place`: `C-n`, or a name that
 * only one contact in sight has. `""` is none. A name never creates a contact.
 */
export function findPerson(agent: Agent, text: string, place: Place, what: string): number | null | UnknownPerson {
  const { store } = agent;
  const asked = text.trim();
  if (!asked) return null;
  const id = idOf("contact", asked);
  if (id !== null) {
    const { level } = contact(store, id);
    if (!isVisible(level, place)) {
      throw invalid(`${shortId("contact", id)} is not visible from ${what} (it belongs to ${levelName(level)})`);
    }
    return id;
  }
  checkLength("a person", asked, NAME_MAX);
  const key = personKey(asked);
  const all = contactsVisible(store, place);
  const [first, ...more] = all.filter(({ contact: { name } }) => personKey(name) === key).map((c) => c.contact);
  const shown = clipLine(asked, 40);
  if (!first) return new UnknownPerson(shown, nearContacts(all, key));
  if (more.length === 0) return first.id;
  const ids = [first, ...more].map((c) => `${shortId("contact", c.id)} (${levelWord(c.level)})`);
  throw invalid(`${ids.length} contacts "${defuse(shown)}" here: ${ids.join(", ")}; pass the id`);
}

/** The same, where a name that nobody has is a refusal. */
export function personArg(agent: Agent, text: string, place: Place, what: string): number | null {
  const found = findPerson(agent, text, place, what);
  if (!(found instanceof UnknownPerson)) return found;
  const advice = 'create(kind="contact") only if the user named someone new';
  const near = found.near.length > 0 ? `. Near:\n${new Fence().wrap(found.near.join(" · "))}` : "";
  throw invalid(`no contact "${defuse(found.asked)}" here; ${advice}${near}`);
}
