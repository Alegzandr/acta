/**
 * The agents' use of the vault (ADR 0018, 4 and 5): what the person allowed,
 * their answers, the activity, and one value for one use.
 *
 * - Nothing is decrypted before an answer that covers the request, nor while
 *   the vault is locked.
 * - The entry is read again after the wait: with its access turned off, a site
 *   removed or the entry moved meanwhile, nothing is given.
 * - A value is given only once its line is in the entry's activity.
 * - "Allow for this session" is for one session of the agent, one entry and one
 *   use. It ends with the session's last connection, when the vault locks and
 *   when the entry's access, sites, kind or level change. Nothing gives it
 *   back but another answer.
 */
import { clip } from "../../core/browser/policy.ts";
import { ifThere } from "../../core/error.ts";
import { isVisible, type Place } from "../../core/model.ts";
import { uuidOf } from "../../core/store/imports.ts";
import { placeOfOwner } from "../../core/store/owners.ts";
import type { Store } from "../../core/store/store.ts";
import { addActivity, chainOf, entriesSeenFrom, entry, recordUse } from "../../core/store/vault.ts";
import {
  ANSWER_MS,
  type Answered,
  type Broker,
  type Caller,
  FILL_FIELDS,
  type FillField,
  type FillRequest,
  type Given,
  hasFill,
  type Refusal,
  type SealedValue,
  type Used,
  type UseRequest,
} from "../../core/vault/broker.ts";
import {
  allowsUse,
  isShared,
  requestHosts,
  type SecretField,
  siteLabel,
  type VaultEntry,
  type VaultOutcome,
  type VaultUse,
} from "../../core/vault/model.ts";
import { siteMatches } from "../../core/vault/site.ts";
import type { UnlockedVault } from "../../core/vault/unlocked.ts";
import { parsePage } from "../../shared/sessions.ts";
import {
  ANSWER_GUARD_MS,
  type VaultAllowance,
  type VaultAnswer,
  type VaultAsk,
  type VaultAsker,
  type VaultAsks,
  type VaultWish,
} from "../../shared/vault.ts";

/** One answer covers the fills of one sign-in for this long. */
export const SIGN_IN_MS = 120_000;
/** A program that asks in a loop does not fill the bar. */
const ASKS_MAX = 20;
/** Of a command or an address in the activity. */
const TARGET_MAX = 300;

export interface BrokerParts {
  store: Store;
  /** The unlocked vault, or null. */
  vault(): UnlockedVault | null;
  /** The page and the number of the terminal with this token. */
  terminal(launch: string): { page: string | null; n: number } | null;
  /** A value was given: the vault is in use. */
  used(): void;
  /** Locks the vault. */
  lock(): void;
  changed(asks: VaultAsks): void;
  /** A request came, which waits for the person. */
  asked(): void;
  /** The database changed. */
  onWrite(): void;
  log(line: string): void;
}

interface Pending {
  ask: VaultAsk;
  /** Before then, no answer allows it: nobody has read it. Null while another one is shown in its place. */
  readableAt: number | null;
  resolve: (answer: VaultAnswer | "late" | "cancelled") => void;
}

/** What an answer still covers, while the entry stays as it was. */
interface Covered {
  session: string;
  entry: number;
  /** What the person allowed it on. */
  terms: string;
}
interface SessionCover extends Covered {
  /** What of the use: a request's address and the places the values go to. */
  scope: string;
  shown: VaultAllowance;
}
interface SignIn extends Covered {
  page: string | null;
  browser: number;
  document: string;
  until: number;
}

const OUTCOMES = {
  locked: "timed_out",
  not_allowed: "refused",
  no_value: "refused",
  wrong_field: "refused",
  page_changed: "refused",
  busy: "refused",
  unreadable: "refused",
  changed: "refused",
  guessed: "refused",
  full: "refused",
} as const;
type Allowed = "allowed" | "allowed_session" | "allowed_earlier";

/** How it ended, as the activity says it. */
function outcomeOf(how: Exclude<Refusal, "not_found"> | Allowed): VaultOutcome {
  return Object.hasOwn(OUTCOMES, how) ? OUTCOMES[how as keyof typeof OUTCOMES] : (how as VaultOutcome);
}

interface Step<T> {
  /** An earlier answer is enough. */
  isCovered(found: VaultEntry): boolean;
  wish(found: VaultEntry): VaultWish;
  /** It may be used where it is asked for. */
  isPlace(now: VaultEntry): boolean;
  read(vault: UnlockedVault, now: VaultEntry): T | null;
  /** What is wrong once they are read. */
  take?(given: T, now: VaultEntry): Refusal | null;
}
type GivenBy<T> = { refused: Refusal } | { given: T; how: Allowed; now: VaultEntry };

const isSame = (one: Covered, session: string, found: VaultEntry) =>
  one.session === session && one.entry === found.id && one.terms === termsOf(found);
const termsOf = ({ access, level, sites, kind }: VaultEntry) => JSON.stringify([access, level, sites, kind]);

export class VaultBroker implements Broker {
  readonly #parts: BrokerParts;
  readonly #waitMs: number;
  readonly #guardMs: number;
  #pending: Pending[] = [];
  #sessions: SessionCover[] = [];
  #signIns: SignIn[] = [];
  /** The sessions that each open connection said it is of. */
  readonly #connections = new Map<number, Set<string>>();
  #next = 1;

  constructor(parts: BrokerParts, waitMs = ANSWER_MS, guardMs = ANSWER_GUARD_MS) {
    this.#parts = parts;
    this.#guardMs = guardMs;
    this.#waitMs = waitMs;
  }

  // ---- the person's side ----

  get state(): VaultAsks {
    return { asks: this.#pending.map(({ ask }) => ask), allowed: this.#sessions.map(({ shown }) => shown) };
  }

  /** False when it no longer waits, or cannot be allowed now. */
  answer(id: number, answer: VaultAnswer): boolean {
    const found = this.#pending.find(({ ask }) => ask.id === id && !ask.late);
    if (!found) return false;
    if (answer !== "deny") {
      if (!this.#parts.vault() || found.readableAt === null || Date.now() < found.readableAt) return false;
      if (answer === "allow_session" && !found.ask.forSession) return false;
    }
    found.resolve(answer);
    return true;
  }

  /** Takes one that nobody answered off the bar. */
  dismiss(id: number): void {
    this.#pending = this.#pending.filter(({ ask }) => ask.id !== id || !ask.late);
    this.#tell();
  }

  /** "Revoke": that session asks again, for the sign-in it is in too. */
  revoke(id: number): void {
    const gone = this.#sessions.find(({ shown }) => shown.id === id);
    if (!gone) return;
    this.#sessions = this.#sessions.filter((one) => one !== gone);
    this.#signIns = this.#signIns.filter(({ session, entry }) => session !== gone.session || entry !== gone.entry);
    this.#tell();
  }

  /** What was answered before a lock covers nothing after it. */
  locked(): void {
    this.#sessions = [];
    this.#signIns = [];
    for (const one of this.#pending) one.readableAt = null;
    this.#tell();
  }

  unlocked(): void {
    this.#tell();
  }

  /** The data changed: what was allowed on other terms than the entry's now ends. */
  dataChanged(): void {
    if (this.#sessions.length + this.#signIns.length === 0) return;
    const holds = (one: Covered) => {
      const now = ifThere(() => entry(this.#parts.store, one.entry));
      return now !== null && isShared(now) && termsOf(now) === one.terms;
    };
    const before = this.#sessions.length;
    this.#sessions = this.#sessions.filter(holds);
    this.#signIns = this.#signIns.filter(holds);
    if (this.#sessions.length !== before) this.#tell();
  }

  /** The oldest of each page is the one that is shown: it can be allowed once it has been there long enough. */
  #tell(): void {
    const pages = new Set<string | null>();
    const open = this.#parts.vault() !== null;
    for (const one of this.#pending) {
      const isShown = !one.ask.late && !pages.has(one.ask.page);
      if (!one.ask.late) pages.add(one.ask.page);
      if (!isShown || !open) one.readableAt = null;
      else one.readableAt ??= Date.now() + this.#guardMs;
    }
    this.#parts.changed(this.state);
  }

  // ---- the agents' side ----

  attach(connection: number, session: string): void {
    const known = this.#connections.get(connection) ?? new Set();
    this.#connections.set(connection, known.add(session));
  }

  detach(connection: number): void {
    const gone = this.#connections.get(connection);
    if (!gone) return;
    this.#connections.delete(connection);
    const open = new Set([...this.#connections.values()].flatMap((sessions) => [...sessions]));
    const isOpen = ({ session }: Covered) => !gone.has(session) || open.has(session);
    const before = this.#sessions.length;
    this.#sessions = this.#sessions.filter(isOpen);
    this.#signIns = this.#signIns.filter(isOpen);
    if (this.#sessions.length !== before) this.#tell();
  }

  shared(caller: Caller): VaultEntry[] {
    return entriesSeenFrom(this.#parts.store, this.#place(caller)).filter(isShared);
  }

  async fill(request: FillRequest): Promise<Answered> {
    const { caller, field, origin, document, browser } = request;
    const answered = await this.#give(request, "sign_in", {
      isCovered: (found) => this.#covers(request, found),
      wish: (found) => {
        // The rest of the sign-in only for a session that can be told from another.
        const fields = caller.session ? FILL_FIELDS.filter((one) => hasFill(found, one)) : [field];
        return { use: "sign_in", site: siteLabel(origin), browser, fields, once: !caller.session };
      },
      isPlace: (now) => now.sites.some((site) => siteMatches(site, origin)),
      read: (vault, now) => {
        const given = this.#read(vault, now, field);
        return given?.value ? given : null;
      },
    });
    if ("refused" in answered) return answered;
    const { how, now, given } = answered;
    const { session } = caller;
    if (session && how === "allowed") {
      const until = Date.now() + SIGN_IN_MS;
      this.#signIns.push({ session, entry: now.id, terms: termsOf(now), page: caller.page, browser, document, until });
    }
    if (session && how === "allowed_session") this.#allowSession(session, caller, now, "sign_in", "");
    return { given };
  }

  async use(request: UseRequest): Promise<Used> {
    const { caller, wish, scope, values } = request;
    const { session } = caller;
    const answered = await this.#give(request, wish.use, {
      isCovered: (found) => scope !== null && session !== null && this.#sessionCovers(session, found, wish.use, scope),
      wish: () => wish,
      isPlace: (now) =>
        wish.use === "run" || requestHosts(now).some((site) => siteMatches(site, `https://${wish.host}`)),
      read: (vault, now) => this.#readAll(vault, now, values),
      take: request.take,
    });
    if ("refused" in answered) return answered;
    const { how, now } = answered;
    if (session && scope !== null && how === "allowed_session" && !request.isOnce) {
      this.#allowSession(session, caller, now, wish.use, scope);
    }
    return { entry: now, chain: chainOf(this.#parts.store, now.id) };
  }

  audit(request: FillRequest | UseRequest, how: Refusal): void {
    // Its access is off: nothing says that it was asked for.
    if (how !== "not_found") this.#write(request, how);
  }

  /** Asks when it must, looks again at the entry as it is after the wait, writes the line, and only then gives. */
  async #give<T>(request: FillRequest | UseRequest, use: VaultUse, step: Step<T>): Promise<GivenBy<T>> {
    const { caller, entry: id } = request;
    const refuse = (how: Refusal) => {
      this.audit(request, how);
      return { refused: how };
    };
    const found = this.#allowed(caller, id, use);
    if (typeof found === "string") return refuse(found);
    let how: Allowed = "allowed_earlier";
    if (!this.#parts.vault() || !step.isCovered(found)) {
      const answer = await this.#ask(caller, found, step.wish(found), use !== "run");
      if (answer !== "allow" && answer !== "allow_session") return refuse(answer);
      how = answer === "allow" ? "allowed" : "allowed_session";
    }
    // As it is now: the wait can take two minutes.
    const now = this.#allowed(caller, id, use);
    if (typeof now === "string") return refuse(now);
    if (!step.isPlace(now)) return refuse("wrong_site");
    const vault = this.#parts.vault();
    if (!vault) return refuse("locked");
    let given: T | null;
    let wrong: Refusal | null;
    try {
      given = step.read(vault, now);
      if (given === null) return refuse("no_value");
      wrong = step.take?.(given, now) ?? null;
    } catch {
      return refuse("failed");
    }
    if (wrong === "guessed") {
      // What the agent wrote has the value in it.
      this.#write({ ...request, target: "" } as FillRequest | UseRequest, wrong);
      this.#parts.lock();
      return { refused: wrong };
    }
    if (wrong) return refuse(wrong);
    if (how === "allowed_earlier" && "isOnce" in request && request.isOnce) {
      // The value changed for one that can be guessed: what was allowed was another.
      this.#sessions = this.#sessions.filter((one) => one.session !== caller.session || one.entry !== id);
      this.#tell();
      return this.#give(request, use, step);
    }
    // No line, no value.
    if (!this.#write(request, how)) return { refused: "failed" };
    this.#used(id, caller);
    return { given, how, now };
  }

  // ---- what both do ----

  #place({ page }: Caller): Place | null {
    const owner = parsePage(page);
    return owner && ifThere(() => placeOfOwner(this.#parts.store, owner));
  }

  /** The entry as it is now, when the caller sees it and it allows the use. */
  #allowed(caller: Caller, id: number, use: VaultUse): VaultEntry | "not_found" | "not_allowed" {
    const found = ifThere(() => entry(this.#parts.store, id));
    const place = this.#place(caller);
    const isSeen = found && (place ? isVisible(found.level, place) : found.level.projectId === null);
    if (!isSeen || !isShared(found)) return "not_found";
    return allowsUse(found, use) ? found : "not_allowed";
  }

  /** Whether an earlier answer is enough: the session's, or the one of the same sign-in. */
  #covers({ caller, browser, document }: FillRequest, found: VaultEntry): boolean {
    const { session, page } = caller;
    if (!session || !this.#parts.vault()) return false;
    const now = Date.now();
    this.#signIns = this.#signIns.filter(({ until }) => until > now);
    return (
      this.#sessionCovers(session, found, "sign_in", "") ||
      this.#signIns.some(
        (one) =>
          isSame(one, session, found) && one.page === page && one.browser === browser && one.document === document,
      )
    );
  }

  #sessionCovers(session: string, found: VaultEntry, use: VaultUse, scope: string): boolean {
    return (
      found.access.ask === "session" &&
      this.#sessions.some((one) => isSame(one, session, found) && one.shown.use === use && one.scope === scope)
    );
  }

  #allowSession(session: string, caller: Caller, found: VaultEntry, use: VaultUse, scope: string): void {
    // Its last connection may have closed since the answer.
    if (![...this.#connections.values()].some((known) => known.has(session))) return;
    const shown = { ...this.#asker(caller), id: this.#next++, entry: found.id, use };
    this.#sessions.push({ session, entry: found.id, terms: termsOf(found), scope, shown });
    this.#tell();
  }

  #asker({ agent, page, launch }: Caller): VaultAsker {
    const at = launch === null ? null : this.#parts.terminal(launch);
    return { agent, page: parsePage(page) ? page : null, instance: at?.n ?? null };
  }

  /** Puts it on the bar and waits for the person. */
  async #ask(
    caller: Caller,
    found: VaultEntry,
    wish: VaultWish,
    canLast: boolean,
  ): Promise<Refusal | "allow" | "allow_session"> {
    if (caller.signal.aborted) return "cancelled";
    if (this.#pending.filter(({ ask }) => !ask.late).length >= ASKS_MAX) return "busy";
    const ask: VaultAsk = {
      ...this.#asker(caller),
      ...{ id: this.#next++, entry: found.id, title: found.title, wish },
      forSession: canLast && caller.session !== null && found.access.ask === "session",
      until: Date.now() + this.#waitMs,
      late: false,
    };
    // One that nobody answered gives it its place.
    this.#pending = this.#pending.filter((one) => !one.ask.late || one.ask.page !== ask.page);
    const { promise, resolve } = Promise.withResolvers<VaultAnswer | "late" | "cancelled">();
    const pending: Pending = { ask, readableAt: null, resolve };
    this.#pending.push(pending);
    const late = setTimeout(() => resolve("late"), this.#waitMs);
    const cancelled = () => resolve("cancelled");
    caller.signal.addEventListener("abort", cancelled, { once: true });
    this.#tell();
    this.#parts.asked();
    const answer = await promise;
    clearTimeout(late);
    caller.signal.removeEventListener("abort", cancelled);
    if (answer === "late") pending.ask = { ...ask, late: true };
    else this.#pending = this.#pending.filter((one) => one !== pending);
    this.#tell();
    if (answer === "late") return this.#parts.vault() ? "timed_out" : "locked";
    return answer === "deny" ? "denied" : answer;
  }

  /** The caller of it drops it at once. Null when there is none. */
  #read(vault: UnlockedVault, found: VaultEntry, field: FillField): Given | null {
    const { store } = this.#parts;
    if (field === "username") return found.username ? { value: found.username } : null;
    if (field === "totp") {
      const code = vault.totp(store, found.id, Math.floor(Date.now() / 1000));
      return code && { value: code.code, validMs: code.secondsLeft * 1000 };
    }
    const secret = vault.secret(store, found.id, field);
    if (!secret) return null;
    const value = secret.toString();
    secret.fill(0);
    return { value };
  }

  /** Null when one of them is not set. */
  #readAll(vault: UnlockedVault, found: VaultEntry, values: SecretField[]): Map<SecretField, SealedValue> | null {
    const { store } = this.#parts;
    const read = new Map<SecretField, SealedValue>();
    const drop = () => {
      for (const { bytes } of read.values()) bytes.fill(0);
    };
    try {
      for (const field of values) {
        const code = field === "totp" ? vault.totp(store, found.id, Math.floor(Date.now() / 1000)) : null;
        const bytes = code ? Buffer.from(code.code) : field === "totp" ? null : vault.secret(store, found.id, field);
        if (!bytes) {
          drop();
          return null;
        }
        read.set(field, { bytes, ...(code && { validMs: code.secondsLeft * 1000 }) });
      }
      return read;
    } catch (error) {
      drop();
      throw error;
    }
  }

  /** False when it could not be written. */
  #write(request: FillRequest | UseRequest, how: Exclude<Refusal, "not_found"> | Allowed): boolean {
    const { caller, entry: id } = request;
    const isFill = "origin" in request;
    const target = isFill ? request.origin && siteLabel(request.origin) : request.target;
    const { store, log, onWrite } = this.#parts;
    const { agent, page, instance } = this.#asker(caller);
    const owner = parsePage(page);
    try {
      addActivity(store, id, {
        ...{ at: Date.now(), actor: agent, outcome: outcomeOf(how), session: caller.session },
        action: isFill ? "sign_in" : request.wish.use,
        ...{ page: owner && (uuidOf(store, { kind: owner.level, id: owner.id }) || null), instance },
        target: target ? clip(target, TARGET_MAX) : null,
      });
      onWrite();
      return true;
    } catch (error) {
      log(`vault: an activity line was not written (${error instanceof Error ? error.name : "unknown"})`);
      return false;
    }
  }

  #used(id: number, { agent }: Caller): void {
    try {
      recordUse(this.#parts.store, id, agent);
    } catch {
      // Only "Last used" misses it: its line is there.
    }
    this.#parts.used();
    this.#parts.onWrite();
  }
}
