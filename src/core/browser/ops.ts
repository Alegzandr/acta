/**
 * The ten operations (ADR 0010, "Tools") against a `Host`, which the app
 * implements over a page of its own, and tests over a made-up one. What a reply
 * says is built here, within `BUDGET`, and fenced where it came from a page.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { type Args, done, failed, type Key, type Op, type Reply, type Request } from "./args.ts";
import type { Events, Notice } from "./events.ts";
import { type Filler, fill, screenshotRefusal } from "./fill.ts";
import { check, clip, isSecretField, originOf, type Policy } from "./policy.ts";
import {
  type AxNode,
  type AxTree,
  BUDGET,
  describe,
  Fence,
  fenced,
  fitting,
  hasFlag,
  hasNode,
  nameOf,
  oneLine,
  roleOf,
  snapshotLines,
  textLines,
} from "./render.ts";

/** What every call gets while the user has pressed Stop. */
export const STOPPED = "stopped by the user; ask them before continuing";
/** A page can hold a list of guesses: nothing says which one it was, and no other try comes before the user resumes. */
export const HALTED =
  "stopped by Acta: this call held a value of the user's vault where it may not be used; ask the user, who can resume the browser in Acta";
/** How long `open`, and a click or a key that opens a page, wait for it. */
const LOAD_MS = 15_000;
const WAIT_FOR_MS = 10_000;
const HANDOFF_MS = 600_000;
/** What the lists keep for a `blocked:` line and its newline. The short replies add it to theirs. */
export const NOTICE_ROOM = BUDGET.notices + 1;

export type HandoffEnd = "done" | "stopped" | "timeout";

/**
 * What the agent just did, for the line the user sees and the app words.
 * `target`: a ref with its role and name (`e19 button "Greet"`), or an origin.
 */
export interface Activity {
  kind:
    | ("opened" | "reloaded" | "back" | "forward" | "clicked" | "typed" | "filled" | "screenshot" | "waiting")
    /** Acta stopped the browser: a value of the vault's came up where it should not. */
    | "halted";
  target?: string;
}

/** In CSS pixels, from the corner of what is on screen. */
export interface Part {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Shot {
  jpeg: Buffer;
  width: number;
  height: number;
}

export interface Host {
  readonly events: Events;
  readonly policy: Policy;
  /** The user pressed Stop and has not resumed. */
  readonly stopped: boolean;
  /** Aborted by Stop and when the browser is closed. Another one stands for what comes after. */
  readonly signal: AbortSignal;
  /** Makes the page if there is none, ready for the operations. Throws the line that says why there is none. */
  ensure(): Promise<void>;
  /** One command of the DevTools protocol, on the page. */
  cdp<T = unknown>(method: string, params?: object): Promise<T>;
  activity(what: Activity): void;
  /** Shows the element acted on, for an instant. */
  highlight(node: number): void;
  /** What the page shows, or `part` of it, no wider than `width` and never enlarged. */
  capture(part: Part | null, width: number): Promise<Shot>;
  /** Shows `message` with a Done button and waits for the user. */
  handoff(message: string, ms: number): Promise<HandoffEnd>;
  /** Stop, pressed by Acta itself: only the user resumes. */
  halt(): void;
  /** The session that waits for an answer is gone: nothing waits any more. */
  abandon(): void;
}

/** The most a reply may be, its `blocked:` line included. */
export function budgetOf({ op, args }: Request): number {
  switch (op) {
    case "snapshot":
      return snapshotMax(args);
    case "read":
    case "console":
    case "network":
      return BUDGET[op];
    case "open":
    case "handoff":
      return BUDGET[op] + NOTICE_ROOM;
    case "click":
    case "type":
      return BUDGET.ack + NOTICE_ROOM;
    case "screenshot":
      return BUDGET.caption + NOTICE_ROOM;
    case "fill_credential":
      return BUDGET.error + NOTICE_ROOM;
  }
}

/** The line that a reply ends with, as an error. */
export class Refused extends Error {}
export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

type PageOp = Exclude<Op, "fill_credential">;
const OPS: { [K in PageOp]: (host: Host, args: Args<K>) => Promise<Reply> } = {
  ...{ open, snapshot, read, click, type, screenshot, console: readConsole, network, handoff },
};

/** `filler`: the vault, for the session that asks. */
export async function run(host: Host, request: Request, filler?: Filler): Promise<Reply> {
  const { events } = host;
  // One that the agent writes itself is a guess: seeing it hidden would tell that it is right.
  const written = Object.values(request.args).join("\n");
  events.strayed ??= events.masks.strayed(written, null) ?? events.masks.tried(written);
  const reply = events.strayed === null ? await answer(host, request, filler) : done("");
  const text = events.hide(reply.text);
  const entry = events.strayed;
  if (entry === null) return { ...reply, text };
  events.strayed = null;
  host.activity({ kind: "halted" });
  host.halt();
  filler?.broker.audit(
    { ...filler, entry, field: "password", origin: events.origin ?? "", document: "" },
    "wrong_site",
  );
  return failed(HALTED);
}

async function answer(host: Host, { op, args }: Request, filler?: Filler): Promise<Reply> {
  if (host.stopped) return failed(STOPPED);
  try {
    await host.ensure();
  } catch (error) {
    return failed(host.stopped ? STOPPED : clip(messageOf(error), BUDGET.error));
  }
  let reply: Reply;
  try {
    if (host.stopped) return failed(STOPPED);
    if (op === "fill_credential") {
      reply = filler ? await fill(host, filler, args) : failed("Acta's vault is not available");
    } else reply = await (OPS[op] as (host: Host, args: unknown) => Promise<Reply>)(host, args);
  } catch (error) {
    reply = failed(
      error instanceof Refused ? error.message : clip(`${op} failed: ${oneLine(messageOf(error))}`, BUDGET.error),
    );
  }
  if (!reply.ok && host.stopped) reply = failed(STOPPED);
  const blocked = noticesLine(host.events.drainNotices());
  return blocked ? { ...reply, text: `${reply.text}\n${blocked}` } : reply;
}

const NOTICES: Record<Notice["kind"], (what: string) => string> = {
  navigation: (origin) => `navigation to ${origin}`,
  download: (origin) => `download from ${origin}`,
  popup_here: (origin) => `new window opened here instead: ${origin}`,
  popup: (origin) => `pop-up to ${origin}`,
  dialog: (kind) => `${kind} dialog dismissed`,
  permission: (kind) => `${kind} permission denied`,
  http_auth: (origin) => `sign-in prompt of ${origin}`,
  file_chooser: () => "file chooser (no uploads)",
  external_app: (scheme) => `${scheme}: link to another application`,
};

/** `blocked: [web page n] download from https://example.com; ... [end web page n]` */
export function noticesLine(notices: readonly Notice[]): string | null {
  if (notices.length === 0) return null;
  const fence = new Fence();
  const items = notices.map(({ kind, what }) => oneLine(NOTICES[kind](clip(what, 60))));
  // "; " stands for the newline and one more character.
  const shown = fitting(
    items.map((item) => `${item};`),
    BUDGET.notices - "blocked: ".length - fence.cost - "; +50 more".length,
  );
  const more = items.length - shown;
  const said = [...items.slice(0, shown), ...(more > 0 ? [`+${more} more`] : [])];
  return `blocked: ${fence.inline(said.join("; "))}`;
}

// ---- elements ----

const goneLine = (ref: string) => `${clip(ref, 20)} is not on the page anymore; take a new snapshot`;

/** The node a ref names. */
export function nodeOf(ref: string): number {
  const id = Number(/^e([1-9]\d{0,14})$/.exec(ref.trim())?.[1]);
  if (!id) throw new Refused(`bad ref ${oneLine(ref, 20)}: use an e<n> ref from snapshot`);
  return id;
}

/** A command on the element `ref`: one that went away means that the page changed. */
async function onNode<T>(host: Host, ref: string, method: string, params: object = {}): Promise<T> {
  try {
    return await host.cdp<T>(method, { backendNodeId: nodeOf(ref), ...params });
  } catch (error) {
    if (/no node|could not find node|not found/i.test(messageOf(error))) throw new Refused(goneLine(ref));
    throw error;
  }
}

/** What the page says, without the values of the vault's. */
const told = async <T>(host: Host, method: string, params: object = {}): Promise<T> =>
  host.events.hideIn(await host.cdp<T>(method, params));

/** As the agent may read it. */
const readTree = async (host: Host): Promise<AxTree> => covered(host, await wholeTree(host));
/** `frameId`: of a frame in the page, else the page's own document. What an edit left of a value is still in it. */
export const wholeTree = (host: Host, frameId?: string): Promise<AxTree> =>
  told<AxTree>(host, "Accessibility.getFullAXTree", frameId === undefined ? {} : { frameId });

/** A field that was filled says so, whatever is left there of the value: an edit or a cut makes another text of it. */
function covered({ events }: Host, tree: AxTree): AxTree {
  const { nodes: filled } = events.filled;
  if (filled.size === 0) return tree;
  const labels = new Map<string, string>();
  const byId = new Map(tree.nodes.map((node) => [node.nodeId, node]));
  const cover = (node: AxNode | undefined, label: string) => {
    if (!node || labels.has(node.nodeId)) return;
    labels.set(node.nodeId, label);
    for (const id of node.childIds ?? []) cover(byId.get(id), label);
  };
  const { split } = events.filled;
  const isDigit = (node: AxNode) =>
    /^(?:textbox|spinbutton)$/i.test(roleOf(node)) && /^\d$/.test(String(node.value?.value));
  for (const node of tree.nodes) {
    const isBox = split !== null && split.until > Date.now() && isDigit(node);
    const label = filled.get(node.backendDOMNodeId ?? 0) ?? (isBox ? split.label : undefined);
    if (label) cover(node, label);
  }
  if (labels.size === 0) return tree;
  const nodes = tree.nodes.map((node): AxNode => {
    const label = labels.get(node.nodeId);
    if (!label) return node;
    const value = node.value?.value ? { value: { value: label } } : {};
    const isField = filled.has(node.backendDOMNodeId ?? 0);
    return { ...node, ...value, ...(!isField && node.name?.value ? { name: { value: label } } : {}) };
  });
  return { ...tree, nodes };
}

function inTree(tree: AxTree, ref: string | undefined): number | null {
  if (ref === undefined) return null;
  const node = nodeOf(ref);
  if (!hasNode(tree, node)) throw new Refused(goneLine(ref));
  return node;
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The element's first box in the viewport, after scrolling to it. Null when it has none. */
async function boxOf(host: Host, ref: string): Promise<Box | null> {
  await host.cdp("DOM.scrollIntoViewIfNeeded", { backendNodeId: nodeOf(ref) }).catch(() => {});
  const { quads } = await onNode<{ quads?: number[][] }>(host, ref, "DOM.getContentQuads");
  const quad = quads?.[0];
  if (quad?.length !== 8) return null;
  const xs = quad.filter((_, i) => i % 2 === 0);
  const ys = quad.filter((_, i) => i % 2 === 1);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

export interface DomNode {
  nodeName?: string;
  attributes?: string[];
  backendNodeId?: number;
  children?: DomNode[];
  shadowRoots?: DomNode[];
}

/** The element and what it holds, a few levels down. */
async function within(host: Host, id: number): Promise<Set<number>> {
  const ids = new Set([id]);
  const collect = (node: DomNode) => {
    if (node.backendNodeId) ids.add(node.backendNodeId);
    for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) collect(child);
  };
  try {
    const params = { backendNodeId: id, depth: 8, pierce: true };
    collect((await host.cdp<{ node: DomNode }>("DOM.describeNode", params)).node);
  } catch {
    // Its own id is enough for the note this is for.
  }
  return ids;
}

/** `e19 button "Greet"` */
export async function labelled(host: Host, ref: string): Promise<string> {
  const id = nodeOf(ref);
  try {
    const params = { backendNodeId: id, fetchRelatives: false };
    const label = describe(covered(host, await told<AxTree>(host, "Accessibility.getPartialAXTree", params)), id);
    return label ? `${ref} ${label}` : ref;
  } catch {
    return ref;
  }
}

// ---- pages ----

interface History {
  currentIndex: number;
  entries: { id: number; url: string; title: string }[];
}
/** With the addresses as they are: only what is said of them is to be hidden. */
const historyOf = (host: Host) => host.cdp<History>("Page.getNavigationHistory");

/** The address and the title, fenced. From the history: no script runs in the page for it. */
async function location(host: Host): Promise<string> {
  const history = await historyOf(host).catch(() => null);
  const entry = history?.entries[history.currentIndex];
  const said = (text = "") => host.events.hide(text);
  return new Fence().around([oneLine(said(entry?.url), 160), oneLine(said(entry?.title), 100)]);
}

async function open(host: Host, { url: raw, go }: Args<"open">): Promise<Reply> {
  if ((raw === undefined) === (go === undefined)) return failed("give url, or go: back, forward or reload");
  const { events, signal } = host;
  const since = events.loads;
  if (raw !== undefined) {
    const checked = check(host.policy, raw);
    if ("refusal" in checked) return failed(checked.refusal);
    const url = checked.url.href;
    const { errorText, loaderId } = await host.cdp<{ errorText?: string; loaderId?: string }>("Page.navigate", { url });
    if (errorText) return failed(clip(`open failed: ${errorText}`, BUDGET.error));
    host.activity({ kind: "opened", target: originOf(url) });
    // A fragment of the same document: no load comes.
    if (!loaderId) return done(`ok same page\n${await location(host)}`);
  } else if (go === "reload") {
    await host.cdp("Page.reload");
    host.activity({ kind: "reloaded" });
  } else if (go) {
    const { currentIndex, entries } = await historyOf(host);
    const entry = entries[go === "back" ? currentIndex - 1 : currentIndex + 1];
    if (!entry) return failed(`no page to go ${go} to`);
    const checked = check(host.policy, entry.url);
    if ("refusal" in checked) return failed(checked.refusal);
    await host.cdp("Page.navigateToHistoryEntry", { entryId: entry.id });
    host.activity({ kind: go });
  }
  const loaded = await events.until(
    () => events.loads > since,
    LOAD_MS,
    () => signal.aborted,
  );
  signal.throwIfAborted();
  return done(`${loaded ? "ok loaded" : "ok still loading after 15 s"}\n${await location(host)}`);
}

/** What to say of the page that an action opened, if it did. Called before the action, answers after it. */
function watchNavigation(host: Host): () => Promise<string> {
  const { events, signal } = host;
  const { navigations, loads, stops } = events;
  const stopped = () => signal.aborted;
  return async () => {
    if (!(await events.until(() => events.navigations !== navigations || events.loads !== loads, 300, stopped))) {
      return "";
    }
    const settled = await events.until(() => events.loads > loads || events.stops > stops, LOAD_MS, stopped);
    if (events.loads > loads) return " · a new page loaded";
    if (signal.aborted) return " · then the browser was closed or stopped";
    // It was refused or failed: the `blocked:` line says why when it was us.
    return settled ? "" : " · a new page is still loading";
  };
}

// ---- reading ----

const snapshotMax = ({ max }: Args<"snapshot">) =>
  max === undefined ? BUDGET.snapshot : Math.min(Math.max(max, 500), BUDGET.snapshotMax);

async function snapshot(host: Host, args: Args<"snapshot">): Promise<Reply> {
  const { filter, within: ref, wait_for: awaited } = args;
  const { signal } = host;
  let tree = await readTree(host);
  let missing = false;
  if (awaited?.trim()) {
    const needle = awaited.toLowerCase();
    const found = () => tree.nodes.some((node) => nameOf(node).toLowerCase().includes(needle));
    const end = performance.now() + WAIT_FOR_MS;
    while (!found() && performance.now() < end && !signal.aborted) {
      await sleep(250);
      tree = await readTree(host);
    }
    signal.throwIfAborted();
    missing = !found();
  }
  const interactive = filter === "interactive";
  const max = snapshotMax(args);
  const lines = snapshotLines(tree, interactive, inTree(tree, ref));
  const head = [
    `snapshot · ${lines.length} lines · refs valid until the page changes`,
    ...(missing ? ["wait_for text not found after 10 s"] : []),
  ].join(" · ");
  const whole = fenced(head, lines, max, NOTICE_ROOM);
  if (whole.count === lines.length) return done(whole.text);
  // The ways to see the rest that this call did not use yet.
  const ways = [
    "within=<ref>",
    ...(interactive ? [] : ["filter=interactive"]),
    ...(max < BUDGET.snapshotMax ? [`max=${BUDGET.snapshotMax}`] : []),
  ].join(" or ");
  const tail = (rest: number) => `\n+${rest} more lines; narrow with ${ways}`;
  const { text, count } = fenced(head, lines, max, tail(lines.length).length + NOTICE_ROOM);
  return done(text + tail(lines.length - count));
}

async function read(host: Host, { within: ref, cursor = 0 }: Args<"read">): Promise<Reply> {
  const tree = await readTree(host);
  const lines = textLines(tree, inTree(tree, ref));
  const total = lines.length;
  if (total === 0) return done("read · the page has no text");
  if (cursor >= total) return done(`read · end of the text (${total} lines)`);
  const from = Math.max(cursor, 0);
  const longest = "read · lines 999999-999999 of 999999\n\nmore: cursor=999999".length;
  const fence = new Fence();
  const to = from + Math.max(1, fitting(lines.slice(from), BUDGET.read - longest - fence.cost - NOTICE_ROOM));
  const text = `read · lines ${from + 1}-${to} of ${total}\n${fence.around(lines.slice(from, to))}`;
  return done(to < total ? `${text}\nmore: cursor=${to}` : text);
}

const listed = (limit = 20) => Math.min(Math.max(limit, 1), 50);
const containing = (pattern = "") => {
  const needle = pattern.toLowerCase();
  return (text: string) => text.toLowerCase().includes(needle);
};

/** The newest of what matched, under its head. */
function newest(head: string, lines: string[], limit: number | undefined, max: number): Reply {
  if (lines.length === 0) return done(`${head} · none match`);
  let shown = lines.slice(-listed(limit));
  const full = (n: number) => `${head} · last ${n} shown`;
  // The oldest go first when they do not all fit.
  while (shown.length > 1 && fenced(full(shown.length), shown, max, NOTICE_ROOM).count < shown.length) {
    shown = shown.slice(1);
  }
  return done(fenced(full(shown.length), shown, max, NOTICE_ROOM).text);
}

async function readConsole(host: Host, { level = "all", pattern, limit }: Args<"console">): Promise<Reply> {
  const { messages, dropped } = host.events.drainConsole();
  const matches = containing(pattern);
  const lines = messages
    .filter(({ severity }) => level === "all" || severity === "error" || (level === "warning" && severity === level))
    .filter(({ text }) => matches(text))
    .map(({ kind, text }) => `${oneLine(kind, 9).padEnd(9)} ${text}`);
  const older = dropped > 0 ? ` (+${dropped} older dropped)` : "";
  return newest(`console · ${messages.length} new since the last call${older}`, lines, limit, BUDGET.console);
}

function sizeOf(bytes: number | null): string {
  if (bytes === null) return "-";
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

async function network(host: Host, { pattern, failed: failedOnly, limit }: Args<"network">): Promise<Reply> {
  const requests = host.events.drainNetwork();
  const matches = containing(pattern);
  const lines = requests
    .filter((request) => !failedOnly || request.failed !== null || (request.status ?? 0) >= 400)
    .filter(({ url }) => matches(url))
    .map(({ method, status, kind, size, url, failed: why }) =>
      [
        oneLine(method, 8),
        oneLine(why ?? String(status ?? "-"), 40),
        oneLine(kind.toLowerCase(), 12),
        sizeOf(size),
        // What follows can be a token.
        oneLine(
          url.replace(/[?#].*$/s, (rest) => (rest.startsWith("?") ? "?..." : "")),
          140,
        ),
      ].join(" "),
    );
  return newest(`network · ${requests.length} requests since the last call`, lines, limit, BUDGET.network);
}

// ---- acting ----

async function click(host: Host, { ref: given, double = false }: Args<"click">): Promise<Reply> {
  const ref = given.trim();
  const node = nodeOf(ref);
  const { signal } = host;
  const box = await boxOf(host, ref);
  if (!box) return failed(`${ref} has no box on screen (hidden or removed); take a new snapshot`);
  const [x, y] = [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
  // What is really there: an element that covers this one is named.
  const under = await host
    .cdp<{ backendNodeId?: number }>("DOM.getNodeForLocation", {
      ...{ x: Math.round(x), y: Math.round(y), includeUserAgentShadowDOM: true },
    })
    .catch(() => null);
  const hit = under?.backendNodeId;
  const note = hit && !(await within(host, node)).has(hit) ? ` (the point was covered by e${hit})` : "";
  signal.throwIfAborted();
  host.highlight(node);
  const target = await labelled(host, ref);
  signal.throwIfAborted();
  host.activity({ kind: "clicked", target });
  const opened = watchNavigation(host);
  const mouse = (type: string, more = {}) => host.cdp("Input.dispatchMouseEvent", { type, x, y, ...more });
  await mouse("mouseMoved");
  for (const clickCount of double ? [1, 2] : [1]) {
    await mouse("mousePressed", { button: "left", clickCount });
    await mouse("mouseReleased", { button: "left", clickCount });
  }
  return done(`ok ${double ? "double-clicked" : "clicked"} ${ref}${note}${await opened()}`);
}

const KEY_CODES: Record<Key, number> = {
  ...{ Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46 },
  ...{ ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39 },
  ...{ Home: 36, End: 35, PageUp: 33, PageDown: 34 },
};

async function press(host: Host, key: Key): Promise<void> {
  const code = KEY_CODES[key];
  const at = { key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
  const typed = key === "Enter" ? { type: "keyDown", text: "\r", unmodifiedText: "\r" } : { type: "rawKeyDown" };
  await host.cdp("Input.dispatchKeyEvent", { ...typed, ...at });
  await host.cdp("Input.dispatchKeyEvent", { type: "keyUp", ...at });
}

/** Whatever the page makes of Ctrl+A, the browser itself selects all. */
async function empty(host: Host): Promise<void> {
  const at = { key: "a", code: "KeyA", modifiers: 2, windowsVirtualKeyCode: 65 };
  await host.cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", ...at, commands: ["selectAll"] });
  await host.cdp("Input.dispatchKeyEvent", { type: "keyUp", ...at });
  await press(host, "Delete");
}

/** Whether a value of the vault's is in the field: what is left of it after an edit would no longer be hidden. */
async function holdsValue(host: Host, id: number): Promise<boolean> {
  const { masks, filled } = host.events;
  if (filled.nodes.has(id)) return true;
  if (masks.isEmpty) return false;
  const tree = await readTree(host);
  return hasNode(tree, id) && masks.shows(snapshotLines(tree, false, id).join("\n"));
}

const isSecret = ({ node }: { node: DomNode }) => isSecretField(node.nodeName ?? "", node.attributes ?? []);

/** What has the keyboard in the page's own document, or null when nothing there has, or it cannot be read. */
async function focusedNode(host: Host): Promise<number | null> {
  const tree = await readTree(host).catch(() => null);
  const node = tree?.nodes.findLast((n) => hasFlag(n, "focused") && roleOf(n) !== "RootWebArea");
  return !node || roleOf(node).toLowerCase() === "iframe" ? null : (node.backendDOMNodeId ?? null);
}

async function type(host: Host, { ref: given, text = "", clear = false, key }: Args<"type">): Promise<Reply> {
  const ref = given.trim();
  const node = nodeOf(ref);
  const { signal } = host;
  if (!text && !clear && !key) return failed("nothing to do: give text, clear or key");
  if (isSecret(await onNode<{ node: DomNode }>(host, ref, "DOM.describeNode"))) {
    return failed(
      `refused: ${ref} is a password, one-time code or card field. Use fill_credential with an entry of vault_list, or call handoff so the user fills it.`,
    );
  }
  if (await holdsValue(host, node)) {
    return failed(`refused: ${ref} holds a value filled from the vault; fill_credential replaces it, or call handoff`);
  }
  host.highlight(node);
  const target = await labelled(host, ref);
  signal.throwIfAborted();
  host.activity({ kind: "typed", target });
  const opened = watchNavigation(host);
  await onNode(host, ref, "DOM.focus");
  // The page can move the focus when it gets it, to a password field for one: what really
  // receives the text is checked again, and nothing is typed when that cannot be known.
  const focused = await focusedNode(host);
  if (focused === null) {
    return failed(
      `refused: cannot confirm that ${ref} has the keyboard (focus may be in a frame); take a new snapshot or call handoff`,
    );
  }
  const elsewhere =
    focused === node
      ? null
      : await host.cdp<{ node: DomNode }>("DOM.describeNode", { backendNodeId: focused }).catch(() => "unknown");
  if (elsewhere === "unknown" || (elsewhere && isSecret(elsewhere as { node: DomNode }))) {
    return failed(`refused: focus moved from ${ref} to a password, one-time code or card field. Call handoff.`);
  }
  if (focused !== node && (await holdsValue(host, focused))) {
    return failed(`refused: focus moved from ${ref} to a field filled from the vault. Call handoff.`);
  }
  signal.throwIfAborted();
  if (clear) await empty(host);
  if (text) await host.cdp("Input.insertText", { text });
  if (key) await press(host, key);
  const did = `ok${clear ? " cleared" : ""}${text ? ` typed ${text.length} chars into` : " in"} ${ref}`;
  return done(key ? `${did} · pressed ${key}${await opened()}` : did);
}

async function screenshot(host: Host, { ref: given, width = 1024 }: Args<"screenshot">): Promise<Reply> {
  const ref = given === undefined ? undefined : clip(given.trim(), 20);
  await host.cdp("Overlay.hideHighlight").catch(() => {});
  const refusal = await screenshotRefusal(host);
  if (refusal) return failed(refusal);
  let part: Part | null = null;
  if (ref !== undefined) {
    const box = await boxOf(host, ref);
    const metrics = await host.cdp<{ cssVisualViewport?: Metrics }>("Page.getLayoutMetrics");
    const { clientWidth = 0, clientHeight = 0 } = metrics.cssVisualViewport ?? {};
    part = box && onScreen(box, clientWidth, clientHeight);
    if (!part) return failed(`${ref} has no box on screen`);
  }
  const shot = await host.capture(part, Math.min(Math.max(width, 320), 1568));
  if (shot.jpeg.length === 0) return failed("screenshot failed: no image");
  host.activity({ kind: "screenshot" });
  const said = [
    `screenshot${ref === undefined ? "" : ` of ${ref}`} ${shot.width}x${shot.height} jpeg`,
    `${Math.floor(shot.jpeg.length / 1024)} KB`,
    // About what an image costs Claude.
    `~${Math.round((shot.width * shot.height) / 750)} image tokens`,
  ];
  return { ok: true, text: said.join(" · "), image: shot.jpeg.toString("base64") };
}

interface Metrics {
  clientWidth?: number;
  clientHeight?: number;
}

/** What a view of `width` by `height` shows of the box. Null for less than a pixel. */
function onScreen(box: Box, width: number, height: number): Part | null {
  const [x, y] = [Math.max(box.left, 0), Math.max(box.top, 0)];
  const part = { x, y, width: Math.min(box.right, width) - x, height: Math.min(box.bottom, height) - y };
  return part.width >= 1 && part.height >= 1 ? part : null;
}

async function handoff(host: Host, { message }: Args<"handoff">): Promise<Reply> {
  const asked = message.trim();
  if (!asked) return failed("give a message saying what the user should do");
  host.activity({ kind: "waiting" });
  switch (await host.handoff(asked, HANDOFF_MS)) {
    case "done":
      return done("done: the user finished; take a new snapshot");
    case "stopped":
      return failed(STOPPED);
    case "timeout":
      return failed("timeout: no answer from the user in 10 min");
  }
}

/** Once for each page, before its first operation: what the operations and the policy need of DevTools. */
export async function setUp({ cdp, events }: Pick<Host, "cdp" | "events">): Promise<void> {
  for (const domain of ["Page", "Runtime", "Network", "DOM", "Overlay"]) await cdp(`${domain}.enable`);
  await cdp("Page.setInterceptFileChooserDialog", { enabled: true });
  const { frameTree } = await cdp<{ frameTree?: { frame?: { id?: string; url?: string } } }>("Page.getFrameTree");
  events.mainFrame = frameTree?.frame?.id ?? null;
  events.origin = originOf(frameTree?.frame?.url ?? "");
}
