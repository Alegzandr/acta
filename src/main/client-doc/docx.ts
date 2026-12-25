/**
 * The client's document as a Word file: real headings, lists and tables, that
 * one can go on writing in. The order of the elements inside `pPr`, `rPr`,
 * `tblPr` and `tcPr` is the format's: Word refuses a file that has another.
 */
import type { Block, ClientDoc, Run } from "../../shared/client-doc.ts";
import { PAGE_MARGIN_MM } from "../../shared/client-doc-html.ts";
import { zip } from "./zip.ts";

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const RELATIONS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** In twentieths of a point. */
const mm = (n: number) => Math.round((n * 1440) / 25.4);
const PAGE = { width: mm(210), height: mm(297), margin: mm(PAGE_MARGIN_MM) };
const STEP = 360;
/** Word has nine levels of a list. */
const LEVELS = 9;
/** At the right of each cell. */
const GAP = 160;
const INK = "14161A";
const QUIET = "5E6470";
const LINE = "E6E8EC";
const LINE_STRONG = "D3D7DE";
const MUTED = "F3F4F6";
const BULLETS = 1;

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
/** Without what XML cannot hold: a control character pasted in a text would make the whole file unreadable. */
const escaped = (text: string) =>
  text
    .toWellFormed()
    .replace(/[^\P{Cc}\t\n]|[\ufffe\uffff]/gu, "")
    .replace(/[&<>"]/g, (char) => ESCAPES[char] as string);

/** As an address is written: Word calls a file damaged for one that is not. */
const address = (url: string) => encodeURI(url.toWellFormed()).replace(/%25(?=[\da-f]{2})/gi, "%");

const line = (side: string, color: string, size = 4) =>
  `<w:${side} w:val="single" w:sz="${size}" w:space="0" w:color="${color}"/>`;

class Writer {
  readonly links: string[] = [];
  /** Where each numbered list starts, by its number in Word. */
  readonly lists: { level: number; start: number }[] = [];
  /** For each list of the document: its number in Word, and what Word will count next. */
  readonly #numbers = new Map<number, { number: number; next: number }>();

  blocks(blocks: readonly Block[], width: number): string {
    let xml = "";
    let before: Block["kind"] | null = null;
    for (const block of blocks) {
      // Two tables that touch are one.
      if (block.kind === "table" && before === "table") xml += "<w:p/>";
      xml += this.#block(block, width);
      before = block.kind;
    }
    return xml;
  }

  #block(block: Block, width: number): string {
    switch (block.kind) {
      case "heading": {
        const style = { 1: "Title", 2: "Heading1", 3: "Heading2" }[block.level];
        return `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr>${this.#runs(block.runs)}</w:p>`;
      }
      case "rule":
        return `<w:p><w:pPr><w:pBdr>${line("bottom", LINE)}</w:pBdr></w:pPr></w:p>`;
      case "table":
        return this.#table(block, width);
      case "code": {
        const lines = block.text.split("\n").map((text) => ({ text, code: true }));
        const runs = lines.flatMap((run, i): Run[] => (i === 0 ? [run] : [{ text: "\n" }, run]));
        return this.#paragraph({ style: "Code", indent: (block.indent ?? 0) * STEP }, this.#runs(runs));
      }
      case "text":
        return this.#paragraph(
          { style: block.quote ? "Quote" : block.quiet ? "Subtitle" : null, indent: (block.indent ?? 0) * STEP },
          this.#runs(block.runs),
        );
      case "item": {
        const level = Math.min(block.indent ?? 0, LEVELS - 1);
        const style = block.quote ? "Quote" : null;
        const runs = this.#runs(block.runs);
        const box = block.mark === "☐" || block.mark === "☑";
        if (!box) return this.#paragraph({ style, list: { level, number: this.#number(block, level) } }, runs);
        const mark = `<w:r><w:rPr><w:rFonts w:ascii="Segoe UI Symbol" w:hAnsi="Segoe UI Symbol" w:eastAsia="Segoe UI Symbol" w:cs="Segoe UI Symbol"/></w:rPr><w:t>${block.mark}</w:t></w:r><w:r><w:tab/></w:r>`;
        return this.#paragraph({ style, indent: (level + 1) * STEP, hanging: true }, mark + runs);
      }
    }
  }

  /** Of the bullets, or of a numbered list. One that does not go on as Word would count starts another. */
  #number({ list, mark }: Block & { kind: "item" }, level: number): number {
    if (list === undefined) return BULLETS;
    const said = Math.min(Number.parseInt(mark, 10) || 0, 2 ** 31 - 2);
    let known = this.#numbers.get(list);
    if (known?.next !== said) {
      this.lists.push({ level, start: said });
      known = { number: BULLETS + this.lists.length, next: said };
      this.#numbers.set(list, known);
    }
    known.next++;
    return known.number;
  }

  #paragraph(
    {
      style,
      indent = 0,
      hanging,
      list,
    }: { style: string | null; indent?: number; hanging?: boolean; list?: { level: number; number: number } },
    runs: string,
  ): string {
    const said = [
      style ? `<w:pStyle w:val="${style}"/>` : "",
      list ? `<w:numPr><w:ilvl w:val="${list.level}"/><w:numId w:val="${list.number}"/></w:numPr>` : "",
      hanging ? `<w:tabs><w:tab w:val="left" w:pos="${indent}"/></w:tabs>` : "",
      indent > 0 ? `<w:ind w:left="${indent}"${hanging ? ` w:hanging="${STEP}"` : ""}/>` : "",
    ].join("");
    return `<w:p>${said && `<w:pPr>${said}</w:pPr>`}${runs}</w:p>`;
  }

  #table({ head, widths, rows }: Block & { kind: "table" }, width: number): string {
    const total = widths.reduce((sum, share) => sum + share, 0);
    const columns = widths.map((share) => Math.floor((width * share) / total));
    const cell = (i: number, content: string) =>
      `<w:tc><w:tcPr><w:tcW w:w="${columns[i]}" w:type="dxa"/></w:tcPr>${content}</w:tc>`;
    const heads = head.map((runs, i) =>
      cell(i, `<w:p><w:pPr><w:pStyle w:val="Head"/></w:pPr>${this.#runs(runs)}</w:p>`),
    );
    const body = rows.map((row) => {
      const cells = row.map((blocks, i) => {
        const content = this.blocks(blocks, Math.max(STEP, (columns[i] ?? 0) - GAP));
        // A cell ends with a paragraph.
        return cell(i, blocks.length === 0 || blocks.at(-1)?.kind === "table" ? `${content}<w:p/>` : content);
      });
      return `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cells.join("")}</w:tr>`;
    });
    const sum = columns.reduce((all, one) => all + one, 0);
    return `<w:tbl><w:tblPr><w:tblW w:w="${sum}" w:type="dxa"/><w:tblBorders>${line("bottom", LINE)}${line("insideH", LINE)}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="80" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:right w:w="${GAP}" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${columns.map((one) => `<w:gridCol w:w="${one}"/>`).join("")}</w:tblGrid><w:tr><w:trPr><w:tblHeader/></w:trPr>${heads.join("")}</w:tr>${body.join("")}</w:tbl>`;
  }

  #runs(runs: readonly Run[]): string {
    return runs
      .map((run) => {
        const drawn = this.#run(run);
        if (!run.href) return drawn;
        this.links.push(address(run.href));
        return `<w:hyperlink r:id="link${this.links.length}">${drawn}</w:hyperlink>`;
      })
      .join("");
  }

  #run({ text, bold, italic, strike, code, href }: Run): string {
    const look = [
      code ? '<w:rStyle w:val="CodeText"/>' : "",
      bold ? "<w:b/>" : "",
      italic ? "<w:i/>" : "",
      strike ? "<w:strike/>" : "",
      href ? '<w:u w:val="single"/>' : "",
    ].join("");
    const parts = escaped(text)
      .split(/([\n\t])/)
      .map((part) => {
        if (part === "\n") return "<w:br/>";
        if (part === "\t") return "<w:tab/>";
        return part && `<w:t xml:space="preserve">${part}</w:t>`;
      });
    return `<w:r>${look && `<w:rPr>${look}</w:rPr>`}${parts.join("")}</w:r>`;
  }
}

const font = (name: string) => `<w:rFonts w:ascii="${name}" w:hAnsi="${name}" w:eastAsia="${name}" w:cs="${name}"/>`;
const size = (points: number) => `<w:sz w:val="${points * 2}"/><w:szCs w:val="${points * 2}"/>`;

function style(id: string, name: string, paragraph: string, run: string): string {
  return `<w:style w:type="paragraph" w:styleId="${id}"${id === "Code" || id === "Head" ? ' w:customStyle="1"' : ""}><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr>${paragraph}</w:pPr><w:rPr>${run}</w:rPr></w:style>`;
}

const styles = (language: string) =>
  `${XML}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr>${font("Calibri")}<w:color w:val="${INK}"/>${size(11)}<w:lang w:val="${language}" w:eastAsia="${language}" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>${[
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>',
    '<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/></w:style>',
    style("Title", "Title", '<w:keepNext/><w:spacing w:after="40"/>', `<w:b/>${size(22)}`),
    style("Subtitle", "Subtitle", '<w:spacing w:after="200"/><w:contextualSpacing/>', `<w:color w:val="${QUIET}"/>`),
    style(
      "Heading1",
      "heading 1",
      '<w:keepNext/><w:keepLines/><w:spacing w:before="440" w:after="120"/><w:outlineLvl w:val="0"/>',
      `<w:b/>${size(15)}`,
    ),
    style(
      "Heading2",
      "heading 2",
      '<w:keepNext/><w:keepLines/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/>',
      `<w:b/>${size(12)}`,
    ),
    style("Head", "Table Head", '<w:keepNext/><w:spacing w:after="0"/>', `<w:color w:val="${QUIET}"/>${size(9)}`),
    style(
      "Quote",
      "Quote",
      `<w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="${LINE_STRONG}"/></w:pBdr><w:ind w:left="200"/>`,
      `<w:color w:val="${QUIET}"/>`,
    ),
    style("Code", "Code", `<w:shd w:val="clear" w:color="auto" w:fill="${MUTED}"/>`, `${font("Consolas")}${size(9.5)}`),
    `<w:style w:type="character" w:customStyle="1" w:styleId="CodeText"><w:name w:val="Code Text"/><w:rPr>${font("Consolas")}${size(9.5)}</w:rPr></w:style>`,
  ].join("")}</w:styles>`;

function numbering(lists: Writer["lists"]): string {
  const levels = (format: string, text: (level: number) => string) =>
    Array.from(
      { length: LEVELS },
      (_, i) =>
        `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text(i)}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${(i + 1) * STEP}" w:hanging="${STEP}"/></w:pPr></w:lvl>`,
    ).join("");
  const kinds = [levels("bullet", () => "•"), levels("decimal", (level) => `%${level + 1}.`)];
  const nums = lists.map(
    ({ level, start }, i) =>
      `<w:num w:numId="${BULLETS + 1 + i}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="${start}"/></w:lvlOverride></w:num>`,
  );
  return `${XML}<w:numbering ${NS}>${kinds
    .map(
      (kind, i) =>
        `<w:abstractNum w:abstractNumId="${i}"><w:multiLevelType w:val="hybridMultilevel"/>${kind}</w:abstractNum>`,
    )
    .join("")}<w:num w:numId="${BULLETS}"><w:abstractNumId w:val="0"/></w:num>${nums.join("")}</w:numbering>`;
}

const PARTS = ["styles", "numbering", "settings", "footer"] as const;

export function clientDocx(doc: ClientDoc, now = new Date()): Buffer {
  const writer = new Writer();
  const body = writer.blocks(doc.blocks, PAGE.width - 2 * PAGE.margin);
  const language = { en: "en-GB", fr: "fr-FR" }[doc.language];
  const word = "application/vnd.openxmlformats-officedocument.wordprocessingml";
  const properties = "application/vnd.openxmlformats-package.core-properties+xml";
  const relation = (id: string, kind: string, target: string, outside = false) =>
    `<Relationship Id="${id}" Type="${RELATIONS}/${kind}" Target="${escaped(target)}"${outside ? ' TargetMode="External"' : ""}/>`;
  const relations = (all: string[]) =>
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${all.join("")}</Relationships>`;
  const when = `${now.toISOString().slice(0, 19)}Z`;
  const { width, height, margin } = PAGE;
  return zip([
    [
      "[Content_Types].xml",
      `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${word}.document.main+xml"/>${PARTS.map((part) => `<Override PartName="/word/${part}.xml" ContentType="${word}.${part}+xml"/>`).join("")}<Override PartName="/docProps/core.xml" ContentType="${properties}"/></Types>`,
    ],
    [
      "_rels/.rels",
      relations([
        relation("document", "officeDocument", "word/document.xml"),
        '<Relationship Id="properties" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>',
      ]),
    ],
    [
      "docProps/core.xml",
      `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escaped(doc.title)}</dc:title>${doc.author ? `<dc:creator>${escaped(doc.author)}</dc:creator>` : ""}<dcterms:created xsi:type="dcterms:W3CDTF">${when}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${when}</dcterms:modified></cp:coreProperties>`,
    ],
    [
      "word/document.xml",
      `${XML}<w:document ${NS} xmlns:r="${RELATIONS}"><w:body>${body}<w:sectPr><w:footerReference w:type="default" r:id="footer"/><w:pgSz w:w="${width}" w:h="${height}"/><w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    ],
    [
      "word/_rels/document.xml.rels",
      relations([
        ...PARTS.map((part) => relation(part, part, `${part}.xml`)),
        ...writer.links.map((url, i) => relation(`link${i + 1}`, "hyperlink", url, true)),
      ]),
    ],
    ["word/styles.xml", styles(language)],
    ["word/numbering.xml", numbering(writer.lists)],
    [
      "word/settings.xml",
      `${XML}<w:settings ${NS}><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`,
    ],
    [
      "word/footer.xml",
      `${XML}<w:ftr ${NS}><w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:color w:val="${QUIET}"/>${size(9)}</w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr><w:color w:val="${QUIET}"/>${size(9)}</w:rPr><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:rPr><w:color w:val="${QUIET}"/>${size(9)}</w:rPr><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>`,
    ],
  ]);
}
