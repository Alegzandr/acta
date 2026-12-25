import { length } from "./text.ts";

const TITLE_MAX = 80;

/** The first line with something on it, without Markdown heading or list marks. */
export const firstLine = (text: string) =>
  (
    text
      .split("\n")
      .map((line) => line.trim())
      .find(Boolean) ?? ""
  ).replace(/^[#\-*> ]+/, "");

/** What a note is called once it is a topic or an epic: its first line, at most 80 characters. */
export function titleFromNote(text: string): string {
  const line = firstLine(text) || text.trim();
  return length(line) > TITLE_MAX ? `${[...line].slice(0, TITLE_MAX).join("")}…` : line;
}
