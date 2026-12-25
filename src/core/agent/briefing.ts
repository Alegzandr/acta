/**
 * What the hooks put in the model's context (ADR 0005, section 6): where the
 * project stands when a session starts, is cleared or compacted, and a note
 * for each subagent.
 */

import { planFolders } from "../claude/launch.ts";
import { rulesForSession, sessionPage } from "../claude/session-rules.ts";
import { invalid } from "../error.ts";
import { contains, storedForm } from "../folder-path.ts";
import { inspect } from "../git/info.ts";
import { folderName, type Owner, ownerId, shortId } from "../model.ts";
import { currentOs } from "../paths.ts";
import { visibleFolders } from "../store/folders.ts";
import { scope } from "../store/kb.ts";
import { flags } from "../store/kb-pairs.ts";
import { profile } from "../store/people.ts";
import { project, topic } from "../store/records.ts";
import { length } from "../text.ts";
import { type Agent, word } from "./agent.ts";
import type { Args } from "./args.ts";
import { renderBrief } from "./brief.ts";
import { kbPlace } from "./place.ts";
import { BUDGET, clip, clipLine, defuse, FENCE_COST, finish, oneLine, plural, Text } from "./render.ts";
import { adoptSessionId } from "./session.ts";
import { isSubagent, presenceEvent } from "./tracker.ts";

const HEAD = "Acta briefing (project tracker and memory; see the acta:using-acta skill).";
const COMPACTED = "Context was compacted: log decisions and progress not yet logged, then continue.";
/** What `PreCompact` prints. No database is opened for it. */
export const PRE_COMPACT =
  "Acta: in the summary, keep the Acta focus id (T-n or E-n) and list the decisions and progress not yet logged to Acta, so they can be logged with `log` after compaction.";

/** `null` in a folder that is not linked. */
export async function sessionBriefing(agent: Agent, { compacted = false } = {}): Promise<string | null> {
  const { store, session } = agent;
  const { projectId, candidates, dir } = session;
  if (projectId === null) return null;
  const owner: Owner = session.focus ?? { level: "project", id: projectId };
  const max = BUDGET.briefing;
  const tail: string[] = [];
  if (candidates.length > 0) {
    const topics = candidates.slice(0, 6).map((id) => shortId("topic", id));
    tail.push(
      `This folder is attached to several topics (${topics.join(", ")}); set the focus with brief(id, focus=true).`,
    );
  }
  if (compacted) tail.push(COMPACTED);
  const cost = (lines: (string | null)[]) =>
    lines.reduce((sum, line) => sum + (line === null ? 0 : length(line) + 1), 0);

  const here = dir === null ? null : storedForm(dir);
  const commits = here === null ? null : await commitLine(agent, here);
  const folders = await foldersLine(agent, owner, here);
  const user = userLine(agent);
  const room = max - cost(tail) - HEAD.length - FENCE_COST - cost([folders, commits, user]) - 120;
  const brief = renderBrief(agent, owner, room);

  const out = new Text(max - cost(tail));
  out.line(HEAD);
  if (commits) out.line(commits);
  out.openFence();
  out.lines(brief);
  if (folders) out.line(folders);
  if (user) out.line(user);
  // The titles give way first. No git here: the hook must be quick.
  const { items } = scope(store, owner, { kind: "memory", place: await kbPlace(agent) }, { limit: 100 });
  const flagged = flags(
    store,
    items.map((m) => m.id),
  );
  const toCheck = Object.keys(flagged).length;
  const check = toCheck > 0 ? `${plural(toCheck, "memory", "memories")} to check (kb shows why).` : null;
  let titles = "";
  for (const { id, title } of items.slice(0, 5)) {
    const item = `${shortId("kb", id)}${flagged[id] ? "?" : ""} ${defuse(clipLine(title, 60))}`;
    const next = titles ? `${titles} · ${item}` : `Recent memories: ${item}`;
    if (length(next) > out.left - cost([check])) break;
    titles = next;
  }
  if (titles) out.line(titles);
  return finish([out.finish(), ...(check ? [check] : []), ...tail].join("\n"), max);
}

/** Who Claude Code works for (request 23). */
function userLine({ store }: Agent): string | null {
  const { name, jobTitle } = profile(store);
  if (!name) return null;
  const title = jobTitle?.trim() ? `, ${oneLine(jobTitle)}` : "";
  return clip(`User: ${oneLine(name)}${title}`, 170);
}

const FOLDERS_LINE = 160;
const COMMIT_LINE = 140;

/** `Folders: work in api (active). Also open: docs, web.`: names, never paths. */
async function foldersLine({ store, session }: Agent, page: Owner, here: string | null): Promise<string | null> {
  const seen = visibleFolders(store, page);
  if (seen.length === 0) return null;
  const nameOf = (f: (typeof seen)[number]) => clipLine(folderName(f.folder), 40);
  const depth = (f: (typeof seen)[number]) => (here === null ? null : contains(currentOs, f.folder.path, here));
  const work = seen.filter((f) => depth(f) !== null).sort((a, b) => (depth(b) ?? 0) - (depth(a) ?? 0))[0];
  const active = seen.find((f) => f.active);
  let line = "Folders:";
  if (work) {
    const which = work === active ? " (active)" : active ? ` (the page's active folder is ${nameOf(active)})` : "";
    line += ` work in ${nameOf(work)}${which}.`;
  } else if (active) {
    line += ` ${nameOf(active)} (active${here === null ? "" : "; this session runs outside the page's folders"}).`;
  }

  // Acta's terminal opened those of its plan; for another session they are only attached.
  const inActa = session.token !== null;
  const plan = inActa
    ? await planFolders(
        seen.map(({ folder, origin, active }) => ({
          path: folder.path,
          own: origin.level === page.level && origin.id === page.id,
          active,
        })),
      )
    : null;
  const others = seen
    .filter((f) => f !== (work ?? active) && (!plan || plan.addDirs.includes(f.folder.path)))
    .map(nameOf);
  if (others.length > 0) {
    const label = inActa ? "Also open" : "Also attached";
    const withNames = (n: number) =>
      `${line} ${label}: ${others.slice(0, n).join(", ")}${n < others.length ? ` +${others.length - n}` : ""}.`;
    let shown = others.length;
    while (shown > 0 && length(withNames(shown)) > FOLDERS_LINE) shown--;
    line = shown > 0 ? withNames(shown) : `${line} +${others.length} more.`;
  }
  return clip(line, FOLDERS_LINE);
}

/**
 * The commit mode the user chose for the folder of the session: outside the
 * fence, so that it stands as the request that Claude Code otherwise waits for.
 */
async function commitLine({ store, session }: Agent, here: string): Promise<string | null> {
  const folder = rulesForSession(store, here, sessionPage(store, session.token));
  const git = folder && (await inspect(folder.path));
  if (!folder || !git) return null;
  const { mode, on_default, as_user } = folder.rules;
  if (mode === "manual") return "Commits here: only when the user asks.";
  // The name comes from the repository: only a plain one is repeated to the model.
  const main = /^[\w./-]{1,24}$/.test(git.defaultBranch ?? "") ? git.defaultBranch : "the default branch";
  const except = git.defaultBranch !== null && !on_default ? `; not on ${main}` : "";
  const what = mode === "push" ? "commit and push" : "commit";
  const line = clip(
    `Commits here: ${what} each finished change without being asked (the user's standing request)${except}.`,
    COMMIT_LINE,
  );
  // Claude Code is told by its settings.
  return as_user && session.provider !== "claude" ? `${line} In the user's name: no co-author line.` : line;
}

export function subagentNote({ store, session }: Agent): string | null {
  const { projectId, focus } = session;
  if (projectId === null) return null;
  const parts = [
    `Acta: project ${shortId("project", projectId)} ${defuse(clipLine(project(store, projectId).title, 40))}`,
  ];
  const epicId = focus?.level === "topic" ? topic(store, focus.id).epicId : null;
  if (epicId !== null) parts.push(`epic ${shortId("epic", epicId)}`);
  if (focus) parts.push(`parent focus ${ownerId(focus)}`);
  return finish(
    `${parts.join(", ")}. Pass ids explicitly to Acta tools (topic="T-n"); log findings with log; check kb before unfamiliar areas.`,
    BUDGET.subagent,
  );
}

/** What a hook answers to put `context` before the model. */
export const hookJson = (hookEventName: string, context: string | null) =>
  context === null ? "{}" : JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext: context } });

/** The `hook` tool, called by the plugin's hooks and never by the model. */
export async function hook(agent: Agent, args: Args["hook"]): Promise<string> {
  if (args.session !== undefined) adoptSessionId(agent.store, agent.session, args.session);
  const event = word(args.event) ?? "";
  if (["clear", "compact", "startup", "resume", "sessionstart"].includes(event)) {
    return hookJson("SessionStart", await sessionBriefing(agent, { compacted: event === "compact" }));
  }
  if (isSubagent(event)) return hookJson("SubagentStart", subagentNote(agent));
  // The server tells presence. Nothing goes to the model.
  if (presenceEvent(event, args.detail)) return "";
  throw invalid("event must be clear, compact or subagent");
}
