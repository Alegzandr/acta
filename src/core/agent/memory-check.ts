/**
 * What a write of knowledge is told instead of "ok" (ADR 0015): a memory that
 * repeats or contradicts another, an entry that changed since it was read.
 */
import { invalid } from "../error.ts";
import { type MemoryText, normalize } from "../kb-quality.ts";
import { type KbChange, type KbEntry, type KbPairKind, type Owner, ownerId, shortId } from "../model.ts";
import { outline, sectionText } from "../sections.ts";
import { revision } from "../store/kb.ts";
import { log } from "../store/kb-log.ts";
import { check, type KbFinding, pairKindOf, setPairState } from "../store/kb-pairs.ts";
import { length } from "../text.ts";
import { type Agent, ifThere } from "./agent.ts";
import { outlineText } from "./knowledge.ts";
import { ago, alsoOpen, askPresence } from "./place.ts";
import { clip, clipLine, FENCE_COST, Fence, finish, linesOf, oneLine, shortDate } from "./render.ts";

const REFUSAL = 600;
const STALE = 1_600;
/** The last refusal: the same call made again keeps both. One slot is enough. */
const REFUSED_KEY = "kb.refused";

const name = (id: number) => shortId("kb", id);

export interface Checked {
  /** The user or the agent said that both hold. */
  keepApart: { id: number; kind: KbPairKind }[];
  related: number | null;
}

/**
 * Refuses a memory that repeats or contradicts one that it does not replace,
 * unless the same call is made again. `self` is the entry edited.
 */
export function checkMemory(
  { store, session }: Agent,
  owner: Owner,
  text: MemoryText,
  { self, replaced }: { self?: number; replaced: readonly number[] },
): Checked {
  const { sessionId, author } = session;
  const entryId = self === undefined ? {} : { entryId: self };
  const findings = check(store, owner, text, self).filter(({ candidate }) => !replaced.includes(candidate.id));
  const same = findings.find(({ verdict }) => verdict === "same")?.candidate;
  if (same) throw invalid(`not saved: same as ${name(same.id)} (rev ${same.rev}).`);
  const related = findings.find(({ verdict }) => verdict === "related")?.candidate.id ?? null;
  const warnings = findings.filter(({ verdict }) => pairKindOf(verdict)).slice(0, 2);
  if (warnings.length === 0) {
    if (related !== null) {
      log(store, { event: "related_note", ...entryId, otherId: related, session: sessionId }, author);
    }
    return { keepApart: [], related };
  }

  const pairs = warnings.map(({ candidate, verdict }) => ({
    id: candidate.id,
    kind: verdict === "conflict" ? ("conflict" as const) : ("duplicate" as const),
  }));
  const key = [ownerId(owner), normalize(text.title).join(" "), pairs.map((p) => name(p.id)).join(",")].join("|");
  if (store.localValue(REFUSED_KEY) === key) {
    store.setLocalValue(REFUSED_KEY, null);
    return { keepApart: pairs, related };
  }
  store.setLocalValue(REFUSED_KEY, key);
  for (const { id, kind } of pairs) {
    log(store, { event: `${kind}_warning`, ...entryId, otherId: id, session: sessionId }, author);
    session.warned.add(id);
  }
  throw invalid(refusal(warnings, self));
}

/** Acta's words first: the size cut only shortens the stored text, never the way out. */
function refusal(warnings: KbFinding[], self: number | undefined): string {
  const what = warnings.map(({ candidate: c, verdict }) => {
    const how = verdict === "conflict" ? "possible conflict with" : "possible duplicate of";
    return `${how} ${name(c.id)} rev ${c.rev} (${c.owner.level}, verified ${shortDate(c.verifiedAt)})`;
  });
  const first = warnings[0]?.candidate;
  const id = name(first?.id ?? 0);
  const replace =
    self === undefined
      ? `replace it (supersedes="${id}")`
      : `replace it (kb_write id="${name(self)}" with supersedes="${id}")`;
  const lead = `not saved: ${what.join("; ")}\nReconcile: ${replace}, fix it (kb_write id="${id}" rev=${first?.rev} op="replace_body"), or, if both hold, say in this summary when it applies and repeat the call.`;
  const used = length(lead) + FENCE_COST + 1 + warnings.length;
  const room = Math.floor(Math.max(0, REFUSAL - used) / warnings.length);
  const lines = warnings.map(({ candidate: c }) =>
    clip(`${name(c.id)} ${clipLine(c.title, 60)} - ${clipLine(c.summary, 100)}`, room),
  );
  return finish(`${lead}\n${new Fence().wrap(lines.join("\n"))}`, REFUSAL);
}

/** "Keep both": the pair never warns again. */
export function keepApart({ store, session }: Agent, id: number, pairs: Checked["keepApart"]): void {
  for (const { id: other, kind } of pairs) {
    setPairState(store, id, other, kind, "distinct", session.author);
    const row = { event: "kept_both", entryId: id, otherId: other, session: session.sessionId } as const;
    log(store, row, session.author);
  }
}

// ---- an entry that changed since it was read ----

const CHANGE_WORDS: Partial<Record<KbChange, string>> = {
  created_from_file: "created",
  replaced_section: "section replaced",
  appended_section: "section appended",
  made_live: "made live",
  to_memory: "made a memory",
  to_document: "made a document",
  import: "written by an import",
  checked: "task checked",
  unchecked: "task unchecked",
  unknown: "edited",
};

/** Who changed it, when and how, and what to read before trying again. */
export function staleReply(agent: Agent, now: KbEntry, readRev: number): string {
  const { store } = agent;
  const id = name(now.id);
  const last = ifThere(() => revision(store, now.id, now.rev));
  const by = last
    ? `${whoWrote(agent, last)}, ${ago(Date.now() - last.createdAt)} ago (${CHANGE_WORDS[last.change] ?? last.change})`
    : " ()";
  const head = `not saved: ${id} changed since rev ${readRev}: rev ${now.rev} ${by}.`;
  const also = alsoOpen(agent, now.id);
  const foot = `retry with rev=${now.rev}.${also ? `\n${also}` : ""}`;
  const fence = new Fence();
  if (now.kind === "memory") {
    const text = fence.wrap(`Title: ${oneLine(now.title)}\n${clip(now.body, 900)}`);
    return finish(`${head} Current text:\n${text}\nReconcile with it, then ${foot}`, STALE);
  }
  const old = ifThere(() => revision(store, now.id, readRev))?.body ?? "";
  const sections = changedSections(old, now.body);
  const what =
    [" Changed", ` Section ${sections[0]} changed`][sections.length] ?? ` Sections ${sections.join(", ")} changed`;
  const { added, removed } = lineDelta(old, now.body);
  return finish(
    `${head}${what} (+${added} -${removed} lines). Outline:\n${fence.wrap(outlineText(now.body, 1_000))}\nRe-read what you change, then ${foot}`,
    STALE,
  );
}

function whoWrote({ store, session }: Agent, last: { author: string; session: string | null }): string {
  if (last.author === "human") return "by the user";
  const writer = last.session;
  if (writer === null) return "by Claude Code";
  if (writer === session.sessionId) return "by this session";
  const live = askPresence(store, (p) => p.live(Date.now()).find((s) => s.id === writer));
  return `by another Claude Code session${live?.worksOn ? ` on ${live.worksOn}` : ""}`;
}

/** The numbers of the top sections whose heading or text is not the same, six at most. */
export function changedSections(old: string, now: string): string[] {
  const before = new Map(outline(old).map((s) => [s.number, s.title]));
  return outline(now)
    .filter(({ number }) => !number.includes("."))
    .filter(
      ({ number, title }) => before.get(number) !== title || sectionText(old, number) !== sectionText(now, number),
    )
    .map((s) => s.number)
    .slice(0, 6);
}

/** Lines added and removed, wherever they are. */
export function lineDelta(old: string, now: string): { added: number; removed: number } {
  const count = new Map<string, number>();
  for (const line of linesOf(old)) count.set(line, (count.get(line) ?? 0) - 1);
  for (const line of linesOf(now)) count.set(line, (count.get(line) ?? 0) + 1);
  let [added, removed] = [0, 0];
  for (const n of count.values()) {
    if (n > 0) added += n;
    else removed -= n;
  }
  return { added, removed };
}

/** The one section of `now` with the heading and the text that section `number` of `old` has. */
export function matchingSection(old: string, number: string, now: string): string | null {
  const text = sectionText(old, number);
  if (text === null) return null;
  const [found, ...more] = outline(now).filter((s) => sectionText(now, s.number) === text);
  return found && more.length === 0 ? found.number : null;
}
