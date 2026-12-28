/** `acta link` (ADR 0005, 0008) and `acta folders` (ADR 0011). */
import path from "node:path";
import { type Agent, checkOwner, ifThere, inReach, NOT_LINKED, projectOf } from "../core/agent/agent.ts";
import { Fence, plural, Text } from "../core/agent/render.ts";
import { agentIn, lookupDirs, parseOwner } from "../core/agent/session.ts";
import { autoMemoryOff, autoMemoryOffWhereAttached } from "../core/claude/auto-memory.ts";
import { effectiveRules, foldersAt, isAutomatic, rulesOf, samePath } from "../core/claude/commit-rules.ts";
import { type FolderPlan, planFolders } from "../core/claude/launch.ts";
import { LOCAL_SETTINGS, removeSettings, syncFolder } from "../core/claude/settings.ts";
import { invalid, notFound, oneOf } from "../core/error.ts";
import { canonical, contains } from "../core/folder-path.ts";
import { inspect } from "../core/git/info.ts";
import {
  COMMIT_MODES,
  type CommitMode,
  folderName,
  isAgent,
  type Owner,
  ownerId,
  parseShortId,
} from "../core/model.ts";
import { currentOs } from "../core/paths.ts";
import {
  addFolder,
  allFolders,
  folders,
  setActiveFolder,
  setCommitSettings,
  visibleFolders,
} from "../core/store/folders.ts";
import { placeOfOwner } from "../core/store/owners.ts";
import { createProject, projects, reorder } from "../core/store/records.ts";
import type { Store } from "../core/store/store.ts";
import { moveToTrash } from "../core/store/trash.ts";
import { agentHere, author, type Cli, type Command, command, onlyTheUser, projectOfSession } from "./cli.ts";

/** The one given, else the repository around the current directory, else that directory. */
async function folderArg(given: string | undefined): Promise<string> {
  const cwd = process.cwd();
  const folder = given === undefined ? ((await inspect(cwd))?.root ?? cwd) : path.resolve(cwd, given);
  try {
    return canonical(folder);
  } catch (error) {
    throw invalid(`cannot use this folder: ${(error as NodeJS.ErrnoException).code ?? "not a folder"}`);
  }
}

// ---- acta link ----

const LEVELS = ["topic", "epic", "project"] as const;
type OwnerOptions = Partial<Record<(typeof LEVELS)[number], string | undefined>>;

function ownersGiven(options: OwnerOptions): Owner[] {
  return LEVELS.flatMap((level) => {
    const text = options[level];
    if (text === undefined) return [];
    const id = parseShortId(level, text);
    const example = {
      topic: "a topic id such as T-42",
      epic: "an epic id such as E-3",
      project: "a project id such as P-1",
    };
    if (id === null) throw invalid(`--${level} takes ${example[level]}`);
    return [{ level, id }];
  });
}

/** The project there is, or a first one named after the folder. */
function defaultOwner(store: Store, folder: string): Owner {
  const all = projects(store);
  const [only, ...others] = all;
  if (!only) {
    const title = path.basename(folder) || "Project";
    return { level: "project", id: createProject(store, { title }, author()) };
  }
  if (others.length === 0) return { level: "project", id: only.id };
  const names = all.slice(0, 10).map(({ id, title }) => `${ownerId({ level: "project", id })} ${title}`);
  throw invalid(`several projects (${names.join(", ")}); pass --project`);
}

const NOT_YOURS = "only the user links this folder: in Acta, or with `acta link` in their own terminal";

/**
 * Whose `folder` is for a session of project `projectId`. The deepest folders
 * around it say so, then those around the main checkout of its worktree, as for
 * a session there. One that holds a folder of another project is that one's too:
 * a link above a worktree would take its sessions.
 */
async function whose(store: Store, folder: string, projectId: number): Promise<"own" | "other" | "free"> {
  // Those of what is in the trash too: put back, it finds its folder as it was.
  const all = allFolders(store);
  const isOther = (f: { projectId: number }) => f.projectId !== projectId;
  const isLinked = all.some((f) => !isOther(f) && samePath(f.path, folder));
  if (!isLinked && all.some((f) => isOther(f) && contains(currentOs, folder, f.path) !== null)) return "other";
  for (const at of await lookupDirs(folder)) {
    const around = all.flatMap((f) => {
      const depth = contains(currentOs, f.path, at);
      return depth === null ? [] : [{ projectId: f.projectId, depth }];
    });
    const deepest = Math.max(...around.map((f) => f.depth));
    const nearest = around.filter((f) => f.depth === deepest);
    if (nearest.length > 0) return nearest.some(isOther) ? "other" : "own";
  }
  return "free";
}

/**
 * What an agent may link: a folder of no other project, to its session's. A
 * folder is what gives a session its project, so an agent never picks one that
 * exists, nor gets one from the directory its shell is in: when that alone says
 * the project, the folder must be in it already. A first project is made as for
 * anyone.
 */
async function agentsOwner(cli: Cli, folder: string, given: Owner | undefined): Promise<Owner> {
  const agent = await agentHere(cli);
  const { store, session } = agent;
  const { projectId } = session;
  if (projectId === null) {
    if (given || projects(store).length > 0) throw invalid(NOT_LINKED);
    return defaultOwner(store, folder);
  }
  const owner = checkOwner(agent, given ?? { level: "project", id: projectId });
  const found = await whose(store, folder, projectId);
  if (found === "other") throw invalid(`it is linked to another project, or holds a folder that is; ${NOT_YOURS}`);
  if (found === "free" && projectOfSession(store) === null) throw invalid(NOT_YOURS);
  return owner;
}

interface LinkOptions extends OwnerOptions {
  add: boolean;
  "keep-auto-memory": boolean;
}

async function link(cli: Cli, folder: string, options: LinkOptions): Promise<void> {
  const store = cli.store();
  const [given, second] = ownersGiven(options);
  if (second) throw invalid("pass one of --topic, --epic or --project");
  const owner = isAgent(author()) ? await agentsOwner(cli, folder, given) : (given ?? defaultOwner(store, folder));
  placeOfOwner(store, owner);
  const known = folders(store, owner).find((f) => samePath(f.path, folder));
  const id = known?.id ?? addFolder(store, { owner, path: folder }, author());
  if (!options.add) reorder(store, { record: { kind: "folder", id }, index: 0 }, author());
  const role = options.add ? "additional" : "primary";
  cli.print(
    known
      ? `ok ${folder} already linked to ${ownerId(owner)} (${role})`
      : `ok linked ${folder} to ${ownerId(owner)} (${role})`,
  );
  // Linked by another agent: Claude Code may not even be here.
  if (options["keep-auto-memory"] || (agentIn(process.env) ?? "claude") !== "claude") return;
  try {
    if (await autoMemoryOff(store, folder)) {
      cli.print(
        `Claude Code's auto memory is now off in this folder (${LOCAL_SETTINGS}), so durable memory goes to Acta. Undo: acta link --remove, or --keep-auto-memory.`,
      );
    }
  } catch (error) {
    cli.print(`auto memory left as is: ${(error as Error).message}`);
  }
}

async function unlink(cli: Cli, folder: string, options: OwnerOptions): Promise<void> {
  const store = cli.store();
  const [wanted] = ownersGiven(options);
  const own = isAgent(author()) ? projectOf(await agentHere(cli)) : null;
  const linked = foldersAt(store, folder).filter(
    ({ owner, projectId }) =>
      (own === null || projectId === own) && (!wanted || (owner.level === wanted.level && owner.id === wanted.id)),
  );
  for (const { id } of linked) moveToTrash(store, { kind: "folder", id }, author());
  cli.print(
    linked.length === 0
      ? `${folder} is not linked${own === null ? "" : ` to ${ownerId({ level: "project", id: own })}`}`
      : `ok unlinked ${folder} from ${linked.map(({ owner }) => ownerId(owner)).join(", ")}`,
  );
  if (foldersAt(store, folder).length > 0) return;
  if ((await removeSettings(store, folder)).written > 0) {
    cli.print(`Acta's entries are out of ${LOCAL_SETTINGS}: auto memory back on, commits manual.`);
  }
}

/** The folders attached in Acta: no path on a command line. Nothing is attached or moved. */
async function linkAttached(cli: Cli, options: OwnerOptions, keepAutoMemory: boolean): Promise<void> {
  const store = cli.store();
  const [given] = ownersGiven({ project: options.project });
  if (given) placeOfOwner(store, given);
  const agent = isAgent(author()) ? await agentHere(cli) : null;
  const project = agent ? checkOwner(agent, given ?? { level: "project", id: projectOf(agent) }) : given;
  const done = await autoMemoryOffWhereAttached(store, project?.id ?? null, { keep: keepAutoMemory });
  const parts = [
    `ok ${done.folders} attached folder(s)`,
    ...(done.off > 0 ? [`auto memory turned off in ${done.off}`] : []),
    ...(done.missing > 0 ? [`${done.missing} not on this computer`] : []),
    ...(done.failed > 0 ? [`${done.failed} left as is (settings not readable)`] : []),
  ];
  cli.print(parts.join(" · "));
}

// ---- acta folders ----

const MODE_WORDS: Record<CommitMode, string> = {
  manual: "manual commits",
  commit: "commit automatically",
  push: "commit and push automatically",
};

function pageArg(agent: Agent, text: string | undefined): Owner {
  if (text === undefined) return agent.session.focus ?? { level: "project", id: projectOf(agent) };
  const owner = parseOwner(text);
  if (!owner) throw invalid("id must be T-n, E-n or P-n");
  if (!ifThere(() => placeOfOwner(agent.store, owner))) throw notFound(ownerId(owner));
  return inReach(agent, owner);
}

/** A page sees few folders. */
const LIST_CHARS = 4_000;

async function listFolders({ store }: Agent, page: Owner): Promise<string> {
  const seen = visibleFolders(store, page);
  const name = ownerId(page);
  if (seen.length === 0) return `${name} has no folders. Attach one in Acta or with acta link.`;
  const isOwn = (origin: Owner) => origin.level === page.level && origin.id === page.id;
  const plan = await planFolders(seen.map((f) => ({ path: f.folder.path, own: isOwn(f.origin), active: f.active })));
  const out = new Text(LIST_CHARS);
  out.line(
    `${name} sees ${plural(seen.length, "folder")} (* active). The active folder and commit modes are set in Acta.`,
  );
  out.openFence();
  for (const [i, { folder, origin, active }] of seen.entries()) {
    const parts = [
      `${active ? "*" : " "} ${i + 1} ${folderName(folder)}`,
      ...(isOwn(origin) ? [] : [`from ${ownerId(origin)}`]),
      ...(await folderState(store, page, folder.path, plan)),
      folder.path,
    ];
    if (!out.line(parts.join(" · "))) break;
  }
  return out.finish();
}

async function folderState(store: Store, page: Owner, folder: string, plan: FolderPlan): Promise<string[]> {
  if (plan.notFound.includes(folder)) return ["not found"];
  const parts = plan.otherCheckouts.includes(folder) ? ["not opened: another checkout of the same repository"] : [];
  const git = await inspect(folder);
  if (!git) return parts;
  const { rules, from } = effectiveRules(store, page, folder);
  const words = [
    MODE_WORDS[rules.mode],
    ...(isAutomatic(rules) && rules.as_user ? ["in your name"] : []),
    ...(isAutomatic(rules) && rules.on_default ? ["also on the default branch"] : []),
  ].join(", ");
  return [
    ...parts,
    git.branch ? `git ${git.branch}` : "git, detached",
    from ? `${words} (set on ${ownerId(from)})` : words,
  ];
}

function activeFolder({ store }: Agent, page: Owner, wanted: string | undefined): string {
  const seen = visibleFolders(store, page);
  const name = ownerId(page);
  if (wanted === undefined) {
    const at = seen.findIndex(({ active }) => active);
    const active = seen[at]?.folder;
    if (!active) return `${name} has no folders.`;
    return `${name} active folder:\n${new Fence().wrap(`${at + 1} ${folderName(active)} · ${active.path}`)}`;
  }
  onlyTheUser("The active folder is set by the user in Acta.");
  const isDefault = wanted.trim().toLowerCase() === "default";
  const folderId = isDefault ? null : pickFolder(seen, wanted.trim());
  setActiveFolder(store, { owner: page, folderId }, author());
  const now = visibleFolders(store, page).find(({ active }) => active)?.folder;
  return `ok ${name} active folder: ${now ? folderName(now) : ""}${isDefault ? " (default)" : ""}. A running session keeps its folder until restarted.`;
}

function pickFolder(seen: ReturnType<typeof visibleFolders>, wanted: string): number {
  const byNumber = /^\d+$/.test(wanted) ? seen[Number(wanted) - 1] : undefined;
  const named = seen.filter(({ folder }) => folderName(folder).toLowerCase() === wanted.toLowerCase());
  const found = byNumber ?? (named.length === 1 ? named[0] : undefined);
  if (!found) {
    throw invalid("FOLDER is a number from acta folders list, a name the page sees once, or default");
  }
  return found.folder.id;
}

async function setCommitMode(
  cli: Cli,
  [mode = "", given]: readonly string[],
  options: { "as-me": boolean; "on-default": boolean },
): Promise<void> {
  onlyTheUser("Commit modes are set by the user in Acta.");
  const wanted = oneOf("mode", mode.toLowerCase() as CommitMode, COMMIT_MODES);
  const store = cli.store();
  const folder = await folderArg(given);
  const rows = foldersAt(store, folder);
  if (rows.length === 0) throw invalid("this folder is not attached; run acta link first");
  const automatic = isAutomatic({ mode: wanted });
  const git = await inspect(folder);
  if (automatic && !git) throw invalid("commit modes apply to folders in a git repository");
  // The same at every level it is attached at; its settings file follows.
  const asUser = options["as-me"] || null;
  const onDefault = options["on-default"] && automatic;
  store.write(() => {
    for (const { id } of rows) setCommitSettings(store, { id, mode: wanted, asUser, onDefault }, author());
  });
  const { tracked, userKept } = await syncFolder(store, folder);
  const rules = rulesOf(store, foldersAt(store, folder));
  const main = automatic ? git?.defaultBranch : null;
  const words = [
    MODE_WORDS[wanted],
    ...(rules.as_user ? ["in your name"] : []),
    ...(main ? [`${rules.on_default ? "also" : "not"} on ${main}`] : []),
  ];
  cli.print(`ok ${folder}: ${words.join(", ")}`);
  if (tracked) cli.print(`${LOCAL_SETTINGS} is tracked by git: Claude Code will ask before each commit.`);
  if (userKept.length > 0) cli.print(`your own settings decide: ${userKept.join(", ")}`);
}

const PAGE = { id: { type: "text", value: "ID", about: "T-n, E-n or P-n (default: the focus)" } } as const;

export const FOLDER_COMMANDS: Record<string, Command> = {
  link: command({
    about: "Attach a folder (default: this repository) to a project, an epic or a topic",
    args: "[path]",
    options: {
      project: { type: "text", value: "P-n", about: "Default when there is one project" },
      epic: { type: "text", value: "E-n", about: "Attach it to an epic" },
      topic: { type: "text", value: "T-n", about: "Attach it to a topic" },
      add: { type: "flag", about: "As an additional folder, not the primary one" },
      remove: { type: "flag", about: "Detach the folder" },
      "keep-auto-memory": { type: "flag", about: "Leave Claude Code's auto memory on in this folder" },
      attached: { type: "flag", about: "Prepare the folders already attached in Acta, of --project or all" },
    },
    async run(cli, [given], options) {
      if (options.attached) {
        if (given !== undefined || options.epic || options.topic || options.remove) {
          throw invalid("--attached takes --project and --keep-auto-memory only");
        }
        return linkAttached(cli, options, options["keep-auto-memory"]);
      }
      const folder = await folderArg(given);
      return options.remove ? unlink(cli, folder, options) : link(cli, folder, options);
    },
  }),
  "folders list": command({
    about: "The folders a page sees (default: the focus), numbered, the active one marked",
    args: "[id]",
    async run(cli, [id]) {
      const agent = await agentHere(cli);
      cli.print(await listFolders(agent, pageArg(agent, id)));
    },
  }),
  "folders active": command({
    about: "Show the page's active folder, or set it: a number from list, a name, or default",
    args: "[folder]",
    options: PAGE,
    async run(cli, [folder], { id }) {
      const agent = await agentHere(cli);
      cli.print(activeFolder(agent, pageArg(agent, id), folder));
    },
  }),
  "folders commit": command({
    about: "Set an attached folder's commit mode: manual, commit or push (automatically)",
    args: "<mode> [path]",
    options: {
      "as-me": { type: "flag", about: "Commit in my name, without Co-Authored-By Claude" },
      "on-default": { type: "flag", about: "Also commit and push automatically on the default branch" },
    },
    run: setCommitMode,
  }),
};

/** For `acta setup --remove`: auto memory back on and the commit rules out, wherever Acta wrote them. */
export async function restoreFolders(store: Store): Promise<string | null> {
  const { written, kept } = await removeSettings(store);
  if (written + kept === 0) return null;
  const left = kept > 0 ? `; ${kept} left as they were (changed since, or not on this computer)` : "";
  return `back on in ${written} folder(s)${left}`;
}
