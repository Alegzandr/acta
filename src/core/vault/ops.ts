/** Answers the vault's tools (ADR 0018, 11), in the app. The browser's `fill_credential` is in `browser/fill.ts`. */
import type { Reply } from "../browser/args.ts";
import { done, failed } from "../browser/args.ts";
import { ActaError } from "../error.ts";
import type { VaultArgs, VaultRequest } from "./args.ts";
import { type Broker, badEntry, type Caller, entryId, refusalLine, type UseRequest, vaultList } from "./broker.ts";
import {
  type HttpAnswer,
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
import { planRun, type RunAnswer, runCommand, runReply, variablesOf } from "./run.ts";
import { siteMatches } from "./site.ts";

export interface VaultDesk {
  broker: Broker;
  masks: Masks;
  /** How the app reaches this address. Null: through a proxy that these requests cannot use. */
  route(url: string): Promise<Route | null>;
}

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
    const isCustom = field.startsWith("field:");
    const label = isCustom ? entry.fields.find(({ uuid }) => field === `field:${uuid}`)?.name : name;
    if (!masks.remember({ entry: entry.id, field: label ?? name, sites, isCustom }, text, validMs)) return null;
    texts.set(field, text);
  }
  const textFor: TextFor = (named) => ("value" in named ? named.value : (texts.get(named.secret) ?? ""));
  return { textFor, texts };
}

const sealedIn = (values: Named[]) => [...new Set(values.flatMap((one) => ("secret" in one ? [one.secret] : [])))];

/**
 * Asks, then reads what was allowed. The plan is made again on the entry as it
 * is then, since the wait can take two minutes: it must say the same.
 */
async function allowed<P extends { wish: UseRequest["wish"] }>(
  { broker, masks }: VaultDesk,
  asked: Omit<UseRequest, "take" | "wish">,
  args: unknown,
  plan: P,
  again: (entry: VaultEntry) => P,
) {
  const { wish } = plan;
  const got: { taken?: NonNullable<ReturnType<typeof reader>> & { plan: P } } = {};
  const take: UseRequest["take"] = (given, entry) => {
    let read: ReturnType<typeof reader>;
    try {
      read = reader(masks, entry, given);
    } finally {
      for (const { bytes } of given.values()) bytes.fill(0);
    }
    if (!read) return "full";
    // The agent may have written one that was not known until now.
    request.target = masks.hide(asked.target, { entry: entry.id });
    request.isOnce = masks.isGuessable(entry.id);
    const texts = [JSON.stringify(args), allText(args)];
    if (texts.some((text) => masks.strayed(text, null) !== null || masks.isTried(text, entry.id))) return "guessed";
    let now: P;
    try {
      now = again(entry);
    } catch {
      return "changed";
    }
    if (JSON.stringify(now.wish) !== JSON.stringify(wish)) return "changed";
    got.taken = { ...read, plan: now };
    return null;
  };
  const target = masks.hide(asked.target, { entry: asked.entry });
  const request: UseRequest = { ...asked, target, wish, take };
  const used = await broker.use(request);
  if ("refused" in used) return failed(refusalLine(used.refused, asked.entry, wish.use, asked.caller.agent));
  const refuse = (line: string) => {
    broker.audit(request, "failed");
    return failed(line);
  };
  if (!got.taken) throw new Error("the values were not taken");
  const hide = (text: string) => masks.hide(text, { entry: asked.entry });
  return { ...got.taken, hide, isOnce: request.isOnce === true, entry: used.entry, chain: used.chain, refuse };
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
  const { method, url, scope } = plan;
  const isCertificate = entry.kind === "certificate";
  const values = isCertificate ? identityFields(entry) : sealedIn(plan.values);
  if (!values) return failed("refused: Acta has no certificate with its private key in that entry; ask the user");
  const target = `${method} ${url.host}${url.pathname}`;
  const request = { caller, entry: entry.id, values, scope, target };
  if (!requestHosts(entry).some((site) => siteMatches(site, url.origin))) {
    broker.audit(
      { ...request, target: masks.hide(target, { entry: entry.id }), wish: plan.wish, take: () => null },
      "wrong_site",
    );
    return failed(refusalLine("wrong_site", entry.id, "http", caller.agent));
  }
  const got = await allowed<HttpPlan>(desk, request, args, plan, (now) => planHttp(now, args));
  if ("ok" in got) return got;
  let answer: HttpAnswer;
  try {
    const route = await desk.route(url.href);
    if (!route) return got.refuse("failed: these requests cannot go through a SOCKS proxy; tell the user");
    const identity = isCertificate ? identityOf(got.entry, got.texts, got.chain) : null;
    answer = await sendHttp(got.plan, got.textFor, route, identity, caller.signal);
  } catch (error) {
    if (error instanceof ActaError) return got.refuse(error.message);
    return got.refuse(caller.signal.aborted ? "cancelled" : whyNot(error, url.host));
  }
  // Given out while this one waited: hiding it here would confirm a guess that nobody was asked about.
  // Said whether or not the value is in the answer.
  if (!got.isOnce && masks.isGuessable(entry.id)) {
    return failed("done, but the answer is not shown: another value of this entry was used meanwhile");
  }
  // Piece by piece, a value has no form that is known.
  if (answer.status === 206) return failed("done, but the answer is not shown: the server sent a part of it");
  if (masks.strayed(`${answer.text ?? ""}\n${JSON.stringify(answer.headers)}`, url.origin) !== null) {
    return failed(STRAYED);
  }
  return done(httpReply(answer, got.hide, args.max));
}

// ---- vault_run ----

async function run(desk: VaultDesk, caller: Caller, entry: VaultEntry, args: VaultArgs<"vault_run">): Promise<Reply> {
  const { masks } = desk;
  const plan = planRun(entry, args);
  const values = sealedIn(plan.values);
  const request = { caller, entry: entry.id, values, scope: null, target: plan.command };
  const got = await allowed(desk, request, args, plan, (now) => planRun(now, args));
  if ("ok" in got) return got;
  let answer: RunAnswer;
  try {
    const variables = variablesOf(got.entry, got.plan, got.textFor);
    const { DATABASE_URL: address = "" } = variables;
    const about = { entry: entry.id, field: "DATABASE_URL", sites: [] };
    // Acta built it: it holds the password in a form of its own.
    if (got.plan.isDatabase && variables.DB_PASSWORD && !masks.remember(about, address)) {
      return got.refuse(refusalLine("full", entry.id, "run", caller.agent));
    }
    answer = await runCommand(got.plan, variables, caller.signal);
  } catch (error) {
    if (error instanceof ActaError) return got.refuse(error.message);
    return got.refuse(caller.signal.aborted ? "cancelled" : `failed: the command did not start (${codeOf(error)})`);
  }
  return done(runReply(answer, got.hide));
}
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? "unknown";
