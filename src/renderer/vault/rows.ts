/** What the vault's pages show of an entry: no React, and never a sealed value. */

import type { ContactLevel, ProjectTree } from "../../core/model.ts";
import {
  FILE_FIELDS,
  type FileField,
  hasSecret,
  type Prop,
  prop,
  refName,
  type SecretField,
  siteLabel,
  TEMPLATES,
  type VaultEntry,
  type VaultKind,
  validUntil,
} from "../../core/vault/model.ts";
import { secretName } from "../../core/vault/names.ts";
import type { Key, Translate } from "../../shared/i18n/index.ts";
import { dateText, dayMonth, daysUntil } from "../../shared/i18n/time.ts";
import type { Language } from "../../shared/preferences.ts";
import type { FileProblem } from "../../shared/vault.ts";
import { diskReason } from "../disk-reason.ts";

export const KIND_KEYS = {
  login: "vault.kind.login",
  api_token: "vault.kind.api_key",
  server: "vault.kind.server",
  database: "vault.kind.database",
  env: "vault.kind.env",
  certificate: "vault.kind.file",
  secret_note: "vault.kind.note",
} as const satisfies Record<VaultKind, Key>;

export const TITLE_KEYS = {
  login: "vault.title_placeholder",
  api_token: "vault.title_placeholder.api_key",
  server: "vault.title_placeholder.server",
  database: "vault.title_placeholder.database",
  env: "vault.title_placeholder.env",
  certificate: "vault.title_placeholder.file",
  secret_note: "vault.title_placeholder.note",
} as const satisfies Record<VaultKind, Key>;

export const PROP_KEYS = {
  protocol: "vault.prop.protocol",
  host: "vault.prop.host",
  port: "vault.prop.port",
  engine: "vault.prop.engine",
  database: "vault.prop.database",
  key_id: "vault.prop.key_id",
  tenant: "vault.prop.tenant",
  ssh_public_key: "vault.prop.public_key",
} as const satisfies Record<Prop, Key>;

const SECRET_KEYS: Record<string, Key> = {
  password: "vault.field.password",
  totp: "vault.field.totp",
  note: "vault.field.note",
  private_key: "vault.field.private_key",
  passphrase: "vault.field.passphrase",
  file: "vault.field.file",
};
/** The label of a template's secret: an API key's `password` reads "Secret". */
export const secretKey = (kind: VaultKind, field: SecretField): Key =>
  kind === "api_token" && field === "password" ? "vault.field.secret" : (SECRET_KEYS[field] as Key);

/** What the kind's main value is called in the words of the commands. */
export type MainWord = "login" | "secret" | "note";
export const mainWord = (kind: VaultKind): MainWord =>
  kind === "api_token" ? "secret" : TEMPLATES[kind].main === "note" ? "note" : "login";
export const COPY_KEYS = {
  login: "vault.copy_main.login",
  secret: "vault.copy_main.secret",
  note: "vault.copy_main.note",
} as const satisfies Record<MainWord, Key>;
export const UNLOCK_AND_COPY_KEYS = {
  login: "vault.unlock_and_copy",
  secret: "vault.unlock_and_copy.secret",
  note: "vault.unlock_and_copy.note",
} as const satisfies Record<MainWord, Key>;
export const REVEAL_KEYS = {
  login: "cmd.vault_reveal",
  secret: "cmd.vault_reveal.secret",
  note: "cmd.vault_reveal.note",
} as const satisfies Record<MainWord, Key>;

// ---- certificates ----

/** What is shown of a certificate, in this order. */
export const CERTIFICATE_KEYS = {
  "@file_type": "vault.prop.file_type",
  "@subject": "vault.prop.subject",
  "@issuer": "vault.prop.issuer",
  "@serial": "vault.prop.serial",
  "@fingerprint": "vault.prop.fingerprint",
  "@valid_from": "vault.prop.valid_from",
  "@valid_until": "vault.prop.valid_until",
} as const satisfies Partial<Record<FileField, Key>>;

const SOON_DAYS = 30;
export interface Expiry {
  tone: "warning" | "danger";
  /** "in 12 days", beside the date. */
  left: string;
  /** "Expires 3 Jan", for a list. */
  short: string;
}
/** Null while it is more than 30 days away. */
export function expiry(t: Translate, language: Language, until: number | null, now = Date.now()): Expiry | null {
  if (until === null) return null;
  const days = daysUntil(until, now);
  if (days > SOON_DAYS) return null;
  if (days < 0) {
    return { tone: "danger", left: t("vault.cert.expired_ago", { n: -days }), short: t("vault.cert.expired") };
  }
  return {
    tone: "warning",
    left: days === 0 ? t("vault.cert.today") : t("vault.cert.in_days", { n: days }),
    short: t("vault.cert.expires_short", { date: dayMonth(language, until) }),
  };
}
export const entryExpiry = (t: Translate, language: Language, entry: VaultEntry) =>
  expiry(t, language, validUntil(entry));

/** The value of a certificate's row, as it is read. */
export function certificateText(t: Translate, language: Language, name: FileField, value: string): string {
  if (name === "@file_type") return t(`vault.file.type.${value}` as Key);
  return name.startsWith("@valid") ? dateText(language, new Date(Number(value))) : value;
}

/** Null for a file that only waits for its password. */
export function fileProblem(t: Translate, found: FileProblem, what: "file" | "env"): string | null {
  switch (found.problem) {
    case "too_large":
      return t(what === "env" ? "vault.env.too_large" : "vault.file.too_large");
    case "no_key":
      return t("vault.key.file_none");
    case "unreadable":
      return t("vault.file.read_failed", { reason: diskReason(t, found.reason) }).trim();
    default:
      return null;
  }
}

const overSsh = (entry: VaultEntry) => entry.kind === "server" && (prop(entry, "protocol")?.value ?? "ssh") === "ssh";

/** The public rows it could have and has not: a public key is for SSH only. */
export const missingProps = (entry: VaultEntry): Prop[] =>
  TEMPLATES[entry.kind].optionalProps.filter(
    (name) => !prop(entry, name) && (name !== "ssh_public_key" || overSsh(entry)),
  );

const OPTIONAL_SECRETS: Record<VaultKind, SecretField[]> = {
  login: ["totp", "note"],
  api_token: ["note"],
  server: ["passphrase", "note"],
  database: ["note"],
  env: [],
  certificate: ["note"],
  secret_note: [],
};
export const missingSecrets = (entry: VaultEntry): SecretField[] =>
  OPTIONAL_SECRETS[entry.kind].filter(
    (field) => !hasSecret(entry, field) && (field !== "passphrase" || hasSecret(entry, "private_key")),
  );

export interface SecretRow {
  field: SecretField;
  /** The custom field it is the value of. */
  custom: { uuid: string; name: string } | null;
  set: boolean;
}

/** The template's own, set or not, then its optional ones once set, then the custom fields. */
export function secretRows(entry: VaultEntry): SecretRow[] {
  const own: SecretField[] = [...TEMPLATES[entry.kind].secrets, ...(overSsh(entry) ? (["private_key"] as const) : [])];
  const others = (["password", "totp", "private_key", "passphrase", "file", "note"] as const).filter((field) =>
    hasSecret(entry, field),
  );
  return [
    ...[...new Set([...own, ...others])].map((field) => ({ field, custom: null, set: hasSecret(entry, field) })),
    ...entry.fields
      .filter(({ secret }) => secret)
      .map(({ uuid, name }) => {
        const field: SecretField = `field:${uuid}`;
        return { field, custom: { uuid, name }, set: hasSecret(entry, field) };
      }),
  ];
}

/** How Claude Code names a value, after the entry's id. */
export function secretRef(kind: VaultKind, { field, custom }: SecretRow): string {
  if (custom) return refName(custom.name);
  return secretName(kind, field);
}

/** Where an entry is used: a login's sites, a server's host. */
export function hostsOf(entry: VaultEntry): string[] {
  if (entry.sites.length > 0) return entry.sites.map(siteLabel);
  const host = prop(entry, "host")?.value;
  return host ? [host] : [];
}

/** What a file says of itself that a person would search it by. */
const SEARCHED: readonly string[] = ["@file_name", "@subject", "@issuer"] satisfies FileField[];

export function matches(entry: VaultEntry, query: string): boolean {
  const wanted = query.trim().toLowerCase();
  const texts = [
    entry.title,
    entry.username,
    ...entry.sites,
    ...entry.fields.flatMap(({ name, secret, value }) => {
      if ((FILE_FIELDS as readonly string[]).includes(name)) return SEARCHED.includes(name) ? [value] : [];
      return secret ? [name] : [name, value];
    }),
  ];
  return texts.some((text) => text?.toLowerCase().includes(wanted));
}

export interface EntryGroup {
  level: ContactLevel;
  entries: VaultEntry[];
}

/**
 * By level: a project's page starts with the project, then its epics, then
 * the entries of all projects; the whole vault starts with those. The entries
 * are sorted already.
 */
export function groupsOf(entries: VaultEntry[], projectId: number | null, trees: ProjectTree[]): EntryGroup[] {
  const all: ContactLevel = { projectId: null, epicId: null };
  const levels = trees
    .filter(({ project }) => projectId === null || project.id === projectId)
    .flatMap(({ project, epics }): ContactLevel[] => [
      { projectId: project.id, epicId: null },
      ...epics.map(({ epic }) => ({ projectId: project.id, epicId: epic.id })),
    ]);
  const key = ({ projectId, epicId }: ContactLevel) => `${projectId} ${epicId}`;
  const groups = new Map(
    (projectId === null ? [all, ...levels] : [...levels, all]).map((level) => [key(level), { level, entries: [] }]),
  ) as Map<string, EntryGroup>;
  for (const entry of entries) {
    const group = groups.get(key(entry.level));
    // A level the tree does not show, at the end: nothing is hidden.
    if (group) group.entries.push(entry);
    else groups.set(key(entry.level), { level: entry.level, entries: [entry] });
  }
  return [...groups.values()].filter((group) => group.entries.length > 0);
}

export const levelName = ({ projectId, epicId }: ContactLevel, trees: ProjectTree[]): string | null => {
  const tree = trees.find(({ project }) => project.id === projectId);
  return epicId === null
    ? (tree?.project.title ?? null)
    : (tree?.epics.find(({ epic }) => epic.id === epicId)?.epic.title ?? null);
};

/** A one-time code as it is read: "123 456". */
export function codeGroups(code: string): string {
  if (code.length < 6) return code;
  const half = Math.floor(code.length / 2);
  return `${code.slice(0, half)} ${code.slice(half)}`;
}

/** A name or an address, with no scheme, path or space. */
export const isHostName = (text: string) => /^[a-z0-9:-]+(\.[a-z0-9:-]+)*$/i.test(text);
export const isPort = (text: string) => /^\d{1,5}$/.test(text) && Number(text) >= 1 && Number(text) <= 65_535;
