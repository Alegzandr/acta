/**
 * Ready for the agents (ADR 0013): what was found on this computer, in memory
 * only, and the installs that the user confirmed. The agents that are on and
 * their sign-in are looked for once after a launch, all the tools when the block is shown, after
 * an install, or when a session it opened ends. After the first look, Claude
 * Code is updated without asking, unless the user turned that off.
 */
import os from "node:os";
import { plainLaunch } from "../core/claude/launch.ts";
import { resolveAgent } from "../core/claude/program.ts";
import {
  type Choice,
  commandText,
  installChoice,
  managerOf,
  type Plan,
  updateChoice,
  wingetInstead,
} from "../core/prereqs/commands.ts";
import {
  anyGithubRemote,
  checkFailures,
  type Detection,
  detect,
  detectAgents,
  detectTool,
  locate,
  type Machine,
  platformOf,
  thisMachine,
} from "../core/prereqs/detect.ts";
import { LOG_LINES, runInstall } from "../core/prereqs/installer.ts";
import { nothingNewer, updatesTurnedOff } from "../core/prereqs/launch-update.ts";
import { type Platform, TOOL_COMMANDS, TOOL_NAMES, TOOLS, type Tool } from "../core/prereqs/tools.ts";
import { runWithin } from "../core/process.ts";
import type { Provider } from "../shared/providers.ts";
import {
  busyTool,
  type Failure,
  type Job,
  NOTHING_CHECKED,
  type ReadyRow,
  type ReadyState,
  rowOf,
  signedInBy,
  signInRow,
  type Wait,
} from "../shared/ready.ts";
import { errorKind, log } from "./log.ts";
import type { Once } from "./sessions.ts";

const RECENT_MS = 10_000;
/** The lines of a talkative installer reach the page together. */
const LOG_MS = 250;
const APPLE_MS = 60_000;
/** Between the end of the last session and an update that replaces its program: one that restarts comes back sooner. */
const QUIET_MS = 30_000;
/** A session waits this long for such an update, then starts with what is there. */
const REPLACED_MS = 60_000;

export interface ReadyHost {
  /** Those that are on. */
  agents(): readonly Provider[];
  folders(): string[];
  changed(state: ReadyState): void;
  /** A session of no project that runs one thing. Null at the limit. */
  session(once: Once): string | null;
  /** The user lets Acta update Claude Code when it starts. */
  updates(): boolean;
  /** Claude Code runs or is about to, in Acta or in another terminal. */
  claudeRuns(): boolean;
  /** What a program needs to reach the internet, as in Acta's terminal. */
  environment(): Promise<Record<string, string>>;
  machine?(): Promise<Machine>;
}

export class ReadyDesk {
  readonly #host: ReadyHost;
  readonly #machine: () => Promise<Machine>;
  #state: ReadyState = NOTHING_CHECKED;
  #checking: Promise<void> | null = null;
  /** Something changed while a check ran: another follows it. */
  #again = false;
  #checkedAt = Number.NEGATIVE_INFINITY;
  #publishing: NodeJS.Timeout | null = null;
  /** Claude Code was not updated yet since Acta started. */
  #owed = false;
  #updating: Promise<void> | null = null;
  /** Its last lines, and who reads them: the user's own update, asked for meanwhile. */
  #said: string[] = [];
  #hears: ((line: string) => void) | null = null;
  /** While a package manager puts the new program in the place of the old one, and not for longer than a session waits. */
  #replacing: Promise<void> | null = null;
  #quiet: NodeJS.Timeout | undefined;

  /** In development only a made-up computer is updated, never the developer's own. */
  readonly #updatesAlone: boolean;

  constructor(host: ReadyHost, development: boolean) {
    this.#host = host;
    this.#updatesAlone = !development || process.env.ACTA_DEV_PREREQS_PATH !== undefined;
    this.#machine = host.machine ?? (() => thisMachine(development));
  }

  get state(): ReadyState {
    return this.#state;
  }
  /** An install has no cancel: quitting asks first. */
  get installing(): string | null {
    const tool = busyTool(this.#state);
    return tool && TOOL_NAMES[tool];
  }

  /** What the status bar says: neither `git` nor `gh` is run. */
  async atLaunch(): Promise<void> {
    try {
      const agents = await detectAgents(await this.#machine(), this.#host.agents());
      // A whole check that ended meanwhile is newer.
      if (this.#checkedAt < 0) this.#set({ agents });
    } catch (error) {
      log(`prereqs: not checked (${errorKind(error)})`);
      return;
    }
    this.#owed = this.#updatesAlone;
    await this.#updateClaude();
  }

  // ---- Claude Code's update when Acta starts (ADR 0013, amendment 2026-12-27) ----

  /** An update that waits for the sessions to end tries again a moment after the last one did. */
  sessionsChanged(): void {
    if (!this.#owed) return;
    clearTimeout(this.#quiet);
    if (!this.#host.claudeRuns()) this.#quiet = setTimeout(() => void this.#updateClaude(), QUIET_MS);
  }

  dispose(): void {
    this.#owed = false;
    clearTimeout(this.#quiet);
  }

  async #updateClaude(): Promise<void> {
    const before = this.#state.agents.claude?.tool;
    if (!this.#owed || this.#updating || !before?.version || !this.#host.updates() || busyTool(this.#state)) return;
    try {
      const machine = await this.#machine();
      const choice = updateChoice("claude", before.kind, await platformOf(machine));
      // npm: Claude Code does it itself. Linux's packages ask for a password.
      if (!("plan" in choice) || choice.plan.runsIn !== "child" || (await updatesTurnedOff(machine))) {
        this.#owed = false;
        return;
      }
      const [started, environment] = await Promise.all([this.#started(choice.plan), this.#host.environment()]);
      if (!this.#owed || !this.#host.updates() || busyTool(this.#state)) return;
      // Its own installer puts each version beside the others. A package manager replaces the program:
      // Windows refuses while it runs, and elsewhere a session would lose what it still reads of it.
      const replaces = before.kind !== "native";
      if (replaces && this.#host.claudeRuns()) return;
      this.#owed = false;
      if (!started) return;
      this.#updating = this.#update(choice.plan, { argv: started.argv, env: { ...started.env, ...environment } });
      if (replaces) this.#holdSessions(this.#updating);
      await this.#updating.finally(() => {
        this.#updating = null;
      });
    } catch (error) {
      log(`prereqs: claude not updated (${errorKind(error)})`);
    }
  }

  async #update(plan: Plan, { argv, env }: { argv: string[]; env: Machine["env"] }): Promise<void> {
    const before = this.#state.agents.claude?.tool.version;
    this.#said = [];
    const line = (text: string) => {
      this.#said.push(text);
      if (this.#said.length > LOG_LINES) this.#said.shift();
      this.#hears?.(text);
    };
    const ended = await runInstall(argv, { env, line });
    if (ended === "no_start") log(failureLine("claude", { why: "no_start" }, "update"));
    else if (ended.code !== 0 && !nothingNewer(plan, ended.code)) {
      log(failureLine("claude", { why: "exit", code: ended.code }, "update"));
    }
    const { row } = await detectTool(await this.#machine(), "claude");
    const { claude } = this.#state.agents;
    if (!claude || !row.version || row.version === before) return;
    this.#set({
      agents: { ...this.#state.agents, claude: { ...claude, tool: row } },
      // A package manager waited until none was open.
      updated: plan.source === "vendor" && this.#host.claudeRuns() ? row.version : null,
    });
    // A check that began before would put the old version back.
    if (this.#checking) void this.check();
  }

  /** One limit for all: an update that hangs delays no session after it. */
  #holdSessions(update: Promise<void>): void {
    let limit: NodeJS.Timeout | undefined;
    const late = new Promise<void>((resolve) => {
      limit = setTimeout(resolve, REPLACED_MS);
    });
    this.#replacing = Promise.race([update.catch(() => {}), late]).finally(() => {
      clearTimeout(limit);
      this.#replacing = null;
    });
  }

  /** Ends once a package manager is done with Claude Code's program, or after a while. */
  async replaced(): Promise<void> {
    await this.#replacing;
  }

  checkSoon(): Promise<void> {
    if (this.#checking) return this.#checking;
    return performance.now() - this.#checkedAt < RECENT_MS ? Promise.resolve() : this.check();
  }

  check(): Promise<void> {
    if (this.#checking) this.#again = true;
    else {
      this.#set({ checking: true });
      this.#checking = this.#checkAll().finally(() => {
        this.#checking = null;
      });
    }
    return this.#checking as Promise<void>;
  }

  async #checkAll(): Promise<void> {
    do {
      this.#again = false;
      try {
        const machine = await this.#machine();
        const [found, platform, github] = await Promise.all([
          detect(machine, this.#host.agents()),
          platformOf(machine),
          anyGithubRemote(this.#host.folders()),
        ]);
        const failed = checkFailures(found);
        if (failed) log(failed);
        this.#checkedAt = performance.now();
        const { distro } = platform;
        this.#set({
          ...{ ...found, github, choices: choicesFor(found, platform), winget: wingetInstead("claude", platform) },
          manager: distro && managerOf(distro).replace("apt-get", "apt"),
          waits: this.#stillWaiting(found),
        });
      } catch (error) {
        log(`prereqs: not checked (${errorKind(error)})`);
      }
    } while (this.#again);
    this.#set({ checking: false });
  }

  /** A wait ends once its row is ready. */
  #stillWaiting(found: Detection) {
    const ready = (row: ReadyRow) => {
      const agent = signedInBy(row);
      return agent ? found.agents[agent]?.signIn.state === "in" : rowOf(found, row as Tool)?.state === "ok";
    };
    const waits = Object.entries(this.#state.waits).filter(([row]) => !ready(row as ReadyRow));
    return Object.fromEntries(waits) as ReadyState["waits"];
  }

  // ---- what the user confirmed ----

  async install(tool: Tool, command: string): Promise<string | null> {
    if (busyTool(this.#state)) return null;
    const choice = this.#state.choices[tool];
    const plans = [choice && "plan" in choice ? choice.plan : null, tool === "claude" ? this.#state.winget : null];
    const plan = plans.find((one) => one && commandText(one) === command);
    if (!plan || plan.runsIn === "copy") return null;
    if (plan.runsIn === "terminal") return this.#inTerminal(tool, TOOL_NAMES[tool], () => this.#spec(plan));
    if (plan.runsIn === "apple") this.#appleWindow(plan);
    else void this.#run(tool, plan);
    return null;
  }

  signIn(agent: Provider): Promise<string | null> {
    return this.#inTerminal(signInRow(agent), TOOL_NAMES[agent], async (searchPath) => {
      const program = await resolveAgent(agent, searchPath);
      return program && plainLaunch(program);
    });
  }

  async #inTerminal(row: ReadyRow, title: string, launch: Once["launch"]): Promise<string | null> {
    const before = this.#state.waits[row];
    if (before?.in === "terminal") return before.session;
    const session = this.#host.session({
      ...{ title, launch },
      ended: () => {
        const { [row]: wait, ...waits } = this.#state.waits;
        // An older session, closed only now, is not the one waited for.
        if (wait?.in === "terminal" && wait.session === session) this.#set({ waits });
        void this.check();
      },
    });
    if (session) this.#wait(row, { in: "terminal", session });
    return session;
  }

  /** The program by its full path: a shell would look in fewer places. */
  async #started({ argv: [name = "", ...args] }: Plan): Promise<{ argv: string[]; env: Machine["env"] } | null> {
    const machine = await this.#machine();
    const program = /[\\/]/.test(name) ? name : await locate(machine, name);
    return program && (await machine.isFile(program)) ? { argv: [program, ...args], env: machine.env } : null;
  }

  async #spec(plan: Plan) {
    const started = await this.#started(plan);
    const [program, ...args] = started?.argv ?? [];
    return program ? { program, args, cwd: os.homedir(), env: {} } : null;
  }

  /** It opens and the command ends at once: the row waits for the window's next focus. */
  #appleWindow(plan: Plan): void {
    this.#wait("git", { in: "macos" });
    this.#started(plan)
      .then((started) => {
        const [program = "", ...args] = started?.argv ?? [];
        return started && runWithin({ program, args }, { limit: APPLE_MS, env: started.env });
      })
      .catch((error) => log(`prereqs: git install not opened (${errorKind(error)})`));
  }

  async #run(tool: Tool, plan: Plan): Promise<void> {
    const lines: string[] = [];
    const update = rowOf(this.#state, tool)?.state === "outdated";
    const job = (part: Partial<Job>) => {
      const before: Job = this.#state.jobs[tool] ?? {
        phase: "running",
        update,
        startedAt: Date.now(),
        failure: null,
        log: [],
      };
      this.#state = { ...this.#state, jobs: { ...this.#state.jobs, [tool]: { ...before, ...part } } };
    };
    job({ phase: "running", update, startedAt: Date.now(), failure: null, log: [] });
    this.#publish();
    const hear = (text: string) => {
      lines.push(text);
      if (lines.length > LOG_LINES) lines.shift();
      if (this.#publishing) return;
      this.#publishing = setTimeout(() => {
        this.#publishing = null;
        job({ log: [...lines] });
        this.#publish();
      }, LOG_MS);
    };
    // The one that Acta began by itself ends first, and may be all it takes.
    if (tool === "claude" && this.#updating) {
      for (const text of this.#said) hear(text);
      this.#hears = hear;
      await this.#updating.catch(() => {});
      this.#hears = null;
    }
    const done = update && rowOf(this.#state, tool)?.state === "ok";
    const failure = done ? null : await this.#installed(tool, plan, hear);
    if (this.#publishing) clearTimeout(this.#publishing);
    this.#publishing = null;
    if (failure) log(failureLine(tool, failure));
    job({ phase: failure ? "failed" : "installed", failure, log: [...lines] });
    this.#publish();
    await this.check();
  }

  async #installed(tool: Tool, plan: Plan, line: (text: string) => void): Promise<Failure | null> {
    try {
      const started = await this.#started(plan);
      const ended = started ? await runInstall(started.argv, { env: started.env, line }) : "no_start";
      if (ended === "no_start") return { why: "no_start" };
      if (ended.code !== 0) return { why: "exit", code: ended.code };
      // It changed the `PATH`, maybe: it is read again.
      return (await locate(await this.#machine(), TOOL_COMMANDS[tool])) ? null : { why: "not_found" };
    } catch {
      return { why: "no_start" };
    }
  }

  #wait(row: ReadyRow, wait: Wait): void {
    this.#set({ waits: { ...this.#state.waits, [row]: wait } });
  }

  #set(part: Partial<ReadyState>): void {
    this.#state = { ...this.#state, ...part };
    this.#publish();
  }
  #publish(): void {
    this.#host.changed(this.#state);
  }
}

function choicesFor(found: Detection, platform: Platform): ReadyState["choices"] {
  const choices: Partial<Record<Tool, Choice>> = {};
  for (const tool of TOOLS) {
    const { state, kind } = rowOf(found, tool) ?? {};
    if (!state || !kind) continue;
    if (state === "missing") choices[tool] = installChoice(tool, platform);
    if (state === "outdated") choices[tool] = updateChoice(tool, kind, platform);
  }
  return choices;
}

/** Nothing of what it printed. */
function failureLine(tool: Tool, failure: Failure, what: "install" | "update" = "install"): string {
  const words = {
    exit: () => ("code" in failure && failure.code !== null ? `exit code ${failure.code}` : "stopped by a signal"),
    no_start: () => "could not start",
    not_found: () => "not found after install",
  };
  return `prereqs: ${tool} ${what} failed: ${words[failure.why]()}`;
}
