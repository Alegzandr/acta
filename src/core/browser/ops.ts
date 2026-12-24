/**
 * The nine operations (ADR 0010, "Tools") against a `Host`, which the app
 * implements over a page of its own, and tests over a made-up one. What a reply
 * says is built here, within `BUDGET`, and fenced where it came from a page.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { type Args, done, failed, type Key, type Op, type Reply, type Request } from "./args.ts";
import type { Events, Notice } from "./events.ts";
import { check, clip, isSecretField, originOf, type Policy } from "./policy.ts";
import {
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
  kind: "opened" | "reloaded" | "back" | "forward" | "clicked" | "typed" | "screenshot" | "waiting";
  target?: string;
}

export interface Host {
  readonly events: Events;
  readonly policy: Policy;
  /** The user pressed Stop and has not resumed. */
  readonly stopped: boolean;
  /** Makes the page if there is none, ready for the operations. Throws the line that says why there is none. */
  ensure(): Promise<void>;
  /** One command of the DevTools protocol, on the page. */
  cdp<T = unknown>(method: string, params?: object): Promise<T>;
  activity(what: Activity): void;
  /** Shows the element acted on, for an instant. */
  highlight(node: number): void;
  /** Shows `message` with a Done button and waits for the user. */
  handoff(message: string, ms: number): Promise<HandoffEnd>;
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
  }
}

/** The line that a reply ends with, as an error. */
class Refused extends Error {}
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const OPS: { [K in Op]: (host: Host, args: Args<K>) => Promise<Reply> } = {
  ...{ open, snapshot, read, click, type, screenshot, console: readConsole, network, handoff },
};

export async function run(host: Host, { op, args }: Request): Promise<Reply> {
  if (host.stopped) return failed(STOPPED);
  try {
    await host.ensure();
  } catch (error) {
    return failed(host.stopped ? STOPPED : clip(messageOf(error), BUDGET.error));
  }
  let reply: Reply;
  try {
    reply = await (OPS[op] as (host: Host, args: unknown) => Promise<Reply>)(host, args);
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
function nodeOf(ref: string): number {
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

const readTree = (host: Host, params: object = {}) => host.cdp<AxTree>("Accessibility.getFullAXTree", params);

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

interface DomNode {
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
async function labelled(host: Host, ref: string): Promise<string> {
  const id = nodeOf(ref);
  try {
    const params = { backendNodeId: id, fetchRelatives: false };
    const label = describe(await host.cdp<AxTree>("Accessibility.getPartialAXTree", params), id);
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
const historyOf = (host: Host) => host.cdp<History>("Page.getNavigationHistory");

/** The address and the title, fenced. From the history: no script runs in the page for it. */
async function location(host: Host): Promise<string> {
  const history = await historyOf(host).catch(() => null);
  const entry = history?.entries[history.currentIndex];
  return new Fence().around([oneLine(entry?.url ?? "", 160), oneLine(entry?.title ?? "", 100)]);
}

async function open(host: Host, { url: raw, go }: Args<"open">): Promise<Reply> {
  if ((raw === undefined) === (go === undefined)) return failed("give url, or go: back, forward or reload");
  const { events } = host;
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
    () => host.stopped,
  );
  if (host.stopped) return failed(STOPPED);
  return done(`${loaded ? "ok loaded" : "ok still loading after 15 s"}\n${await location(host)}`);
}

/** What to say of the page that an action opened, if it did. Called before the action, answers after it. */
function watchNavigation(host: Host): () => Promise<string> {
  const { events } = host;
  const { navigations, loads, stops } = events;
  const stopped = () => host.stopped;
  return async () => {
    if (!(await events.until(() => events.navigations !== navigations || events.loads !== loads, 300, stopped))) {
      return "";
    }
    const settled = await events.until(() => events.loads > loads || events.stops > stops, LOAD_MS, stopped);
    if (events.loads > loads) return " · a new page loaded";
    // It was refused or failed: the `blocked:` line says why when it was us.
    return settled ? "" : " · a new page is still loading";
  };
}

// ---- reading ----

const snapshotMax = ({ max }: Args<"snapshot">) =>
  max === undefined ? BUDGET.snapshot : Math.min(Math.max(max, 500), BUDGET.snapshotMax);

async function snapshot(host: Host, args: Args<"snapshot">): Promise<Reply> {
  const { filter, within: ref, wait_for: awaited } = args;
  let tree = await readTree(host);
  let missing = false;
  if (awaited?.trim()) {
    const needle = awaited.toLowerCase();
    const found = () => tree.nodes.some((node) => nameOf(node).toLowerCase().includes(needle));
    const end = performance.now() + WAIT_FOR_MS;
    while (!found() && performance.now() < end && !host.stopped) {
      await sleep(250);
      tree = await readTree(host);
    }
    if (host.stopped) return failed(STOPPED);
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
  host.highlight(node);
  host.activity({ kind: "clicked", target: await labelled(host, ref) });
  if (host.stopped) return failed(STOPPED);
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
  if (!text && !clear && !key) return failed("nothing to do: give text, clear or key");
  if (isSecret(await onNode<{ node: DomNode }>(host, ref, "DOM.describeNode"))) {
    return failed(
      `refused: ${ref} is a password, one-time code or card field. Call handoff so the user fills it in the browser.`,
    );
  }
  host.highlight(node);
  host.activity({ kind: "typed", target: await labelled(host, ref) });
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
  if (host.stopped) return failed(STOPPED);
  if (clear) await empty(host);
  if (text) await host.cdp("Input.insertText", { text });
  if (key) await press(host, key);
  const did = `ok${clear ? " cleared" : ""}${text ? ` typed ${text.length} chars into` : " in"} ${ref}`;
  return done(key ? `${did} · pressed ${key}${await opened()}` : did);
}

interface Metrics {
  /** In CSS pixels. */
  cssVisualViewport?: { pageX?: number; pageY?: number; clientWidth?: number; clientHeight?: number };
  /** In device pixels. */
  visualViewport?: { clientWidth?: number };
}

/**
 * The scale of a capture and the image it gives: `w` by `h` CSS pixels at `dpr`
 * device pixels each, at most `width` wide and never enlarged.
 */
export function shotGeometry(w: number, h: number, dpr: number, width: number) {
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const scale = Math.min(width / (w * ratio), 1);
  const [imageWidth, imageHeight] = [Math.round(w * scale * ratio), Math.round(h * scale * ratio)];
  // About what an image costs Claude.
  return { scale, width: imageWidth, height: imageHeight, tokens: Math.round((imageWidth * imageHeight) / 750) };
}

async function screenshot(host: Host, { ref, width = 1024 }: Args<"screenshot">): Promise<Reply> {
  await host.cdp("Overlay.hideHighlight").catch(() => {});
  const box = ref === undefined ? undefined : await boxOf(host, ref);
  const { cssVisualViewport: view = {}, visualViewport } = await host.cdp<Metrics>("Page.getLayoutMetrics");
  const { pageX = 0, pageY = 0, clientWidth = 1024, clientHeight = 768 } = view;
  const [viewWidth, viewHeight] = [Math.max(clientWidth, 1), Math.max(clientHeight, 1)];
  // Only what is on screen.
  const left = Math.max(box?.left ?? 0, 0);
  const top = Math.max(box?.top ?? 0, 0);
  const w = Math.min(box?.right ?? viewWidth, viewWidth) - left;
  const h = Math.min(box?.bottom ?? viewHeight, viewHeight) - top;
  if (box === null || w < 1 || h < 1) return failed(`${clip(ref ?? "the page", 20)} has no box on screen`);
  const dpr = (visualViewport?.clientWidth ?? viewWidth) / viewWidth;
  const shot = shotGeometry(w, h, dpr, Math.min(Math.max(width, 320), 1568));
  const { data } = await host.cdp<{ data?: string }>("Page.captureScreenshot", {
    ...{ format: "jpeg", quality: 70 },
    clip: { x: pageX + left, y: pageY + top, width: w, height: h, scale: shot.scale },
  });
  if (!data) return failed("screenshot failed: no image");
  host.activity({ kind: "screenshot" });
  const of = ref === undefined ? "" : ` of ${clip(ref.trim(), 20)}`;
  const size = `${Math.floor((data.length * 3) / 4 / 1024)} KB`;
  return {
    ok: true,
    text: `screenshot${of} ${shot.width}x${shot.height} jpeg · ${size} · ~${shot.tokens} image tokens`,
    image: data,
  };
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
  const { frameTree } = await cdp<{ frameTree?: { frame?: { id?: string } } }>("Page.getFrameTree");
  events.mainFrame = frameTree?.frame?.id ?? null;
  // A new page drops input until it has drawn once. This makes it draw.
  const clip = { x: 0, y: 0, width: 1, height: 1, scale: 1 };
  await cdp("Page.captureScreenshot", { format: "jpeg", quality: 10, clip });
}
