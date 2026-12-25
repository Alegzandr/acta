/**
 * How Acta's own requests reach the internet (ADR 0019). They go through
 * Chromium, which trusts the system's certificates and knows its proxy, a PAC
 * file included. The proxy is, in order: the person's setting, the one that the
 * environment names, the system's.
 */
import dns from "node:dns/promises";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import tls from "node:tls";
import { Worker } from "node:worker_threads";
import { net, session } from "electron";
import {
  bypassRules,
  noProxyOf,
  type ProxyAddress,
  parseProxy,
  splitList,
  urlOf,
  withoutSignIn,
} from "../core/net/proxy.ts";
import { followedProxy, manualProxy, proxyEntry, type StoredProxy } from "../core/net/settings.ts";
import { systemBypass } from "../core/net/system-bypass.ts";
import type { Store } from "../core/store/store.ts";
import { ADDED_ENV } from "../shared/env.ts";
import {
  type NetworkAnswer,
  type NetworkFailure,
  type NetworkPlace,
  type NetworkRoute,
  type ProxySource,
  placesFor,
} from "../shared/network.ts";
import type { Provider } from "../shared/providers.ts";
import { errorKind, log } from "./log.ts";

const TEST_MS = 10_000;
const URLS: Record<NetworkPlace, string> = {
  updates: "https://github.com/Alegzandr/acta/releases/latest",
  models: "https://huggingface.co/",
  claude: "https://api.anthropic.com/",
  codex: "https://chatgpt.com/",
  gemini: "https://cloudcode-pa.googleapis.com/",
};

/** Why a request failed. Its `code` is for the log: never a host. */
export class NetworkError extends Error {
  readonly failure: NetworkFailure;
  readonly code: string;

  constructor(failure: NetworkFailure) {
    super(failure.why);
    this.failure = failure;
    this.code = failure.why;
  }
}

interface FetchOptions {
  method?: "GET" | "HEAD";
  headers?: Record<string, string>;
  signal?: AbortSignal;
}
interface SignIn {
  username: string;
  password: string;
}
/** What applies now, before the hosts that go around it. */
interface Chosen {
  proxy: ProxyAddress | null;
  bypass: string[];
  source: ProxySource;
}

/** The first of `names` that the environment has, in capitals or not. */
function firstOf(...names: string[]): { variable: string; value: string } | null {
  for (const variable of names) {
    for (const name of [variable, variable.toLowerCase()]) {
      const value = process.env[name];
      if (value?.trim()) return { variable: name, value };
    }
  }
  return null;
}

export class Network {
  readonly #dataDir: string;
  #stored: StoredProxy | null = null;
  /** The setting and the state of its entry, to see a password change. */
  #seen = "";
  /** Who signed the certificates that are not trusted, by host. Chromium looks at each only once. */
  readonly #issuers = new Map<string, string>();
  #testing: Promise<void> = Promise.resolve();
  #chosen: Chosen = { proxy: null, bypass: [], source: { from: "system" } };
  #ready: Promise<void> = Promise.resolve();
  #certificates: Promise<string | null> | null = null;
  /** Asked when the proxy asks: nothing keeps the password here. */
  #password: () => string | null = () => null;

  constructor(dataDir: string) {
    this.#dataDir = dataDir;
  }

  /** Before the database is open: `stored` is what was read of it, if anything. */
  start(stored: StoredProxy | null): void {
    session.defaultSession.setCertificateVerifyProc(({ hostname, certificate, errorCode }, answer) => {
      if (errorCode !== 0) this.#issuers.set(hostname, certificate.issuer.commonName || certificate.issuerName);
      // What Chromium decides.
      answer(-3);
    });
    this.#apply(stored);
  }

  /** The setting of the open database, and what reads the password of its entry while the vault is unlocked. */
  follow(store: Store, password: (entry: number) => string | null): void {
    const stored = followedProxy(store);
    this.#password = () => {
      const entry = proxyEntry(store);
      return entry && password(entry.id);
    };
    const entry = proxyEntry(store, stored);
    const seen = JSON.stringify([stored, entry?.updatedAt, entry?.secrets]);
    if (seen === this.#seen) return;
    this.#seen = seen;
    this.#apply(stored);
  }

  /** The vault was locked: Chromium forgets the password that it was given. */
  forgetSignIn(): void {
    if (this.#stored?.password_kept) void session.defaultSession.clearAuthCache();
  }

  #apply(stored: StoredProxy | null): void {
    this.#stored = stored;
    const before = JSON.stringify(this.#chosen);
    this.#chosen = choose(stored);
    const same = JSON.stringify(this.#chosen) === before;
    const { proxy, bypass, source } = this.#chosen;
    const { defaultSession } = session;
    this.#ready = (async () => {
      if (!same) {
        if (proxy) {
          await defaultSession.setProxy({
            mode: "fixed_servers",
            proxyRules: urlOf(proxy),
            proxyBypassRules: bypassRules(bypass, source.from === "env" ? "env" : "here"),
          });
        } else await defaultSession.setProxy({ mode: source.from === "here" ? "direct" : "system" });
        await defaultSession.closeAllConnections();
      }
      await defaultSession.clearAuthCache();
    })().catch((error) => log(`network: proxy not set (${errorKind(error)})`));
  }

  #signIn(): SignIn | null {
    const { proxy, source } = this.#chosen;
    if (source.from === "env") {
      return proxy?.username ? { username: proxy.username, password: proxy.password ?? "" } : null;
    }
    if (!proxy || !this.#stored) return null;
    const { username, password_kept } = this.#stored;
    const password = password_kept ? this.#password() : null;
    // With its password in the locked vault, nothing: the name alone is a failed sign-in of the person's account.
    if (password === null && (password_kept || !username)) return null;
    return { username: username ?? "", password: password ?? "" };
  }

  /** A request that began before the setting changed may still hear from the proxy of before. */
  #isChosen(host: string, port: number): boolean {
    const { proxy } = this.#chosen;
    const bare = (name: string) => name.toLowerCase().replace(/^\[|\]$/g, "");
    return proxy !== null && bare(proxy.host) === bare(host) && proxy.port === port;
  }

  /** As the page's own, through the proxy that applies, signed in to it when it asks. */
  async fetch(url: string, { method = "GET", headers = {}, signal }: FetchOptions = {}): Promise<Response> {
    await this.#ready;
    return new Promise((resolve, reject) => {
      const request = net.request({ url, method, headers, cache: "no-store" });
      let refused: NetworkFailure | null = null;
      let tried = false;
      const fail = (error: unknown) => reject(refused ? new NetworkError(refused) : error);
      const stop = () => {
        reject(signal?.reason);
        request.abort();
      };
      if (signal?.aborted) return stop();
      signal?.addEventListener("abort", stop, { once: true });
      request.on("login", ({ isProxy, scheme, host, port }, answer) => {
        const takes = scheme === "basic" || scheme === "digest";
        const signIn = isProxy && takes && !tried && this.#isChosen(host, port) ? this.#signIn() : null;
        tried = true;
        if (signIn) return answer(signIn.username, signIn.password);
        if (isProxy) refused = { why: takes ? "proxy_auth" : "ntlm" };
        answer();
      });
      request.on("error", (error) => {
        void this.#explain(error, url).then((failure) => fail(new NetworkError(failure)));
      });
      request.on("response", (message) => {
        const { statusCode } = message;
        const empty = method === "HEAD" || statusCode === 204 || statusCode === 304;
        const body = message as unknown as Readable;
        // Unheard, it would bring up the system's window for a crash.
        body.on("error", () => {});
        if (refused) return fail(null);
        signal?.addEventListener("abort", () => body.destroy(signal.reason), { once: true });
        if (empty) body.resume();
        // The only one that is read: others may hold what a Response refuses.
        const range = message.headers["content-range"];
        const headers: Record<string, string> = range === undefined ? {} : { "content-range": String(range) };
        resolve(new Response(empty ? null : (Readable.toWeb(body) as ReadableStream), { status: statusCode, headers }));
      });
      request.end();
    });
  }

  async #explain(error: Error, url: string): Promise<NetworkFailure> {
    const { proxy } = this.#chosen;
    const { hostname } = new URL(url);
    const reason = withoutSignIn(error.message);
    const [, name = ""] = /net::ERR_(\w+)/.exec(error.message) ?? [];
    if (name === "PROXY_CONNECTION_FAILED" && proxy) {
      const found = await dns.lookup(proxy.host.replace(/[[\]]/g, "")).catch(() => null);
      return found ? { why: "proxy_refused" } : { why: "dns", host: proxy.host };
    }
    if (name === "PROXY_CONNECTION_FAILED" || name === "TUNNEL_CONNECTION_FAILED") return { why: "proxy_refused" };
    if (name === "PROXY_AUTH_UNSUPPORTED") return { why: "ntlm" };
    if (name === "PROXY_AUTH_REQUESTED") return { why: "proxy_auth" };
    if (name === "NAME_NOT_RESOLVED") return { why: "dns", host: hostname };
    if (name === "TIMED_OUT" || name === "CONNECTION_TIMED_OUT") return { why: "timeout", s: TEST_MS / 1000 };
    return { why: "other", reason };
  }

  /** The proxy of `url`, as `host:port`, and how it is spoken to. */
  async #proxyOf(url: string): Promise<{ label: string; scheme: "http" | "https" | null } | null> {
    await this.#ready;
    const [first = ""] = (await session.defaultSession.resolveProxy(url)).split(";");
    const [, kind = "", label = ""] = /^\s*(\w+)\s+(\S+)/.exec(first) ?? [];
    return label ? { label, scheme: kind === "PROXY" ? "http" : kind === "HTTPS" ? "https" : null } : null;
  }

  /**
   * For a request of the vault's (ADR 0018), which this process makes itself:
   * Chromium keeps what it sends in memory and takes no certificate for one
   * request. Null through a SOCKS proxy. The sign-in is for that request alone.
   */
  async direct(url: string): Promise<{ proxy: string | null; trusted: string[] } | null> {
    const found = await this.#proxyOf(url);
    if (found && !found.scheme) return null;
    const signIn = found && this.#signIn();
    const part = encodeURIComponent;
    const as = signIn ? `${part(signIn.username)}:${part(signIn.password)}@` : "";
    const extra = process.env.NODE_EXTRA_CA_CERTS ? null : await this.#exported();
    const more = extra ? [await fs.readFile(extra, "utf8")] : [];
    return {
      proxy: found && `${found.scheme}://${as}${found.label}`,
      trusted: [...tls.getCACertificates("default"), ...more],
    };
  }

  async route(): Promise<NetworkRoute> {
    const [found, env] = await Promise.all([this.#proxyOf(URLS.updates), this.terminalEnv()]);
    const named = Object.entries(env).filter(([name]) => name === "HTTPS_PROXY" || name === "NODE_EXTRA_CA_CERTS");
    return {
      proxy: found?.label ?? null,
      source: this.#chosen.source,
      outside: named.map(([name, value]) => `${name}=${value}`),
    };
  }

  /** What a session needs in the terminal and the person's own environment does not say. Never a sign-in. */
  async terminalEnv(): Promise<Record<string, string>> {
    const env: Record<string, string> = {};
    if (!firstOf("HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY")) {
      const found = await this.#proxyOf(URLS.claude);
      // Claude Code takes no SOCKS proxy: naming one would break what might work without.
      if (found?.scheme) {
        const { proxy, bypass } = this.#chosen;
        const address = proxy ? urlOf(proxy) : `${found.scheme}://${found.label}`;
        Object.assign(env, { HTTPS_PROXY: address, HTTP_PROXY: address });
        if (!firstOf("NO_PROXY")) {
          const others = proxy ? bypass : await systemBypass();
          env.NO_PROXY = [...new Set(["localhost", "127.0.0.1", "::1", ...noProxyOf(others)])].join(",");
        }
      }
    }
    const file = process.env.NODE_EXTRA_CA_CERTS ? null : await this.#exported();
    if (file) env.NODE_EXTRA_CA_CERTS = file;
    // An Acta started from there finds its own way again: these would pass for the person's.
    const added = Object.keys(env).join(",");
    return added ? { ...env, [ADDED_ENV]: added } : env;
  }

  /** Once in the life of the app, when first needed. */
  #exported(): Promise<string | null> {
    this.#certificates ??= new Promise((resolve) => {
      const failed = (error: unknown) => {
        log(`network: certificates not exported (${errorKind(error)})`);
        resolve(null);
      };
      const worker = new Worker(path.join(__dirname, "certs.cjs"), { workerData: { dataDir: this.#dataDir } });
      worker.on("message", resolve);
      worker.on("error", failed);
    });
    return this.#certificates;
  }

  /** One test at a time: two would try a wrong password twice. */
  test(
    tell: (place: NetworkPlace, answer: NetworkAnswer) => void,
    agents: readonly Provider[] = ["claude"],
  ): Promise<void> {
    const run = this.#testing.then(() => this.#test(tell, agents));
    this.#testing = run.catch(() => {});
    return run;
  }

  /**
   * One request to each place. Side by side, but those behind a proxy that is
   * signed in to one after the other, until one ends in a way that may be a
   * refused password, whose answer the rest take: several failures lock an account.
   */
  async #test(tell: (place: NetworkPlace, answer: NetworkAnswer) => void, agents: readonly Provider[]): Promise<void> {
    const { defaultSession } = session;
    await this.#ready;
    await defaultSession.forceReloadProxyConfig();
    // A password of before must not make this one look right.
    await defaultSession.clearAuthCache();
    await defaultSession.closeAllConnections();
    const signsIn = this.#signIn() !== null;
    const inTurn: NetworkPlace[] = [];
    const sideBySide: NetworkPlace[] = [];
    for (const { id } of placesFor(agents)) {
      (signsIn && (await this.#proxyOf(URLS[id])) ? inTurn : sideBySide).push(id);
    }
    const alone = sideBySide.map(async (place) => tell(place, await this.#check(place)));
    let refused: NetworkAnswer = null;
    let proven = false;
    for (const place of inTurn) {
      const answer: NetworkAnswer = refused ?? (await this.#check(place));
      proven ||= isReached(answer);
      if (!proven && answer?.why !== "proxy_refused") refused = answer;
      tell(place, answer);
    }
    await Promise.all(alone);
  }

  async #check(place: NetworkPlace): Promise<NetworkAnswer> {
    try {
      const { status } = await this.fetch(URLS[place], { method: "HEAD", signal: AbortSignal.timeout(TEST_MS) });
      // Any other answer of the server is a connection. A refusal is how a filter says no.
      return status === 403 || status === 451 || status >= 500 ? { why: "other", reason: `HTTP ${status}` } : null;
    } catch (error) {
      if (!(error instanceof NetworkError)) return { why: "timeout", s: TEST_MS / 1000 };
      const { failure } = error;
      const issuer = this.#issuers.get(new URL(URLS[place]).hostname);
      return failure.why === "other" && failure.reason.includes("ERR_CERT") && issuer
        ? { why: "cert", issuer: issuer.slice(0, 80) }
        : failure;
    }
  }
}

/** The proxy let the request through: its password is right. */
const isReached = (answer: NetworkAnswer): boolean =>
  answer === null || answer.why === "cert" || (answer.why === "other" && /^HTTP|ERR_CERT/.test(answer.reason));

function choose(stored: StoredProxy | null): Chosen {
  const mode = stored?.mode ?? "system";
  if (stored && mode === "manual")
    return { proxy: manualProxy(stored), bypass: stored.bypass, source: { from: "here" } };
  if (mode === "none") return { proxy: null, bypass: [], source: { from: "here" } };
  const named = firstOf("HTTPS_PROXY", "ALL_PROXY");
  const proxy = named && parseProxy(named.value);
  if (!proxy) return { proxy: null, bypass: [], source: { from: "system" } };
  const bypass = splitList(firstOf("NO_PROXY")?.value ?? "");
  return { proxy, bypass, source: { from: "env", variable: named.variable } };
}
