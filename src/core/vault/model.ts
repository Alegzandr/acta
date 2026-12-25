/**
 * The vault's types, the template of each kind and the rules a page also
 * needs (ADR 0018). Nothing here holds a secret or imports Node.
 */
import type { Author, ContactLevel, Level, Stamp } from "../model.ts";
import { type Strength, strength } from "../strength.ts";

export const TITLE_MAX = 120;
export const USERNAME_MAX = 200;
export const SITES_MAX = 20;
export const FIELD_NAME_MAX = 40;
export const FIELD_VALUE_MAX = 500;
/** An RSA public key alone is longer than a custom field may be. */
export const PUBLIC_KEY_MAX = 4096;
export const FIELDS_MAX = 20;
export const VARIABLES_MAX = 200;
export const SECRET_MAX_BYTES = 64 * 1024;
/** The largest file an entry keeps. */
export const FILE_MAX_BYTES = 256 * 1024;
export const MASTER_PASSWORD_MIN = 12;

export const VAULT_KINDS = ["login", "api_token", "server", "database", "env", "certificate", "secret_note"] as const;
export type VaultKind = (typeof VAULT_KINDS)[number];

const SECRETS = ["password", "totp", "note", "private_key", "passphrase", "file"] as const;
/** The name a sealed value is stored under; a custom field's holds its uuid, so a rename seals nothing. */
export type SecretField = (typeof SECRETS)[number] | `field:${string}`;

export const customSecret = (uuid: string): SecretField => `field:${uuid}`;
export const isSecretField = (name: unknown): name is SecretField =>
  typeof name === "string" && (SECRETS.includes(name as never) || /^field:./.test(name));

/** The public rows of the templates, stored as fields under these names. */
export const PROPS = ["protocol", "host", "port", "engine", "database", "key_id", "tenant", "ssh_public_key"] as const;
export type Prop = (typeof PROPS)[number];

export const PROTOCOLS = ["ssh", "rdp", "other"] as const;
export const ENGINES = ["postgresql", "mysql", "sqlserver", "oracle", "mongodb"] as const;

interface Template {
  username: boolean;
  sites: boolean;
  /** Rows always shown, then those offered. */
  props: readonly Prop[];
  optionalProps: readonly Prop[];
  secrets: readonly SecretField[];
  /** What "Copy password" in the entry's menu copies. */
  main: SecretField | null;
  /** Whether its password is one Acta can make up. */
  generated: boolean;
}

const NONE = { username: false, sites: false, props: [], optionalProps: [], secrets: [], main: null, generated: false };
const PASSWORD = { secrets: ["password"], main: "password" } as const;

export const TEMPLATES: Record<VaultKind, Template> = {
  login: { ...NONE, ...PASSWORD, username: true, sites: true, generated: true },
  api_token: { ...NONE, ...PASSWORD, sites: true, optionalProps: ["key_id", "tenant"] },
  server: {
    ...{ ...NONE, ...PASSWORD, username: true, generated: true },
    ...{ props: ["protocol", "host", "port"], optionalProps: ["ssh_public_key"] },
  },
  database: {
    ...{ ...NONE, ...PASSWORD, username: true, generated: true },
    props: ["engine", "host", "port", "database"],
  },
  env: NONE,
  certificate: { ...NONE, sites: true, secrets: ["file"] },
  secret_note: { ...NONE, secrets: ["note"], main: "note" },
};

const PORTS: Partial<Record<VaultKind, Record<string, number | null>>> = {
  server: { "": 22, rdp: 3389, other: null },
  database: { "": 5432, mysql: 3306, sqlserver: 1433, oracle: 1521, mongodb: 27017 },
};

/** The port shown while none is typed. */
export function defaultPort(kind: VaultKind, protocolOrEngine: string | null): number | null {
  const ports = PORTS[kind];
  if (!ports) return null;
  return (Object.hasOwn(ports, protocolOrEngine ?? "") ? ports[protocolOrEngine ?? ""] : ports[""]) ?? null;
}

/** What an entry's file says of itself, stored as public fields under these names. */
export const FILE_FIELDS = [
  ...(["@file_name", "@file_type", "@file_size"] as const),
  /** "1" when the sealed file is text, which can be revealed and copied. */
  "@file_text",
  /** "1" when the entry's password came with the file, and goes with it. */
  "@file_password",
  /** The certificates in PEM, never the key: read by `fileBytes` alone. */
  "@chain",
  ...(["@subject", "@issuer", "@serial", "@fingerprint"] as const),
  /** Milliseconds since 1970. */
  ...(["@valid_from", "@valid_until"] as const),
] as const;
export type FileField = (typeof FILE_FIELDS)[number];
export const isFileField = (name: string): name is FileField => name.startsWith("@");

export const FILE_TYPES = [
  /** A certificate with its private key. */
  "pem_pair",
  ...(["pem_cert", "der_cert", "pem_key", "der_key", "pkcs12", "openvpn", "wireguard", "kubeconfig", "file"] as const),
] as const;
export type FileType = (typeof FILE_TYPES)[number];

/** Names a custom field never takes: a template's own, by which Claude Code asks for a value. */
export const BUILTIN_NAMES: readonly string[] = [
  ...SECRETS,
  ...(["secret", "username", "sites", "hosts"] as const),
  ...PROPS,
  ...FILE_FIELDS,
];
export const isBuiltinName = (name: string) => BUILTIN_NAMES.includes(name.toLowerCase());

/** A field's name as a reference writes it: other characters become one `_`. */
export const refName = (name: string) => name.trim().replace(/[^a-z0-9_]+/gi, "_");

export interface VaultField {
  uuid: string;
  name: string;
  secret: boolean;
  /** Null when secret: the value is sealed. */
  value: string | null;
}

export interface SecretState {
  field: SecretField;
  /** Sealed under the key of the backup it came with. */
  fromBackup: boolean;
}

export const VAULT_USES = ["sign_in", "http", "run"] as const;
/** What an agent may do with an entry it is given. */
export type VaultUse = (typeof VAULT_USES)[number];
/** By kind: the uses the person can allow. A secret note is only for them to read. */
export const USES: Record<VaultKind, readonly VaultUse[]> = {
  login: VAULT_USES,
  api_token: ["http", "run"],
  server: ["run"],
  database: ["run"],
  env: ["run"],
  certificate: ["http", "run"],
  secret_note: [],
};

export const VAULT_ASKS = ["each_time", "session"] as const;

/** What an agent may do with an entry: the human's to change, in the app only. */
export interface VaultAccess {
  on: boolean;
  signIn: boolean;
  http: boolean;
  run: boolean;
  /** Null: the entry's own sites. */
  httpHosts: string[] | null;
  ask: (typeof VAULT_ASKS)[number];
}

export interface VaultEntry extends Stamp {
  id: number;
  level: ContactLevel;
  title: string;
  kind: VaultKind;
  username: string | null;
  sites: string[];
  access: VaultAccess;
  lastUsedAt: number | null;
  lastUsedBy: Author | null;
  createdBy: Author;
  fields: VaultField[];
  /** Which secrets are set, never their values. */
  secrets: SecretState[];
}

/** "unknown" is what a newer Acta wrote. */
export const VAULT_ACTIONS = [
  ...(["sign_in", "http", "run", "access_on", "access_off"] as const),
  ...(["uses_changed", "ask_changed", "hosts_changed", "unknown"] as const),
] as const;
export type VaultAction = (typeof VAULT_ACTIONS)[number];
export const VAULT_OUTCOMES = [
  ...(["allowed", "allowed_session", "allowed_earlier", "denied", "timed_out"] as const),
  ...(["cancelled", "wrong_site"] as const),
  /** Not allowed, or not what the entry has; asked and not done; done, but not surely where it was meant to be. */
  ...(["refused", "failed", "unconfirmed", "unknown"] as const),
] as const;
export type VaultOutcome = (typeof VAULT_OUTCOMES)[number];

/** One line of an entry's activity: never a value. */
export interface VaultActivity {
  uuid: string;
  at: number;
  actor: Author;
  action: VaultAction;
  outcome: VaultOutcome | null;
  session: string | null;
  page: string | null;
  instance: number | null;
  target: string | null;
}

/** With the live record its session was about, while there is one. */
export interface VaultActivityLine extends VaultActivity {
  record: { kind: Level; id: number; title: string } | null;
}

export interface VaultInfo {
  uuid: string;
  createdAt: number;
  /** Null without a master password, as on Windows. */
  passwordChangedAt: number | null;
  recoveryMadeAt: number | null;
  hello: boolean;
  entries: number;
}

/** The key of another vault, waiting for what opens it. */
export interface ForeignKey {
  keyId: string;
  importedAt: number;
  entries: number;
  opensWith: { passphrase: boolean; recovery: boolean; password: boolean };
}

export const prop = (entry: VaultEntry, name: string) => entry.fields.find((f) => !f.secret && f.name === name);
/** The file of an entry, as its public fields tell it. */
export interface EntryFile {
  name: string;
  type: FileType;
  size: number;
  /** Its sealed bytes are text: they can be shown and copied. */
  text: boolean;
}
export function fileOf(entry: VaultEntry): EntryFile | null {
  const value = (name: FileField) => prop(entry, name)?.value ?? null;
  const name = value("@file_name");
  if (name === null) return null;
  const type = FILE_TYPES.find((one) => one === value("@file_type")) ?? "file";
  return { name, type, size: Number(value("@file_size")), text: value("@file_text") === "1" };
}
/**
 * Whether who reads the file gets in: it holds a private key, or the
 * credentials of a VPN or a cluster. Certificates sealed with their file came
 * with something that is not one.
 */
export const holdsKey = (type: FileType, sealed: boolean): boolean =>
  type === "pem_cert" ? sealed : type !== "der_cert" && type !== "file";

/** When the entry's certificate ends, while it is of the kind that shows one. */
export function validUntil(entry: VaultEntry): number | null {
  const value = entry.kind === "certificate" ? prop(entry, "@valid_until")?.value : null;
  return value ? Number(value) : null;
}

export const customFields = (entry: VaultEntry) => entry.fields.filter((f) => !isBuiltinName(f.name));
export const hasSecret = (entry: VaultEntry, field: SecretField) => entry.secrets.some((s) => s.field === field);
export const isFromBackup = (entry: VaultEntry) => entry.secrets.some((s) => s.fromBackup);
/** An entry that is not is one no agent knows of. */
export const isShared = (entry: VaultEntry) => entry.access.on && !isFromBackup(entry) && USES[entry.kind].length > 0;
const FLAGS = { sign_in: "signIn", http: "http", run: "run" } as const satisfies Record<VaultUse, keyof VaultAccess>;
export const allowsUse = (entry: VaultEntry, use: VaultUse) =>
  isShared(entry) && USES[entry.kind].includes(use) && entry.access[FLAGS[use]];
/** Where its HTTPS requests may go: its own hosts, or those of its sites. */
export const requestHosts = ({ access, sites }: VaultEntry) =>
  (access.httpHosts ?? sites).filter((site) => site.startsWith("https://"));
export const fieldsMax = (kind: VaultKind) => (kind === "env" ? VARIABLES_MAX : FIELDS_MAX);

/** Why `name` cannot be a custom field's; `renamed` is the field that has it now. */
export function fieldNameProblem(
  entry: VaultEntry,
  name: string,
  renamed?: string,
): { problem: "builtin" | "taken"; name: string } | null {
  const wanted = refName(name);
  if (isFileField(name.trim())) return { problem: "builtin", name: name.trim() };
  if (isBuiltinName(wanted)) return { problem: "builtin", name: wanted };
  const taken = customFields(entry)
    .filter((f) => f.uuid !== renamed)
    .map((f) => refName(f.name))
    .find((n) => n.toLowerCase() === wanted.toLowerCase());
  return taken === undefined ? null : { problem: "taken", name: taken };
}

/** `github.com`, but `http://localhost:5173`. */
export const siteLabel = (site: string) => site.replace(/^https:\/\//, "");

export const masterPasswordStrength = (text: string): Strength =>
  [...text].length < MASTER_PASSWORD_MIN ? "too_short" : strength(text);
