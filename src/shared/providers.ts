/**
 * The coding agents Acta works with (ADR 0022): each is one provider's command
 * line, with the user's own subscription to it. Settings says which are on, and
 * one that is off is not shown anywhere.
 */

export const PROVIDERS = ["claude", "codex", "gemini"] as const;
export type Provider = (typeof PROVIDERS)[number];

interface About {
  /** The agent, as the texts name it. Never translated. */
  name: string;
  /** On a tab, before its number: "Claude 2". */
  short: string;
  /** What is installed, where that is not the agent's name. */
  program: string;
  /** Whose subscription it uses. */
  account: string;
  /** What starts it. */
  command: string;
}

export const ABOUT: Record<Provider, About> = {
  claude: { name: "Claude Code", short: "Claude", program: "Claude Code", account: "Claude", command: "claude" },
  codex: { name: "Codex", short: "Codex", program: "Codex CLI", account: "ChatGPT", command: "codex" },
  // Google moved its subscribers from Gemini CLI to this one on 2026-06-18.
  gemini: { name: "Gemini", short: "Gemini", program: "Antigravity CLI", account: "Google", command: "agy" },
};

export const isProvider = (value: unknown): value is Provider => PROVIDERS.includes(value as Provider);

/** Those that are on, the one that starts by default first. An Acta from before there was a choice has Claude alone. */
export function parseProviders(value: unknown): Provider[] {
  const on = Array.isArray(value) ? [...new Set(value.filter(isProvider))] : [];
  return on.length > 0 ? on : ["claude"];
}
