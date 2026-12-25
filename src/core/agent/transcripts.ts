/**
 * `transcript` (ADR 0016): lists the meetings of a page, reads one by numbered
 * lines, and marks one processed with what came out of it. Only the user adds,
 * edits or deletes one.
 */
import { invalid } from "../error.ts";
import { type Owner, ownerId, type RecordRef, refId, shortId, type Transcript } from "../model.ts";
import { entry, entryBySeq } from "../store/timeline.ts";
import { markProcessed, transcript, transcriptsPage, transcriptText } from "../store/transcripts.ts";
import { length } from "../text.ts";
import {
  type Agent,
  checkOwner,
  checkProject,
  entryId,
  entryRef,
  idOf,
  ifThere,
  projectOf,
  scopeArg,
} from "./agent.ts";
import type { Args } from "./args.ts";
import { rangeArg } from "./files.ts";
import { BUDGET, clip, clipLine, finish, linesOf, oneLine, plural, shortDate, Text, tokenLabel } from "./render.ts";
import { parseOwner } from "./session.ts";

const LISTED = 12;
/** Kept under a page for its last line. */
const FOOT = 120;
const LINE_MAX = 1_500;

const name = (id: number) => shortId("transcript", id);
const day = (t: Transcript) => t.metOn ?? "undated";
const state = (t: Transcript) => (t.processedAt === null ? "not processed" : `processed ${shortDate(t.processedAt)}`);

/** `Alexandre Martin (C-4), Marie (C-5), +2`. */
function people({ participants }: Transcript, max: number): string {
  const names = participants.slice(0, max).map((c) => `${clipLine(c.name, 40)} (${shortId("contact", c.id)})`);
  if (participants.length > max) names.push(`+${participants.length - max}`);
  return names.join(", ");
}

const itemsOf = (text: string) =>
  text
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

export function transcripts(agent: Agent, args: Args["transcript"]): string {
  projectOf(agent);
  const text = args.id?.trim() || undefined;
  const id = text === undefined ? null : idOf("transcript", text);
  if (id === null) {
    if (args.processed !== undefined) throw invalid('processed needs id="R-n"');
    if (args.lines !== undefined) throw invalid('lines needs id="R-n"');
    if (text === undefined) return list(agent, scopeArg(agent));
    const owner = parseOwner(text);
    if (!owner) throw invalid("id must be R-n, or T-n, E-n or P-n to list");
    return list(agent, checkOwner(agent, owner));
  }
  if (args.processed !== undefined && args.lines !== undefined) {
    throw invalid("pass lines or processed, not both");
  }
  const found = transcript(agent.store, id);
  checkProject(agent, found.projectId, name(id));
  return args.processed === undefined ? read(agent, found, args.lines) : mark(agent, found, args.processed);
}

function list({ store }: Agent, owner: Owner): string {
  const { items, total, open } = transcriptsPage(store, owner, LISTED);
  const where = ownerId(owner);
  if (items.length === 0) {
    return `No transcripts in ${where}. The user adds them in Acta (Add a transcript).`;
  }
  const foot =
    total > items.length
      ? `${items.length} of ${total} shown. Read one with transcript(id="R-n").`
      : 'Read one with transcript(id="R-n"); lines pages it.';
  const out = new Text(BUDGET.find - (length(foot) + 1));
  out.line(`${plural(total, "transcript")} in ${where} · ${open} not processed`);
  out.openFence();
  for (const t of items) {
    const on = ownerId(t.owner);
    const line = [
      `${name(t.id)} · ${day(t)} · ${state(t)} · ${t.lines} lines ${tokenLabel(t.chars)}`,
      ...(on === where ? [] : [`on ${on}`]),
      clipLine(t.title, 60),
      ...(t.participants.length > 0 ? [`with ${people(t, 4)}`] : []),
    ].join(" · ");
    if (!out.line(line)) {
      out.clipped(line);
      break;
    }
  }
  return `${out.finish()}\n${foot}`;
}

function read(agent: Agent, t: Transcript, lines: string | undefined): string {
  const id = name(t.id);
  const all = linesOf(transcriptText(agent.store, t.id));
  const total = all.length;
  const [from, end] = lines === undefined ? [1, total] : rangeArg(lines, "lines", "1-120");
  if (from > total) throw invalid(`${id} has ${total} lines`);
  const to = Math.min(end, total);
  const out = new Text(BUDGET.kbRead - FOOT);
  out.line(`${id} · on ${ownerId(t.owner)} · ${day(t)} · ${state(t)} · ${total} lines ${tokenLabel(t.chars)}`);
  out.openFence();
  if (from === 1) {
    out.clipped(`Title: ${oneLine(t.title)}`);
    if (t.participants.length > 0) out.clipped(`With: ${people(t, 12)}`);
    if (t.source) out.clipped(`From the file: ${oneLine(t.source)}`);
  }
  let last = from - 1;
  for (const line of all.slice(from - 1, to)) {
    const n = last + 1;
    const over = length(line) - LINE_MAX;
    const shown = over > 0 ? `${n} ${clip(line, LINE_MAX)} [+${over} chars]` : `${n} ${line}`;
    const fits = out.line(shown);
    if (!fits && n > from) break;
    // The first one is always given, so that paging moves on.
    if (!fits) out.clipped(shown);
    last = n;
    if (!fits) break;
  }
  const foot =
    last < to
      ? `[lines ${from}-${last} of ${total}: more with lines="${last + 1}-${to}"]`
      : t.processedAt === null
        ? `End. When filed: transcript(id="${id}", processed="T-12#14, Q-3, ...").`
        : processedInto(agent, t);
  return finish(`${out.finish()}\n${foot}`, BUDGET.kbRead);
}

function processedInto({ store }: Agent, { outputs }: Transcript): string {
  const ids = outputs.flatMap(({ record }) => {
    if (!record) return [];
    const found = record.kind === "entry" ? ifThere(() => entry(store, record.id)) : null;
    return [found && found.seq !== null ? entryId(found) : refId(record)];
  });
  if (ids.length === 0) return "Processed; nothing was filed from it.";
  return clip(`Processed into ${ids.join(", ")}.`, FOOT - 2);
}

function mark(agent: Agent, t: Transcript, processed: string): string {
  const { store, session } = agent;
  const items = itemsOf(processed);
  const outputs = items.map((item) => outputArg(agent, item));
  markProcessed(store, { id: t.id, outputs }, session.author);
  const id = name(t.id);
  if (items.length === 0) return `${id} marked processed, with nothing filed.`;
  return finish(`${id} marked processed: ${clip(items.join(", "), BUDGET.ack - 40)}.`, BUDGET.ack);
}

const OUTPUTS = ["topic", "epic", "question", "contact", "kb"] as const;

function outputArg({ store }: Agent, text: string): RecordRef {
  const ref = entryRef(text);
  if (ref) {
    const found = ifThere(() => entryBySeq(store, ref.topicId, ref.seq));
    if (!found) throw invalid(`no entry ${shortId("topic", ref.topicId)}#${ref.seq}`);
    return { kind: "entry", id: found.id };
  }
  for (const kind of OUTPUTS) {
    const id = idOf(kind, text);
    if (id !== null) return { kind, id };
  }
  throw invalid(`${clip(text, 20)} is not an output: use T-12#14, T-n, E-n, Q-n, C-n or K-n`);
}
