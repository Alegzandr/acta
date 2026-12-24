/**
 * The memory quality checker (ADR 0015, 2 and 3): pure functions. Detection is
 * lexical and local; the agent or the human judges what a signal means.
 *
 * The thresholds are fixed by the labelled pairs of tests/fixtures/kb-pairs.json:
 * a change here, or in `stem` and `fold`, is measured on them.
 */
import type { KbFlag, KbKind, Status } from "./model.ts";
import { isOpen, shortId } from "./model.ts";
import { fold, length, stem } from "./text.ts";

/** A memory not verified for this many days is old. */
export const STALE_MEMORY_DAYS = 90;

/** Scores from which a pair is a duplicate, related, or, with a signal, a conflict. */
export interface Thresholds {
  duplicate: number;
  related: number;
  conflict: number;
}
export const THRESHOLDS: Thresholds = { duplicate: 0.45, related: 0.3, conflict: 0.3 };

/** The most words the full-text search for candidates takes. */
const MAX_TERMS = 32;

export interface MemoryText {
  title: string;
  summary: string;
  body: string;
}

/**
 * `word`: stemmed, unless `stop`. `value`: a number or a version. `whole`: a
 * code span, a flag or a path, kept as it is. `break`: the end of a clause,
 * where a negation's reach stops.
 */
interface Token {
  text: string;
  kind: "word" | "value" | "whole" | "break";
  stop: boolean;
}

/** A memory in normal form, computed once and compared many times. */
export interface Profile {
  /** The content tokens of each field, in order. */
  key: string;
  /** Trigrams of the title. */
  grams: Set<string>;
  /** Content tokens of all three fields. */
  words: Set<string>;
  /** Stems of every word, stop words included, for the antonyms. */
  stems: Set<string>;
  negated: boolean;
  /** Content tokens a negation governs. */
  negatedWords: Set<string>;
  /** Values by anchor: the content word or the flag before them. */
  values: Map<string, Set<string>>;
}

/** Why a pair may contradict itself. */
export type Signal =
  /** A negation or a prohibition on one side only. */
  | { kind: "polarity" }
  | { kind: "antonym"; words: readonly [string, string] }
  /** The same anchor with different values: "timeout 30", "timeout 60". */
  | { kind: "value"; anchor: string };

/** Worst first: the order findings are shown in. */
export const VERDICTS = ["same", "conflict", "duplicate", "related", "unrelated"] as const;
export type Verdict = (typeof VERDICTS)[number];

export interface Comparison {
  /** The larger of the titles' and the words' overlap, 0 to 1. */
  score: number;
  signal: Signal | null;
  verdict: Verdict;
}

// ---- tokens ----

const words = (text: string) => new Set(text.trim().split(/\s+/));

/** English and French, without accents. Negations are here: signals, not content. */
const STOP_WORDS = words(`
  a about after all also an and any are as at be been before but by can cannot could do does doing done each for from
  had has have here how if in into is it its just may more most must never no nor not now of on once one only or other
  our out over same should so some such than that the their them then there these they this those through to too under
  until up very was we were what when where which while who why will with would you your instead always every via per
  still both own get gets
  au aux avec ce ces cet cette dans de des du elle en est et etre eux il ils je la le les leur lui ma mais me meme mes
  moi mon ne nos notre nous ou par pas plus pour qu que qui sa se ses son sont sur ta te tes toi ton tu un une vos votre
  vous y ete sans sous tout tous toute toutes jamais aucun aucune lieu toujours doit faut peut comme donc car si lors
  quand ici deja encore aussi chaque entre vers chez fait faire`);

const ANTONYMS = `
  enable disable, enabled disabled, true false, allow deny, allow forbid, always never, required optional,
  mandatory optional, before after, sync async, synchronous asynchronous, keep remove, keep delete, include exclude,
  start stop, open close, lock unlock, public private, local remote, minimum maximum, increase decrease, accept reject,
  show hide, debug release, static dynamic, online offline, valid invalid, succeed fail, serial parallel,
  sequential parallel, activer desactiver, active desactive, vrai faux, autoriser interdire, autorise interdit,
  toujours jamais, obligatoire facultatif, obligatoire optionnel, avant apres, synchrone asynchrone, garder supprimer,
  conserver supprimer, inclure exclure, demarrer arreter, ouvrir fermer, public prive, local distant,
  augmenter diminuer, accepter refuser, afficher masquer, sequentiel parallele, serie parallele`
  .split(",")
  .map((pair) => {
    const [x = "", y = ""] = pair.trim().split(" ");
    return { words: [x, y] as const, x: stem(x), y: stem(y) };
  });

const BREAK: Token = { text: "", kind: "break", stop: true };
const EDGES = /^[()[\]{}<>,;:!?"'.*_]+|[()[\]{}<>,;:!?"'.*_]+$/g;

/** `8080`, `0.43.0`, `v18`, `1,5`, `30s`, `90%`. */
const isValue = (chunk: string) => /^v?\d[\d.,]*[a-z%]{0,3}$/.test(chunk);

/** Something with a separator, or a file name with an extension. */
function isPath(chunk: string): boolean {
  if (/[\\/]/.test(chunk)) return /[\p{Alphabetic}\p{N}]/u.test(chunk);
  const m = /^([\p{Alphabetic}\p{N}_.-]{2,})\.([a-z0-9]{1,5})$/u.exec(chunk);
  return m !== null && /\p{Alphabetic}/u.test(m[1] as string) && /[a-z]/.test(m[2] as string);
}

function* chunkTokens(chunk: string): Generator<Token> {
  const text = chunk.replace(EDGES, "");
  if (/^--./.test(text)) {
    yield { text, kind: "whole", stop: false };
  } else if (isValue(text)) {
    yield { text: text.replace(/^v/, "").replaceAll(",", "."), kind: "value", stop: false };
  } else if (isPath(text)) {
    yield { text: text.replaceAll("\\", "/"), kind: "whole", stop: false };
  } else if (text.endsWith("n't")) {
    yield { text: text.slice(0, -3), kind: "word", stop: true };
    yield { text: "not", kind: "word", stop: true };
  } else {
    for (const word of text.split(/[^\p{Alphabetic}\p{N}]+/u).filter(Boolean)) {
      const stop = STOP_WORDS.has(word) || length(word) < 2;
      yield { text: stop ? word : stem(word), kind: "word", stop };
    }
  }
  if (/[.;:!?]$/.test(chunk)) yield BREAK;
}

function tokens(text: string): Token[] {
  const found: Token[] = [];
  // Between backticks is code, which may hold spaces.
  for (const [i, part] of fold(text).split("`").entries()) {
    const chunks = part.split(/\s+/).filter(Boolean);
    if (i % 2 === 0) for (const chunk of chunks) found.push(...chunkTokens(chunk));
    else if (chunks.length > 0) found.push({ text: `\`${chunks.join(" ")}\``, kind: "whole", stop: false });
  }
  return found;
}

const content = (list: readonly Token[]) => list.filter((t) => !t.stop).map((t) => t.text);

/** The content tokens of a text: what is compared. */
export const normalize = (text: string) => content(tokens(text));

// ---- signals ----

const NEGATION_BEFORE = new Set(["not", "never", "cannot", "no", "nor", "instead"]);
/** French puts the verb before these. */
const NEGATION_AROUND = new Set(["jamais", "pas", "aucun", "aucune"]);

/** Whether a token negates, and which side of it: null when it does not. */
function negates(list: readonly Token[], i: number): "after" | "around" | null {
  const { kind, stop, text } = list[i] as Token;
  if (kind !== "word") return null;
  // Prohibitions, by their stems: avoid, deprecated, obsolète, éviter.
  if (!stop) return /^(avoid$|deprecat|obsolet|evit)/.test(text) ? "around" : null;
  if (NEGATION_BEFORE.has(text)) return "after";
  if (NEGATION_AROUND.has(text)) return "around";
  const follows = (within: number, ...expected: string[]) =>
    list.slice(Math.max(0, i - within), i).some((t) => t.kind === "word" && expected.includes(t.text));
  if (text === "lieu" && follows(1, "au")) return "after";
  // "ne ... plus", not "plus" alone, which means more.
  if (text === "plus" && follows(3, "ne", "n")) return "around";
  return null;
}

/**
 * The content tokens governed by a negation, within its clause: four after it,
 * and for French markers and prohibitions two before it as well. Null when
 * nothing negates.
 */
function negation(list: readonly Token[]): string[] | null {
  let governed: string[] | null = null;
  const clause = (side: Token[]) => {
    const end = side.findIndex((t) => t.kind === "break");
    return content(end < 0 ? side : side.slice(0, end));
  };
  for (const i of list.keys()) {
    const side = negates(list, i);
    if (!side) continue;
    governed ??= [];
    if (side === "around") governed.push(...clause(list.slice(Math.max(0, i - 2), i).reverse()));
    governed.push(...clause(list.slice(i + 1, i + 5)));
  }
  return governed;
}

/** The nearest content word or flag before a value, three tokens back at most. */
function anchorOf(list: readonly Token[], i: number): string | null {
  for (let j = i - 1; j >= Math.max(0, i - 3); j--) {
    const t = list[j] as Token;
    if (t.kind === "break") return null;
    if ((t.kind === "word" && !t.stop) || t.text.startsWith("--")) return t.text;
  }
  return null;
}

export function profile(text: MemoryText): Profile {
  const fields = [text.title, text.summary, text.body].map(tokens);
  const contents = fields.map(content);
  const title = [...` ${contents[0]?.join(" ")} `];
  const found: Profile = {
    key: JSON.stringify(contents),
    grams: new Set(title.slice(2).map((_, i) => title.slice(i, i + 3).join(""))),
    words: new Set(contents.flat()),
    stems: new Set(),
    negated: false,
    negatedWords: new Set(),
    values: new Map(),
  };
  for (const list of fields) {
    const governed = negation(list);
    if (governed) found.negated = true;
    for (const word of governed ?? []) found.negatedWords.add(word);
    for (const [i, t] of list.entries()) {
      if (t.kind === "word") found.stems.add(t.stop ? stem(t.text) : t.text);
      if (t.kind !== "value" && t.kind !== "whole") continue;
      const anchor = anchorOf(list, i);
      if (anchor === null) continue;
      const values = found.values.get(anchor);
      if (values) values.add(t.text);
      else found.values.set(anchor, new Set([t.text]));
    }
  }
  return found;
}

function signalOf(a: Profile, b: Profile): Signal | null {
  const says = (p: Profile, one: string, other: string) => p.stems.has(one) && !p.stems.has(other);
  for (const { words, x, y } of ANTONYMS) {
    if ((says(a, x, y) && says(b, y, x)) || (says(a, y, x) && says(b, x, y))) return { kind: "antonym", words };
  }
  // In the order of the anchors, so that a pair always names the same one.
  for (const anchor of [...a.values.keys()].sort()) {
    const other = b.values.get(anchor);
    if (other && a.values.get(anchor)?.isDisjointFrom(other)) return { kind: "value", anchor };
  }
  const flips = (x: Profile, y: Profile) => x.negated && !y.negated && !x.negatedWords.isDisjointFrom(y.words);
  return flips(a, b) || flips(b, a) ? { kind: "polarity" } : null;
}

// ---- comparison ----

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  const shared = a.intersection(b).size;
  return shared / (a.size + b.size - shared);
}

export function compare(a: Profile, b: Profile, limits = THRESHOLDS): Comparison {
  const score = Math.max(jaccard(a.grams, b.grams), jaccard(a.words, b.words));
  const signal = signalOf(a, b);
  const verdict = (): Verdict => {
    if (signal === null && a.key === b.key) return "same";
    if (signal !== null && score >= limits.conflict) return "conflict";
    if (score >= limits.duplicate) return "duplicate";
    return score >= limits.related ? "related" : "unrelated";
  };
  return { score, signal, verdict: verdict() };
}

/**
 * The full-text query that finds candidates for a text: its content words as
 * prefixes, longest first. Null when there is nothing to look for.
 */
export function candidateQuery(text: MemoryText): string | null {
  // Words only, since FTS5 splits paths and versions its own way, and none so
  // long that it must be a pasted blob.
  const terms = new Set(
    [text.title, text.summary, text.body]
      .flatMap(tokens)
      .filter((t) => t.kind === "word" && !t.stop && t.text.length >= 3 && t.text.length <= 40)
      .map((t) => t.text),
  );
  const chosen = [...terms].sort((x, y) => y.length - x.length || (x < y ? -1 : 1)).slice(0, MAX_TERMS);
  return chosen.length > 0 ? chosen.map((term) => `"${term}"*`).join(" OR ") : null;
}

// ---- flags ----

export interface FlagFacts {
  kind: KbKind;
  /** Local calendar days since it was verified. */
  verifiedDaysAgo: number;
  /** The topic it is filed on, if any. */
  topicStatus: Status | null;
  /** Open pairs with live entries. */
  pairs: readonly Extract<KbFlag, { id: number }>[];
  folderRemoved: boolean;
}

/** The flags the store can compute, most telling first. */
export function flagsOf(facts: FlagFacts): KbFlag[] {
  const { topicStatus, verifiedDaysAgo } = facts;
  const pairs = (kind: "conflict" | "duplicate") =>
    facts.pairs.filter((p) => p.kind === kind).sort((x, y) => x.id - y.id);
  const flags: KbFlag[] = [...pairs("conflict"), ...pairs("duplicate")];
  if (facts.folderRemoved) flags.push({ kind: "folder_removed" });
  if (topicStatus !== null && !isOpen(topicStatus)) flags.push({ kind: "topic_closed", status: topicStatus });
  if (facts.kind === "memory" && verifiedDaysAgo >= STALE_MEMORY_DAYS)
    flags.push({ kind: "old", days: verifiedDaysAgo });
  return flags;
}

/** A flag as an agent reads it, 30 characters at most: `?old 140d`. */
export function flagMarker(flag: KbFlag): string {
  switch (flag.kind) {
    case "old":
      return `?old ${flag.days}d`;
    case "topic_closed":
      return `?topic ${flag.status}`;
    case "conflict":
      return `?conflict ${shortId("kb", flag.id)}`;
    case "duplicate":
      return `?dup ${shortId("kb", flag.id)}`;
    case "folder_removed":
      return "?folder removed";
  }
}
