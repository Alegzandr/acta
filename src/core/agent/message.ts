/**
 * `message` (ADR 0025): leaves a message to someone on a page, or reads and
 * rewrites one. The person reads it in Acta and opens it in Outlook or Teams:
 * nothing here sends. The address of a contact is never said to the agent.
 */
import { CHANNELS, type Channel, isEmail, SUBJECT_MAX } from "../../shared/message.ts";
import { invalid } from "../error.ts";
import { type Owner, ownerId, shortId } from "../model.ts";
import {
  addMessage,
  type Message,
  type MessageText,
  markRead,
  messageId,
  type Recipient,
  rewriteMessage,
  message as stored,
} from "../store/messages.ts";
import { placeOfOwner } from "../store/owners.ts";
import { type Agent, checkOwner, projectOf, scopeArg, word } from "./agent.ts";
import type { Args } from "./args.ts";
import { personArg } from "./people.ts";
import { BUDGET, checkLength, clip, clipLine, fenced, finish, LIMIT, plural } from "./render.ts";

export function message(agent: Agent, args: Args["message"]): string {
  projectOf(agent);
  const { store, session } = agent;
  const { subject, text } = args;
  if (subject !== undefined) checkLength("subject", subject, SUBJECT_MAX);
  if (text !== undefined) checkLength("text", text, LIMIT.message);
  if (args.id !== undefined) {
    if (args.on !== undefined) throw invalid("a message stays on its page: pass id or on, not both");
    const id = Number(/^M-([1-9]\d{0,14})$/i.exec(args.id.trim())?.[1] ?? Number.NaN);
    if (Number.isNaN(id)) throw invalid("id must be M-n");
    const found = stored(store, id);
    checkOwner(agent, found.owner);
    const patch: Partial<MessageText> = {
      ...(args.to !== undefined && { to: recipients(agent, args.to, found.owner) }),
      ...(subject !== undefined && { subject }),
      ...(text !== undefined && { text }),
      ...(args.by !== undefined && { channel: channelArg(args.by) }),
    };
    if (Object.keys(patch).length === 0) {
      markRead(store, id);
      return read(found);
    }
    rewriteMessage(store, { id, ...patch }, session.author);
    return ack("rewritten", stored(store, id));
  }
  if (!text?.trim()) throw invalid('pass text, or id="M-n" to read a message');
  const owner = scopeArg(agent, args.on);
  const channel = channelArg(args.by ?? "mail");
  const to = recipients(agent, args.to ?? "", owner);
  if (channel === "mail" && !subject?.trim()) throw invalid("an e-mail needs a subject");
  const id = addMessage(store, { owner, channel, to, subject: subject ?? "", text }, session.author);
  return ack("ready", stored(store, id));
}

function channelArg(text: string): Channel {
  const channel = CHANNELS.find((one) => one === word(text));
  if (!channel) throw invalid("by must be mail or teams");
  return channel;
}

/** Each a contact that exists, or an address; a name never creates one. */
function recipients(agent: Agent, text: string, owner: Owner): Recipient[] {
  const place = placeOfOwner(agent.store, owner);
  return text
    .split(/[,;\n]/)
    .map((one) => one.trim())
    .filter(Boolean)
    .flatMap((one): Recipient[] => {
      if (isEmail(one)) return [one];
      const contact = personArg(agent, one, place, ownerId(owner));
      return contact === null || contact === undefined ? [] : [contact];
    });
}

const idOfRecipient = ({ to }: Message["to"][number]) =>
  typeof to === "number" ? shortId("contact", to) : "an address";

function ack(done: "ready" | "rewritten", { id, owner, to }: Message): string {
  const missing = to.filter(({ email }) => email === null).map(idOfRecipient);
  const parts = [
    `ok ${messageId(id)} ${done} on ${ownerId(owner)}`,
    to.length === 0
      ? "to no one yet"
      : `to ${to.slice(0, 5).map(idOfRecipient).join(", ")}${to.length > 5 ? "..." : ""}`,
    ...(missing.length > 0
      ? [`${plural(missing.length, "address", "addresses")} missing: the user types it there`]
      : []),
    "not sent: the user reads it in Acta and opens it",
  ];
  return finish(parts.join(" · "), BUDGET.create);
}

function read({ id, owner, channel, to, subject, text, opened }: Message): string {
  const names = to.map((one) =>
    typeof one.to === "number" ? `${clipLine(one.name, 40)} (${idOfRecipient(one)})` : one.name,
  );
  const head = `${messageId(id)} on ${ownerId(owner)} · by ${channel}${opened ? " · opened by the user" : ""}`;
  const body = [
    clip(`To: ${names.join(", ") || "no one yet"}`, 400),
    ...(channel === "mail" ? [`Subject: ${subject}`] : []),
    "",
    text,
  ].join("\n");
  return fenced({ head, body }, BUDGET.kbRead);
}
