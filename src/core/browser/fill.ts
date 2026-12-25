/**
 * `fill_credential` (ADR 0018, 6): a value of the vault's put into a field by
 * the app, never shown to the agent. The page is read again once the person
 * has answered, and the value goes only where the answer was for.
 */
import { setTimeout as sleep } from "node:timers/promises";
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
import { MASKS_MAX } from "../vault/masks.ts";
import { allowsUse } from "../vault/model.ts";
import { siteMatches } from "../vault/site.ts";
import { type Args, done, failed, type Reply } from "./args.ts";
import { type DomNode, empty, focusedNode, type Host, labelled, messageOf, nodeOf, readTree } from "./ops.ts";
import { clip, originOf } from "./policy.ts";
import { type AxTree, BUDGET, hasNode, oneLine } from "./render.ts";

/** The vault, for the session that drives the browser `browser`. */
export interface Filler {
  broker: Broker;
  caller: Caller;
  browser: number;
}

/** The tree may be one drawing behind the page. */
const LOOKS = 4;
const LOOK_MS = 50;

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

interface Page {
  document: string;
  origin: string;
}

async function pageOf(host: Host): Promise<Page> {
  interface Frame {
    loaderId?: string;
    url?: string;
    securityOrigin?: string;
  }
  const { frame } = (await host.cdp<{ frameTree: { frame: Frame } }>("Page.getFrameTree")).frameTree;
  const { loaderId = "", url = "", securityOrigin = "" } = frame;
  return { document: loaderId, origin: /^https?:\/\//.test(securityOrigin) ? securityOrigin : originOf(url) };
}

/** How long the field's text is, as the accessibility tree has it: no script of the page sees it asked. */
async function lengthOf(host: Host, node: number): Promise<number | null> {
  const params = { backendNodeId: node, fetchRelatives: false };
  const tree = await host.cdp<AxTree>("Accessibility.getPartialAXTree", params).catch(() => null);
  const found = tree?.nodes.find(({ backendDOMNodeId }) => backendDOMNodeId === node);
  return found ? [...String(found.value?.value ?? "")].length : null;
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
  if (field === "password" && masks.full) return refuse("failed", full);

  let input: Input | null;
  let page: Page;
  try {
    input = await inputOf(host, node);
    // The page's own document only: what is in a frame may be another site's.
    if (!hasNode(await readTree(host), node)) {
      return refuse("page_changed", `refused: ${ref} is not in the page's own document; take a new snapshot`);
    }
    page = await pageOf(host);
  } catch (error) {
    return refuse("failed", clip(`fill_credential failed: ${oneLine(messageOf(error))}`, BUDGET.error));
  }
  request.origin = page.origin;
  request.document = page.document;
  if (!entry.sites.some((site) => siteMatches(site, page.origin))) return refuse("wrong_site");
  if (!input || !takes(input, field)) return refuse("wrong_field");

  const answered = await broker.fill(request);
  if ("refused" in answered) return failed(line(answered.refused));
  const { value, validMs } = answered.given;

  try {
    // The wait can take two minutes: the page and the field are to be those the person said yes to.
    const isSamePage = async () => {
      const now = await pageOf(host);
      return now.document === page.document && now.origin === page.origin;
    };
    const now = await inputOf(host, node).catch(() => null);
    if (!(await isSamePage()) || JSON.stringify(now) !== JSON.stringify(input)) return refuse("page_changed");
    // Before the page has it: whatever it does with it is hidden from here on.
    if (field !== "username" && !masks.remember(`[${shortId("vaultEntry", id)}.${field}]`, value, validMs)) {
      return refuse("failed", full);
    }
    host.highlight(node);
    host.activity({ kind: "filled", target: `${await labelled(host, ref)} · ${shortId("vaultEntry", id)}` });
    await host.cdp("DOM.focus", { backendNodeId: node });
    if ((await focusedNode(host)) !== node) {
      return refuse(
        "page_changed",
        `refused: cannot confirm that ${ref} has the keyboard; take a new snapshot or call handoff (nothing was filled)`,
      );
    }
    // What a sign-in that failed left there.
    if (await lengthOf(host, node)) await empty(host);
    const before = await lengthOf(host, node);
    if (!(await isSamePage()) || (await focusedNode(host)) !== node) return refuse("page_changed");
    signal.throwIfAborted();
    if (field !== "username") {
      if (filled.document !== page.document) filled.nodes.clear();
      filled.document = page.document;
      filled.nodes.add(node);
    }
    await host.cdp("Input.insertText", { text: value });

    const ok = `ok filled the ${field} of ${shortId("vaultEntry", id)} into ${ref}`;
    for (let look = 0; look < LOOKS; look++) {
      if (look > 0) await sleep(LOOK_MS);
      // The form of a code often sends itself at the last digit, or goes on to the next box.
      const gone = !(await isSamePage()) || !(await inputOf(host, node).catch(() => null));
      if (gone && field === "totp") return done(`${ok}; the page moved on by itself, take a new snapshot`);
      if (gone) return refuse("unconfirmed");
      const after = await lengthOf(host, node);
      const grew = before !== null && after !== null && after > before;
      if (grew && (field === "totp" || (await focusedNode(host)) === node)) return done(ok);
    }
    return refuse("unconfirmed");
  } catch (error) {
    return refuse("failed", clip(`fill_credential failed: ${oneLine(messageOf(error))}`, BUDGET.error));
  }
}

/** Why no image is taken now: the page shows a value of the vault's, or that cannot be told. */
export async function screenshotRefusal(host: Host): Promise<string | null> {
  const { masks, filled } = host.events;
  if (masks.isEmpty) return null;
  const take = "take a snapshot instead";
  try {
    if ((await pageOf(host)).document === filled.document) {
      for (const node of filled.nodes) {
        const input = await inputOf(host, node).catch(() => "gone" as const);
        // "Show password" makes a text field of it.
        if (input !== "gone" && input?.type !== "password") {
          return `refused: e${node} shows a value filled from the vault; ${take}`;
        }
      }
    }
    if (masks.shows(JSON.stringify(await readTree(host)))) {
      return `refused: the page shows a value filled from the vault; ${take}`;
    }
    return null;
  } catch {
    return `refused: cannot tell whether the page shows a value filled from the vault; ${take}`;
  }
}
