/** The names by which an agent calls what an entry holds, as `V-12.password`: the one place that lists them. */
import {
  customFields,
  customSecret,
  fileOf,
  hasSecret,
  PROPS,
  prop,
  refName,
  type SecretField,
  type VaultEntry,
  type VaultKind,
} from "./model.ts";

/** What a name stands for: a sealed value, or a public one that anyone may read. */
export type Named = { name: string } & ({ secret: SecretField } | { value: string });

const SEALED = ["password", "totp", "private_key", "passphrase", "file", "note"] as const;

/** An API key's value is its `secret`. */
export const secretName = (kind: VaultKind, field: SecretField) =>
  kind === "api_token" && field === "password" ? "secret" : field;

/** Of all that the entry holds now, the sealed ones first. What has no value has no name. */
export function namesOf(entry: VaultEntry): Named[] {
  const named = (name: string, value: string | null | undefined): Named[] => (value ? [{ name, value }] : []);
  const custom = customFields(entry);
  return [
    ...SEALED.filter((field) => hasSecret(entry, field)).map((field) => ({
      name: secretName(entry.kind, field),
      secret: field,
    })),
    ...custom.flatMap(({ uuid, name, secret }) => {
      const field = customSecret(uuid);
      return secret && hasSecret(entry, field) ? [{ name: refName(name), secret: field }] : [];
    }),
    ...named("username", entry.username),
    ...PROPS.flatMap((name) => named(name, prop(entry, name)?.value)),
    ...custom.flatMap(({ name, value }) => named(refName(name), value)),
  ];
}

/** As it is written first: two variables may differ by their case alone. */
export function findName(entry: VaultEntry, name: string): Named | null {
  const all = namesOf(entry);
  const lower = name.toLowerCase();
  return all.find((one) => one.name === name) ?? all.find((one) => one.name.toLowerCase() === lower) ?? null;
}

/** Bytes that are no text: a command receives them in base64. */
export const isBinary = (entry: VaultEntry, named: Named): boolean =>
  "secret" in named && named.secret === "file" && !fileOf(entry)?.text;

/** `file (base64)` */
export const shownName = (entry: VaultEntry, named: Named): string =>
  isBinary(entry, named) ? `${named.name} (base64)` : named.name;
