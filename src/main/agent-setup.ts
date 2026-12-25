/**
 * Acta's setup in each agent that is on, from the app: the same steps as
 * `acta setup` (ADR 0005, 0023). The status bar and Settings show what the last
 * check found.
 */
import { autoMemoryOffWhereAttached } from "../core/claude/auto-memory.ts";
import { removeSettings } from "../core/claude/settings.ts";
import { check, install, remove, type Setup, type Step, setupCheck } from "../core/claude/setup.ts";
import {
  checkOther,
  installOther,
  type OtherSetup,
  otherCheck,
  refreshOther,
  removeOther,
} from "../core/providers/setup.ts";
import type { Store } from "../core/store/store.ts";
import { NOT_CHECKED, type SetupCheck, type SetupState, type SetupStates } from "../shared/agent-setup.ts";
import { PROVIDERS, type Provider } from "../shared/providers.ts";
import { errorKind, log } from "./log.ts";

/** Each check runs `claude`, and the window gets the focus often. */
const FOCUS_MS = 30_000;

/** What an agent's setup is made of: each does its own. */
export interface AgentWork {
  exe: string;
  check(): Promise<SetupCheck>;
  /** Returns the steps that failed. `projectId`: the open project. */
  install(projectId: number | null): Promise<Step[]>;
  remove(): Promise<Step[]>;
}

interface Options {
  /** Null: this Acta may not touch the person's agent, or has no command to install. */
  work(agent: Provider): AgentWork | null;
  /** Those that are on. */
  agents(): readonly Provider[];
  changed(states: SetupStates): void;
}

/** Of Claude Code: its settings too, and its own memory in the open project's folders. */
export const claudeWork = (store: Store, setup: Setup): AgentWork => ({
  exe: setup.exe,
  check: async () => setupCheck(await check(setup)),
  async install(projectId) {
    const steps = await install(setup, { rules: true, statusLine: true });
    if (projectId !== null) await autoMemoryOffWhereAttached(store, projectId);
    return steps;
  },
  async remove() {
    const steps = await remove(setup);
    await removeSettings(store);
    return steps;
  },
});

export const otherWork = (setup: OtherSetup): AgentWork => ({
  exe: setup.exe,
  async check() {
    // It holds a copy of the plugin, which an update of Acta leaves behind.
    await refreshOther(setup);
    return otherCheck(await checkOther(setup));
  },
  install: () => installOther(setup),
  remove: () => removeOther(setup),
});

export class AgentSetups {
  readonly #options: Options;
  readonly #setups = new Map<Provider, AgentSetup>();

  constructor(options: Options) {
    this.#options = options;
    for (const agent of PROVIDERS) {
      this.#setups.set(
        agent,
        new AgentSetup(
          agent,
          () => options.work(agent),
          () => options.changed(this.states),
        ),
      );
    }
  }

  get states(): SetupStates {
    return Object.fromEntries(this.#options.agents().map((agent) => [agent, this.#of(agent).state]));
  }

  #of(agent: Provider): AgentSetup {
    return this.#setups.get(agent) as AgentSetup;
  }

  async check(): Promise<void> {
    await Promise.all(this.#options.agents().map((agent) => this.#of(agent).check()));
  }
  focused(): void {
    for (const agent of this.#options.agents()) this.#of(agent).focused();
  }
  install(agent: Provider, projectId: number | null): Promise<void> {
    return this.#of(agent).install(projectId);
  }
  /** Whether nothing of Acta is left in it. */
  remove(agent: Provider): Promise<boolean> {
    return this.#of(agent).remove();
  }
}

class AgentSetup {
  readonly #agent: Provider;
  readonly #work: () => AgentWork | null;
  readonly #changed: () => void;
  #state: SetupState = NOT_CHECKED;
  #last: Promise<void> = Promise.resolve();
  #waiting = 0;
  #finishedAt = Number.NEGATIVE_INFINITY;

  constructor(agent: Provider, work: () => AgentWork | null, changed: () => void) {
    this.#agent = agent;
    this.#work = work;
    this.#changed = changed;
  }

  get state(): SetupState {
    return this.#state;
  }

  check(): Promise<void> {
    // The one under way answers for it.
    return this.#waiting > 0 ? this.#last : this.#run(async () => {});
  }

  /** The window has the focus again: something may have changed elsewhere. */
  focused(): void {
    if (this.#state.checked && performance.now() - this.#finishedAt >= FOCUS_MS) void this.check();
  }

  install(projectId: number | null): Promise<void> {
    return this.#run(async (work) => {
      this.#say("not done", await work.install(projectId));
    });
  }

  async remove(): Promise<boolean> {
    // An Acta that may not touch the agent has put nothing in it.
    let done = this.#work() === null;
    await this.#run(async (work) => {
      done = this.#say("not removed", await work.remove());
    });
    return done;
  }

  /** Whether all of them went well. */
  #say(what: string, steps: Step[]): boolean {
    const failed = steps.filter(({ ok }) => !ok).map(({ name }) => name);
    if (failed.length > 0) log(`${this.#agent} setup: ${what}: ${failed.join(", ")}`);
    return failed.length === 0;
  }

  /** One at a time, each followed by a check. */
  #run(action: (work: AgentWork) => Promise<void>): Promise<void> {
    this.#waiting++;
    this.#set({ busy: true });
    this.#last = this.#last.then(async () => {
      const work = this.#work();
      const failed = (error: unknown) => {
        log(`${this.#agent} setup: ${errorKind(error)}`);
        return null;
      };
      const found =
        work &&
        (await action(work)
          .catch(failed)
          .then(() => work.check())
          .catch(failed));
      this.#waiting--;
      this.#finishedAt = performance.now();
      this.#set({ check: found, checked: true, busy: this.#waiting > 0, cli: work?.exe ?? null });
    });
    return this.#last;
  }

  #set(state: Partial<SetupState>): void {
    this.#state = { ...this.#state, ...state };
    this.#changed();
  }
}
