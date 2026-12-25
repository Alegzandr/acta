/** `entries` and `log`: a topic's history, and what is added to it. */
import { invalid } from "../error.ts";
import { type Entry, isOpen, PRIORITIES, type Priority, STATUSES, type Status, shortId } from "../model.ts";
import { rollup } from "../store/kb.ts";
import { topic } from "../store/records.ts";
import { entries, entryBySeq, log } from "../store/timeline.ts";
import { length } from "../text.ts";
import { type Agent, checkOwner, entryId, entryRef, projectOf, topicArg, word } from "./agent.ts";
import type { Args } from "./args.ts";
import { filesByOwner, filesOf, filesSegment } from "./files.ts";
import {
  BUDGET,
  checkLength,
  clip,
  clipWithPointer,
  FENCE_COST,
  fenced,
  finish,
  fitting,
  LIMIT,
  plural,
  shortDate,
} from "./render.ts";

const KINDS = ["progress", "decision", "discussion"] as const;

export function entryKind(text: string): (typeof KINDS)[number] {
  const kind = KINDS.find((k) => k === word(text));
  if (!kind) throw invalid("type must be progress, decision or discussion");
  return kind;
}

/** `#14 11-19 decision claude  WAL on...`, with where to read the rest. */
export function entryLine(e: Entry, max: number): string {
  const head = `#${e.seq ?? 0} ${shortDate(e.createdAt)} ${e.kind} ${e.author}  `;
  return head + clipWithPointer(e.text, Math.max(0, max - head.length), entryId(e));
}

export function readEntries(agent: Agent, args: Args["entries"]): string {
  projectOf(agent);
  return args.id === undefined ? timeline(agent, args) : oneEntry(agent, findEntry(agent, args.id));
}

export function findEntry(agent: Agent, id: string): Entry {
  const ref = entryRef(id);
  if (!ref) throw invalid("id must be an entry id such as T-42#14");
  checkOwner(agent, { level: "topic", id: ref.topicId });
  return entryBySeq(agent.store, ref.topicId, ref.seq);
}

function oneEntry({ store }: Agent, e: Entry): string {
  const head = `${entryId(e)} ${shortDate(e.createdAt)} ${e.kind} ${e.author}`;
  const files = filesSegment(filesOf(store, "entry", e.id), 5).replace(" · ", "");
  const room = BUDGET.entryFull - head.length - 1 - FENCE_COST - 60 - length(files);
  const over = length(e.text) - room;
  const body = [over > 0 ? clip(e.text, room) : e.text, ...(files ? [files] : [])].join("\n");
  return fenced({ head, body, foot: over > 0 ? `[cut: ${over} more chars not shown]` : undefined }, BUDGET.entryFull);
}

/** A page of the timeline, as both forms of the answer read it. */
export function entriesPage(agent: Agent, args: Args["entries"]) {
  const topicId = topicArg(agent, args.topic);
  const limit = Math.min(20, Math.max(1, args.limit ?? 5));
  const filter = {
    ...(args.type !== undefined && { kinds: [entryKind(args.type)] }),
    ...(args.before !== undefined && { beforeSeq: args.before }),
  };
  return { topicId, limit, page: entries(agent.store, topicId, filter, { limit }) };
}

function timeline(agent: Agent, args: Args["entries"]): string {
  const { store } = agent;
  const { topicId, limit, page } = entriesPage(agent, args);
  const name = shortId("topic", topicId);
  if (page.items.length === 0) return `${name}: no entries${args.before === undefined ? "" : " before that one"}`;
  const budget = limit <= 5 ? BUDGET.entries : BUDGET.entryFull;
  const files = filesByOwner(
    store,
    "entry",
    page.items.map((e) => e.id),
  );
  const lines = page.items.map((e) => entryLine(e, 240) + filesSegment(files(e.id), 2));
  const shown = fitting(lines, budget - 120 - FENCE_COST);
  const [newest, oldest] = [page.items[0]?.seq ?? 0, page.items[shown - 1]?.seq ?? 0];
  const all = entries(store, topicId, {}, { limit: 1 }).total;
  const older = page.total > shown ? ` · older: before=${oldest}` : "";
  const head = `${name} entries #${newest}-#${oldest} of ${all}${older}`;
  return fenced({ head, body: lines.slice(0, shown).join("\n") }, budget);
}

export function logEntry(agent: Agent, args: Args["log"]): { id: string; ack: string } {
  const { store, session } = agent;
  projectOf(agent);
  const kind = entryKind(args.type);
  checkLength("text", args.text, LIMIT.logText);
  if (args.state !== undefined) checkLength("state", args.state, LIMIT.state);
  const status = statusArg(args.status);
  const topicId = topicArg(agent, args.topic);
  const before = topic(store, topicId).status;
  const { text, state } = args;
  const id = entryId(log(store, { topicId, kind, text, state, status }, session.author));
  const parts = [`ok ${id} ${kind}`];
  if (state !== undefined) parts.push("state updated");
  if (status) parts.push(`status ${status}`);
  return {
    id,
    ack: finish(parts.join(" · ") + promoteHint(agent, topicId, before, status), BUDGET.ack + PROMOTE_HINT),
  };
}

export function statusArg(text: string | undefined): Status | undefined {
  if (text === undefined) return undefined;
  const status = STATUSES.find((s) => s === word(text));
  if (!status) {
    throw invalid(`unknown status "${clip(text, 20)}": use draft, planned, active, blocked, done or dropped`);
  }
  return status;
}

/** Null for `none`. */
export function priorityArg(text: string | undefined): Priority | null | undefined {
  if (text === undefined) return undefined;
  const given = word(text);
  if (given === "none") return null;
  const priority = PRIORITIES.find((p) => p === given);
  if (!priority) throw invalid(`unknown priority "${clip(text, 20)}": use critical, high, medium, low or none`);
  return priority;
}

/** ` · high priority`, or nothing. */
export const prioritySegment = (priority: Priority | null) => (priority === null ? "" : ` · ${priority} priority`);

/** Room for the hint, over that of the acknowledgement. */
export const PROMOTE_HINT = 110;

/** Closing a topic that has memories (ADR 0015, 1): some may hold for longer than it. */
export function promoteHint({ store }: Agent, topicId: number, before: Status, after: Status | undefined): string {
  if (!after || isOpen(after) || !isOpen(before)) return "";
  const n = rollup(store, { level: "topic", id: topicId }, { kind: "memory" }, { limit: 1 }).total;
  if (n === 0) return "";
  const what = plural(n, "memory", "memories");
  return `\n${shortId("topic", topicId)} owns ${what}: promote lasting ones with kb_write(id, rev, level="epic"|"project")`;
}
