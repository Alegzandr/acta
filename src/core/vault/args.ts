/** The vault tools' parameters: what the MCP server offers, and what the app reads again. */
import { object, text, type Value } from "../agent/args.ts";
import { atMost } from "../browser/args.ts";
import { invalid } from "../error.ts";

export const VAULT_ARGS = {
  vault_list: object({
    query: atMost(200, text("In titles, usernames and sites.")),
    level: atMost(24, text("all, P-n or E-n.")),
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
