/**
 * What an agent may ask of the vault (ADR 0018, 4 to 7), and the lines it
 * reads. The app holds the key and implements `Broker`: the policy, the
 * person's answer, the decryption, the activity. Nothing here has a value but
 * the one the broker gives for one use.
 */
import type { Provider } from "../../shared/providers.ts";
import { ABOUT } from "../../shared/providers.ts";
import type { HttpWish, RunWish } from "../../shared/vault.ts";
import { done, failed, type Reply } from "../browser/args.ts";
import { clip } from "../browser/policy.ts";
import { oneLine } from "../browser/render.ts";
import { parseShortId, shortId } from "../model.ts";
import {
  allowsUse,
  hasSecret,
  isShared,
  requestHosts,
  type SecretField,
  siteLabel,
  USES,
  type VaultEntry,
  type VaultKind,
  type VaultOutcome,
  type VaultUse,
} from "./model.ts";
import { namesOf, shownName } from "./names.ts";

/** How long an agent waits for the person's answer. */
export const ANSWER_MS = 120_000;

/** Who asks, as the pipe knows it. */
export interface Caller {
  agent: Provider;
  /**
   * The agent's own id of its session: what "Allow for this session" is bound
   * to. Without one, an answer is for the one request.
   */
  session: string | null;
  /** The page it belongs to: `T-42`, `E-3`, `P-1`. Null: it sees the entries of all projects only. */
  page: string | null;
  /** The terminal of Acta that started it. */
  launch: string | null;
  /** Aborted when its connection closes. */
  signal: AbortSignal;
}

export const FILL_FIELDS = ["username", "password", "totp"] as const;
export type FillField = (typeof FILL_FIELDS)[number];
const FIELD_NAMES: Record<FillField, string> = { username: "username", password: "password", totp: "one-time code" };

/** One field to fill: all that the person and the activity are told. Never a value. */
export interface FillRequest {
  caller: Caller;
  entry: number;
  field: FillField;
  /** The browser, by its number on the page. */
  browser: number;
  /** Of the page in it, read by the browser: matched against the entry's sites. */
  origin: string;
  /** The document filled: one sign-in is the fills of one entry, by one session, in one document. */
  document: string;
}

export interface Given {
  value: string;
  /** How long a one-time code still holds. */
  validMs?: number;
}

/** How a request ended without a value. */
export type Refusal =
  | Exclude<VaultOutcome, "allowed" | "allowed_session" | "allowed_earlier" | "unknown" | "refused">
  | "locked"
  | "not_found"
  | "not_allowed"
  | "no_value"
  | "wrong_field"
  | "page_changed"
  /** The page could not be read before anyone was asked. */
  | "unreadable"
  /** The entry changed while the person was asked. */
  | "changed"
  /** The agent wrote a value of the vault itself. The vault locks, and the line does not say why. */
  | "guessed"
  /** No other value can be hidden. */
  | "full"
  | "busy";

export type Answered = { given: Given } | { refused: Refusal };

export const HTTP_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;

/** Values of an entry, for a request or a command that Acta itself makes. */
export interface UseRequest {
  caller: Caller;
  entry: number;
  wish: HttpWish | RunWish;
  /** The sealed values it needs. */
  values: SecretField[];
  /** Of what "Allow for this session" covers. Null: it is asked each time. */
  scope: string | null;
  /** What the activity says of it. */
  target: string;
  /** `take` found that the entry has given out a value that can be guessed: no answer covers another use. */
  isOnce?: boolean;
  /** Takes the values, before the line of the activity is written, and wipes them. Null: nothing is wrong. */
  take(given: Map<SecretField, SealedValue>, entry: VaultEntry): Refusal | null;
}
/** The entry as it was when its values were read. */
export type Used = { entry: VaultEntry; chain: string | null } | { refused: Refusal };
export interface SealedValue {
  bytes: Buffer;
  validMs?: number;
}

export interface Broker {
  /** The entries shared with an agent that the caller's page sees, the nearest first. */
  shared(caller: Caller): VaultEntry[];
  /**
   * Decides, asks the person when it must, and gives one value. It has written
   * its line in the entry's activity either way.
   */
  fill(request: FillRequest): Promise<Answered>;
  /** The same for a request or a command. */
  use(request: UseRequest): Promise<Used>;
  /** What was refused before anyone was asked, or how it ended after a value was given. */
  audit(request: FillRequest | UseRequest, how: Refusal): void;
  /** A connection said which session it is of. */
  attach(connection: number, session: string): void;
  /** It closed. What was allowed for a session ends with its last one. */
  detach(connection: number): void;
}

/** The entry an agent names. Null for one that is not a `V-n`. */
export const entryId = (text: string): number | null =>
  text.length <= 24 && text.includes("-") ? parseShortId("vaultEntry", text.trim()) : null;
export const badEntry = (text: string) => `bad entry ${oneLine(text, 24)}: use a V-n id from vault_list`;

const USE_WORDS: Record<VaultUse, string> = {
  sign_in: "signing in",
  http: "HTTPS requests",
  run: "running a command",
};

/** The one line an agent reads when a request ends without a value. */
export function refusalLine(how: Refusal, id: number, use: VaultUse, agent: Provider, field?: FillField): string {
  const entry = shortId("vaultEntry", id);
  const what = field ? `the ${FIELD_NAMES[field]} of ${entry}` : entry;
  switch (how) {
    case "denied":
      return `denied: the user said no to ${use === "sign_in" ? `filling ${what}` : `${USE_WORDS[use]} with ${entry}`}; do not ask again unless they say so`;
    case "timed_out":
      return `timed out: no answer in Acta within 2 min; ask the user to answer the request for ${entry}, then call again`;
    case "locked":
      return `locked: Acta's vault stayed locked; ask the user to unlock it in Acta, then call again for ${entry}`;
    case "not_found":
      return `not found: ${entry}; call vault_list, or ask the user to give ${ABOUT[agent].name} access to ${entry} in Acta`;
    case "not_allowed":
      return `refused: ${entry} does not allow ${USE_WORDS[use]}; ask the user to allow it for ${entry} in Acta`;
    case "wrong_site":
      return use === "sign_in"
        ? `refused: this page is not one of ${entry}'s sites (vault_list shows them); open one, or call handoff`
        : `refused: that host is not one of ${entry}'s (vault_list shows them); the user can add it in Acta`;
    case "cancelled":
      return "cancelled: it was stopped while it waited";
    case "no_value":
      return `${entry} has no ${field ? FIELD_NAMES[field] : "such value"}; ask the user to add it in Acta`;
    case "wrong_field":
      return `refused: that field does not take ${what}; pick another one from a new snapshot`;
    case "page_changed":
      return `refused: the page changed while the user was asked for ${entry}; take a new snapshot and call again (nothing was filled)`;
    case "unreadable":
      return "failed: the page could not be read; take a new snapshot and call again";
    case "changed":
      return "refused: the entry changed while the user was asked; call vault_list, then call again (nothing was done)";
    case "guessed":
      // The same as any other lock: another line would say that the guess is right.
      return refusalLine("locked", id, use, agent);
    case "full":
      return "refused: Acta keeps track of no more values until it restarts; ask the user to restart Acta";
    case "busy":
      return "refused: too many vault requests wait already; let the user answer them first";
    case "failed":
      return `failed: ${what} could not be used; call again, or ask the user`;
    case "unconfirmed":
      return `unconfirmed: ${what} may have been typed elsewhere; take a snapshot, then call handoff`;
  }
}

export const hasFill = (entry: VaultEntry, field: FillField): boolean =>
  field === "username" ? Boolean(entry.username) : hasSecret(entry, field);

// ---- vault_list ----

/** 400 tokens at 4 characters each (ADR 0018, 11). */
export const LIST_BUDGET = 1_600;

const KIND_WORDS: Record<VaultKind, string> = {
  login: "login",
  api_token: "API key",
  server: "server",
  database: "database",
  env: "env",
  certificate: "file",
  secret_note: "note",
};
/** Of the names of an entry: the rest is said when a wrong one is asked for. */
const NAMES_SHOWN = 6;
const SHORT_USES: Record<VaultUse, string> = { sign_in: "sign in", http: "http", run: "run" };

/** `V-12 "GitHub" login · alexandre · github.com, *.github.com · sign in` */
function line(entry: VaultEntry): string {
  const uses = USES[entry.kind].filter((use) => allowsUse(entry, use)).map((use) => SHORT_USES[use]);
  const sites = [...new Set([...entry.sites, ...(allowsUse(entry, "http") ? requestHosts(entry) : [])])];
  // What a request or a command names. The database's are Acta's to build.
  const names = allowsUse(entry, "http") || allowsUse(entry, "run") ? namesOf(entry) : [];
  const named = names.slice(0, NAMES_SHOWN).map((one) => shownName(entry, one));
  const shown = oneLine(sites.slice(0, 3).map(siteLabel).join(", "), 120);
  return [
    `${shortId("vaultEntry", entry.id)} "${oneLine(entry.title, 60)}" ${KIND_WORDS[entry.kind]}`,
    ...(entry.username ? [oneLine(entry.username, 60)] : []),
    ...(sites.length > 0 ? [sites.length > 3 ? `${shown} +${sites.length - 3}` : shown] : []),
    uses.length > 0 ? uses.join(", ") : "no use allowed yet",
    ...(named.length > 0
      ? [`has ${named.join(", ")}${names.length > named.length ? ` +${names.length - named.length}` : ""}`]
      : []),
  ].join(" · ");
}

function atLevel({ level }: VaultEntry, wanted: string): boolean | null {
  if (/^all$/i.test(wanted)) return level.projectId === null;
  if (!wanted.includes("-")) return null;
  const project = parseShortId("project", wanted);
  if (project !== null) return level.projectId === project && level.epicId === null;
  const epic = parseShortId("epic", wanted);
  return epic === null ? null : level.epicId === epic;
}

/** The entries shared with the agent, public fields only. One with its access off leaves no trace. */
export function vaultList(entries: VaultEntry[], agent: Provider, args: { query?: string; level?: string }): Reply {
  const query = args.query?.trim().toLowerCase() ?? "";
  const level = args.level?.trim() ?? "";
  if (level && atLevel({ level: { projectId: null, epicId: null } } as VaultEntry, level) === null) {
    return failed(`bad level ${oneLine(level, 24)}: use all, P-n or E-n`);
  }
  const has = (...texts: string[]) => texts.some((text) => text.toLowerCase().includes(query));
  const matching = entries
    .filter(isShared)
    .filter((entry) => !level || atLevel(entry, level))
    .filter(({ title, username, sites }) => has(title, username ?? "", ...sites));
  // Named so first: many may be on the same site.
  const found = [...matching.filter(({ title }) => has(title)), ...matching.filter(({ title }) => !has(title))];
  if (found.length === 0) {
    if (query || level) return done("vault · none match");
    return done("vault · no entry is shared here; the user turns access on for each entry in Acta");
  }
  const lines = [`vault · ${found.length} shared with ${ABOUT[agent].name} · values are never shown`];
  const more = (rest: number) => `+${rest} more; narrow with query or level`;
  let left = LIST_BUDGET - (lines[0] as string).length - more(9_999).length - 1;
  for (const entry of found) {
    const text = line(entry);
    left -= text.length + 1;
    if (left < 0) break;
    lines.push(text);
  }
  const rest = found.length - (lines.length - 1);
  if (rest > 0) lines.push(more(rest));
  return done(clip(lines.join("\n"), LIST_BUDGET));
}
