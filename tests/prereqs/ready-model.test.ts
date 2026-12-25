import { describe, expect, test } from "vitest";
import { commandText, installChoice, type Plan, updateChoice, wingetInstead } from "../../src/core/prereqs/commands.ts";
import type { Platform, SignIn, ToolRow } from "../../src/core/prereqs/tools.ts";
import {
  confirmation,
  elapsedText,
  firstRunShows,
  hasPrimary,
  readyRows,
  rowsShown,
  unknownText,
} from "../../src/renderer/settings/ready-model.ts";
import { translator } from "../../src/shared/i18n/index.ts";
import { type Job, NOTHING_CHECKED, type ReadyState, readiness, rowOf } from "../../src/shared/ready.ts";

const t = translator("en");
const WINDOWS: Platform = { os: "windows", distro: null, winget: true, brew: false, distroManager: false };
const DEBIAN: Platform = { ...WINDOWS, os: "linux", distro: "debian", winget: false, distroManager: true };
const row = (state: ToolRow["state"], version: string | null = null, more: Partial<ToolRow> = {}): ToolRow => ({
  ...{ state, version, kind: "native", gitBash: null, reason: null, ...more },
});
const IN: SignIn = { state: "in", method: "claude.ai" };
const FOUND: ReadyState = {
  ...{ ...NOTHING_CHECKED, agents: { claude: { tool: row("ok", "2.1.330"), signIn: IN } }, gh: row("missing") },
  git: row("ok", "2.56.1", { gitBash: true }),
};
type Part = Partial<ReadyState> & { claude?: ToolRow; signIn?: SignIn };
/** What the main process would send, with Claude Code on. */
function state({ claude, signIn, ...part }: Part, platform = WINDOWS): ReadyState {
  const agents = { claude: { tool: claude ?? row("ok", "2.1.330"), signIn: signIn ?? IN } };
  const all = { ...FOUND, agents, ...part };
  const choices: ReadyState["choices"] = {};
  for (const tool of ["claude", "git", "gh"] as const) {
    const one = rowOf(all, tool);
    if (one?.state === "missing") choices[tool] = installChoice(tool, platform);
    if (one?.state === "outdated") choices[tool] = updateChoice(tool, one.kind, platform);
  }
  return { ...all, choices, winget: wingetInstead("claude", platform) };
}
const rows = (of: ReadyState, firstRun = false, now = 0) =>
  readyRows(t, of, { agents: ["claude"], windows: true, firstRun, now });
const at = (of: ReadyState, name: string, now = 0) => {
  const found = rows(of, false, now).find((one) => one.row === name);
  if (!found) throw new Error("no such row");
  return found;
};
const labels = (of: ReadyState, name: string) => at(of, name).buttons.map(({ label }) => label);
const job = (part: Partial<Job>): Job => ({
  ...{ phase: "running", update: false, startedAt: 0, failure: null, log: [], ...part },
});

test("what is found shows its version and asks nothing", () => {
  const shown = rows(FOUND);
  expect(shown.map((one) => [one.row, one.state, one.mark, one.buttons.length])).toEqual([
    ["claude", "2.1.330", "done", 0],
    ["claude.signin", "Signed in", "done", 0],
    ["git", t("ready.state.with_bash", { version: "2.56.1" }), "done", 0],
  ]);
  expect(hasPrimary(shown)).toBe(false);
  expect(firstRunShows(FOUND)).toBe(false);
  expect(readiness(FOUND, "claude")).toBe("ready");
});

test("GitHub CLI shows where it is of use, never on the first run", () => {
  expect(rowsShown(FOUND, { firstRun: false, agents: ["claude"] })).not.toContain("gh");
  expect(rowsShown({ ...FOUND, github: true }, { firstRun: false, agents: ["claude"] })).toContain("gh");
  expect(rowsShown({ ...FOUND, github: true }, { firstRun: true, agents: ["claude"] })).not.toContain("gh");
  expect(rowsShown({ ...FOUND, gh: row("ok", "2.105.0") }, { firstRun: false, agents: ["claude"] })).toContain("gh");
});

test("the first required row that is not ready has the primary button", () => {
  const out = state({ signIn: { state: "out" }, git: row("missing") });
  expect(at(out, "claude.signin").buttons).toMatchObject([
    { label: "Sign in…", variant: "primary", tip: t("ready.signin.hint") },
  ]);
  expect(at(out, "git").buttons).toMatchObject([{ label: "Install…", variant: "ghost" }]);
  expect(firstRunShows(out)).toBe(true);
  expect(readiness(out, "claude")).toBe("signed_out");

  const none = state({ claude: row("missing"), signIn: { state: "no_program" } });
  expect(at(none, "claude").buttons).toMatchObject([
    { variant: "primary", act: { do: "confirm", ask: { update: false, plan: { source: "vendor" } } } },
  ]);
  expect(at(none, "claude.signin").buttons).toMatchObject([
    { variant: "secondary", disabled: t("ready.signin.needs_claude", { agent: "Claude Code" }) },
  ]);
  expect(readiness(none, "claude")).toBe("missing");
});

test("too old offers its own update, a command to copy or the page", () => {
  const old = state({ claude: row("outdated", "2.1.100"), git: row("outdated", "2.20.0", { kind: "unknown" }) });
  expect(at(old, "claude")).toMatchObject({
    ...{ mark: "attention", state: t("ready.state.outdated", { version: "2.1.100", minimum: "2.1.329" }) },
    buttons: [{ label: "Update…", variant: "primary" }],
  });
  expect(labels(old, "git")).toEqual(["Open download page"]);
  // It still runs: the status bar does not say otherwise.
  expect(readiness(old, "claude")).toBe("ready");
  const npm = state({ claude: row("outdated", "2.1.100", { kind: "npm" }) });
  expect(labels(npm, "claude")).toEqual([t("ready.show_command")]);
});

test("one install at a time", () => {
  const one = state({ claude: row("missing"), signIn: { state: "no_program" }, git: row("missing") });
  const busy = { ...one, jobs: { git: job({}) } };
  expect(at(busy, "git", 42_000)).toMatchObject({
    ...{ state: t("ready.state.installing", { elapsed: "0:42" }), buttons: [{ act: { do: "log", tool: "git" } }] },
  });
  expect(at(busy, "claude").buttons[0]?.disabled).toBe(t("ready.one_at_a_time"));
  expect(at(busy, "git", 200).state).toBeNull();
  expect([elapsedText(399), elapsedText(61_000)]).toEqual([null, "1:01"]);
});

test("a failure offers to retry, its log, and winget for Claude Code", () => {
  const failed = (platform: Platform, failure: Job["failure"], part: Part = {}) => ({
    ...state({ claude: row("missing"), signIn: { state: "no_program" }, ...part }, platform),
    jobs: { claude: job({ phase: "failed", failure }), git: job({ phase: "failed", failure }) },
  });
  const exit = { why: "exit", code: 1603 } as const;
  expect(at(failed(WINDOWS, exit), "claude")).toMatchObject({
    ...{ mark: "attention", state: t("ready.state.failed"), reason: "The installer stopped with code 1603." },
    ...{ buttons: [{ label: "Retry" }, { act: { do: "log" } }], instead: { label: "Install with winget instead" } },
  });
  expect(at(failed({ ...WINDOWS, winget: false }, exit), "claude").instead).toBeUndefined();
  expect(at(failed(WINDOWS, { why: "not_found" }), "claude").instead).toBeUndefined();
  // Found meanwhile: the old failure no longer counts.
  expect(at(failed(WINDOWS, exit), "git").mark).toBe("done");
});

test("without a package manager, the download page and why", () => {
  const none = state({ git: row("missing") }, { ...WINDOWS, winget: false });
  expect(at(none, "git").buttons).toMatchObject([
    { act: { do: "download", page: expect.stringMatching(/^https:\/\/git-scm\.com\//) }, tip: expect.any(String) },
  ]);
});

test("what is finished in the terminal waits there, until it is ready", () => {
  const wait = { in: "terminal", session: "free#1" } as const;
  const out = state({ git: row("missing"), signIn: { state: "out" } }, DEBIAN);
  const waiting = { ...out, waits: { git: wait, "claude.signin": wait } };
  for (const name of ["git", "claude.signin"]) {
    expect(at(waiting, name)).toMatchObject({
      ...{ state: t("ready.state.terminal"), buttons: [{ act: { do: "terminal", session: "free#1" } }] },
    });
  }
  expect(at({ ...waiting, agents: FOUND.agents }, "claude.signin").state).toBe("Signed in");
});

test("an API key is a way to sign in", () => {
  expect(at(state({ signIn: { state: "in", method: "api_key" } }), "claude.signin")).toMatchObject({
    ...{ mark: "done", state: t("ready.state.api_key"), stateTip: t("ready.state.api_key.tip"), buttons: [] },
  });
});

test("before any check nothing is claimed", () => {
  expect(rows(NOTHING_CHECKED).every(({ state: said, buttons }) => said === null && buttons.length === 0)).toBe(true);
  expect(firstRunShows(NOTHING_CHECKED)).toBe(false);
  expect(readiness(NOTHING_CHECKED, "claude")).toBeNull();
});

test("why a check gave no answer is said in the language of the app", () => {
  const french = translator("fr");
  const said = (reason: string) => unknownText(french, reason);
  expect(said("no answer within 5 s")).toBe("Pas de réponse en 5 s.");
  expect(said("claude could not be run")).toBe("Impossible de le lancer.");
  expect(said("it did not print a version")).toBe("Il n’a pas indiqué de version.");
  expect(said("git --version failed")).toBe("git --version a échoué.");
  expect(said("claude auth status failed")).toBe("claude auth status a échoué.");
});

test("the confirmation says where it comes from, for whom, and how it is removed", () => {
  const plan = (choice: ReturnType<typeof installChoice>) => ("plan" in choice ? choice.plan : ({} as Plan));
  const git = plan(installChoice("git", WINDOWS));
  expect(confirmation(t, { tool: "git", plan: git, update: false }, null)).toEqual({
    title: "Install Git?",
    lines: [
      ...[t("ready.from.winget", { name: "Git" }), t("ready.scope.user_uac"), t("ready.agreements")],
      ...[t("ready.updates.winget"), t("ready.uninstall", { manager: "winget" })],
    ],
    confirm: "Install",
  });
  const claude = plan(installChoice("claude", WINDOWS));
  const { lines } = confirmation(t, { tool: "claude", plan: claude, update: false }, null);
  expect(lines).toContain(t("ready.uninstall", { manager: t("ready.uninstall.native", { program: "Claude Code" }) }));
  expect(lines).not.toContain(t("ready.agreements"));
  expect(commandText(claude)).toMatch(/"irm https:\/\/claude\.ai\/install\.ps1 \| iex"$/);

  const update = plan(updateChoice("claude", "native", WINDOWS));
  expect(confirmation(t, { tool: "claude", plan: update, update: true }, null)).toMatchObject({ confirm: "Update" });

  const apt = plan(installChoice("git", DEBIAN));
  const linux = confirmation(t, { tool: "git", plan: apt, update: false }, "apt");
  expect(linux.confirm).toBe("Open in terminal");
  expect(linux.lines).toContain(t("ready.uninstall", { manager: "apt" }));

  const npm = plan(updateChoice("claude", "npm", WINDOWS));
  expect(confirmation(t, { tool: "claude", plan: npm, update: true }, null)).toMatchObject({
    lines: [],
    confirm: null,
  });
});

describe("with several agents", () => {
  const agents = ["codex", "gemini"] as const;
  const both: ReadyState = {
    ...FOUND,
    agents: {
      codex: { tool: row("ok", "0.180.0"), signIn: { state: "out" } },
      gemini: { tool: row("missing"), signIn: { state: "no_program" } },
    },
    choices: { gemini: installChoice("gemini", WINDOWS) },
  };
  const shown = readyRows(translator("en", agents), both, { agents, windows: true, firstRun: false, now: 0 });

  test("each has its program and its sign-in, by their own names, and Claude Code is not named", () => {
    expect(shown.map((one) => [one.row, one.name, one.state])).toEqual([
      ["codex", "Codex CLI", "0.180.0"],
      ["codex.signin", "Signed in to ChatGPT", "Not signed in"],
      ["gemini", "Antigravity CLI", "Not installed"],
      ["gemini.signin", "Signed in to Google", "Not signed in"],
      ["git", "Git", "2.56.1"],
    ]);
    expect(JSON.stringify(shown)).not.toMatch(/claude/i);
    expect(shown[1]?.buttons).toMatchObject([{ variant: "primary", act: { do: "sign_in", agent: "codex" } }]);
    expect(shown[3]?.buttons).toMatchObject([{ disabled: "Install Gemini first" }]);
    expect(firstRunShows(both)).toBe(true);
    expect([readiness(both, "codex"), readiness(both, "gemini"), readiness(both, "claude")]).toEqual([
      ...["signed_out", "missing", null],
    ]);
  });

  test("the installer is the vendor's own", () => {
    const choice = installChoice("codex", WINDOWS);
    if (!("plan" in choice)) throw new Error("no plan");
    expect(commandText(choice.plan)).toMatch(/"irm https:\/\/chatgpt\.com\/codex\/install\.ps1 \| iex"$/);
    const { title, lines } = confirmation(t, { tool: "codex", plan: choice.plan, update: false }, null);
    expect(title).toBe("Install Codex CLI?");
    expect(lines).toContain("To update it later, run codex update.");
  });
});
