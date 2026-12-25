/** The vault tools' parameters: what the MCP server offers, and what the app reads again. */
import { int, object, required, text, texts, type Value } from "../agent/args.ts";
import { atMost } from "../browser/args.ts";
import { invalid } from "../error.ts";

export const VAULT_ARGS = {
  vault_list: object({
    query: atMost(200, text("In titles, usernames and sites.")),
    level: atMost(24, text("all, P-n or E-n.")),
  }),
  vault_http: object({
    entry: required(atMost(24, text("V-n."))),
    method: required(atMost(10, text("GET, POST..."))),
    url: required(text("https://, on one of the entry's hosts.")),
    headers: texts(
      '{"Authorization": "Bearer {{V-12.secret}}"}. Basic {{V-12.username}}:{{V-12.password}} is encoded for you.',
    ),
    body: atMost(64 * 1024, text("In JSON, a {{...}} goes inside a string.")),
    max: int("Character budget, default 6000, at most 8000."),
  }),
  vault_run: object({
    entry: required(atMost(24, text("V-n."))),
    env: texts('{"NPM_TOKEN": "V-12.secret"}. Leave out for a database or an env entry: Acta sets every variable.'),
    command: required(text("A shell line that reads the variables; the user sees all of it.")),
    cwd: required(text("Full path of the folder.")),
    timeout: int("Seconds, default 120, at most 600."),
  }),
};

export type VaultOp = keyof typeof VAULT_ARGS;
export type VaultArgs<K extends VaultOp> = Value<(typeof VAULT_ARGS)[K]>;
export type VaultRequest = { [K in VaultOp]: { op: K; args: VaultArgs<K> } }[VaultOp];

export const isVaultOp = (name: unknown): name is VaultOp =>
  typeof name === "string" && Object.hasOwn(VAULT_ARGS, name);

/** Refused with a line for the agent when a field is wrong. */
export function readVaultRequest(value: unknown): VaultRequest {
  const { op, args } = (value ?? {}) as { op?: unknown; args?: unknown };
  if (!isVaultOp(op)) throw invalid("bad request: not one of Acta's operations");
  return { op, args: VAULT_ARGS[op].read(args ?? {}, "") } as VaultRequest;
}
