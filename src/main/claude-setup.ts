/**
 * Acta's setup in Claude Code, from the app: the same steps as `acta setup`
 * (ADR 0005). The status bar and Settings show what the last check found.
 */
import { autoMemoryOffWhereAttached } from "../core/claude/auto-memory.ts";
import { removeSettings } from "../core/claude/settings.ts";
import { check, install, remove, type Setup, setupCheck } from "../core/claude/setup.ts";
import type { Store } from "../core/store/store.ts";
import type { SetupState } from "../shared/claude-setup.ts";
import { errorKind, log } from "./log.ts";

/** Each check runs `claude`, and the window gets the focus often. */
const FOCUS_MS = 30_000;

interface Options {
  store: Store;
  /** Null: this Acta may not touch the person's Claude Code, or has no command to install. */
  setup(): Setup | null;
  changed(state: SetupState): void;
}

export class ClaudeSetup {
  readonly #options: Options;
  #state: SetupState = { check: null, checked: false, busy: false, cli: null };
  #last: Promise<void> = Promise.resolve();
  #waiting = 0;
  #finishedAt = Number.NEGATIVE_INFINITY;

  constructor(options: Options) {
    this.#options = options;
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

  /** `projectId`: the open project, in whose folders Claude Code's own memory is turned off. */
  install(projectId: number | null): Promise<void> {
    return this.#run(async (setup) => {
      const steps = await install(setup, { rules: true, statusLine: true });
      const failed = steps.filter(({ ok }) => !ok).map(({ name }) => name);
      if (failed.length > 0) log(`claude setup: not done: ${failed.join(", ")}`);
      if (projectId !== null) await autoMemoryOffWhereAttached(this.#options.store, projectId);
    });
  }

  remove(): Promise<void> {
    return this.#run(async (setup) => {
      const failed = (await remove(setup)).filter(({ ok }) => !ok).map(({ name }) => name);
      if (failed.length > 0) log(`claude setup: not removed: ${failed.join(", ")}`);
      await removeSettings(this.#options.store);
    });
  }

  /** One at a time, each followed by a check. */
  #run(action: (setup: Setup) => Promise<void>): Promise<void> {
    this.#waiting++;
    this.#set({ busy: true });
    this.#last = this.#last.then(async () => {
      const setup = this.#options.setup();
      const failed = (error: unknown) => {
        log(`claude setup: ${errorKind(error)}`);
        return null;
      };
      const found =
        setup &&
        (await action(setup)
          .catch(failed)
          .then(() => check(setup))
          .then(setupCheck)
          .catch(failed));
      this.#waiting--;
      this.#finishedAt = performance.now();
      this.#set({ check: found, checked: true, busy: this.#waiting > 0, cli: setup?.exe ?? null });
    });
    return this.#last;
  }

  #set(state: Partial<SetupState>): void {
    this.#state = { ...this.#state, ...state };
    this.#options.changed(this.#state);
  }
}
