/**
 * `acta mcp vault`: what an agent may do with the user's vault (ADR 0018, 7).
 * The app holds the vault: it decides, asks the user and answers. No tool here
 * returns a sealed value, and none could.
 */
import { launchFromEnv } from "../core/agent/session.ts";
import { isVaultOp, readVaultRequest, VAULT_ARGS, type VaultOp } from "../core/vault/args.ts";
import type { Provider } from "../shared/providers.ts";
import { AppLink } from "./app-link.ts";
import type { Cli } from "./cli.ts";
import { type McpServer, serve, type ToolInfo, type ToolResult } from "./mcp.ts";
import { withoutAsking } from "./server.ts";

/** Under 400 characters: every session reads it. */
export const INSTRUCTIONS =
  "Acta's vault: credentials the user shares with you. You never see a value: vault_list names the entries; to sign in, " +
  "the browser's fill_credential fills a field on the entry's sites. The user may have to allow a use in Acta. " +
  "Access, uses and sites are set by the user, in Acta only: when an entry is missing, ask them.";

const ABOUT: Record<VaultOp, { about: string; reads?: true; always?: true }> = {
  vault_list: {
    about:
      "Call before signing in or using a credential: the vault entries shared with you here (ids, titles, usernames, sites, allowed uses), never their values.",
    ...{ reads: true, always: true },
  },
};

export const VAULT_TOOLS: ToolInfo[] = Object.entries(ABOUT).map(([name, { about, reads, always }]) => ({
  name,
  description: about,
  inputSchema: VAULT_ARGS[name as VaultOp].schema,
  ...(reads && { annotations: { readOnlyHint: true } }),
  ...(always && { _meta: { "anthropic/alwaysLoad": true } }),
}));

export class VaultServer implements McpServer {
  readonly name = "acta-vault";
  readonly version: string;
  readonly instructions = INSTRUCTIONS;
  readonly tools;
  readonly #link: AppLink;

  constructor(cli: Cli, startMs?: number, launch = launchFromEnv()) {
    // Acta asks the user itself, and shows what for.
    this.tools = launch.provider === "codex" ? VAULT_TOOLS.map(withoutAsking) : VAULT_TOOLS;
    this.version = cli.version;
    this.#link = new AppLink(cli, launch, "Acta's vault", startMs);
  }

  call(
    name: string,
    args: Record<string, unknown>,
    meta: Record<string, unknown> = {},
    signal?: AbortSignal,
  ): Promise<ToolResult> | null {
    return isVaultOp(name) ? this.#link.call(meta, () => readVaultRequest({ op: name, args }), signal) : null;
  }

  async ended(): Promise<void> {
    this.#link.close();
  }
}

export const serveVault = (cli: Cli, provider?: Provider) =>
  serve(new VaultServer(cli, undefined, launchFromEnv(process.env, process.cwd(), provider)));
