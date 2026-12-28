/**
 * `fill`: bulk loading from an agreed outline (ADR 0020). The outline is parsed
 * and planned against the store, the plan is told as a dry run, and with the
 * code of that dry run it is written in one transaction. The transports (the
 * MCP tool, `acta fill`) only pass text.
 *
 * The code is a staleness token, not consent: consent is the user's yes in the
 * conversation. Outlines and plans are held in memory only.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { applySettings } from "../../claude/settings.ts";
import { ActaError, invalid } from "../../error.ts";
import { canonical, contains } from "../../folder-path.ts";
import { type GitInfo, inspect, isLinkedWorktree } from "../../git/info.ts";
import { parseImportId } from "../../model.ts";
import { baseDirsFromEnv, currentOs } from "../../paths.ts";
import { allFolders, refreshLinkIndex } from "../../store/folders.ts";
import { setImportSettings } from "../../store/imports.ts";
import { type Imported, writeImport } from "../../store/imports-write.ts";
import type { Store } from "../../store/store.ts";
import { type Agent, refusal } from "../agent.ts";
import type { Args } from "../args.ts";
import { workPlace } from "../place.ts";
import { ackText, dryRunText, problemsText } from "./answer.ts";
import { DenyRules, managedDir, settingsSources } from "./deny.ts";
import { FileReader } from "./file.ts";
import { OutlineError, type OutlineLine, parseOutline } from "./parse.ts";
import {
  isBlocked,
  keyedFiles,
  lineList,
  lookLike,
  type Note,
  type Planned,
  planHash,
  planOutline,
  writes,
} from "./plan.ts";

/** Dry runs a server keeps, and for how long. */
const HELD = 3;
const HELD_MS = 60 * 60_000;
/** Files a server remembers the reported lines of. */
const TOLD = 200;

const STALE = "not written: something changed since that dry run. Now:";
const NO_CODE =
  "no such code: codes last an hour, serve once, and only the last three dry runs are kept. Run the outline again without confirm.";
const LOST = "this session's folder cannot be read";
const UNKNOWN_FOLDER =
  "this session's folder is not known: the user links it with `acta link` in it, then this can run again";

/** Where Claude Code's settings are. */
export interface SettingsHome {
  /** The user's home directory. */
  home: string | null;
  /** Claude Code's configuration directory, `~/.claude`. */
  configDir: string | null;
  /** The managed settings of this machine. */
  managedDir: string | null;
}

function settingsHome(env: NodeJS.ProcessEnv = process.env): SettingsHome {
  const home = baseDirsFromEnv(env).home ?? null;
  const configDir = env.CLAUDE_CONFIG_DIR || (home && path.join(home, ".claude"));
  return { home, configDir, managedDir: managedDir() };
}

/** A dry run waiting for its code. */
interface Held {
  code: string;
  at: number;
  outline: string;
  batch: number | null;
  hash: string;
  /** The files marked `secrets checked`, and the hash of each as the dry run read it: the mark holds for that text only. */
  checked: Map<string, string>;
}

/** A file whose lines were reported as secrets, or marked checked. */
interface Told {
  /** Of the text the user was told about. */
  hash: string;
  checked: boolean;
}

/** The answer of a call, and what the transport must do about it. */
export interface Filled {
  text: string;
  /** The answer is a refusal. */
  isRefused: boolean;
  /** The code the answer offers, for a transport that confirms itself. */
  code: string | null;
  /** There is something to write and a line to settle first. */
  isBlocked: boolean;
}

const answer = (text: string, more: Partial<Filled> = {}): Filled => ({
  ...{ text, isRefused: false, code: null, isBlocked: false },
  ...more,
});

/** What an `ActaError` says; anything else is a bug, or the store's, and goes on. */
function messageOf(error: unknown): string {
  if (error instanceof ActaError) return error.message;
  throw error;
}

/** The dry runs one process holds. */
export class Desk {
  readonly #settings: SettingsHome;
  #held: Held[] = [];
  /** By file, the longest known first. */
  readonly #told = new Map<string, Told>();

  constructor(settings = settingsHome()) {
    this.#settings = settings;
  }

  /** One call of the tool. */
  async call(agent: Agent, args: Args["fill"], now = Date.now()): Promise<Filled> {
    const [outline, confirm, batchText] = [args.outline, args.confirm, args.batch].map((v) => v?.trim() && v);
    const refuse = (text: string) => answer(text, { isRefused: true });
    if (outline && confirm) {
      return refuse("outline or confirm, not both: the code writes the outline of its dry run");
    }
    if (confirm && batchText) return refuse("batch goes with the outline: its dry run's code already holds it");
    if (!outline && !confirm) return refuse("pass outline (a dry run) or confirm (its code)");
    const batch = batchText ? parseImportId(batchText) : null;
    if (batchText && batch === null) return refuse("batch takes an import id such as I-3");
    try {
      if (confirm) return await this.#write(agent, confirm.trim(), now);
      const place = await Place.of(this.#settings, agent, outline as string, batch);
      return this.#offer(place, place.plan(), now);
    } catch (error) {
      return refuse(messageOf(error));
    }
  }

  /**
   * The lines each `secrets checked` lets through, told every time; a file that
   * changed since the user was told of it says so, until it is written.
   */
  #waived({ reads }: Planned): Note[] {
    return reads.flatMap(({ line, file, shown, hash, secrets, checked }) => {
      const told = this.#told.get(file);
      // Told afresh, by the problem of its line.
      if (!checked) this.#told.delete(file);
      if (!checked || !told) this.#tell(file, { hash, checked });
      if (!checked) return [];
      const lines = `${lineList(secrets)} ${lookLike(secrets)}`;
      const note = (text: string): Note[] => [{ line, text, blocking: false }];
      if (!told || told.hash === hash) return secrets.length > 0 ? note(`${shown} ${lines}, marked checked`) : [];
      const since = told.checked ? "it was marked checked" : "its lines were reported";
      const now =
        secrets.length > 0 ? `${lines}${told.checked ? "" : ", marked checked"}` : "no line looks like a secret";
      return note(`${shown} changed since ${since}; now ${now}`);
    });
  }

  #tell(file: string, told: Told): void {
    this.#told.delete(file);
    this.#told.set(file, told);
    for (const first of this.#told.keys()) {
      if (this.#told.size <= TOLD) break;
      this.#told.delete(first);
    }
  }

  /** Answers a dry run, holding it when it can be written. With `stale`, the refusal of the write it was to be. */
  #offer({ outline, batch, readFrom }: Place, planned: Planned, now: number, stale: Held | null = null): Filled {
    const waived = this.#waived(planned);
    const marked = planned.reads.filter((read) => read.checked);
    // What was marked checked was the text of that dry run. No code for
    // another text before a dry run that is about it.
    const unseen = marked.filter(({ file, hash }) => stale && stale.checked.get(file) !== hash).map(({ line }) => line);
    const hasWork = writes(planned);
    const isWritable = !isBlocked(planned) && hasWork && unseen.length === 0;
    const { text, code } = dryRunText({
      ...{ planned, waived, readFrom, unseen },
      code: isWritable ? randomBytes(4).toString("hex") : null,
      head: stale && STALE,
    });
    if (code !== null) {
      const checked = new Map(marked.map(({ file, hash }) => [file, hash]));
      const held = { code, at: now, outline, batch, hash: planHash(planned), checked };
      this.#held = [...this.#held, held].slice(-HELD);
    }
    // A stale write is a refusal; a dry run, whatever it found, is an answer.
    const blocked = code === null && (isBlocked(planned) || hasWork);
    return answer(text, { isRefused: stale !== null, isBlocked: blocked, code });
  }

  async #write(agent: Agent, code: string, now: number): Promise<Filled> {
    this.#held = this.#held.filter(({ at }) => now >= at && now - at < HELD_MS);
    const held = this.#held.find((h) => h.code === code);
    if (!held) throw invalid(NO_CODE);
    // Consumed whatever comes of it.
    this.#held = this.#held.filter((h) => h !== held);
    const { store, session } = agent;
    const place = await Place.of(this.#settings, agent, held.outline, held.batch);
    const isFresh = (p: Planned) => !isBlocked(p) && writes(p) && planHash(p) === held.hash;

    let written: { stale: Planned } | { done: Imported; keepMemory: boolean };
    try {
      const planned = place.plan();
      if (!isFresh(planned)) return this.#offer(place, planned, now, held);
      // Before the first part of every import, as before any import (ADR 0006).
      if (held.batch === null) snapshotBefore(store);
      // Planned once more under the write lock: what is written is what was
      // checked, whatever another process did meanwhile.
      written = store.write(() => {
        const again = place.plan();
        if (!isFresh(again)) return { stale: again };
        const context = { session: session.sessionId, branch: place.branch };
        const done = writeImport(store, again.plan, context, session.author);
        return { done, keepMemory: again.plan.link?.keepMemory ?? true };
      });
    } catch (error) {
      throw invalid(`not written: ${refusal(error)}`);
    } finally {
      // The folder's line in the pre-check file was written inside the
      // transaction: once more from what was committed, or not.
      refreshLinkIndex(store);
    }
    if ("stale" in written) return this.#offer(place, written.stale, now, held);
    // Written: what the user was told of these files is what is there.
    for (const [file, hash] of held.checked) this.#tell(file, { hash, checked: true });
    const { done, keepMemory } = written;
    // It is Claude Code's own memory, and its settings: another agent leaves them alone, as `acta link` does.
    const memory =
      keepMemory || session.provider !== "claude" ? "" : await turnMemoryOff(store, place.root, done.importId);
    return answer(ackText(done, memory));
  }
}

function snapshotBefore(store: Store): void {
  try {
    store.snapshot("import");
  } catch (error) {
    throw invalid(`no snapshot could be taken (${error instanceof Error ? error.message : error})`);
  }
}

/** As `acta link`, after the commit: a settings file cannot roll back with the database. Returns what to say. */
async function turnMemoryOff(store: Store, root: string, importId: number): Promise<string> {
  try {
    const { added, tracked } = await applySettings(store, root, { autoMemoryOff: true });
    setImportSettings(store, importId, added);
    return tracked ? "auto memory stays on (settings file tracked by git)" : "";
  } catch {
    return "auto memory stays on (settings file not written)";
  }
}

const canonicalOr = <T>(dir: string, otherwise: T): string | T => {
  try {
    return canonical(dir);
  } catch {
    return otherwise;
  }
};
const realOr = <T>(dir: string, otherwise: T): string | T => {
  try {
    return fs.realpathSync.native(dir);
  } catch {
    return otherwise;
  }
};

/** Where a call reads from (the repository, the attached folder, the rules), and what it reads: all that a plan needs beside the store. */
class Place {
  /** The repository's root, in stored form: the main checkout of a worktree. */
  root = "";
  branch: string | null = null;
  /** The main checkout, when an outline that reads files is run in another worktree. */
  readFrom: string | null = null;
  readonly outline: string;
  readonly batch: number | null;
  readonly #agent: Agent;
  readonly #home: string | null;
  #lines: OutlineLine[] = [];
  /** The folders a project may not know yet, for the session to be in an unlinked one: the root, the worktree's and where it was started. */
  #known: string[] = [];
  #folderId: number | null = null;
  #checkout = "";
  #blobs: ReadonlyMap<string, string | null> = new Map();
  #reader!: FileReader;

  private constructor(agent: Agent, home: string | null, outline: string, batch: number | null) {
    this.#agent = agent;
    this.#home = home;
    this.outline = outline;
    this.batch = batch;
  }

  static async of(settings: SettingsHome, agent: Agent, outline: string, batch: number | null): Promise<Place> {
    const place = new Place(agent, settings.home, outline, batch);
    await place.#find(settings);
    return place;
  }

  async #find({ home, configDir, managedDir }: SettingsHome): Promise<void> {
    const { store, session } = this.#agent;
    // Gemini runs its servers in the plugin's own folder: that is not the user's.
    if (session.dir === null && session.provider === "gemini") throw invalid(UNKNOWN_FOLDER);
    const dir = session.dir ?? process.cwd();
    const git = await inspect(dir);
    // One folder record for a repository and its worktrees: the main checkout (ADR 0005, 5).
    const root = git?.mainRoot ?? git?.root ?? dir;
    const real = realOr(root, null);
    const stored = canonicalOr(root, null);
    if (real === null || stored === null) throw invalid(LOST);
    this.root = stored;
    this.#known = [...new Set([stored, ...[git?.root ?? dir, dir].flatMap((d) => canonicalOr(d, null) ?? [])])];
    if (session.projectId === null) checkUnlinked(store, this.#known, home);

    this.#lines = this.#parse();
    this.branch = git?.branch ?? null;
    const here = await workPlace(this.#agent);
    this.#folderId = here?.folderId ?? null;
    this.#checkout = here?.root ?? git?.root ?? real;
    if (isElsewhere(git, real) && this.#lines.some((l) => l.file !== undefined)) this.readFrom = stored;
    const files = keyedFiles(this.#lines);
    // The blobs of a repository that has no commit yet are none.
    if (here?.git && files.length > 0) this.#blobs = (await session.git.blobs(this.#checkout, files)) ?? this.#blobs;

    const dirs = [...new Set([dir, this.#checkout, real])];
    const rules = new DenyRules(settingsSources({ configDir, managedDir, dirs }), { home, dirs });
    this.#reader = new FileReader({ root: real, dataDir: realOr(store.dir, store.dir), home, rules });
  }

  #parse(): OutlineLine[] {
    let lines: OutlineLine[];
    try {
      lines = parseOutline(this.outline);
    } catch (error) {
      throw error instanceof OutlineError ? invalid(problemsText(error.problems)) : error;
    }
    if (this.#agent.session.projectId === null && lines[0]?.kind !== "project") {
      throw invalid('this folder is not linked to a project: start the outline with project "..." · link');
    }
    return lines;
  }

  /** What the outline would do now. Synchronous: it is asked again under the write lock. */
  plan(): Planned {
    const { store, session } = this.#agent;
    const { projectId } = session;
    // Again here: a folder may have been attached meanwhile.
    if (projectId === null) checkUnlinked(store, this.#known, this.#home);
    const env = {
      ...{ store, projectId, folderId: this.#folderId, root: this.root },
      ...{ checkout: this.#checkout, blobs: this.#blobs, read: (file: string) => this.#reader.read(file) },
    };
    return planOutline(env, this.#lines, this.batch);
  }
}

const isElsewhere = (git: GitInfo | null, real: string) =>
  git !== null && isLinkedWorktree(git) && realOr(git.root, real) !== real;

/**
 * A project is created only from a folder that no project knows: none of any
 * project's folders is one of `known` (the repository's root first), above it
 * or below it. Says nothing about which (ADR 0020, 3).
 */
function checkUnlinked(store: Store, known: readonly string[], home: string | null): void {
  const overlaps = (a: string, b: string) => contains(currentOs, a, b) !== null || contains(currentOs, b, a) !== null;
  if (allFolders(store).some((folder) => known.some((dir) => overlaps(folder.path, dir)))) {
    throw invalid(
      "this folder, or one above or below it, is already linked in Acta, but this session is in no project. The user can link it: in Acta, or with acta link in their own terminal.",
    );
  }
  // Linking the home folder or a whole disk would claim every folder in it,
  // and let any file there be read as a document.
  const root = known[0] as string;
  const own = home === null ? null : canonicalOr(home, null);
  if (path.dirname(root) === root || (own !== null && contains(currentOs, root, own) !== null)) {
    throw invalid("this folder holds the user's home folder; start Claude Code in the project's own folder");
  }
}
