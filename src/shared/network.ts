/** Settings, Network: what the page shows and changes of how Acta reaches the internet (ADR 0019). */

import { isProvider, type Provider } from "./providers.ts";

export const PROXY_MODES = ["system", "none", "manual"] as const;
export type ProxyMode = (typeof PROXY_MODES)[number];

export interface ProxySettings {
  mode: ProxyMode;
  /** `host:port`. Kept, as the rest, while another mode is chosen. */
  address: string | null;
  bypass: string[];
  username: string | null;
  /** The entry of the vault that is this proxy's. */
  entry: { id: number; title: string; hasPassword: boolean } | null;
}

/** A field as it is typed. */
export type ProxyPatch = { mode: ProxyMode } | { address: string } | { bypass: string } | { username: string };

/** Where the proxy that applies comes from. */
export type ProxySource = { from: "here" | "system" } | { from: "env"; variable: string };

export interface NetworkRoute {
  /** `host:port`. Null: directly. */
  proxy: string | null;
  source: ProxySource;
  /** What Claude Code needs in a terminal that is not Acta's: `NAME=value`. */
  outside: string[];
}

export const NETWORK_PLACES = [
  { id: "updates", host: "github.com" },
  { id: "models", host: "huggingface.co" },
  { id: "claude", host: "api.anthropic.com" },
  { id: "codex", host: "chatgpt.com" },
  { id: "gemini", host: "cloudcode-pa.googleapis.com" },
] as const;
export type NetworkPlace = (typeof NETWORK_PLACES)[number]["id"];
/** Without those of the agents that are off. */
export const placesFor = (agents: readonly Provider[]) =>
  NETWORK_PLACES.filter(({ id }) => !isProvider(id) || agents.includes(id));

/** Why a request did not get through: the `net.err.*` sentences. */
export type NetworkFailure =
  | { why: "proxy_refused" | "proxy_auth" | "ntlm" }
  | { why: "cert"; issuer: string }
  | { why: "dns"; host: string }
  | { why: "timeout"; s: number }
  | { why: "other"; reason: string };
/** Null: connected. */
export type NetworkAnswer = NetworkFailure | null;
