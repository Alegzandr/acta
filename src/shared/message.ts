/**
 * A message to someone, written by an agent and read by the person, then
 * opened as a draft in Outlook or Teams (ADR 0025). It leaves Acta as an
 * address: nothing is signed in to, nothing is sent, no file is written.
 */
import { visible } from "./project-links.ts";

export const CHANNELS = ["mail", "teams"] as const;
export type Channel = (typeof CHANNELS)[number];
/** Where a message opens. `mail`: the computer's own mail app, whichever it is. */
export type Through = "mail" | "outlook_web" | "teams";

export const SUBJECT_MAX = 200;
export const TEXT_MAX = 8_000;
export const RECIPIENTS_MAX = 20;
/** Of an e-mail address (RFC 5321). */
export const EMAIL_MAX = 254;

/**
 * The longest address that opens everywhere: Teams takes 2,048 characters on
 * Windows, Electron 2,081. An accent takes six of them.
 */
export const LINK_MAX = 2_048;

export const isEmail = (text: string): boolean =>
  text.length <= EMAIL_MAX && /^[^\s@,;:<>"()[\]\\\p{C}]+@[^\s@,;:<>"()[\]\\\p{C}]+$/u.test(text);

/** With nothing hidden in it: what is read in Acta is what leaves. */
export const cleanText = (text: string): string =>
  visible(text.replace(/\r\n?/g, "\n"))
    .replace(/[^\P{Cc}\n\t]/gu, "")
    .trim();
export const cleanSubject = (text: string): string => cleanText(text).replace(/\s+/g, " ");

export interface Outgoing {
  /** Addresses. */
  to: readonly string[];
  /** Teams has none. */
  subject: string;
  text: string;
}

/** `%20` for a space and `%0D%0A` for a new line, as RFC 6068 wants them: a `+` would be read as one. */
const encoded = (text: string) => encodeURIComponent(text.replace(/\n/g, "\r\n"));
const addresses = (to: readonly string[]) => to.map((one) => encoded(one).replaceAll("%40", "@")).join(",");

function address(through: Through, { to, subject, text }: Outgoing): string {
  const people = addresses(to);
  const query = (parts: [string, string][]) =>
    parts
      .filter(([, value]) => value)
      .map(([name, value]) => `${name}=${value}`)
      .join("&");
  const words: [string, string][] = [
    ["subject", encoded(subject)],
    ["body", encoded(text)],
  ];
  switch (through) {
    case "mail":
      return `mailto:${people}?${query(words)}`;
    case "outlook_web":
      return `https://outlook.office.com/mail/deeplink/compose?${query([["to", people], ...words])}`;
    case "teams":
      return `https://teams.microsoft.com/l/chat/0/0?${query([
        ["users", people],
        ["message", encoded(text)],
      ])}`;
  }
}

/**
 * What opens the message, and whether its text is in it: one that is too long
 * is pasted by the person. Null when its people and subject alone do not fit.
 */
export function messageLink(through: Through, message: Outgoing): { url: string | null; whole: boolean } {
  const words = { to: message.to, subject: cleanSubject(message.subject), text: cleanText(message.text) };
  const url = address(through, words);
  if (url.length <= LINK_MAX) return { url, whole: true };
  const short = address(through, { ...words, text: "" });
  return { url: short.length <= LINK_MAX ? short : null, whole: false };
}
