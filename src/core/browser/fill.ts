/**
 * `fill_credential` (ADR 0018, 6): a value of the vault's put into a field by
 * the app, never shown to the agent. The page is read again once the person
 * has answered, and the value goes only where the answer was for.
 */
import { shortId } from "../model.ts";
import {
  type Broker,
  badEntry,
  type Caller,
  entryId,
  type FillField,
  type FillRequest,
  hasFill,
  type Refusal,
  refusalLine,
} from "../vault/broker.ts";
import { CODE_AFTER_MS, labelOf, MASKS_MAX } from "../vault/masks.ts";
import { allowsUse, requestHosts } from "../vault/model.ts";
import { siteMatches } from "../vault/site.ts";
import { type Args, done, failed, type Reply } from "./args.ts";
import { type DomNode, type Host, labelled, messageOf, nodeOf, wholeTree } from "./ops.ts";
import { clip } from "./policy.ts";
import { BUDGET, hasNode, oneLine, roleOf } from "./render.ts";

/** The vault, for the session that drives the browser `browser`. */
export interface Filler {
  broker: Broker;
  caller: Caller;
  browser: number;
}

const TEXT_TYPES = ["", "text", "email", "password", "tel", "number", "search", "url"];

interface Input {
  type: string;
  autocomplete: string;
  inputmode: string;
}

/** Null for anything but an `<input>`. */
async function inputOf(host: Host, node: number): Promise<Input | null> {
  const { node: found } = await host.cdp<{ node: DomNode }>("DOM.describeNode", { backendNodeId: node });
  if (found.nodeName?.toLowerCase() !== "input") return null;
  const attributes = found.attributes ?? [];
  const get = (name: string) => {
    const at = attributes.findIndex((text, i) => i % 2 === 0 && text.toLowerCase() === name);
    return at < 0 ? "" : (attributes[at + 1] ?? "").trim().toLowerCase();
  };
  return { type: get("type"), autocomplete: get("autocomplete"), inputmode: get("inputmode") };
}

/** A password goes into a password field only: anywhere else it would show. */
function takes({ type, autocomplete, inputmode }: Input, field: FillField): boolean {
  if (!TEXT_TYPES.includes(type)) return false;
  if (field === "username") return type !== "password";
  if (field === "password") return type === "password";
  if (["search", "url", "email"].includes(type)) return false;
  return type !== "password" || inputmode === "numeric" || autocomplete.split(/\s+/).includes("one-time-code");
}

interface Frame {
  frame: { id: string; loaderId?: string };
  childFrames?: Frame[];
}
const framesOf = async (host: Host) => (await host.cdp<{ frameTree: Frame }>("Page.getFrameTree")).frameTree;

interface Page {
  document: string;
  /** "null" for a document that its site sandboxed, whatever its address says. */
  origin: string;
  /** Where Acta's own code runs: the page's scripts neither see it nor change what it uses. */
  world: number;
}

async function pageOf(host: Host): Promise<Page> {
  const { frame } = await framesOf(host);
  const made = { frameId: frame.id, worldName: "acta" };
  const { executionContextId: world } = await host.cdp<{ executionContextId: number }>(
    "Page.createIsolatedWorld",
    made,
  );
  const asked = { expression: "self.origin", contextId: world, returnByValue: true };
  const { result } = await host.cdp<{ result: { value?: unknown } }>("Runtime.evaluate", asked);
  return { document: frame.loaderId ?? "", origin: String(result.value ?? "null"), world };
}

/**
 * Runs in the page, in Acta's own world, on the field itself: whatever has the
 * focus, in a frame or not, receives nothing. In one turn, so that nothing
 * changes between the check and the value. It answers one word.
 */
const PUT = `function (value, origin, type, isCode) {
  const isSame = () =>
    this.isConnected && this.ownerDocument === document && self.origin === origin &&
    this.type === type && !this.disabled && !this.readOnly;
  if (!isSame()) return "moved";
  this.focus({ preventScroll: true });
  if (!isSame()) return "moved";
  const { set } = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  const put = (text) => {
    set.call(this, text);
    this.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertReplacementText" }));
  };
  put(value);
  this.dispatchEvent(new Event("change", { bubbles: true }));
  if (this.value === value) return "filled";
  // The boxes of a code each keep one digit of it.
  if (isCode) return "shared";
  put("");
  return "cut";
}`;

async function put(host: Host, node: number, page: Page, input: Input, value: string, field: FillField) {
  const at = { backendNodeId: node, executionContextId: page.world };
  const { object } = await host.cdp<{ object: { objectId: string } }>("DOM.resolveNode", at);
  const { result } = await host.cdp<{ result: { value?: unknown } }>("Runtime.callFunctionOn", {
    ...{ objectId: object.objectId, functionDeclaration: PUT, returnByValue: true },
    arguments: [value, page.origin, input.type || "text", field === "totp"].map((one) => ({ value: one })),
  });
  return String(result.value);
}

export async function fill(host: Host, filler: Filler, args: Args<"fill_credential">): Promise<Reply> {
  const { broker, browser } = filler;
  const { field } = args;
  const ref = args.ref.trim();
  const node = nodeOf(ref);
  const id = entryId(args.entry);
  if (id === null) return failed(badEntry(args.entry));
  // Stop answers for the person: the request leaves the bar at once.
  const signal = AbortSignal.any([filler.caller.signal, host.signal]);
  const caller = { ...filler.caller, signal };
  const entry = broker.shared(caller).find((one) => one.id === id);
  const line = (how: Refusal) => refusalLine(how, id, "sign_in", caller.agent, field);
  if (!entry) return failed(line("not_found"));

  const request: FillRequest = { caller, entry: id, field, browser, origin: "", document: "" };
  /** Every refusal of a shared entry leaves its line in its activity. */
  const refuse = (how: Refusal, said = line(how)) => {
    broker.audit(request, how);
    return failed(said);
  };
  const { masks, filled } = host.events;
  const full = `refused: Acta hides ${MASKS_MAX} values already; ask the user to restart Acta, then call again`;
  if (!allowsUse(entry, "sign_in")) return refuse("not_allowed");
  if (!hasFill(entry, field)) return refuse("no_value");
  if (field === "password" && masks.full) return refuse("full", full);

  let input: Input | null;
  let page: Page;
  try {
    input = await inputOf(host, node);
    // The page's own document only: what is in a frame may be another site's.
    if (!hasNode(await wholeTree(host), node)) {
      return refuse("page_changed", `refused: ${ref} is not in the page's own document; take a new snapshot`);
    }
    page = await pageOf(host);
  } catch (error) {
    return refuse("unreadable", clip(`fill_credential failed: ${oneLine(messageOf(error))}`, BUDGET.error));
  }
  request.origin = page.origin;
  request.document = page.document;
  if (!entry.sites.some((site) => siteMatches(site, page.origin))) return refuse("wrong_site");
  if (!input || !takes(input, field)) return refuse("wrong_field");

  const answered = await broker.fill(request);
  if ("refused" in answered) return failed(line(answered.refused));
  const { value, validMs } = answered.given;

  /** The value left Acta: what comes next may have it. */
  let isGiven = false;
  try {
    // The wait can take two minutes: the page and the field are to be those the person said yes to.
    const now = await pageOf(host);
    const same = JSON.stringify(await inputOf(host, node).catch(() => null)) === JSON.stringify(input);
    if (now.document !== page.document || now.origin !== page.origin || !same) return refuse("page_changed");
    const about = { entry: id, field, sites: [...entry.sites, ...requestHosts(entry)] };
    // Before the page has it: whatever it does with it is hidden from here on.
    if (field !== "username" && !masks.remember(about, value, validMs)) return refuse("failed", full);
    host.highlight(node);
    host.activity({ kind: "filled", target: `${await labelled(host, ref)} · ${shortId("vaultEntry", id)}` });
    signal.throwIfAborted();
    if (field !== "username") {
      if (filled.document !== page.document) filled.nodes.clear();
      filled.document = page.document;
      filled.nodes.set(node, labelOf(about));
    }
    isGiven = true;
    const how = await put(host, node, now, input, value, field);
    const ok = `ok filled the ${field} of ${shortId("vaultEntry", id)} into ${ref}`;
    if (how === "filled") return done(ok);
    if (how === "shared") {
      // Each of the other boxes has a digit of it.
      filled.split = { label: labelOf(about), until: Date.now() + (validMs ?? 0) + CODE_AFTER_MS };
      return done(`${ok}; the page changed the field, take a new snapshot`);
    }
    if (how === "moved") return refuse("page_changed");
    return refuse("failed", `failed: ${ref} does not keep the whole ${field}, and was emptied; ask the user`);
  } catch (error) {
    // The form of a code often sends itself at the last digit: the page is gone before it answers.
    const isGone = /context|navigat|detached|target closed/i.test(messageOf(error));
    if (isGiven && isGone && field === "totp") {
      return done(
        `ok filled the totp of ${shortId("vaultEntry", id)}; the page moved on by itself, take a new snapshot`,
      );
    }
    if (isGiven && !signal.aborted) return refuse("unconfirmed");
    return refuse("failed", clip(`fill_credential failed: ${oneLine(messageOf(error))}`, BUDGET.error));
  }
}

/** Why no image is taken now: the page shows a value of the vault's, or that cannot be told. */
export async function screenshotRefusal(host: Host): Promise<string | null> {
  const { masks, filled } = host.events;
  if (masks.isEmpty) return null;
  const take = "take a snapshot instead";
  try {
    const root = await framesOf(host);
    const isFilled = root.frame.loaderId === filled.document;
    if (isFilled) {
      for (const node of filled.nodes.keys()) {
        const input = await inputOf(host, node).catch(() => "gone" as const);
        // "Show password" makes a text field of it.
        if (input !== "gone" && input?.type !== "password") {
          return `refused: e${node} shows a value filled from the vault; ${take}`;
        }
      }
    }
    const frames: Frame[] = [root];
    let holders = 0;
    for (let at = 0; at < frames.length; at++) {
      const { frame, childFrames = [] } = frames[at] as Frame;
      frames.push(...childFrames);
      const tree = await wholeTree(host, at === 0 ? undefined : frame.id);
      if (masks.shows(JSON.stringify(tree))) return `refused: the page shows a value filled from the vault; ${take}`;
      holders += tree.nodes.filter((node) => !node.ignored && /^i?frame$/i.test(roleOf(node))).length;
    }
    // One of another site is read by no one here, and the page may have passed it the value.
    if (isFilled && holders > frames.length - 1) {
      return `refused: a frame of another site cannot be checked for a value filled from the vault; ${take}`;
    }
    return null;
  } catch {
    return `refused: cannot tell whether the page shows a value filled from the vault; ${take}`;
  }
}
