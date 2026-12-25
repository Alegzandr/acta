/**
 * An HTTPS request with a value of the vault in it (ADR 0018, 4), made by the
 * app: the agent writes `{{V-12.password}}` where the value goes, and reads
 * the answer without it. It goes to the entry's hosts only, follows no
 * redirect, and the certificates are always checked.
 */
import https from "node:https";
import tls from "node:tls";
import zlib from "node:zlib";
import type { HttpWish } from "../../shared/vault.ts";
import { clip } from "../browser/policy.ts";
import { defuse, Fence, oneLine } from "../browser/render.ts";
import { invalid } from "../error.ts";
import { shortId } from "../model.ts";
import type { VaultArgs } from "./args.ts";
import { HTTP_METHODS } from "./broker.ts";
import type { VaultEntry } from "./model.ts";
import { findName, isBinary, type Named, namesOf } from "./names.ts";

const URL_MAX = 4_000;
const HEADERS_MAX = 30;
const HEADER_MAX = 8_000;
/** Read of an answer, unpacked. */
const ANSWER_MAX = 1024 * 1024;
const LIMIT_MS = 60_000;
export const HTTP_BUDGET = 6_000;
const HTTP_BUDGET_MAX = 8_000;

/** Other braces are the text's own: a workflow has `${{ secrets.X }}`. */
const REF = /\{\{\s{0,8}(V-\d[^{}]{0,200})\}\}/gi;
/** Of the body, on the bar. */
const BODY_SHOWN = 2_000;
/** The connection's own, or what would send the request or its answer elsewhere. */
const KEPT =
  /^(?:host|connection|keep-alive|transfer-encoding|content-length|upgrade|te|trailer|range|if-range|x-method.*|expect|accept-encoding|proxy-.*|forwarded|x-forwarded-.*|x-original-.*|x-rewrite-.*|x-http-method.*)$/i;
const TOKEN = /^[\w!#$%&'*+.^`|~-]+$/;

type Method = (typeof HTTP_METHODS)[number];
type Encode = (value: string) => string;

/** A text with places for values, each written as its place needs. */
type Part = string | { named: Named; encode: Encode };

/** A request, checked, before anyone is asked: nothing in it is a value yet. */
export interface HttpPlan {
  method: Method;
  url: URL;
  headers: [name: string, parts: Part[], basic: boolean][];
  query: Part[];
  body: Part[] | null;
  /** What it needs of the entry. */
  values: Named[];
  /** What the person reads. */
  wish: HttpWish;
  /** What "Allow for this session" covers: the same values, put in the same places. */
  scope: string;
}

const plain: Encode = (value) => value;
const inQuery: Encode = (value) =>
  encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const inForm: Encode = (value) => new URLSearchParams([["", value]]).toString().slice(1);
const inJson: Encode = (value) => JSON.stringify(value).slice(1, -1);
const XML: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
const inXml: Encode = (value) => value.replace(/[&<>"']/g, (c) => XML[c] as string);

/** `V-12.password` of this entry. Throws the line for the agent. */
export function readRef(entry: VaultEntry, text: string): Named {
  const id = shortId("vaultEntry", entry.id);
  const [, of = "", name = ""] = /^([^.]*)\.(.+)$/.exec(text.trim()) ?? [];
  if (of.toUpperCase() !== id) throw invalid(`refused: ${oneLine(text, 40)} is not of ${id}; write ${id}.<name>`);
  const named = findName(entry, name);
  if (named) return named;
  const names = namesOf(entry).map((one) => one.name);
  throw invalid(`refused: ${id} has no ${oneLine(name, 40)}; it has ${oneLine(names.join(", "), 200) || "no value"}`);
}

export function planHttp(entry: VaultEntry, args: VaultArgs<"vault_http">): HttpPlan {
  const values: Named[] = [];
  const isCertificate = entry.kind === "certificate";
  const id = shortId("vaultEntry", entry.id);
  const parts = (text: string, encode: Encode): Part[] =>
    text.split(REF).map((piece, i): Part => {
      if (i % 2 === 0) return piece;
      if (isCertificate) throw invalid(`refused: Acta presents the certificate of ${id} itself; write no {{...}}`);
      const named = readRef(entry, piece);
      if (isBinary(entry, named)) throw invalid(`refused: ${id}.${named.name} is not text`);
      values.push(named);
      return { named, encode };
    });

  const method = HTTP_METHODS.find((one) => one === args.method.toUpperCase());
  if (!method) throw invalid(`refused: method must be one of ${HTTP_METHODS.join(", ")}`);
  if (args.url.length > URL_MAX) throw invalid(`refused: url is ${args.url.length} chars, at most ${URL_MAX}`);
  const [, before = "", asked = ""] = /^([^?#]*)(?:\?([^#]*))?/.exec(args.url.trim()) ?? [];
  if (/[{}]/.test(before)) throw invalid("refused: in url, a {{...}} may only be after the ?");
  const url = URL.canParse(before) ? new URL(before) : null;
  if (url?.protocol !== "https:") throw invalid("refused: url must be a full https:// address");
  if (url.username || url.password) throw invalid("refused: no sign-in in url; use an Authorization header");
  const query = parts(asked, inQuery).map((part) =>
    // As a browser sends it: what is not allowed there is encoded, what is stays.
    // The dot keeps a space at its end.
    typeof part === "string" ? new URL(`https://x/?${part}.`).search.slice(1, -1) : part,
  );
  const inTheQuery = values.length;

  const headers: HttpPlan["headers"] = [];
  const given = Object.entries(args.headers ?? {});
  if (given.length > HEADERS_MAX) throw invalid(`refused: at most ${HEADERS_MAX} headers`);
  const holders: string[] = [];
  let type = "";
  for (const [name, text] of given) {
    if (!TOKEN.test(name)) throw invalid(`refused: bad header name ${oneLine(name, 40)}`);
    if (KEPT.test(name)) throw invalid(`refused: Acta sets the ${name} header itself`);
    if (typeof text !== "string" || text.length > HEADER_MAX || /[\0\r\n]/.test(text)) {
      throw invalid(`refused: the ${name} header must be one line of text, at most ${HEADER_MAX} chars`);
    }
    if (headers.some(([known]) => known.toLowerCase() === name.toLowerCase())) {
      throw invalid(`refused: two ${name} headers`);
    }
    const count = values.length;
    // `Basic {{V-12.username}}:{{V-12.password}}`: only Acta can encode it.
    const basic = /^Basic\s/i.test(text) && /\{\{\s{0,8}V-/i.test(text) ? text.slice(6).trim() : undefined;
    headers.push([name, parts(basic ?? text, plain), basic !== undefined]);
    if (values.length > count) holders.push(name);
    if (name.toLowerCase() === "content-type") type = text.toLowerCase();
  }

  let body: Part[] | null = null;
  const beforeBody = values.length;
  if (args.body !== undefined) {
    if (method === "GET" || method === "HEAD") throw invalid(`refused: a ${method} request has no body`);
    const isJson = type ? /[/+]json\b/.test(type) : /^\s*(?:\[|\{(?!\{))/.test(args.body);
    if (isJson && !isValidJson(args.body)) {
      throw invalid('refused: body is not valid JSON; write each {{...}} inside a string, "{{V-12.secret}}"');
    }
    if (!type) headers.push(["Content-Type", [isJson ? "application/json" : "text/plain; charset=utf-8"], false]);
    const isForm = type.includes("x-www-form-urlencoded");
    body = parts(args.body, isJson ? inJson : isForm ? inForm : /[/+]xml\b/.test(type) ? inXml : plain);
  }
  if (values.length === 0 && !isCertificate) {
    const first = namesOf(entry)[0]?.name ?? "secret";
    throw invalid(`refused: nothing of ${id} is in the request; write {{${id}.${first}}} where the value goes`);
  }

  const inBody = values.length > beforeBody;
  const where = { headers: holders, query: inTheQuery > 0, body: inBody };
  const names = [...new Set(values.map(({ name }) => name))].sort();
  const asWritten = (parts: Part[]) =>
    parts.map((part) => (typeof part === "string" ? part : `{{${id}.${part.named.name}}}`)).join("");
  const search = asWritten(query);
  const lines = [
    `${method} ${url.origin}${url.pathname}${search && `?${search}`}`,
    ...headers.map(([name, of, basic]) => `${name}: ${basic ? "Basic " : ""}${asWritten(of)}`),
  ];
  const said = body ? asWritten(body) : "";
  if (said) lines.push("", said.length > BODY_SHOWN ? `${clip(said, BODY_SHOWN)}\n+${said.length - BODY_SHOWN}` : said);
  const text = readable(lines.join("\n"));
  const wish: HttpWish = { use: "http", method, host: url.host, text, where };
  if (isCertificate) wish.certificate = true;
  // In an address or a body, a value may be kept by whoever reads that path: another path is another question.
  const at = where.query || where.body ? url.pathname : "";
  const scope = JSON.stringify([url.origin, method, at, where, names]);
  return { method, url, headers, query, body, values, wish, scope };
}

/** What draws nothing, or turns the text around it, shows as a mark. */
const readable = (text: string) =>
  text.replace(/\r\n?/g, "\n").replace(/[^\P{C}\n\t]|[\p{DI}\u2800]|[^\S \t\n]/gu, "\ufffd");

function isValidJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** Reads a value by its name. */
export type TextFor = (named: Named) => string;
const fill = (parts: Part[], textFor: TextFor) =>
  parts.map((part) => (typeof part === "string" ? part : part.encode(textFor(part.named)))).join("");

/** How the app reaches the internet: ADR 0019. */
export interface Route {
  /** With its sign-in, for this process alone. */
  proxy: string | null;
  /** The certificates that are trusted, the system's included. */
  trusted: string[];
}
/** The identity a certificate gives to the connection. */
export type Identity = Pick<tls.SecureContextOptions, "pfx" | "passphrase" | "key" | "cert">;

export interface HttpAnswer {
  status: number;
  reason: string;
  headers: Record<string, string>;
  /** Null when it is not text, or too long once unpacked. */
  text: string | null;
  isTooLong?: boolean;
  bytes: number;
  /** Longer than Acta reads. */
  cut: boolean;
}

export async function sendHttp(
  plan: HttpPlan,
  textFor: TextFor,
  { proxy, trusted }: Route,
  identity: Identity | null,
  signal: AbortSignal,
): Promise<HttpAnswer> {
  const { method, url } = plan;
  // As bytes: Node writes a header as Latin-1.
  const written = (text: string) => Buffer.from(text).toString("latin1");
  const headers = Object.fromEntries(
    plan.headers.map(([name, parts, basic]) => {
      const text = fill(parts, textFor);
      if (/[\0\r\n]/.test(text))
        throw invalid(`refused: a value has several lines, which the ${name} header cannot hold`);
      return [name, basic ? `Basic ${Buffer.from(text).toString("base64")}` : written(text)];
    }),
  );
  if (!Object.keys(headers).some((name) => name.toLowerCase() === "user-agent")) headers["User-Agent"] = "Acta";
  const body = plan.body && Buffer.from(fill(plan.body, textFor));
  if (body) headers["Content-Length"] = String(body.length);
  const query = fill(plan.query, textFor);
  const agent = new https.Agent({ keepAlive: false, ...(proxy && { proxyEnv: { HTTPS_PROXY: proxy } }) });
  const over = AbortSignal.any([signal, AbortSignal.timeout(LIMIT_MS)]);
  try {
    return await new Promise((resolve, reject) => {
      const request = https.request(
        {
          ...{
            method,
            headers,
            agent,
            signal: over,
            host: url.hostname.replace(/^\[|\]$/g, ""),
            port: url.port || 443,
          },
          path: url.pathname + (query && `?${query}`),
          ...{ secureContext: tls.createSecureContext({ ca: trusted, ...identity }), rejectUnauthorized: true },
          ...(!/^[\d.]+$|:/.test(url.hostname) && { servername: url.hostname }),
        },
        (answer) => {
          const chunks: Buffer[] = [];
          let size = 0;
          const end = (cut: boolean) => {
            const got = Buffer.concat(chunks);
            const heads = Object.entries(answer.headers).map(([name, value]) => [name, String(value)]);
            const { statusCode: status = 0, statusMessage: reason = "" } = answer;
            const headers = Object.fromEntries(heads) as Record<string, string>;
            resolve({ status, reason, headers, ...textOf(got, headers, cut) });
          };
          answer.on("data", (chunk: Buffer) => {
            chunks.push(chunk);
            size += chunk.length;
            if (size <= ANSWER_MAX) return;
            answer.destroy();
            end(true);
          });
          answer.on("end", () => end(false));
          answer.on("error", reject);
        },
      );
      request.on("error", reject);
      request.end(body ?? undefined);
    });
  } finally {
    agent.destroy();
  }
}

const UNPACK: Record<string, (bytes: Buffer, options: zlib.ZlibOptions) => Buffer> = {
  gzip: zlib.gunzipSync,
  deflate: zlib.inflateSync,
  br: zlib.brotliDecompressSync,
};

function textOf(got: Buffer, headers: Record<string, string>, cut: boolean) {
  const none = { text: null, bytes: got.length, cut };
  let bytes = got;
  const packed = headers["content-encoding"]?.trim().toLowerCase();
  if (packed && packed !== "identity" && got.length > 0) {
    const unpack = Object.hasOwn(UNPACK, packed) ? UNPACK[packed] : undefined;
    if (!unpack || cut) return none;
    try {
      bytes = unpack(got, { maxOutputLength: ANSWER_MAX });
    } catch (error) {
      const isTooLong = (error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE";
      return { ...none, isTooLong };
    }
  }
  const [, charset = "utf-8"] = /charset="?([\w-]+)/i.exec(headers["content-type"] ?? "") ?? [];
  if (bytes.subarray(0, 8_000).includes(0) && !/^utf-16/i.test(charset)) return none;
  try {
    const text = new TextDecoder(charset, { fatal: /^utf-?8$/i.test(charset) && !cut }).decode(bytes);
    return { text, bytes: bytes.length, cut };
  } catch {
    return none;
  }
}

/** Why it was not sent or not answered, without any address of a proxy. */
export function whyNot(error: unknown, host: string): string {
  const { code = "", name } = error as NodeJS.ErrnoException;
  if (name === "TimeoutError") return `failed: ${host} did not answer within ${LIMIT_MS / 1000} s`;
  if (/PROXY/.test(code))
    return "failed: the proxy refused the connection; ask the user to check it in Acta's settings";
  if (/CERT|SIGNED|SSL|TLS/.test(code)) return `failed: the certificate or the TLS of ${host} was refused (${code})`;
  return `failed: no answer from ${host}${/^[A-Z_\d]+$/.test(code) ? ` (${code})` : ""}`;
}

/** What tells an agent what to do next. The others only cost. */
const SHOWN = ["content-type", "location", "retry-after", "www-authenticate", "link", "etag", "x-ratelimit-remaining"];

/** What the agent reads, already without any value: the head, then the body between its marks. */
export function httpReply(answer: HttpAnswer, hide: (text: string) => string, max = HTTP_BUDGET): string {
  const { status, reason, headers, text, bytes, cut, isTooLong } = answer;
  const fence = new Fence();
  const read = (text: string) => defuse(hide(cleanLines(text)));
  const heads = SHOWN.flatMap((name) => (headers[name] ? [`${name}: ${oneLine(read(headers[name]), 300)}`] : []));
  const body = text === null ? null : read(text);
  const size = `${bytes}${cut ? "+" : ""} bytes`;
  const says =
    body === null
      ? `, ${size}, ${isTooLong ? "over 1 MB unpacked" : "not text"}: not shown`
      : body === ""
        ? ", no body"
        : `, ${size}`;
  const head = `HTTP ${status}${says}`;
  const inside = [oneLine(read(reason), 60), ...heads].filter(Boolean);
  const room = Math.min(Math.max(max, 200), HTTP_BUDGET_MAX) - head.length - fence.cost - 60;
  const fits = clip(inside.join("\n"), Math.min(1_200, room));
  const left = Math.max(0, room - fits.length - 2);
  const shown = body && (body.length > left ? body.slice(0, left) : body);
  const lines = [fits, ...(shown ? ["", shown] : [])];
  const rest = body && shown ? body.length - shown.length : 0;
  return `${head}\n${fence.around(lines)}${rest > 0 ? `\n+${rest} chars not shown; ask for less, or raise max` : ""}`;
}

/** Text of a program or a server: its lines stay, what draws on a terminal goes. Before any value is looked for. */
export const cleanLines = (text: string): string =>
  text
    // biome-ignore lint/suspicious/noControlCharactersInRegex: colours and moves of a terminal
    .replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-_])/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[^\P{Cc}\n\t]/gu, "")
    .trim();
