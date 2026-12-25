/**
 * The messages that wait on a page to be read, then opened in Outlook or Teams
 * (ADR 0025). Kept in the encrypted database as drafts are, on this computer
 * only: no backup, no handover and no search holds them. Their place is in
 * their key, `message.T-42.7`, so they go with their page when it is purged.
 */
import {
  CHANNELS,
  type Channel,
  cleanSubject,
  cleanText,
  isEmail,
  RECIPIENTS_MAX,
  SUBJECT_MAX,
  TEXT_MAX,
  type Through,
} from "../../shared/message.ts";
import { ifThere, invalid, notFound } from "../error.ts";
import { type Author, type Owner, ownerId, parseOwner } from "../model.ts";
import { length } from "../text.ts";
import { placeOfOwner, tableOf } from "./owners.ts";
import { checkRef, contact, contactAny } from "./people.ts";
import type { Store } from "./store.ts";

/** A contact by its id, or an address the person gave. */
export type Recipient = number | string;

interface Stored {
  channel: Channel;
  to: Recipient[];
  subject: string;
  text: string;
  by: Author;
  at: number;
  /** Where it was last opened, since it was last written. */
  opened: Through | null;
  /** The person changed it since an agent wrote or read it: an agent that has not read that does not write over it. */
  edited: boolean;
}

export interface Message extends Omit<Stored, "to"> {
  id: number;
  owner: Owner;
  to: { to: Recipient; name: string; email: string | null }[];
}

/** What a list of them says. */
export type MessageHead = Pick<Message, "id" | "owner" | "channel" | "subject" | "by" | "at"> & { names: string[] };

export interface MessageText {
  channel: Channel;
  to: Recipient[];
  subject: string;
  text: string;
}

/** On one page: an agent that goes on writing is stopped. */
export const MESSAGES_MAX = 20;
export const messageId = (id: number) => `M-${id}`;

const key = (owner: Owner, id: number) => `message.${ownerId(owner)}.${id}`;
const LAST = "messages.last";

/** By the start of the key, which the index of `meta` finds. */
const rows = (store: Store, glob: string) =>
  store.all<{ key: string; value: string }>("SELECT key, value FROM meta WHERE key GLOB ?", `local.message.${glob}`);

function read(store: Store, row: { key: string; value: string }): Message {
  const [, , place = "", id] = row.key.split(".");
  const { to, ...stored } = JSON.parse(row.value) as Stored;
  return { ...stored, id: Number(id), owner: parseOwner(place) as Owner, to: recipients(store, to) };
}

/** A contact merged since is the one it was merged into; one that is gone is no longer written to. */
function recipients(store: Store, to: Recipient[]): Message["to"] {
  const found = new Map<Recipient, Message["to"][number]>();
  for (const one of to) {
    if (typeof one === "string") {
      found.set(one, { to: one, name: one, email: one });
      continue;
    }
    let person = ifThere(() => contactAny(store, one));
    while (person && person.mergedInto !== null) {
      const { mergedInto } = person;
      person = ifThere(() => contactAny(store, mergedInto));
    }
    if (person && person.deletedAt === null) {
      found.set(person.id, { to: person.id, name: person.name, email: person.email });
    }
  }
  return [...found.values()];
}

const newestFirst = (a: { id: number }, b: { id: number }) => b.id - a.id;

/** Those of a page, the last written first. */
export const messagesOf = (store: Store, owner: Owner): Message[] =>
  rows(store, `${ownerId(owner)}.*`)
    .map((row) => read(store, row))
    .sort(newestFirst);

/** Every one, for who watches for a new one. */
export const messageHeads = (store: Store): MessageHead[] =>
  rows(store, "*")
    .map((row) => read(store, row))
    .map(({ id, owner, channel, subject, by, at, to }) => ({
      ...{ id, owner, channel, subject, by, at },
      names: to.map(({ name }) => name),
    }))
    .sort(newestFirst);

export function message(store: Store, id: number): Message {
  const [row] = rows(store, `*.${id}`);
  if (!row) throw notFound(messageId(id));
  return read(store, row);
}

/** As it is kept. A contact must be seen from the page, as for a question, unless the message had it before the page moved. */
function checked(
  store: Store,
  owner: Owner,
  { channel, to, subject, text }: MessageText,
  had: Recipient[] = [],
): MessageText {
  if (!CHANNELS.includes(channel)) throw invalid("a message goes by mail or teams");
  const people = [...new Set(to.map((one) => (typeof one === "string" ? one.trim() : one)))];
  if (people.length > RECIPIENTS_MAX) throw invalid(`${people.length} recipients; the limit is ${RECIPIENTS_MAX}`);
  for (const one of people) {
    if (had.includes(one)) continue;
    if (typeof one === "number") checkRef(store, one, placeOfOwner(store, owner), ownerId(owner));
    else if (!isEmail(one)) throw invalid("an e-mail address looks like name@example.com");
  }
  const clean = { subject: cleanSubject(subject), text: cleanText(text) };
  const limits = [
    ["the subject", clean.subject, SUBJECT_MAX],
    ["the text", clean.text, TEXT_MAX],
  ] as const;
  for (const [what, value, max] of limits) {
    const n = length(value);
    if (n > max) throw invalid(`${what} is ${n} chars; the limit is ${max}. Shorten it.`);
  }
  return { channel, to: people, ...clean };
}

const put = (store: Store, owner: Owner, id: number, value: Stored) =>
  store.setLocalValue(key(owner, id), JSON.stringify(value));

export function addMessage(store: Store, { owner, ...words }: MessageText & { owner: Owner }, by: Author): number {
  return store.write(() => {
    // Refused when the page is in the trash.
    placeOfOwner(store, owner);
    const kept = checked(store, owner, words);
    if (rows(store, `${ownerId(owner)}.*`).length >= MESSAGES_MAX) {
      throw invalid(`${ownerId(owner)} already has ${MESSAGES_MAX} messages waiting; the user deletes some in Acta`);
    }
    // Never used again: an agent may still hold the id of one that is gone.
    const id = Number(store.localValue(LAST) ?? 0) + 1;
    store.setLocalValue(LAST, String(id));
    put(store, owner, id, { ...kept, by, at: Date.now(), opened: null, edited: false });
    return id;
  });
}

const ids = (to: Message["to"]) => to.map((one) => one.to);
const wordsOf = ({ channel, to, subject, text }: Pick<Message, keyof MessageText>): MessageText => ({
  ...{ channel, to: ids(to), subject, text },
});

/** Written again by an agent. Refused over what the person changed and it has not read. */
export function rewriteMessage(
  store: Store,
  { id, ...patch }: Partial<MessageText> & { id: number },
  by: Author,
): void {
  store.write(() => {
    const now = message(store, id);
    const { owner } = now;
    if (now.edited)
      throw invalid(`the user changed ${messageId(id)}: read it with message(id="${messageId(id)}") first`);
    const before = wordsOf(now);
    const kept = checked(store, owner, { ...before, ...patch }, before.to);
    put(store, owner, id, { ...kept, by, at: Math.max(Date.now(), now.at + 1), opened: null, edited: false });
  });
}

/**
 * What the person changes as they read it: who wrote it stays. `at` says which
 * version they read. False once it is kept, as for a draft: the pages have
 * nothing to read again while someone types. True when it was written again
 * since: nothing is kept, and there is another text to read.
 */
export function editMessage(store: Store, { id, at, ...words }: MessageText & { id: number; at: number }): boolean {
  return store.write(() => {
    const now = message(store, id);
    if (now.at !== at) return true;
    const { owner, by, opened, edited } = now;
    const before = wordsOf(now);
    const next = checked(store, owner, words, before.to);
    const same = JSON.stringify(next) === JSON.stringify(before);
    put(store, owner, id, { ...next, by, at, opened, edited: edited || !same });
    return false;
  });
}

/** An agent has read it as it is now: it may write it again. */
export function markRead(store: Store, id: number): void {
  store.write(() => {
    const { owner, by, at, opened, edited, ...rest } = message(store, id);
    if (edited) put(store, owner, id, { ...wordsOf(rest), by, at, opened, edited: false });
  });
}

export function markOpened(store: Store, { id, through }: { id: number; through: Through }): void {
  store.write(() => {
    const { owner, to, id: _, ...rest } = message(store, id);
    put(store, owner, id, { ...rest, to: ids(to), opened: through });
  });
}

export const deleteMessage = (store: Store, { id }: { id: number }): void =>
  store.write(() => store.setLocalValue(key(message(store, id).owner, id), null));

/** The undo of a deletion, while its page is still there, be it in the trash. */
export function putMessageBack(store: Store, { id, owner, to, ...rest }: Message): void {
  store.write(() => {
    if (!store.value(`SELECT count(*) FROM ${tableOf(owner.level)} WHERE id = ?`, owner.id))
      throw notFound(ownerId(owner));
    // A contact deleted meanwhile is left out.
    const people = ids(to).filter((one) => typeof one === "string" || ifThere(() => contact(store, one)));
    // The page that deleted it may hold corrections that no agent has read.
    put(store, owner, id, { ...rest, to: people, edited: true });
  });
}
