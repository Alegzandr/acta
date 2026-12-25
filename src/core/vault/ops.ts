/** Answers the vault's tools (ADR 0018, 11), in the app. The browser's `fill_credential` is in `browser/fill.ts`. */
import type { Reply } from "../browser/args.ts";
import { done, failed } from "../browser/args.ts";
import { ActaError } from "../error.ts";
import type { VaultArgs, VaultRequest } from "./args.ts";
import { type Broker, badEntry, type Caller, entryId, refusalLine, type UseRequest, vaultList } from "./broker.ts";
import {
  type HttpPlan,
  httpReply,
  type Identity,
  planHttp,
  type Route,
  sendHttp,
  type TextFor,
  whyNot,
} from "./http.ts";
import type { Masks } from "./masks.ts";
import { allowsUse, fileOf, hasSecret, prop, requestHosts, type SecretField, type VaultEntry } from "./model.ts";
import { isBinary, type Named, secretName } from "./names.ts";
import { planRun, runCommand, runReply, variablesOf } from "./run.ts";
import { siteMatches } from "./site.ts";

export interface VaultDesk {
  broker: Broker;
  masks: Masks;
  /** How the app reaches this address. Null: through a proxy that these requests cannot use. */
  route(url: string): Promise<Route | null>;
}

const GUESSED =
  "refused, and Acta locked the vault: the call itself held a value of the vault; write {{V-n.name}}, never a value, and ask the user to unlock";
const FULL = "refused: Acta keeps track of no more values until it restarts; ask the user to restart Acta";
const CHANGED =
  "refused: the entry changed while the user was asked; call vault_list, then call again (nothing was done)";
const STRAYED = "done, but the answer is not shown: it holds a value of another vault entry; tell the user";

export async function answerVault(desk: VaultDesk, caller: Caller, { op, args }: VaultRequest): Promise<Reply> {
  const { broker } = desk;
  if (op === "vault_list") return vaultList(broker.shared(caller), caller.agent, args);
  const id = entryId(args.entry);
  if (id === null) return failed(badEntry(args.entry));
  const use = op === "vault_http" ? "http" : "run";
  const entry = broker.shared(caller).find((one) => one.id === id);
  if (!entry) return failed(refusalLine("not_found", id, use, caller.agent));
  if (!allowsUse(entry, use)) return failed(refusalLine("not_allowed", id, use, caller.agent));
  try {
    return op === "vault_http" ? await http(desk, caller, entry, args) : await run(desk, caller, entry, args);
  } catch (error) {
    if (error instanceof ActaError) return failed(error.message);
    throw error;
  }
}

/** Sealed values as text, each hidden from the agent from here on. Null when no more can be. */
function reader(masks: Masks, entry: VaultEntry, given: Map<SecretField, { bytes: Buffer; validMs?: number }>) {
  const texts = new Map<SecretField, string>();
  const sites = [...entry.sites, ...requestHosts(entry)];
  for (const [field, { bytes, validMs }] of given) {
    const name = secretName(entry.kind, field);
    const text = bytes.toString(isBinary(entry, { name, secret: field }) ? "base64" : "utf8");
    bytes.fill(0);
    const label = field.startsWith("field:") ? entry.fields.find(({ uuid }) => field === `field:${uuid}`)?.name : name;
    if (!masks.remember({ entry: entry.id, field: label ?? name, sites }, text, validMs)) return null;
    texts.set(field, text);
  }
  const textFor: TextFor = (named) => ("value" in named ? named.value : (texts.get(named.secret) ?? ""));
  return { textFor, texts };
}

const sealedIn = (values: Named[]) => [...new Set(values.flatMap((one) => ("secret" in one ? [one.secret] : [])))];

/**
 * Asks, then reads what was allowed. `plan` made again on the entry as it is
 * now must say the same: the wait can take two minutes.
 */
async function allowed<P extends { wish: UseRequest["wish"] }>(
  { broker, masks }: VaultDesk,
  request: UseRequest,
  args: unknown,
  { plan, again }: { plan: P; again: (entry: VaultEntry) => P },
) {
  const { caller, entry: id, wish } = request;
  const used = await broker.use(request);
  if ("refused" in used) return failed(refusalLine(used.refused, id, wish.use, caller.agent));
  const read = reader(masks, used.entry, used.given);
  for (const { bytes } of used.given.values()) bytes.fill(0);
  const refuse = (line: string) => {
    broker.audit(request, "failed");
    return failed(line);
  };
  if (!read) return refuse(FULL);
  if (masks.strayed(JSON.stringify(args), null) !== null || masks.strayed(allText(args), null) !== null) {
    broker.guessed(request);
    return failed(GUESSED);
  }
  if (JSON.stringify(again(used.entry).wish) !== JSON.stringify(plan.wish)) return refuse(CHANGED);
  return { ...read, entry: used.entry, chain: used.chain, refuse };
}
const allText = (value: unknown): string =>
  typeof value === "object" && value !== null
    ? Object.entries(value)
        .map(([name, one]) => `${name}\n${allText(one)}`)
        .join("\n")
    : String(value);

// ---- vault_http ----

/** What the identity of a certificate is made of. Null when it cannot give one. */
function identityFields(entry: VaultEntry): SecretField[] | null {
  const password: SecretField[] = hasSecret(entry, "password") ? ["password"] : [];
  // One that was opened before, apart from this process and in a short time: it asks for no endless work.
  if (fileOf(entry)?.type === "pkcs12") return prop(entry, "@subject") ? ["file", ...password] : null;
  return hasSecret(entry, "private_key") && prop(entry, "@subject") ? ["private_key", ...password] : null;
}

function identityOf(entry: VaultEntry, texts: Map<SecretField, string>, chain: string | null): Identity {
  const password = texts.get("password");
  const passphrase = password === undefined ? {} : { passphrase: password };
  if (fileOf(entry)?.type === "pkcs12") return { pfx: Buffer.from(texts.get("file") ?? "", "base64"), ...passphrase };
  return { key: texts.get("private_key") ?? "", cert: chain ?? "", ...passphrase };
}

async function http(desk: VaultDesk, caller: Caller, entry: VaultEntry, args: VaultArgs<"vault_http">): Promise<Reply> {
  const { masks, broker } = desk;
  const plan = planHttp(entry, args);
  const { method, url, wish, scope } = plan;
  const isCertificate = entry.kind === "certificate";
  const values = isCertificate ? identityFields(entry) : sealedIn(plan.values);
  if (!values) return failed("refused: Acta has no certificate with its private key in that entry; ask the user");
  const target = masks.hide(`${method} ${url.host}${url.pathname}`, { entry: entry.id });
  const request: UseRequest = { caller, entry: entry.id, wish, values, scope, target };
  if (!requestHosts(entry).some((site) => siteMatches(site, url.origin))) {
    broker.audit(request, "wrong_site");
    return failed(refusalLine("wrong_site", entry.id, "http", caller.agent));
  }
  const again = (now: VaultEntry): HttpPlan => planHttp(now, args);
  const got = await allowed(desk, request, args, { plan, again });
  if ("ok" in got) return got;
  try {
    const route = await desk.route(url.href);
    if (!route) return got.refuse("failed: these requests cannot go through a SOCKS proxy; tell the user");
    const identity = isCertificate ? identityOf(got.entry, got.texts, got.chain) : null;
    const answer = await sendHttp(plan, got.textFor, route, identity, caller.signal);
    if (masks.strayed(`${answer.text ?? ""}\n${JSON.stringify(answer.headers)}`, url.origin) !== null) {
      return failed(STRAYED);
    }
    return done(httpReply(answer, (text) => masks.hide(text, { entry: entry.id }), args.max));
  } catch (error) {
    if (error instanceof ActaError) return got.refuse(error.message);
    return got.refuse(caller.signal.aborted ? "cancelled" : whyNot(error, url.host));
  }
}

// ---- vault_run ----

async function run(desk: VaultDesk, caller: Caller, entry: VaultEntry, args: VaultArgs<"vault_run">): Promise<Reply> {
  const { masks } = desk;
  const plan = planRun(entry, args);
  const target = masks.hide(plan.command, { entry: entry.id });
  const values = sealedIn(plan.values);
  const request: UseRequest = { caller, entry: entry.id, wish: plan.wish, values, scope: null, target };
  const got = await allowed(desk, request, args, { plan, again: (now) => planRun(now, args) });
  if ("ok" in got) return got;
  try {
    const now = planRun(got.entry, args);
    const variables = variablesOf(got.entry, now, got.textFor);
    // Acta built it: it holds the password in a form of its own.
    if (
      now.isDatabase &&
      !masks.remember({ entry: entry.id, field: "DATABASE_URL", sites: [] }, variables.DATABASE_URL ?? "")
    ) {
      return got.refuse(FULL);
    }
    const answer = await runCommand(now, variables, caller.signal);
    return done(runReply(answer, (text) => masks.hide(text, { entry: entry.id })));
  } catch (error) {
    if (error instanceof ActaError) return got.refuse(error.message);
    return got.refuse(caller.signal.aborted ? "cancelled" : `failed: the command did not start (${codeOf(error)})`);
  }
}
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? "unknown";
