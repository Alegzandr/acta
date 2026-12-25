/**
 * Ready for the agents (ADR 0013): what was found on this computer, in memory
 * only, and the installs that the user confirmed. The agents that are on and
 * their sign-in are looked for once after a launch, all the tools when the block is shown, after
 * an install, or when a session it opened ends.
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
  locate,
  type Machine,
  platformOf,
  thisMachine,
} from "../core/prereqs/detect.ts";
import { LOG_LINES, runInstall } from "../core/prereqs/installer.ts";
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

export interface ReadyHost {
  /** Those that are on. */
  agents(): readonly Provider[];
  folders(): string[];
  changed(state: ReadyState): void;
  /** A session of no project that runs one thing. Null at the limit. */
  session(once: Once): string | null;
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

  constructor(host: ReadyHost, development: boolean) {
    this.#host = host;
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
    }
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
    const failure = await this.#installed(tool, plan, (text) => {
      lines.push(text);
      if (lines.length > LOG_LINES) lines.shift();
      if (this.#publishing) return;
      this.#publishing = setTimeout(() => {
        this.#publishing = null;
        job({ log: [...lines] });
        this.#publish();
      }, LOG_MS);
    });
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
function failureLine(tool: Tool, failure: Failure): string {
  const words = {
    exit: () => ("code" in failure && failure.code !== null ? `exit code ${failure.code}` : "stopped by a signal"),
    no_start: () => "could not start",
    not_found: () => "not found after install",
  };
  return `prereqs: ${tool} install failed: ${words[failure.why]()}`;
}
