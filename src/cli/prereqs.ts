/**
 * What Claude Code needs, as `acta setup --check` says it (ADR 0013, section
 * 5): `claude`, `signed in`, `git`, `gh`. A tool that is missing or too old
 * comes with the command Acta would run, or its download page. Only the first
 * two can fail the check. Nothing is installed here.
 */
import type { Step } from "../core/claude/setup.ts";
import { type Choice, commandText, installChoice, updateChoice } from "../core/prereqs/commands.ts";
import { type Detection, detect, platformOf, thisMachine } from "../core/prereqs/detect.ts";
import {
  type Kind,
  MINIMUM,
  type Platform,
  type SignIn,
  type Tool,
  type ToolRow,
  usesApiKey,
} from "../core/prereqs/tools.ts";

const KINDS: Partial<Record<Kind, string>> = {
  ...{ native: "native install (updates itself)", winget: "winget", homebrew: "Homebrew" },
  ...{ npm: "npm", system: "system package" },
};
const BASH = { true: ", with Git Bash", false: ", without Git Bash: Claude Code will use PowerShell" };

export async function prereqSteps(): Promise<Step[]> {
  const machine = await thisMachine(process.env.ACTA_DEV_KEY_FILE === "1");
  const [found, platform] = await Promise.all([detect(machine), platformOf(machine)]);
  return stepsOf(found, platform);
}

export const stepsOf = ({ claude, signIn, git, gh }: Detection, platform: Platform): Step[] => [
  toolStep("claude", claude, platform),
  signInStep(signIn),
  toolStep("git", git, platform),
  toolStep("gh", gh, platform),
];

function toolStep(tool: Tool, row: ToolRow, platform: Platform): Step {
  const { state, version, kind, gitBash } = row;
  const say = (choice: Choice) =>
    "plan" in choice
      ? { run: commandText(choice.plan), command: choice.plan.argv }
      : { run: `download from ${choice.page}`, command: null };
  let detail = "";
  let command: string[] | null = null;
  if (state === "ok") {
    const how = tool === "claude" && KINDS[kind];
    detail = `${version}${how ? `, ${how}` : ""}${gitBash === null ? "" : BASH[`${gitBash}`]}`;
  } else if (state === "unknown") detail = `could not check: ${row.reason}`;
  else {
    const missing = state === "missing";
    const said = say(missing ? installChoice(tool, platform) : updateChoice(tool, kind, platform));
    detail = `${missing ? "not installed" : `${version}, needs ${MINIMUM[tool]}+`}: ${said.run}`;
    command = said.command;
  }
  const found = state !== "missing";
  return {
    ...{ name: tool, ok: tool !== "claude" || state === "ok", detail },
    prereq: {
      state: tool === "gh" && !found ? "optional" : state,
      ...{ version, kind: found ? kind : null, command, found },
    },
  };
}

function signInStep(signIn: SignIn): Step {
  const step = (state: "ok" | "missing" | "unknown", detail: string): Step => ({
    ...{ name: "signed in", ok: state === "ok", detail },
    prereq: { state, version: null, kind: null, command: null },
  });
  switch (signIn.state) {
    case "in":
      return step("ok", usesApiKey(signIn) ? "using an API key" : signIn.method);
    case "out":
      return step("missing", "not signed in: run claude and follow the browser prompts");
    case "no_claude":
      return step("missing", "install Claude Code first");
    case "unknown":
      return step("unknown", `could not check: ${signIn.reason}`);
  }
}
