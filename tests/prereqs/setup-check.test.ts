import { expect, test } from "vitest";
import { stepsOf } from "../../src/cli/prereqs.ts";
import { type Step, stepsText } from "../../src/core/claude/setup.ts";
import { DISTROS, type Kind, type Platform, type SignIn, type ToolRow } from "../../src/core/prereqs/tools.ts";

const WINDOWS: Platform = { os: "windows", distro: null, winget: true, brew: false, distroManager: false };
const row = (state: ToolRow["state"], more: Partial<ToolRow> = {}): ToolRow => ({
  ...{ state, version: state === "missing" ? null : "2.105.1000", kind: "native", gitBash: null },
  ...{ reason: state === "unknown" ? "it did not print a version" : null, ...more },
});
const IN: SignIn = { state: "in", method: "claude.ai" };

test("only Claude Code and its sign-in can fail the check", () => {
  const missing = row("missing");
  const steps = stepsOf(
    { agents: { claude: { tool: missing, signIn: { state: "no_program" } } }, git: missing, gh: missing },
    WINDOWS,
  );
  expect(steps.map(({ name, ok, prereq }) => [name, ok, prereq?.state])).toEqual([
    ["claude", false, "missing"],
    ["signed in", false, "missing"],
    ["git", true, "missing"],
    ["gh", true, "optional"],
  ]);
  const old = row("outdated", { version: "2.1.100" });
  const [claude] = stepsOf({ agents: { claude: { tool: old, signIn: IN } }, git: missing, gh: missing }, WINDOWS);
  expect(claude).toMatchObject({
    ...{ ok: false, detail: "2.1.100, needs 2.1.329+: claude update" },
    prereq: { command: ["claude", "update"], found: true },
  });
});

test("the longest rows still fit in 1,200 characters", () => {
  const kinds: Kind[] = ["native", "winget", "homebrew", "npm", "system", "unknown"];
  const flags = [true, false];
  const platforms: Platform[] = [
    ...flags.map((winget) => ({ ...WINDOWS, winget })),
    ...flags.map((brew) => ({ ...WINDOWS, os: "macos" as const, winget: false, brew })),
    ...DISTROS.flatMap((distro) =>
      flags.map((distroManager) => ({ ...WINDOWS, os: "linux" as const, winget: false, distro, distroManager })),
    ),
  ];
  const signIns: SignIn[] = [
    ...[IN, { state: "in", method: "api_key" } as const, { state: "out" } as const, { state: "no_program" } as const],
    { state: "unknown", reason: "claude auth status failed" },
  ];
  const longest: Step[] = [];
  for (const platform of platforms) {
    for (const kind of kinds) {
      for (const state of ["ok", "missing", "outdated", "unknown"] as const) {
        for (const signIn of signIns) {
          const one = row(state, { kind });
          const git = platform.os === "windows" ? { ...one, gitBash: false } : one;
          stepsOf({ agents: { claude: { tool: one, signIn } }, git, gh: one }, platform).forEach((step, i) => {
            if (step.detail.length > (longest[i]?.detail.length ?? -1)) longest[i] = step;
          });
        }
      }
    }
  }
  const text = stepsText(longest);
  expect(text.split("\n").filter(Boolean)).toHaveLength(4);
  // What the plugin's own steps take, at most.
  expect(text.length).toBeLessThan(1_200 - 400);
});
