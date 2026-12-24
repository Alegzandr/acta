/** What a paste of text does (components-editor.md 5, Paste); files are the page's to take first. */
import { type Change, completeAddress, type Draft, setLink } from "./commands.ts";
import { htmlToMarkdown } from "./html.ts";

export interface Pasted {
  change: Change;
  /** Images of the page it was copied from were left out: said once. */
  imagesDropped: boolean;
}

export function paste(draft: Draft, plain: string, html: string, plainOnly = false): Pasted {
  const { outline, selection } = draft;
  const from = Math.min(selection.anchor, selection.head);
  const to = Math.max(selection.anchor, selection.head);
  const insert = (text: string, imagesDropped = false): Pasted => {
    const lines = text.replace(/\r\n?/g, "\n");
    const caret = from + lines.length;
    if (!lines) return { change: null, imagesDropped };
    return {
      change: { edits: [{ from, to, insert: lines }], selection: { anchor: caret, head: caret } },
      imagesDropped,
    };
  };

  if (outline.at(from, "table")) {
    // A line ending would end the row.
    return insert(
      plain
        .split(/[\r\n]+/)
        .filter(Boolean)
        .join(" "),
    );
  }
  const code = outline.at(from, "inlineCode");
  const inCode = outline.at(from, "code", "math", "yaml", "toml") || (code && code.from < from && from < code.to);
  if (plainOnly || inCode) return insert(plain);

  const address = /^\s*(?:https?:\/\/|mailto:)\S+\s*$/i.test(plain) && from !== to ? completeAddress(plain) : null;
  const link = address && setLink(draft, address);
  if (link) return { change: link, imagesDropped: false };

  const converted = html ? htmlToMarkdown(html) : null;
  if (converted?.kind === "markdown") return insert(converted.text, converted.imagesDropped);
  return insert(plain, !plain && /<img\b/i.test(html));
}
