/** What the agents need, in words and buttons (components-app.md 5), without React. */
import type { Choice, Plan } from "../../core/prereqs/commands.ts";
import { MINIMUM, TOOL_COMMANDS, TOOL_NAMES, type Tool, type ToolRow, usesApiKey } from "../../core/prereqs/tools.ts";
import { named, type Translate } from "../../shared/i18n/index.ts";
import { ABOUT, isProvider, type Provider } from "../../shared/providers.ts";
import {
  busyTool,
  type Failure,
  type Job,
  type ReadyRow,
  type ReadyState,
  rowOf,
  signedInBy,
  signInRow,
} from "../../shared/ready.ts";

export type ReadyAct =
  /** The confirmation, before anything runs. */
  | { do: "confirm"; ask: Asked }
  | { do: "download"; page: string }
  | { do: "sign_in"; agent: Provider }
  | { do: "log"; tool: Tool }
  | { do: "terminal"; session: string }
  | { do: "check" };
export interface Asked {
  tool: Tool;
  plan: Plan;
  update: boolean;
}

export interface ReadyButton {
  label: string;
  act: ReadyAct;
  variant: "primary" | "secondary" | "ghost";
  /** Why it cannot be used now. */
  disabled?: string;
  tip?: string;
}

export interface ReadyView {
  row: ReadyRow;
  name: string;
  why: string;
  /** `attention`: too old, or an install that failed. */
  mark: "done" | "unknown" | "attention";
  state: string | null;
  stateTip?: string;
  buttons: ReadyButton[];
  /** Why the install failed. */
  reason?: string;
  /** Another way, after a failure. */
  instead?: ReadyButton;
}

const isRequired = (row: ReadyRow) => isProvider(row) || signedInBy(row) !== null;

/** GitHub CLI only where it is of use, and never on the first run. */
export function rowsShown(
  { github, gh }: Pick<ReadyState, "github" | "gh">,
  { firstRun, agents }: Pick<Look, "firstRun" | "agents">,
): ReadyRow[] {
  const useful = !firstRun && (github || (gh !== null && gh.state !== "missing"));
  const own = agents.flatMap((agent): ReadyRow[] => [agent, signInRow(agent)]);
  return [...own, "git", ...(useful ? (["gh"] as const) : [])];
}

/** The first run shows the block only once something is known to be missing. */
export const firstRunShows = ({ agents, git }: ReadyState): boolean =>
  Object.values(agents).some(({ tool, signIn }) => tool.state !== "ok" || signIn.state !== "in") ||
  (git !== null && git.state !== "ok");

/** "0:42". Nothing for what ends at once. */
export function elapsedText(ms: number): string | null {
  if (ms < 400) return null;
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

interface Look {
  /** Those that are on. */
  agents: readonly Provider[];
  windows: boolean;
  firstRun: boolean;
  now: number;
}

/** The first required row that is not ready has the block's one primary button. The first run has its own: a folder. */
export function readyRows(t: Translate, state: ReadyState, look: Look): ReadyView[] {
  const views = rowsShown(state, look).map((row) => rowView(t, state, row, look));
  if (look.firstRun) return views;
  const first = views.find(({ row, mark, state: said }) => isRequired(row) && mark !== "done" && said !== null);
  const [main] = first?.buttons ?? [];
  if (main && main.act.do !== "log") main.variant = "primary";
  return views;
}

/** Why a check gave no answer. The check says it in English, for the log. */
export function unknownText(t: Translate, reason: string): string {
  const seconds = /^no answer within (\d+) s$/.exec(reason)?.[1];
  if (seconds) return t("ready.unknown.no_answer", { seconds });
  if (reason.endsWith("could not be run")) return t("ready.unknown.not_run");
  if (reason.endsWith("did not print a version")) return t("ready.unknown.no_version");
  if (reason.endsWith(" failed")) return t("ready.unknown.failed", { command: reason.slice(0, -" failed".length) });
  return reason;
}

export const hasPrimary = (views: ReadyView[]) =>
  views.some(({ buttons }) => buttons.some(({ variant }) => variant === "primary"));

function rowView(t: Translate, state: ReadyState, row: ReadyRow, { windows, now, agents }: Look): ReadyView {
  const variant = isRequired(row) ? "secondary" : "ghost";
  const base: ReadyView = {
    ...{ row, ...wordsOf(t, row, windows && agents.includes("claude")) },
    ...{ mark: "unknown", state: null, buttons: [] },
  };
  const unknown = (reason: string): ReadyView => ({
    ...{ ...base, state: t("settings.check.unknown"), stateTip: unknownText(t, reason) },
    buttons: [{ label: t("ready.check_again"), act: { do: "check" }, variant }],
  });
  const busy = busyTool(state) !== null && { disabled: t("ready.one_at_a_time") };
  const wait = state.waits[row];
  const waiting = wait && {
    ...{ ...base, state: t(wait.in === "macos" ? "ready.state.macos" : "ready.state.terminal") },
    buttons:
      wait.in === "terminal"
        ? [{ label: t("ready.show_terminal"), act: { do: "terminal" as const, session: wait.session }, variant }]
        : [],
  };

  const agent = signedInBy(row);
  if (agent) {
    const signIn = state.agents[agent]?.signIn;
    if (signIn?.state === "in") {
      return usesApiKey(signIn)
        ? { ...base, mark: "done", state: t("ready.state.api_key"), stateTip: t("ready.state.api_key.tip") }
        : { ...base, mark: "done", state: t("ready.state.signed_in") };
    }
    if (!signIn || waiting) return waiting && signIn ? (waiting as ReadyView) : base;
    if (signIn.state === "unknown") return unknown(signIn.reason);
    const without = signIn.state === "no_program" && { disabled: t("ready.signin.needs_claude", named(agent)) };
    const tip = t("ready.signin.hint", named(agent));
    return {
      ...{ ...base, state: t("ready.state.signed_out") },
      buttons: [{ label: t("ready.signin_button"), act: { do: "sign_in", agent }, variant, tip, ...busy, ...without }],
    };
  }

  const tool = row as Tool;
  const found = rowOf(state, tool);
  if (!found) return base;
  const job = state.jobs[tool];
  if (job?.phase === "running") return installing(t, base, tool, job, now);
  if (found.state === "ok") return { ...base, mark: "done", state: foundText(t, found, agents) };
  if (found.state === "unknown") return unknown(found.reason ?? "");
  if (waiting) return waiting as ReadyView;

  const update = found.state === "outdated";
  const choice = state.choices[tool];
  const confirm = (plan: Plan): ReadyAct => ({ do: "confirm", ask: { tool, plan, update } });
  if (job?.phase === "failed" && job.failure && choice && "plan" in choice) {
    const { failure } = job;
    const instead = failure.why === "not_found" || tool !== "claude" ? null : state.winget;
    return {
      ...{ ...base, mark: "attention", state: t("ready.state.failed"), reason: failureText(t, tool, failure) },
      buttons: [{ label: t("common.retry"), act: confirm(choice.plan), variant, ...busy }, logButton(t, tool)],
      ...(instead && {
        instead: { label: t("ready.winget_instead"), act: confirm(instead), variant: "ghost" as const, ...busy },
      }),
    };
  }
  return {
    ...{ ...base, mark: update ? "attention" : "unknown", state: lackText(t, tool, found) },
    buttons: choice ? [choiceButton(t, tool, choice, update, variant, busy)] : [],
  };
}

/** `bash`: Claude Code is on, on Windows. */
function wordsOf(t: Translate, row: ReadyRow, bash: boolean): Pick<ReadyView, "name" | "why"> {
  const agent = signedInBy(row);
  if (agent) {
    const about = { ...named(agent), account: ABOUT[agent].account };
    const why = agent === "gemini" ? "ready.signin.why_gemini" : "ready.signin.why";
    return { name: t("ready.signin", about), why: t(why, about) };
  }
  if (isProvider(row)) return { name: TOOL_NAMES[row], why: t("ready.agent.why") };
  if (row === "git") return { name: t("ready.git"), why: t(bash ? "ready.git.why_windows" : "ready.git.why") };
  return { name: t("ready.gh"), why: t("ready.gh.why") };
}

const logButton = (t: Translate, tool: Tool): ReadyButton => ({
  ...{ label: t("ready.show_log"), act: { do: "log", tool }, variant: "ghost" },
});

function installing(t: Translate, base: ReadyView, tool: Tool, { update, startedAt }: Job, now: number): ReadyView {
  const elapsed = elapsedText(now - startedAt);
  const said = elapsed && t(update ? "ready.state.updating" : "ready.state.installing", { elapsed });
  return { ...base, state: said, buttons: [logButton(t, tool)] };
}

function choiceButton(
  t: Translate,
  tool: Tool,
  choice: Choice,
  update: boolean,
  variant: ReadyButton["variant"],
  busy: false | { disabled: string },
): ReadyButton {
  if ("page" in choice) {
    const tip = t("ready.no_manager", { name: TOOL_NAMES[tool] });
    return { label: t("ready.download"), act: { do: "download", page: choice.page }, variant, tip };
  }
  const { plan } = choice;
  const act: ReadyAct = { do: "confirm", ask: { tool, plan, update } };
  if (plan.runsIn === "copy") return { label: t("ready.show_command"), act, variant };
  return { label: t(update ? "ready.update" : "ready.install"), act, variant, ...busy };
}

function foundText(t: Translate, { version, gitBash }: ToolRow, agents: readonly Provider[]): string {
  // Only Claude Code prefers it.
  const key = gitBash === null || !agents.includes("claude") ? "found" : gitBash ? "with_bash" : "without_bash";
  return t(`ready.state.${key}`, { version: version ?? "" });
}

function lackText(t: Translate, tool: Tool, { state, version }: ToolRow): string {
  if (state === "outdated") return t("ready.state.outdated", { version: version ?? "", minimum: MINIMUM[tool] });
  return t(tool === "gh" ? "ready.state.missing_optional" : "ready.state.missing");
}

function failureText(t: Translate, tool: Tool, failure: Failure): string | undefined {
  if (failure.why === "no_start") return t("ready.failed.no_start");
  if (failure.why === "not_found") return t("ready.failed.not_found", { name: TOOL_NAMES[tool] });
  return failure.code === null ? undefined : t("ready.failed.exit", { code: String(failure.code) });
}

// ---- the confirmation ----

/** What it says, a sentence each, and its button; none for a command that Acta only shows. */
export function confirmation(t: Translate, { tool, plan, update }: Asked, manager: string | null) {
  const name = TOOL_NAMES[tool];
  const { source, scope, runsIn, mayElevate } = plan;
  const remover = source === "winget" ? "winget" : source === "homebrew" ? "Homebrew" : manager;
  const removal =
    source === "vendor"
      ? t("ready.uninstall.native", { program: name })
      : source === "apple" || source === "npm"
        ? null
        : remover;
  const lines =
    source === "npm"
      ? []
      : [
          t(`ready.from.${source}`, { name }),
          t(scope === "machine" ? "ready.scope.system" : mayElevate ? "ready.scope.user_uac" : "ready.scope.user"),
          ...(source === "winget" ? [t("ready.agreements")] : []),
          source !== "vendor"
            ? t(`ready.updates.${source}`)
            : tool === "claude"
              ? t("ready.updates.self", named(tool))
              : t("ready.updates.command", { command: `${TOOL_COMMANDS[tool]} update` }),
          ...(removal && !update ? [t("ready.uninstall", { manager: removal })] : []),
        ];
  const confirm =
    runsIn === "copy"
      ? null
      : t(`ready.dialog.confirm_${runsIn === "terminal" ? "terminal" : update ? "update" : "install"}`);
  return { title: t(update ? "ready.dialog.update" : "ready.dialog.install", { name }), lines, confirm };
}
