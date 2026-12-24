# Accepted differences

Examples of the CommonMark 0.31.2 spec (`commonmark <n>`) and the GFM extension examples (`gfm <n>`) whose tree differs from the spec's HTML, each with its reason. Read by `tests/markdown-render.test.ts`, which compares what is drawn: blocks, list starts, task states, code with its language, table alignments and cells, and inline text with its marks, links and images. An example that stops to differ fails the suite too, so the list stays true.

## CommonMark 0.31.2

- commonmark 21: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 31: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 96: front matter is on (components-editor.md 5): a text opening with `---` starts YAML front matter
- commonmark 98: front matter is on (components-editor.md 5): a text opening with `---` starts YAML front matter
- commonmark 148: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 149: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 150: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 151: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 152: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 153: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 154: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 155: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 156: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 157: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 158: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 159: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 160: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 161: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 162: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 163: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 164: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 165: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 166: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 167: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 168: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 169: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 170: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 171: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 172: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 173: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 174: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 175: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 176: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 177: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 178: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 179: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 180: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 181: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 182: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 183: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 184: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 185: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 186: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 187: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 188: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 189: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 190: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 191: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 308: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 309: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 344: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 475: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 476: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 477: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 602: GFM extended autolinks are on (components-editor.md 5); this CommonMark-only example expects the address as plain text
- commonmark 603: the address is shown as the browser reads it, a backslash being a slash
- commonmark 606: GFM extended autolinks are on (components-editor.md 5); this CommonMark-only example expects the address as plain text
- commonmark 608: GFM extended autolinks are on (components-editor.md 5); this CommonMark-only example expects the address as plain text
- commonmark 611: GFM extended autolinks are on (components-editor.md 5); this CommonMark-only example expects the address as plain text
- commonmark 612: GFM extended autolinks are on (components-editor.md 5); this CommonMark-only example expects the address as plain text
- commonmark 613: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 614: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 615: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 616: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 623: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 630: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 631: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 642: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
- commonmark 643: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)

## GFM 0.29 extensions

- gfm 628: the parser follows GitHub today, which no longer links `ftp://` addresses; Acta would not open one anyway
- gfm 652: raw HTML is shown as the text it is, never rendered (components-editor.md 5, HTML)
