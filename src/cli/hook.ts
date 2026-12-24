/**
 * `acta hook <event>`: what the plugin runs as a command (ADR 0005, section 6).
 * It runs in every repository: unless Acta's variables or the index of linked
 * folders say otherwise, it ends before the key store and the database. A hook
 * never disturbs a session: whatever goes wrong, it prints nothing and exits
 * with 0, except the guard of commits, which then refuses (ADR 0011).
 */
import { hookJson, PRE_COMPACT, sessionBriefing } from "../core/agent/briefing.ts";
import { type Launch, launchFromEnv, resolveSession, worthOpening } from "../core/agent/session.ts";
import { placeForGuard, sessionPage } from "../core/claude/session-rules.ts";
import { alias } from "../core/git/actions.ts";
import { FAIL_CLOSED, judge, needsCheck, verdictJson } from "../core/git/guard.ts";
import { type Cli, readInput } from "./cli.ts";

/** Hooks are given little, and must not wait on an input that does not end. */
const INPUT_BYTES = 1 << 20;

interface Input {
  session_id?: string;
  cwd?: string;
  source?: string;
  tool_input?: { command?: string };
}

function parse(text: string): Input {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null ? value : {};
  } catch {
    return {};
  }
}

export async function runHook(cli: Cli, [event]: readonly string[]): Promise<void> {
  try {
    const answer = await answerTo(cli, event ?? "", parse(await readInput(INPUT_BYTES)));
    if (answer) cli.print(answer);
  } catch {
    // Said above.
  }
}

/** What the hook prints, or null for nothing. */
export async function answerTo(cli: Cli, event: string, input: Input): Promise<string | null> {
  const env = launchFromEnv();
  const launch: Launch = { ...env, dir: input.cwd ?? env.dir, sessionId: input.session_id ?? env.sessionId };
  switch (event) {
    case "pre-git":
      return guard(cli, input.tool_input?.command ?? "", launch);
    case "pre-compact":
      return (await worthOpening(launch, cli.dataDir())) ? PRE_COMPACT : null;
    case "session-start": {
      if (!(await worthOpening(launch, cli.dataDir()))) return null;
      const store = cli.store();
      const session = await resolveSession(store, launch, "claude");
      const text = await sessionBriefing({ store, session }, { compacted: input.source === "compact" });
      return text === null ? null : hookJson("SessionStart", text);
    }
    default:
      return null;
  }
}

const ELSEWHERE: Launch = {
  ...{ dir: null, sessionId: null, token: null, instance: null },
  ...{ project: null, epic: null, topic: null },
};

/**
 * Each commit or push is judged in the folder it acts in, by the rules of the
 * session's page. It denies, asks or says nothing; it never allows.
 */
async function guard(cli: Cli, command: string, launch: Launch): Promise<string | null> {
  if (!needsCheck(command)) return null;
  const project = process.env.CLAUDE_PROJECT_DIR || null;
  // The folder the session started in holds the allow rules: it counts as much
  // as the one its shell is in now.
  const linked =
    (await worthOpening(launch, cli.dataDir())) ||
    (project !== null && (await worthOpening({ ...ELSEWHERE, dir: project }, cli.dataDir())));
  if (!linked || launch.dir === null) return null;
  try {
    const store = cli.store();
    // The token alone says the page: a session can change the variables of its focus.
    const session = sessionPage(store, launch.token);
    const verdict = await judge(command, {
      ...{ cwd: launch.dir, start: project ?? launch.dir, alias },
      place: (dir) => placeForGuard(store, dir, session).catch(() => ({ kind: "unreadable" })),
    });
    return verdict && verdictJson(verdict);
  } catch {
    return verdictJson(FAIL_CLOSED);
  }
}
