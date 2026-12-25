/**
 * What other password managers export (ADR 0018, 9): the CSV of Bitwarden,
 * 1Password, KeePassXC, Chrome and Firefox, and Bitwarden's unencrypted JSON.
 * A format is known by its columns. Nothing of an entry is dropped in silence:
 * what has no field of its own goes to its sealed note.
 */
import {
  FIELD_NAME_MAX,
  FIELDS_MAX,
  isBuiltinName,
  refName,
  SECRET_MAX_BYTES,
  SITES_MAX,
  siteLabel,
  TITLE_MAX,
  USERNAME_MAX,
} from "./model.ts";
import { normaliseSite } from "./site.ts";
import { parseTotp } from "./totp.ts";

export const IMPORT_FORMATS = ["bitwarden", "onepassword", "keepassxc", "chrome", "firefox"] as const;
export type ImportFormat = (typeof IMPORT_FORMATS)[number];
/** Of one file: more would hold the window too long. */
export const IMPORT_MAX = 5_000;

export interface ImportedEntry {
  kind: "login" | "secret_note";
  title: string;
  username: string | null;
  sites: string[];
  password: string | null;
  totp: string | null;
  note: string | null;
  /** Sealed too: another manager may not have said that they are secret. */
  fields: { name: string; value: string }[];
}
export interface ImportRead {
  format: ImportFormat;
  entries: ImportedEntry[];
  /** With nothing to seal. */
  skipped: number;
}

/** What a file says of an entry, as it says it. */
interface Raw {
  title?: string | undefined;
  username?: string | undefined;
  password?: string | undefined;
  totp?: string | undefined;
  note?: string | undefined;
  addresses?: string[];
  fields?: { name: string; value: string }[];
  /** What Acta has no use for yet, kept in the note: a passkey, a password of before. */
  others?: { name: string; value: string }[];
  /** Where it was filed. No secret: it keeps no entry that has none. */
  folder?: string | undefined;
}

/** RFC 4180: a quoted cell holds commas, lines and doubled quotes. Null when a quote never closes. */
export function parseCsv(text: string): string[][] | null {
  const rows: string[][] = [];
  let row: string[] = [];
  const cell = /(?:"((?:[^"]|"")*)"|([^,\r\n]*))(,|\r\n|\r|\n|$)/y;
  while (cell.lastIndex < text.length) {
    const from = cell.lastIndex;
    const found = cell.exec(text);
    if (!found) return null;
    const [, quoted, plain = "", end] = found;
    if (quoted === undefined && plain.startsWith('"')) return null;
    row.push(quoted === undefined ? plain : quoted.replaceAll('""', '"'));
    if (end === ",") {
      // The last cell of a file that ends there is empty.
      if (cell.lastIndex === text.length) row.push("");
      else continue;
    }
    if (row.length > 1 || row[0] !== "") rows.push(row);
    row = [];
    if (cell.lastIndex === from) break;
  }
  return rows;
}

/** Commas part them, but an address may hold one: it must not leave a site nobody typed. */
const addressesIn = (cell: string) => cell.split(cell.includes("://") ? /,(?=[a-z][a-z\d+.-]*:\/\/)/i : ",");

type Row = (column: string) => string | undefined;

const CSV: { format: ImportFormat; needs: string[]; read: (row: Row) => Raw | null }[] = [
  {
    format: "bitwarden",
    needs: ["type", "name", "notes", "login_username", "login_password"],
    read: (row) => ({
      ...{ title: row("name"), username: row("login_username"), password: row("login_password") },
      ...{ totp: row("login_totp"), note: row("notes"), folder: row("folder") },
      // Several are in one cell.
      addresses: addressesIn(row("login_uri") ?? ""),
      fields: (row("fields") ?? "").split("\n").flatMap((line) => {
        const at = line.indexOf(": ");
        return at > 0
          ? [{ name: line.slice(0, at), value: line.slice(at + 2) }]
          : line
            ? [{ name: "", value: line }]
            : [];
      }),
    }),
  },
  {
    format: "keepassxc",
    needs: ["group", "title", "username", "password", "url", "notes"],
    read: (row) => ({
      ...{ title: row("title"), username: row("username"), password: row("password") },
      ...{
        totp: row("totp"),
        note: row("notes"),
        addresses: [row("url") ?? ""],
        folder: row("group")?.replace(/^Root(?:\/|$)/, ""),
      },
    }),
  },
  {
    format: "onepassword",
    needs: ["title", "username", "password", "otpauth"],
    read: (row) => ({
      ...{ title: row("title"), username: row("username"), password: row("password") },
      ...{ totp: row("otpauth"), note: row("notes"), addresses: [row("url") ?? row("website") ?? ""] },
    }),
  },
  {
    format: "firefox",
    needs: ["url", "username", "password", "httprealm", "formactionorigin"],
    read: (row) => ({ username: row("username"), password: row("password"), addresses: [row("url") ?? ""] }),
  },
  {
    format: "chrome",
    needs: ["name", "url", "username", "password"],
    read: (row) => ({
      ...{ title: row("name"), username: row("username"), password: row("password"), note: row("note") },
      addresses: [row("url") ?? ""],
    }),
  },
];

/** Null for a file that is none of them, or that holds more than `IMPORT_MAX`. */
export function readExport(input: string): ImportRead | null {
  const text = input.replace(/^\uFEFF/, "");
  let found: { format: ImportFormat; raws: Raw[] } | null;
  try {
    found = /^\s*\{/.test(text) ? readJson(text) : readCsv(text);
  } catch {
    // One cell of many megabytes is no export.
    return null;
  }
  if (!found || found.raws.length > IMPORT_MAX) return null;
  const entries = found.raws.flatMap((raw) => entryOf(raw) ?? []);
  return { format: found.format, entries, skipped: found.raws.length - entries.length };
}

function readCsv(text: string): { format: ImportFormat; raws: Raw[] } | null {
  const [head, ...rows] = parseCsv(text) ?? [];
  const columns = head?.map((name) => name.trim().toLowerCase()) ?? [];
  const known = CSV.find(({ needs }) => needs.every((name) => columns.includes(name)));
  if (!known) return null;
  const at = new Map(columns.map((name, i) => [name, i]));
  const raws = rows.flatMap((row) => known.read((column) => row[at.get(column) ?? -1]) ?? []);
  return { format: known.format, raws };
}

type Json = Record<string, unknown>;
const isJson = (value: unknown): value is Json => typeof value === "object" && value !== null;
const textOf = (value: unknown) =>
  typeof value === "string"
    ? value
    : typeof value === "number" || typeof value === "boolean"
      ? String(value)
      : undefined;
const listOf = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isJson) : []);

function readJson(text: string): { format: ImportFormat; raws: Raw[] } | null {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isJson(file) || file.encrypted === true || !Array.isArray(file.items)) return null;
  const folders = new Map(listOf(file.folders).map(({ id, name }) => [id, textOf(name)]));
  const raws = listOf(file.items).map((item): Raw => {
    const login = isJson(item.login) ? item.login : {};
    // A card, an identity or an SSH key: Acta has no such template, so its rows are kept as they are named.
    const others = [item.card, item.identity, item.sshKey].filter(isJson).flatMap(Object.entries);
    const fields = [
      ...listOf(item.fields).map(({ name, value }) => ({ name: textOf(name) ?? "", value: textOf(value) ?? "" })),
      ...others.map(([name, value]) => ({ name, value: textOf(value) ?? "" })),
    ];
    return {
      ...{ title: textOf(item.name), note: textOf(item.notes), fields },
      ...{ username: textOf(login.username), password: textOf(login.password), totp: textOf(login.totp) },
      addresses: listOf(login.uris).map(({ uri }) => textOf(uri) ?? ""),
      others: [
        ...listOf(login.fido2Credentials).map((key) => ({ name: "passkey", value: JSON.stringify(key) })),
        ...listOf(item.passwordHistory).map((old) => ({ name: "old password", value: textOf(old.password) ?? "" })),
      ],
      folder: folders.get(item.folderId),
    };
  });
  return { format: "bitwarden", raws };
}

const isCode = (text: string) => {
  try {
    parseTotp(text).secret.fill(0);
    return true;
  } catch {
    return false;
  }
};
const cut = (text: string, max: number) => {
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : text;
};
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const isSmall = (value: string) => Buffer.byteLength(value) <= SECRET_MAX_BYTES;

/** Each small enough to be sealed, no character cut in two. */
const pieces = (text: string) => text.match(/[\s\S]{1,16000}/gu) ?? [];

function entryOf(raw: Raw): ImportedEntry | null {
  /** What has no other place, as `name: value`. */
  const rest: string[] = [];
  const keep = (name: string, value: string) => void rest.push(name ? `${name}: ${value}` : value);

  const sites = new Set<string>();
  for (const address of raw.addresses ?? []) {
    const typed = address.trim();
    if (!typed) continue;
    try {
      const site = normaliseSite(typed);
      if (sites.size < SITES_MAX || sites.has(site)) sites.add(site);
      else keep("url", typed);
    } catch {
      // An application's, `android://`, or a pattern.
      keep("url", typed);
    }
  }
  let username = oneLine(raw.username ?? "") || null;
  if (username && [...username].length > USERNAME_MAX) {
    keep("username", username);
    username = null;
  }
  let password = raw.password || null;
  if (password && !isSmall(password)) {
    keep("password", password);
    password = null;
  }
  let totp = raw.totp?.trim() || null;
  if (totp && !isCode(totp)) {
    keep("totp", totp);
    totp = null;
  }
  const fields: ImportedEntry["fields"] = [];
  const names = new Set<string>();
  for (const { name: typed, value } of raw.fields ?? []) {
    if (!value) continue;
    const name = oneLine(typed);
    const ref = refName(name).toLowerCase();
    const fits = name !== "" && [...name].length <= FIELD_NAME_MAX && !name.startsWith("@") && !isBuiltinName(ref);
    if (fits && !names.has(ref) && fields.length < FIELDS_MAX && isSmall(value)) {
      names.add(ref);
      fields.push({ name, value });
    } else keep(name, value);
  }
  for (const { name, value } of raw.others ?? []) if (value) keep(name, value);
  const isEmpty = !password && !totp && !raw.note?.trim() && rest.length === 0 && fields.length === 0;
  if (isEmpty) return null;
  if (raw.folder?.trim()) keep("folder", oneLine(raw.folder));
  const whole = [raw.note?.trim() ? raw.note : "", rest.join("\n")].filter(Boolean).join("\n\n");
  const [note, ...more] = isSmall(whole) ? [whole] : pieces(whole);
  // More than one value may hold: the rest is beside it.
  more.forEach((value, i) => void fields.push({ name: `import ${i + 2}`, value }));
  const [site] = sites;
  const title = oneLine(raw.title ?? "") || (site && siteLabel(site)) || username || "Login";
  const isLogin = Boolean(password || totp || username || sites.size > 0);
  return {
    kind: isLogin ? "login" : "secret_note",
    ...{ title: cut(title, TITLE_MAX), username, sites: [...sites], password, totp, note: note || null, fields },
  };
}
