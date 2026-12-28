/**
 * What the tools share (ADR 0005): one open store and one session. Each tool is
 * a function of the `Agent` and its arguments that returns the text to read. A
 * refusal is an `ActaError` whose message says what to do instead; the MCP
 * server and the commands only pass both on.
 */
import { invalid, toWire } from "../error.ts";
import { isAgent, type Level, type Owner, ownerId, parseShortId, type RecordKind, shortId } from "../model.ts";
import { placeOfOwner } from "../store/owners.ts";
import type { Store } from "../store/store.ts";
import { parseOwner, type Session } from "./session.ts";

export { ifThere } from "../error.ts";

export interface Agent {
  store: Store;
  session: Session;
}

/** What the server tells the model about itself. Under 800 characters. */
export const INSTRUCTIONS =
  "Acta is this project's tracker and your working memory: topics (T-n) in epics (E-n), each with a current state, a timeline and a knowledge base (K-n: documents and memories). The session briefing names your focus topic. Call `brief` when unsure where things stand. After a meaningful step or a decision call `log`, and refresh the state in the same call. Save durable facts with `kb_write` instead of your own memory files; check `kb` before working on an unfamiliar area. Record what only someone else can answer with `create` (kind question), and the answers with `update`. Tools default to the focus topic; pass an id to address another. Subagents always pass ids. Do not copy code or long output into Acta.";

export const NOT_LINKED =
  "This folder is not linked to an Acta project, so Acta is off here. The user can link it in Acta, or with `acta link` in their own terminal.";

/** An error as the agent reads it. */
export function refusal(error: unknown): string {
  const { code, message } = toWire(error);
  return code === "not_found" ? `${message} (or in the trash)` : message;
}

/** The id of a kind, its letter included: `T-42`, never `42`. */
export const idOf = (kind: RecordKind, text: string) => (text.includes("-") ? parseShortId(kind, text) : null);

/** `T-42#14`. */
export function entryRef(text: string): { topicId: number; seq: number } | null {
  const [topic = "", seq = "", ...rest] = text.trim().split("#");
  const topicId = parseShortId("topic", topic);
  return topicId === null || rest.length > 0 || !/^\d{1,15}$/.test(seq.trim()) ? null : { topicId, seq: Number(seq) };
}

/** Trimmed, in lower case; undefined stays so. */
export const word = (text: string | undefined) => text?.trim().toLowerCase();

export function projectOf({ session }: Agent): number {
  if (session.projectId === null) throw invalid(NOT_LINKED);
  return session.projectId;
}

/**
 * Nothing outside the session's project, not even by its id: the plugin runs in
 * every repository, and a prompt there must not reach the user's projects.
 */
export function checkProject(agent: Agent, projectId: number, what: string): void {
  if (projectOf(agent) !== projectId) {
    throw invalid(`${what} is in another project; Acta tools stay in this session's project`);
  }
}

export function checkOwner(agent: Agent, owner: Owner): Owner {
  checkProject(agent, placeOfOwner(agent.store, owner).projectId, ownerId(owner));
  return owner;
}

/** For the commands where a person names any project: an agent that runs one stays in its session's. */
export const inReach = (agent: Agent, owner: Owner): Owner =>
  isAgent(agent.session.author) ? checkOwner(agent, owner) : owner;

const byId = (agent: Agent, level: Level, text: string, example: string) => {
  const id = parseShortId(level, text);
  if (id === null) throw invalid(`${level} must be ${level === "epic" ? "an" : "a"} ${level} id such as ${example}`);
  return checkOwner(agent, { level, id }).id;
};

export const epicArg = (agent: Agent, text: string) => byId(agent, "epic", text, "E-3");

/** The topic given, else the focus. */
export function topicArg(agent: Agent, text?: string): number {
  if (text !== undefined) return byId(agent, "topic", text, "T-42");
  const { focus } = agent.session;
  if (focus?.level === "topic") return focus.id;
  projectOf(agent);
  throw invalid('no focus topic: pass topic="T-n", or set one with brief(id, focus=true)');
}

/** The record given, else the focus, else the project. */
export function scopeArg(agent: Agent, text?: string): Owner {
  if (text === undefined) return agent.session.focus ?? { level: "project", id: projectOf(agent) };
  const owner = parseOwner(text);
  if (!owner) throw invalid("id must be T-n, E-n or P-n");
  return checkOwner(agent, owner);
}

export const isFocus = ({ session: { focus } }: Agent, { level, id }: Owner) =>
  focus?.level === level && focus.id === id;

export const entryId = ({ topicId, seq }: { topicId: number; seq: number | null }) =>
  `${shortId("topic", topicId)}#${seq ?? 0}`;
