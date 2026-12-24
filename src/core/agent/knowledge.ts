/** `kb` and `kb_read`: what is known, and one entry of it (ADR 0005, 0007, 0015). */
import { invalid } from "../error.ts";
import { type KbEntry, type KbKind, type KbSummary, type Level, ownerId, refId, shortId } from "../model.ts";
import { outline, type Section } from "../sections.ts";
import { counts, entry, history, otherBranches, scope, search } from "../store/kb.ts";
import { links } from "../store/kb-links.ts";
import { log } from "../store/kb-log.ts";
import { flags as storeFlags } from "../store/kb-pairs.ts";
import { SNIPPET_CLOSE, SNIPPET_OPEN } from "../store/search.ts";
import { entry as timelineEntry } from "../store/timeline.ts";
import { length } from "../text.ts";
import { MS_PER_DAY } from "../time.ts";
import { type Agent, checkProject, entryId, idOf, ifThere, projectOf, scopeArg, word } from "./agent.ts";
import type { Args } from "./args.ts";
import { rangeArg } from "./files.ts";
import { withoutMarks } from "./find.ts";
import { byRank, type Flag, gitFacts, marker } from "./git-flags.ts";
import { alsoOpen, kbPlace, touch } from "./place.ts";
import {
  BUDGET,
  checkLength,
  clip,
  clipLine,
  cutLines,
  FENCE_COST,
  Fence,
  fenced,
  fitting,
  LIMIT,
  LINE_CHARS,
  linesOf,
  plural,
  shortDate,
  tokenLabel,
  wrapLines,
} from "./render.ts";

const name = (id: number) => shortId("kb", id);

export function kbKind(text: string): KbKind {
  const kind = word(text);
  if (kind === "document" || kind === "doc") return "document";
  if (kind === "memory" || kind === "mem") return "memory";
  throw invalid("kind must be document or memory");
}

const kindWord = (kind: KbKind) => (kind === "document" ? "doc" : "mem");

/** An entry of the session's project. */
export function kbArg(agent: Agent, text: string): KbEntry {
  const id = idOf("kb", text);
  if (id === null) throw invalid("id must be a knowledge id such as K-2");
  const found = entry(agent.store, id);
  checkProject(agent, found.projectId, text);
  return found;
}

/** The reasons to doubt each entry, most telling first. */
export async function flagsOf({ store, session }: Agent, ids: readonly number[]): Promise<Map<number, Flag[]>> {
  const known = storeFlags(store, ids);
  const all = new Map<number, Flag[]>();
  for (const id of ids) {
    const facts = ifThere(() => gitFacts(store, id));
    all.set(id, [...(known[id] ?? []), ...(facts ? await session.git.flags(facts) : [])].sort(byRank));
  }
  return all;
}

// ---- kb ----

export async function kb(agent: Agent, args: Args["kb"]): Promise<string> {
  projectOf(agent);
  const owner = scopeArg(agent, args.id);
  const kind = args.kind === undefined ? undefined : kbKind(args.kind);
  const offset = Math.max(0, args.cursor ?? 0);
  const query = args.query?.trim();
  if (query) {
    checkLength("query", query, LIMIT.query);
    return searchKb(agent, { owner, kind, query, offset });
  }

  const { store } = agent;
  const { documents, memories, superseded, retired } = counts(store, owner);
  const place = await kbPlace(agent);
  const page = scope(store, owner, { kind, place }, { offset, limit: 10 });
  const flags = await flagsOf(
    agent,
    page.items.map((k) => k.id),
  );
  const lines = page.items.map((k) => kbLine(agent, k, flags.get(k.id)?.[0]));
  const shown = fitting(lines, BUDGET.kb - 190 - FENCE_COST);
  const end = offset + shown;
  let head = `Knowledge in scope of ${ownerId(owner)}: ${plural(documents, "document")}, ${plural(memories, "memory", "memories")}`;
  head += page.total === 0 ? ". Add with kb_write." : ` · ${offset + 1}-${end} of ${page.total}`;
  const parts = [
    end < page.total ? `more: cursor=${end}` : "",
    superseded > 0 ? `${superseded} superseded` : "",
    retired > 0 ? `${retired} retired` : "",
  ];
  const elsewhere = otherBranches(store, owner, place);
  if (elsewhere > 0) parts.push(`${elsewhere} on other branches`);
  if (page.items.slice(0, shown).some((k) => flags.get(k.id)?.length)) {
    parts.push("? = check before relying on it");
  }
  head = [head, ...parts.filter(Boolean)].join(" · ");
  return page.total === 0 ? head : fenced({ head, body: lines.slice(0, shown).join("\n") }, BUDGET.kb);
}

/**
 * `K-19  mem topic   Title · 08-14 from T-12 3d ?old 140d - summary`. A memory
 * shows when it was last verified, a document when it changed.
 */
function kbLine({ store }: Agent, k: KbSummary, flag: Flag | undefined): string {
  const isMemory = k.kind === "memory";
  const size = isMemory ? "" : ` · ${tokenLabel(k.size)}`;
  const made = ifThere(() => entry(store, k.id));
  const days = made && Math.floor(Math.max(0, Date.now() - made.createdAt) / MS_PER_DAY);
  const from = made?.createdTopicId ? ` from ${shortId("topic", made.createdTopicId)} ${days}d` : "";
  const date = shortDate(isMemory ? k.verifiedAt : k.updatedAt);
  const head = `${name(k.id).padEnd(5)} ${kindWord(k.kind)} ${k.owner.level.padEnd(7)} ${clipLine(k.title, 60)}`;
  return `${head}${size} · ${date}${from}${flag ? ` ${marker(flag)}` : ""} - ${clipLine(k.summary, 120)}`;
}

async function searchKb(
  agent: Agent,
  { owner, kind, query, offset }: { owner: { level: Level; id: number }; kind?: KbKind; query: string; offset: number },
): Promise<string> {
  const { store } = agent;
  const { items, total } = search(store, owner, query, { kind }, { offset, limit: 5 });
  if (items.length === 0) return `No knowledge in scope of ${ownerId(owner)} matches.`;
  const place = await kbPlace(agent);
  const flags = await flagsOf(
    agent,
    items.map((hit) => hit.id),
  );
  const lines = items.map(({ id, title, snippet }) => {
    const found = ifThere(() => entry(store, id));
    const section = found && sectionOfMatch(found.body, snippet);
    const branch = found?.contextBranch ?? null;
    const [flag] = flags.get(id) ?? [];
    // Found from everywhere, but true only there.
    const elsewhere = branch !== null && (place.branch !== branch || place.folderId !== found?.contextFolderId);
    const mark = elsewhere ? ` ?branch ${clipLine(branch, 40)}` : flag ? ` ${marker(flag)}` : "";
    const excerpt = clipLine(withoutMarks(snippet), 160);
    return `${name(id)}${section ? ` §${section}` : ""}${mark} ${clipLine(title, 60)}: ${excerpt}`;
  });
  const end = offset + items.length;
  const foot = end < total ? `${total - end} more: cursor=${end}` : undefined;
  return fenced({ body: lines.join("\n"), ...(foot && { foot }) }, BUDGET.kb);
}

/** The section that holds the first word found. */
function sectionOfMatch(body: string, snippet: string): string | null {
  const start = snippet.indexOf(SNIPPET_OPEN);
  const end = snippet.indexOf(SNIPPET_CLOSE, start);
  const term = start < 0 || end < 0 ? "" : snippet.slice(start + 1, end).toLowerCase();
  const at = term ? linesOf(body).findIndex((line) => line.toLowerCase().includes(term)) : -1;
  return at < 0 ? null : (outline(body).findLast((s) => s.start <= at && at < s.end)?.number ?? null);
}

// ---- kb_read ----

export async function readKb(agent: Agent, args: Args["kbRead"]): Promise<string> {
  projectOf(agent);
  const { store, session } = agent;
  const e = kbArg(agent, args.id);
  touch(session, e.id, e.rev);
  const flags = (await flagsOf(agent, [e.id])).get(e.id) ?? [];
  if (flags.length > 0) {
    log(store, { event: "flagged_read", entryId: e.id, session: session.sessionId }, session.author);
  }
  const head = kbHead(agent, e, flags);
  const title = `Title: ${clipLine(e.title, 100)}\n${provenance(agent, e, flags)}`;
  const budget = BUDGET.kbRead;
  const all = wrapLines(e.body);

  if (args.section !== undefined) {
    const number = args.section.trim();
    const s = sectionArg(e, number);
    const lines = linesOf(e.body);
    const wrapped = (from: number, to: number) =>
      lines.slice(from, to).reduce((sum, l) => sum + Math.max(1, Math.ceil(length(l) / LINE_CHARS)), 0);
    const first = wrapped(0, s.start) + 1;
    const part = all.slice(first - 1, first - 1 + wrapped(s.start, s.end));
    return cutLines({ head: `${head} · section ${number}`, title, part, first, total: all.length }, budget);
  }
  if (args.lines !== undefined) {
    const [from, to] = linesArg(name(e.id), args.lines, all.length);
    const part = all.slice(from - 1, to);
    const what = `lines ${from}-${to} of ${all.length}`;
    return cutLines({ head: `${head} · ${what}`, title, part, first: from, total: all.length }, budget);
  }

  const size = length(e.body) + all.length + length(head) + length(title) + FENCE_COST + 4;
  if (size < budget) return fenced({ head, body: [title, ...all].join("\n") }, budget);
  const over = `${head}, over the ${tokenLabel(budget)} budget`;
  if (outline(e.body).length === 0) {
    const how = `no headings (${all.length} lines). Read a part with lines="1-80".`;
    return fenced({ head: `${over}; ${how}`, body: title }, budget);
  }
  const body = `${title}\n${outlineText(e.body, budget - 400)}`;
  return fenced({ head: `${over}; outline below. Read one with section=<n>.`, body }, budget);
}

/** Ids, sizes, dates and flags: what may stand outside the fence. */
function kbHead(agent: Agent, e: KbEntry, flags: Flag[]): string {
  const id = name(e.id);
  const parts = [
    `${id} ${kindWord(e.kind)}`,
    `rev ${e.rev}`,
    tokenLabel(length(e.body)),
    `verified ${shortDate(e.verifiedAt)} by ${e.verifiedBy}`,
    ...(flags.length > 0 ? [flags.map(marker).join(" ")] : []),
  ];
  let head = parts.join(" · ");
  if (e.state !== "live") {
    const last = history(agent.store, e.id, { limit: 1 }).items[0];
    const when = last ? shortDate(last.createdAt) : "";
    const by = e.state === "superseded" ? e.supersededBy : null;
    head =
      by === null
        ? `${id} retired on ${when}: not to rely on. ${head}`
        : `${id} superseded by ${name(by)} on ${when}. ${head}`;
  }
  const also = alsoOpen(agent, e.id);
  return also ? `${head}\n${also}` : head;
}

/** Where an entry comes from (ADR 0015, 5): stored text, inside the fence. */
function provenance({ store }: Agent, e: KbEntry, flags: Flag[]): string {
  const from = e.createdTopicId === null ? [] : [shortId("topic", e.createdTopicId)];
  const files: string[] = [];
  const commits: string[] = [];
  for (const { kind, text, record } of links(store, e.id)) {
    if (kind === "file" && text) files.push(clip(text, 120));
    else if (kind === "commit" && text) commits.push(`commit ${text.slice(0, 12)}`);
    else if (record?.kind === "entry") {
      const source = ifThere(() => timelineEntry(store, record.id));
      if (source) from.push(entryId(source));
    } else if (record) from.push(refId(record));
  }
  const details = flags.flatMap((f) => ("detail" in f ? [`${marker(f)} ${clip(f.detail, 120)}`] : []));
  const sources = from.filter((id, i) => id !== from[i - 1]);
  return [
    ...(sources.length > 0 ? [`from ${sources.join(", ")}`] : []),
    ...commits,
    e.createdBy,
    shortDate(e.createdAt),
    ...(e.contextBranch === null ? [] : [`branch ${clipLine(e.contextBranch, 60)}`]),
    ...(files.length > 0 ? [`files: ${files.join(", ")}`] : []),
    ...(details.length > 0 ? [details.join(", ")] : []),
  ].join(" · ");
}

// ---- parts of an entry ----

/** `1 Overview 210 · 2 Crates 640 · 2.1 acta-core 300`, sizes in tokens. */
export function outlineText(body: string, max: number): string {
  const items = outline(body).map((s) => `${s.number} ${clipLine(s.title, 50)} ${Math.ceil(s.bytes / 4)}`);
  if (items.length === 0) return `(no headings; ${linesOf(body).length} lines: read with lines="a-b")`;
  let out = "";
  for (const [i, item] of items.entries()) {
    const next = out ? `${out} · ${item}` : item;
    if (length(next) + 12 > max) return `${out} · +${items.length - i} more`;
    out = next;
  }
  return out;
}

export function sectionArg(e: KbEntry, number: string): Section {
  const found = outline(e.body).find((s) => s.number === number);
  if (found) return found;
  const sections = new Fence().wrap(outlineText(e.body, 1_200));
  throw invalid(`${name(e.id)} rev ${e.rev} has no section ${number}; outline:\n${sections}`);
}

/** Lines of a text of `total`, both ends included. */
export function linesArg(id: string, text: string, total: number): [from: number, to: number] {
  const [from, to] = text.includes("-") ? rangeArg(text, "lines", "40-80") : rangeArg("", "lines", "40-80");
  if (from > total) throw invalid(`${id} has ${total} lines`);
  return [from, Math.min(to, total)];
}
