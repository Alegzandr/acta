/** `kb_write`: a new entry, an edit of one, or a word on its truth (ADR 0005, 0015). */
import fs from "node:fs";
import path from "node:path";
import { ActaError, invalid } from "../error.ts";
import { onDefaultBranch } from "../git/info.ts";
import { output } from "../git/run.ts";
import { type KbEntry, type Level, type Owner, ownerId, type RecordKind, type RecordRef, shortId } from "../model.ts";
import { appendSection, replaceSection, sectionText } from "../sections.ts";
import { create, entry, type KbContext, type KbEdit, move, revision, update } from "../store/kb.ts";
import type { KbSource } from "../store/kb-links.ts";
import { log } from "../store/kb-log.ts";
import { MAX_SUPERSEDES, RETIRE_REASON_MAX, retire, supersede, verify } from "../store/kb-states.ts";
import { sameOwner } from "../store/owners.ts";
import { place } from "../store/people.ts";
import { topic } from "../store/records.ts";
import { entryBySeq } from "../store/timeline.ts";
import { type Agent, checkOwner, checkProject, entryRef, idOf, ifThere, projectOf, scopeArg, word } from "./agent.ts";
import type { Args } from "./args.ts";
import { GIT_LIMIT, gitFacts } from "./git-flags.ts";
import { kbArg, kbKind, sectionArg } from "./knowledge.ts";
import { type Checked, checkMemory, keepApart, matchingSection, staleReply } from "./memory-check.ts";
import { touch, workPlace, writeContext } from "./place.ts";
import { BUDGET, checkLength, clip, clipLine, defuse, finish, LIMIT, tokenLabel } from "./render.ts";

type Write = Args["kbWrite"];

const MAX_REFS = 3;
const name = (id: number) => shortId("kb", id);
const UNCHECKED: Checked = { keepApart: [], related: null };

export async function writeKb(agent: Agent, args: Write): Promise<string> {
  projectOf(agent);
  if (args.summary !== undefined) checkLength("summary", args.summary, LIMIT.summary);
  if (args.title !== undefined) checkLength("title", args.title, LIMIT.title);
  if (args.id === undefined) return createEntry(agent, args);
  const current = kbArg(agent, args.id);
  const op = word(args.op);
  if (op === "verify" || op === "retire") return changeState(agent, current, op, args);
  return editEntry(agent, current, op, args);
}

const isBranch = (args: Write) => word(args.level) === "branch";

/** `owner`, else `level` seen from the focus. */
function ownerArg(agent: Agent, args: Write): Owner {
  if (args.owner !== undefined) return scopeArg(agent, args.owner);
  const level = (args.level === undefined ? "topic" : word(args.level)) as Level;
  if (!["topic", "epic", "project"].includes(level)) throw invalid("level must be topic, epic or project");
  const id = projectOf(agent);
  const { focus } = agent.session;
  if (level === "project") return { level, id };
  if (focus?.level === level) return focus;
  if (level === "topic") {
    throw invalid('no focus topic: pass owner="T-n", or level="epic" or "project"');
  }
  if (focus?.level !== "topic") throw invalid('no focus epic: pass owner="E-n"');
  const { epicId } = topic(agent.store, focus.id);
  if (epicId === null) throw invalid(`${ownerId(focus)} has no epic: pass owner="E-n" or level="project"`);
  return { level, id: epicId };
}

/** A memory that is true on one branch only: on the focus topic, in the folder and branch of the session. */
async function branchContext(agent: Agent, args: Write): Promise<{ owner: Owner; context: KbContext }> {
  if (args.owner !== undefined) throw invalid("level=branch files on the focus topic: drop owner");
  const { focus } = agent.session;
  if (focus?.level !== "topic") throw invalid("level=branch needs a focus topic");
  const place = await workPlace(agent);
  if (!place?.git?.branch || onDefaultBranch(place.git)) {
    throw invalid("level=branch needs a feature branch; use topic");
  }
  return { owner: focus, context: { contextFolderId: place.folderId, contextBranch: place.git.branch } };
}

async function createEntry(agent: Agent, args: Write): Promise<string> {
  if (args.op !== undefined) throw invalid("op is for an edit: pass id");
  if (args.kind === undefined) throw invalid("a new entry needs kind (document or memory)");
  const kind = kbKind(args.kind);
  const { title, summary, text: body = "" } = args;
  if (!title?.trim()) throw invalid("a new entry needs a title");
  if (!summary?.trim()) throw invalid("a new entry needs a summary: one sentence saying what it answers");
  if (kind === "memory") checkLength("memory body", body, LIMIT.memoryBody);
  else checkLength("text", body, LIMIT.documentWrite);
  const from = await writeContext(agent);
  const at = isBranch(args) ? await branchContext(agent, args) : { owner: ownerArg(agent, args), context: {} };
  const { owner } = at;
  const context: KbContext = { ...from, ...at.context };
  if (args.refs !== undefined) context.sources = await refsArg(agent, args.refs);
  const olds = args.supersedes === undefined ? [] : supersedesArg(agent, args.supersedes);
  const checked =
    kind === "memory" ? checkMemory(agent, owner, { title, summary, body }, { replaced: olds }) : UNCHECKED;

  const { store, session } = agent;
  const input = { owner, kind, title, summary, body };
  const id = store.write(() => {
    const made =
      olds.length === 0
        ? create(store, input, session.author, context)
        : supersede(store, { create: input }, olds, session.author, context).id;
    afterWrite(agent, made, olds, checked);
    return made;
  });
  touch(session, id, 1);
  const where = isBranch(args) ? "branch on" : owner.level;
  const parts = [`ok ${name(id)} ${kind}`, `${where} ${ownerId(owner)}`, "rev 1", ...writtenWith(olds, checked)];
  if (checked.keepApart.length > 0) parts.push("kept both");
  return finish(parts.join(" · "), BUDGET.ack);
}

const writtenWith = (olds: number[], { related }: Checked) => [
  ...(olds.length > 0 ? [`supersedes ${olds.map(name).join(", ")}`] : []),
  ...(related === null ? [] : [`related: ${name(related)}`]),
];

/** What the quality log learns from a write. */
function afterWrite(agent: Agent, id: number, olds: number[], checked: Checked): void {
  const { store, session } = agent;
  const about = { entryId: id, session: session.sessionId };
  for (const otherId of olds) log(store, { event: "superseded", ...about, otherId }, session.author);
  keepApart(agent, id, checked.keepApart);
  if (session.warned.delete(id)) log(store, { event: "fixed", ...about }, session.author);
}

/** Runs a write; one refused because the entry changed since is answered with what changed. */
function orStale<T>(agent: Agent, id: number, rev: number, write: () => T, merge?: (now: KbEntry) => T | null): T {
  const { store, session } = agent;
  try {
    return write();
  } catch (error) {
    if (!(error instanceof ActaError && error.code === "stale_revision")) throw error;
    const now = entry(store, id);
    const merged = merge?.(now) ?? null;
    const event = merged === null ? "stale_refused" : "auto_merged";
    log(store, { event, entryId: id, session: session.sessionId }, session.author);
    if (merged !== null) return merged;
    const reply = staleReply(agent, now, rev);
    touch(session, id, now.rev);
    throw invalid(reply);
  }
}

// ---- verify, retire ----

async function changeState(agent: Agent, e: KbEntry, op: "verify" | "retire", args: Write): Promise<string> {
  const { store, session } = agent;
  const { rev: expectedRev, text = "" } = args;
  if (expectedRev === undefined) {
    throw invalid(`pass rev: the revision you read. You cannot ${op} a text you did not read.`);
  }
  if ([args.title, args.summary, args.supersedes, args.refs].some((given) => given !== undefined)) {
    throw invalid(`op=${op} takes id, rev and (retire) the reason as text`);
  }
  if (op === "verify" && text) throw invalid("op=verify takes no text");
  if (op === "retire") checkLength("reason", text, RETIRE_REASON_MAX);
  const from = await writeContext(agent);
  const facts = op === "verify" ? gitFacts(store, e.id) : null;
  const blobs = facts ? await session.git.currentBlobs(facts) : [];
  const { rev } = orStale(agent, e.id, expectedRev, () =>
    op === "verify"
      ? verify(store, e.id, session.author, { expectedRev, blobs, from })
      : retire(store, e.id, session.author, { expectedRev, reason: text, from }),
  );
  touch(session, e.id, rev);
  return finish(`ok ${name(e.id)} ${op === "verify" ? "verified" : "retired"} (rev ${rev})`, BUDGET.ack);
}

// ---- edit ----

const NEEDS_OP = "text needs an op: replace_body, replace_section or append_section";
const OPS = "op must be replace_body, replace_section, append_section, verify or retire";

function editArg(op: string | undefined, args: Write): KbEdit | undefined {
  const { text = "", section, heading } = args;
  switch (op) {
    case undefined:
      if (text) throw invalid(NEEDS_OP);
      return undefined;
    case "replace_body":
      return { type: "body", text };
    case "replace_section":
      if (section === undefined) throw invalid("replace_section needs section=<n>");
      return { type: op, section: section.trim(), text, ...(heading !== undefined && { heading }) };
    case "append_section":
      if (heading === undefined) throw invalid("append_section needs a heading");
      return { type: op, heading, text };
    default:
      throw invalid(OPS);
  }
}

/** The body after the edit. */
function edited(e: KbEntry, edit: KbEdit | undefined): string {
  switch (edit?.type) {
    case undefined:
      return e.body;
    case "body":
    case "task":
      return edit.text;
    case "append_section":
      return appendSection(e.body, edit.heading, edit.text);
    case "replace_section":
      sectionArg(e, edit.section);
      return replaceSection(e.body, edit.section, edit.text, edit.heading)?.body ?? e.body;
  }
}

/** What the acknowledgement says was done. */
function doneWord(e: KbEntry, edit: KbEdit | undefined, body: string): string {
  const size = (text: string, number: string) => tokenLabel(Buffer.byteLength(sectionText(text, number) ?? ""));
  switch (edit?.type) {
    case undefined:
      return "title and summary";
    case "body":
    case "task":
      return "body replaced";
    case "replace_section":
      return `section ${edit.section} replaced (${size(e.body, edit.section)} -> ${size(body, edit.section)})`;
    case "append_section":
      return `section "${defuse(clipLine(edit.heading, 40))}" appended`;
  }
}

async function editEntry(agent: Agent, e: KbEntry, op: string | undefined, args: Write): Promise<string> {
  const { store, session } = agent;
  const { author } = session;
  const { id } = e;
  if (isBranch(args)) throw invalid("level=branch is for a new memory");
  if (args.kind !== undefined && kbKind(args.kind) !== e.kind) {
    throw invalid(`${name(id)} is a ${e.kind}, which an edit cannot change: drop kind, or write a new entry`);
  }
  const { rev: expectedRev, title, summary } = args;
  const edit = editArg(op, args);
  if (edit && expectedRev === undefined) {
    throw invalid(`pass rev: the revision you read (current is ${e.rev}). Read it first if you have not.`);
  }
  const body = edited(e, edit);
  if (e.kind === "memory") checkLength("memory body", body, LIMIT.memoryBody);
  else checkLength("text", args.text ?? "", LIMIT.documentWrite);
  // Before anything is written: a bad one refuses the whole call.
  const target = args.level === undefined && args.owner === undefined ? e.owner : ownerArg(agent, args);
  const context = await writeContext(agent);
  if (args.refs !== undefined) {
    context.sources = await refsArg(agent, args.refs);
    context.replaceSources = true;
  }
  const olds = args.supersedes === undefined ? [] : supersedesArg(agent, args.supersedes);
  if (olds.includes(id)) throw invalid(`${name(id)} cannot supersede itself`);

  const next = { title: title ?? e.title, summary: summary ?? e.summary, body };
  const moves = !sameOwner(target, e.owner);
  const changes = moves || next.title !== e.title || next.summary !== e.summary || body !== e.body;
  // An edit of an older text is answered below.
  const isStale = expectedRev !== undefined && expectedRev !== e.rev;
  const checked =
    e.kind === "memory" && changes && !isStale
      ? checkMemory(agent, target, next, { self: id, replaced: olds })
      : UNCHECKED;

  const patch = {
    expectedRev: expectedRev ?? null,
    ...(title !== undefined && { title }),
    ...(summary !== undefined && { summary }),
    ...(edit && { edit }),
  };
  const write = () =>
    olds.length === 0
      ? update(store, id, patch, author, context)
      : supersede(store, { id, patch }, olds, author, context).rev;
  /** The text, the level and the log, all or none. */
  const whole = (text: () => number) =>
    store.write(() => {
      const written = text();
      const last = moves ? move(store, id, target, author) : written;
      afterWrite(agent, id, olds, checked);
      return last;
    });
  const onlyText = olds.length === 0 && title === undefined && summary === undefined;
  let mergedOver: number | null = null;
  const merge = (now: KbEntry) => {
    const again = onlyText && edit ? mergedEdit(agent, edit, expectedRev ?? 0, now) : null;
    if (!again) return null;
    mergedOver = now.rev;
    return whole(() => update(store, id, { expectedRev: now.rev, edit: again }, author, context));
  };
  const rev = orStale(agent, id, expectedRev ?? 0, () => whole(write), merge);
  touch(session, id, rev);
  const what =
    mergedOver === null
      ? doneWord(e, edit, body)
      : `section ${edit?.type === "append_section" ? "appended" : "replaced"} · merged over rev ${mergedOver}`;
  const parts = [
    `ok ${name(id)} rev ${rev}`,
    what,
    ...(moves ? [`moved to ${ownerId(target)}`] : []),
    ...writtenWith(olds, checked),
  ];
  return finish(parts.join(" · "), BUDGET.ack);
}

/**
 * The edit as it applies to the entry as it is now (ADR 0015, 6): a section
 * added, or one replaced that nobody else touched. Null when both changed the
 * same text.
 */
function mergedEdit({ store }: Agent, edit: KbEdit, readRev: number, now: KbEntry): KbEdit | null {
  if (edit.type === "append_section") {
    const fits =
      now.kind === "document" || [...appendSection(now.body, edit.heading, edit.text)].length <= LIMIT.memoryBody;
    return fits ? edit : null;
  }
  if (edit.type !== "replace_section" || now.kind !== "document") return null;
  const old = ifThere(() => revision(store, now.id, readRev));
  const section = old && matchingSection(old.body, edit.section, now.body);
  return section ? { ...edit, section } : null;
}

// ---- arguments ----

const items = (text: string) =>
  text
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

function supersedesArg(agent: Agent, text: string): number[] {
  const ids = items(text).map((item) => {
    if (idOf("kb", item) === null) throw invalid('supersedes takes K ids: "K-9" or "K-9, K-12"');
    return kbArg(agent, item).id;
  });
  const found = [...new Set(ids)];
  if (found.length === 0 || found.length > MAX_SUPERSEDES) {
    throw invalid(`supersedes names 1 to ${MAX_SUPERSEDES} K ids`);
  }
  return found;
}

const SOURCE_KINDS = ["topic", "question", "note", "transcript", "kb"] as const satisfies RecordKind[];

/** Up to three: the id of a record, `commit:<sha>`, or a file of the repository. */
async function refsArg(agent: Agent, text: string): Promise<KbSource[]> {
  const found = items(text);
  if (found.length > MAX_REFS) throw invalid(`refs takes at most ${MAX_REFS} items`);
  const sources: KbSource[] = [];
  for (const item of found) {
    const record = recordRef(agent, item);
    if (record) sources.push({ type: "record", record });
    else if (item.startsWith("commit:")) sources.push(await commitRef(agent, item.slice("commit:".length)));
    else sources.push(await fileRef(agent, item));
  }
  return sources;
}

/** A record of the session's project. */
function recordRef(agent: Agent, text: string): RecordRef | null {
  const { store } = agent;
  const ref = entryRef(text);
  if (ref) {
    checkOwner(agent, { level: "topic", id: ref.topicId });
    const found = ifThere(() => entryBySeq(store, ref.topicId, ref.seq));
    if (!found) throw invalid(`no entry ${shortId("topic", ref.topicId)}#${ref.seq}`);
    return { kind: "entry", id: found.id };
  }
  for (const kind of SOURCE_KINDS) {
    const id = idOf(kind, text);
    if (id === null) continue;
    const { projectId } = kind === "kb" ? entry(store, id) : place(store, { kind, id });
    checkProject(agent, projectId, shortId(kind, id));
    return { kind, id };
  }
  return null;
}

async function commitRef(agent: Agent, text: string): Promise<KbSource> {
  const commit = text.trim().toLowerCase();
  if (!/^[0-9a-f]{7,40}$/.test(commit)) throw invalid("commit:<sha> takes 7 to 40 hex digits");
  const place = await workPlace(agent);
  if (!place?.git) throw invalid("commit: needs a session in an attached git folder");
  const found = await output(place.root, ["cat-file", "-e", `${commit}^{commit}`], GIT_LIMIT).catch(() => null);
  if (found?.code !== 0) throw invalid(`no commit ${commit} in this repository`);
  return { type: "commit", commit };
}

/** Relative to the repository, with forward slashes; null outside it. */
export function cleanPath(text: string): string | null {
  const file = text
    .trim()
    .replaceAll("\\", "/")
    .replace(/^(?:\.\/)+/, "");
  const outside = !file || file.startsWith("/") || file.includes(":") || file.split("/").includes("..");
  return outside ? null : file;
}

async function fileRef(agent: Agent, text: string): Promise<KbSource> {
  const file = cleanPath(text);
  if (file === null) throw invalid("a file ref is a path relative to the repository root");
  const place = await workPlace(agent);
  if (!place) throw invalid("a file ref needs a session in an attached folder");
  if (!fs.existsSync(path.join(place.root, file))) throw invalid(`no file ${defuse(clip(file, 80))} here`);
  const blobs = place.git && (await agent.session.git.blobs(place.root, [file]));
  return { type: "file", folderId: place.folderId, path: file, blob: blobs?.get(file) ?? null };
}
