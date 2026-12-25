/**
 * The plugins that Acta writes for Codex and Gemini (ADR 0023): the same
 * server, the same skills and the same guard as Claude Code's
 * (`../claude/plugin.ts`), in the form each of them takes. Both copy a plugin
 * when it is installed: it is installed again after an update of Acta.
 */
import fs from "node:fs";
import path from "node:path";
import type { Provider } from "../../shared/providers.ts";
import { json, PLUGIN, type PluginSource, SERVERS, SKILLS } from "../claude/plugin.ts";
import { writeAtomic } from "../claude/settings.ts";

/** Those with a plugin of this kind. */
export type Other = Exclude<Provider, "claude">;

export const otherRoot = (dataDir: string, agent: Other) => path.join(dataDir, agent);
export const otherPluginDir = (dataDir: string, agent: Other) =>
  agent === "codex" ? path.join(otherRoot(dataDir, agent), "plugins", PLUGIN) : otherRoot(dataDir, agent);

/**
 * Codex gives a server few variables of the session's. These say its page, where
 * Acta's data is, and how to reach the key store and the screen.
 */
export const CODEX_ENV = [
  ...["ACTA_TERMINAL", "ACTA_PROJECT", "ACTA_EPIC", "ACTA_TOPIC", "ACTA_LAUNCH", "ACTA_INSTANCE"],
  ...["ACTA_DEV_KEY_FILE", "XDG_DATA_HOME", "LOCALAPPDATA", "APPDATA"],
  ...["DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR", "DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY"],
];
/** The browser and the vault may wait for the user, and a command run: longer than Codex's own limit for a call. */
const WAIT_S = 780;

/** Quoted only where a shell would split it. */
const word = (exe: string) => (/^[\w/\\:.-]+$/.test(exe) ? exe : `"${exe}"`);
const line = (exe: string, agent: Other, event: string) => `${word(exe)} hook ${event} --for ${agent}`;

/** Trusted by the user by their hash: nothing in them changes with the version. */
function codexHooks(exe: string) {
  const command = (event: string) => ({ type: "command", command: line(exe, "codex", event), timeout: 10 });
  const presence = (event: string, detail?: string) => ({
    ...{ type: "mcp_tool", server: "acta", tool: "hook" },
    // biome-ignore lint/suspicious/noTemplateCurlyInString: Codex fills it in
    input: { event, session: "${session_id}", ...(detail && { detail }) },
    timeout: 5,
  });
  return {
    SessionStart: [{ matcher: "startup|resume|clear|compact", hooks: [command("session-start")] }],
    PreToolUse: [{ matcher: "Bash", hooks: [command("pre-git")] }],
    PermissionRequest: [{ hooks: [command("permission"), presence("waiting")] }],
    UserPromptSubmit: [{ hooks: [presence("prompt")] }],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: Codex fills it in
    PostToolUse: [{ hooks: [presence("tool", "${tool_name}")] }],
    Stop: [{ hooks: [presence("stop")] }],
  };
}

/** Commands only: Gemini calls no server from a hook. */
function geminiHooks(exe: string) {
  const command = (event: string) => ({ type: "command", command: line(exe, "gemini", event), timeout: 10 });
  return {
    [PLUGIN]: {
      SessionStart: [command("session-start")],
      PreInvocation: [command("prompt")],
      PreToolUse: [
        { matcher: "run_command", hooks: [command("pre-git")] },
        { matcher: "call_mcp_tool", hooks: [command("acta-tool")] },
      ],
      Stop: [command("stop")],
    },
  };
}

// ---- the skills ----

type Change = readonly [string, string];
const ARGUMENTS = "`$ARGUMENTS`";
const SAID = "what the user wrote after its name";
/** What the skills say of Claude Code, for each of the others. A text that is no longer there fails a test. */
const WORDS: Record<Other, Record<string, readonly Change[]>> = {
  codex: {
    "using-acta": [
      ["(`/acta:transcript`)", "(`$acta:transcript`)"],
      ["stay in CLAUDE.md", "stay in AGENTS.md"],
      ["Use Claude in Chrome when", "Use your own browser tool, if you have one, when"],
      ["not in your own memory files (MEMORY.md)", "not in your own memories"],
    ],
    init: [
      ["Run as /acta:init,", "Only when the user runs $acta:init,"],
      [`The arguments of this command are: ${ARGUMENTS}.`, `The sources to read may be named: ${SAID}.`],
      [
        ", link the folder and turn Claude Code's auto memory off in it (`· link keep-memory` leaves it on)",
        " and link the folder",
      ],
      ["An existing Claude Code `MEMORY.md`", "An agent's `MEMORY.md`"],
    ],
    triage: [
      ["Run as /acta:triage;", "Only when the user runs $acta:triage;"],
      [ARGUMENTS, SAID],
    ],
    transcript: [
      ["Run as /acta:transcript,", "Only when the user runs $acta:transcript,"],
      [ARGUMENTS, SAID],
    ],
    message: [
      ["`/acta:message`", "`$acta:message`"],
      [ARGUMENTS, SAID],
    ],
  },
  gemini: {
    "using-acta": [
      ["(`/acta:transcript`)", "(the transcript skill)"],
      ["stay in CLAUDE.md", "stay in GEMINI.md or AGENTS.md"],
      ["Use Claude in Chrome when", "Use your own browser tool, if you have one, when"],
      ["not in your own memory files (MEMORY.md)", "not in your own memory files (GEMINI.md)"],
    ],
    init: [
      ["Run as /acta:init,", "Only when the user asks for it,"],
      [`The arguments of this command are: ${ARGUMENTS}.`, `The sources to read may be named: ${SAID}.`],
      [
        ", link the folder and turn Claude Code's auto memory off in it (`· link keep-memory` leaves it on)",
        " and link the folder",
      ],
      ["An existing Claude Code `MEMORY.md`", "An agent's `MEMORY.md`"],
    ],
    triage: [
      ["Run as /acta:triage;", "Only when the user asks for it;"],
      [ARGUMENTS, SAID],
    ],
    transcript: [
      ["Run as /acta:transcript,", "Only when the user asks for it,"],
      [ARGUMENTS, SAID],
    ],
    message: [
      ["`/acta:message`", "this skill"],
      [ARGUMENTS, SAID],
    ],
  },
};

export function skillFor(agent: Other, name: string, text: string): string {
  let said = text.replace(/^(?:argument-hint|disable-model-invocation|allowed-tools): .*\n/gm, "");
  for (const [from, to] of WORDS[agent][name] ?? []) {
    if (!said.includes(from)) throw new Error(`the ${name} skill no longer says ${from}`);
    said = said.replace(from, to);
  }
  return said;
}

// ---- the files ----

/** Every file, by its path. */
export function otherFiles({ dataDir, exe, version }: PluginSource, agent: Other): Map<string, string> {
  const plugin = otherPluginDir(dataDir, agent);
  const at = (...parts: string[]) => path.join(plugin, ...parts);
  const about = { name: PLUGIN, version, description: "Acta: project tracker and scoped memory" };
  const servers = Object.fromEntries(
    Object.entries(SERVERS).map(([name, args]) => [
      name,
      {
        ...{ command: exe, args: [...args, "--for", agent] },
        ...(agent === "codex" && { env_vars: CODEX_ENV }),
        ...(agent === "codex" && name !== "acta" && { tool_timeout_sec: WAIT_S }),
      },
    ]),
  );
  const skills = Object.entries(SKILLS).map(
    ([name, text]) => [at("skills", name, "SKILL.md"), skillFor(agent, name, text)] as const,
  );
  if (agent === "gemini") {
    return new Map([
      [at("mcp_config.json"), json({ mcpServers: servers })],
      [at("hooks.json"), json(geminiHooks(exe))],
      ...skills,
      [at("plugin.json"), json(about)],
    ]);
  }
  return new Map([
    [
      path.join(otherRoot(dataDir, agent), ".claude-plugin", "marketplace.json"),
      json({
        name: PLUGIN,
        owner: { name: "Acta" },
        plugins: [{ name: PLUGIN, source: `./plugins/${PLUGIN}`, description: about.description }],
      }),
    ],
    [at(".mcp.json"), json({ mcpServers: servers })],
    [at("hooks", "hooks.json"), json({ hooks: codexHooks(exe) })],
    ...skills,
    [at(".claude-plugin", "plugin.json"), json({ ...about, author: { name: "Acta" } })],
  ]);
}

const isWritten = ([file, text]: [string, string]): boolean => {
  try {
    return fs.readFileSync(file, "utf8") === text;
  } catch {
    return false;
  }
};
export const areOtherFilesCurrent = (source: PluginSource, agent: Other) =>
  [...otherFiles(source, agent)].every(isWritten);

/** Returns how many files it wrote. */
export function writeOtherPlugin(source: PluginSource, agent: Other): number {
  const outdated = [...otherFiles(source, agent)].filter((file) => !isWritten(file));
  for (const [file, text] of outdated) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeAtomic(file, text);
  }
  return outdated.length;
}
