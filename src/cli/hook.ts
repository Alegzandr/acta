/**
 * `acta hook <event>`: what the plugin runs as a command (ADR 0005, section 6).
 * It runs in every repository: unless Acta's variables or the index of linked
 * folders say otherwise, it ends before the key store and the database. A hook
 * never disturbs a session: whatever goes wrong, it prints nothing and exits
 * with 0, except the guard of commits, which then refuses (ADR 0011).
 */
import { hookJson, PRE_COMPACT, sessionBriefing } from "../core/agent/briefing.ts";
import { type Launch, launchFromEnv, resolveSession, saveSessionDir, worthOpening } from "../core/agent/session.ts";
import { presenceEvent, Tracker } from "../core/agent/tracker.ts";
import { PLUGIN, SERVERS } from "../core/claude/plugin.ts";
import { placeForGuard, sessionPage } from "../core/claude/session-rules.ts";
import { alias } from "../core/git/actions.ts";
import {
  FAIL_CLOSED,
  type Session as GuardSession,
  isPermitted,
  judge,
  needsCheck,
  type Verdict,
  verdictJson,
} from "../core/git/guard.ts";
import { isProvider, type Provider } from "../shared/providers.ts";
import { type Cli, readInput } from "./cli.ts";

/** Hooks are given little, and must not wait on an input that does not end. */
const INPUT_BYTES = 1 << 20;

interface Input {
  session_id?: string;
  cwd?: string;
  source?: string;
  tool_name?: string;
  tool_input?: { command?: string };
}

function parse(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** What Gemini sends, in the words of the other two. */
interface GeminiInput {
  conversationId?: string;
  /** Another one than its own in a subagent. */
  rootConversationId?: string;
  cwd?: string;
  workspacePaths?: string[];
  invocationNum?: number;
  toolCall?: { name?: string; args?: { CommandLine?: string; Cwd?: string; ServerName?: string } };
}

export async function runHook(
  cli: Cli,
  [event = ""]: readonly string[],
  options: { for?: string } = {},
): Promise<void> {
  const agent = isProvider(options.for) ? options.for : "claude";
  let answer: string | null = null;
  try {
    const input = parse(await readInput(INPUT_BYTES));
    answer = await (agent === "gemini" ? answerToGemini(cli, event, input) : answerTo(cli, event, input, agent));
  } catch {
    // Said above.
  }
  // Gemini reads JSON from every hook.
  if (answer ?? agent === "gemini") cli.print(answer ?? "{}");
}

/** What the hook prints, or null for nothing. */
export async function answerTo(
  cli: Cli,
  event: string,
  input: Input,
  agent: Provider = "claude",
): Promise<string | null> {
  const env = launchFromEnv(process.env, process.cwd(), agent);
  const launch: Launch = { ...env, dir: input.cwd ?? env.dir, sessionId: input.session_id ?? env.sessionId };
  const command = input.tool_input?.command ?? "";
  switch (event) {
    case "pre-git": {
      const verdict = await guard(cli, command, launch);
      // Codex cannot be made to ask from here. It asks by its own rules: no rule of Acta's lets a commit through there.
      return verdict && (agent === "claude" || verdict.decision === "deny") ? verdictJson(verdict) : null;
    }
    case "permission":
      return input.tool_name === "Bash" && (await permitted(cli, command, launch)) ? ALLOWED : null;
    case "pre-compact":
      return (await worthOpening(launch, cli.dataDir())) ? PRE_COMPACT : null;
    case "session-start": {
      const text = await briefing(cli, launch, input.source === "compact");
      return text === null ? null : hookJson("SessionStart", text);
    }
    // The guard's own, for the process it starts: no answer is a refusal there.
    case "judge": {
      const { command, launch, project } = input as unknown as Judged;
      return JSON.stringify({ verdict: await judge(command, folders(cli, launch, project)) });
    }
    default:
      return null;
  }
}

const ALLOWED = JSON.stringify({
  hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } },
});
/** Acta's own servers, as Gemini names them: their tools never ask, as in Claude Code. */
const OURS = Object.keys(SERVERS).map((name) => `${PLUGIN}_${name}`);

export async function answerToGemini(cli: Cli, event: string, input: GeminiInput): Promise<string | null> {
  const env = launchFromEnv(process.env, process.cwd(), "gemini");
  const id = input.conversationId ?? env.sessionId;
  const dir = input.workspacePaths?.[0] ?? input.cwd ?? null;
  const launch: Launch = { ...env, dir, sessionId: id };
  const own = !input.rootConversationId || input.rootConversationId === id;
  const { args } = input.toolCall ?? {};
  const decision = (decision: string, reason?: string) => JSON.stringify({ decision, ...(reason && { reason }) });
  switch (event) {
    case "session-start": {
      const text = await briefing(cli, launch, false);
      if (text !== null && own) await presence(cli, launch, null);
      return text === null ? null : JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: text } }] });
    }
    case "prompt":
    case "stop":
      // One turn calls the model many times: the first says that it works.
      if (!own || (event === "prompt" && input.invocationNum)) return null;
      if (await worthOpening(launch, cli.dataDir())) await presence(cli, launch, event);
      return null;
    case "pre-git": {
      const command = args?.CommandLine ?? "";
      const at = { ...launch, dir: args?.Cwd || dir };
      const verdict = await guard(cli, command, at, dir);
      if (verdict) return decision(verdict.decision, verdict.reason);
      return (await permitted(cli, command, at)) ? decision("auto_approve") : null;
    }
    case "acta-tool":
      return OURS.includes(args?.ServerName ?? "") ? decision("auto_approve") : null;
    default:
      return null;
  }
}

/** Null in a folder that is not linked. */
async function briefing(cli: Cli, launch: Launch, compacted: boolean): Promise<string | null> {
  if (!(await worthOpening(launch, cli.dataDir()))) return null;
  const store = cli.store();
  const session = await resolveSession(store, launch, launch.provider);
  return sessionBriefing({ store, session }, { compacted });
}

/** Gemini calls no server from its hooks: they write where the session works and what it does themselves. */
async function presence(cli: Cli, launch: Launch, event: string | null): Promise<void> {
  const store = cli.store();
  if (launch.sessionId && launch.dir) saveSessionDir(store, launch.sessionId, launch.dir);
  const tracker = Tracker.start(store, await resolveSession(store, launch, launch.provider));
  const seen = event && presenceEvent(event);
  if (seen) tracker?.on(seen);
  tracker?.release();
}

const ELSEWHERE: Launch = {
  ...{ provider: "claude", dir: null, sessionId: null, token: null, instance: null },
  ...{ project: null, epic: null, topic: null },
};

interface Judged {
  command: string;
  launch: Launch;
  project: string | null;
}

/**
 * Each commit or push is judged in the folder it acts in, by the rules of the
 * session's page. It denies, asks or says nothing; it never allows.
 */
async function guard(
  cli: Cli,
  command: string,
  launch: Launch,
  project = (launch.provider === "claude" && process.env.CLAUDE_PROJECT_DIR) || null,
): Promise<Verdict | null> {
  if (!needsCheck(command)) return null;
  // The folder the session started in holds the allow rules: it counts as much
  // as the one its shell is in now.
  const linked =
    (await worthOpening(launch, cli.dataDir())) ||
    (project !== null && (await worthOpening({ ...ELSEWHERE, dir: project }, cli.dataDir())));
  if (!linked || launch.dir === null) return null;
  try {
    // A hook that runs out of time does not hold the command: it must answer before.
    if (cli.mayWait()) {
      const said = cli.apart(["hook", "judge"], JSON.stringify({ command, launch, project } satisfies Judged));
      return (JSON.parse(said ?? "") as { verdict: Verdict | null }).verdict;
    }
    return await judge(command, folders(cli, launch, project));
  } catch {
    return FAIL_CLOSED;
  }
}

/** Whether the user lets an agent do it unasked: only what it surely is, in a folder that says so. */
async function permitted(cli: Cli, command: string, launch: Launch): Promise<boolean> {
  if (!/^\s*git\s/.test(command) || launch.dir === null) return false;
  if (!(await worthOpening(launch, cli.dataDir()))) return false;
  return isPermitted(command, folders(cli, launch, null));
}

function folders(cli: Cli, launch: Launch, project: string | null): GuardSession {
  const store = cli.store();
  const cwd = launch.dir ?? "";
  // The token alone says the page: a session can change the variables of its focus.
  const session = sessionPage(store, launch.token);
  return {
    ...{ cwd, start: project ?? cwd, alias },
    place: (dir) => placeForGuard(store, dir, session).catch(() => ({ kind: "unreadable" })),
  };
}
