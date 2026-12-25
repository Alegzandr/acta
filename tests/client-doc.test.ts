// @vitest-environment jsdom
/** What goes to a client (ADR 0024): what may be offered, what is written, and that nothing else is. */
import { inflateRawSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { docSource, keepLeftOut } from "../src/core/store/client-doc.ts";
import { addNote } from "../src/core/store/notes.ts";
import * as people from "../src/core/store/people.ts";
import { purge } from "../src/core/store/purge.ts";
import { ask } from "../src/core/store/questions.ts";
import * as records from "../src/core/store/records.ts";
import type { Store } from "../src/core/store/store.ts";
import { log } from "../src/core/store/timeline.ts";
import { addTranscript } from "../src/core/store/transcripts.ts";
import { moveToTrash, restore } from "../src/core/store/trash.ts";
import { clientDocx } from "../src/main/client-doc/docx.ts";
import { Texts, textOf } from "../src/renderer/client-doc/blocks.ts";
import { leftOut, makeDoc, pickRows, preticked, type Span, toggled } from "../src/renderer/client-doc/model.ts";
import { cleanRuns } from "../src/renderer/client-doc/refs.ts";
import { type Block, type ClientDoc, isClientDoc } from "../src/shared/client-doc.ts";
import { docBody, docPage } from "../src/shared/client-doc-html.ts";
import { translator } from "../src/shared/i18n/index.ts";
import { openStore, refusal, trash } from "./helpers.ts";

const H = "human";
const TODAY = "2026-12-25" as never;
const t = translator("en");

/** Alexandre's mission: two epics, a loose topic no client should read, a draft. */
function mission() {
  const store = openStore();
  const projectId = records.createProject(store, { title: "Meridel" }, H);
  const at = (day: string) => vi.setSystemTime(new Date(`${day}T10:00:00`));
  records.setLinks(store, { projectId, links: [{ name: "Production", url: "https://prod.example.test/" }] }, H);
  const epicId = records.createEpic(store, { projectId, title: "Accounts" }, H);
  const topic = (title: string, status: "active" | "draft" | "planned", epic: number | null, description = "") =>
    records.createTopic(store, { projectId, epicId: epic, title, status, description }, H);
  const decide = (topicId: number, text: string) => log(store, { topicId, kind: "decision", text }, "claude").id;
  at("2026-12-01");
  const twins = topic("Remove duplicates", "active", epicId, "- [x] Rule\n- [ ] Clean the **214** left");
  const load = topic("Load contacts", "planned", epicId);
  const price = topic("My rate", "active", null);
  const draft = topic("Sell an audit", "draft", null);
  records.setDue(store, { record: { level: "topic", id: twins }, dueOn: "2027-01-08" }, H);
  records.setDue(store, { record: { level: "topic", id: load }, dueOn: "2027-01-02" }, H);
  const key = decide(twins, "The SIRET is the key. See the [rule](https://example.test/a?b=1).");
  at("2026-12-22");
  const floor = decide(price, "Not under 720 a day.");
  log(store, { topicId: twins, kind: "progress", text: "Password in the vault.", state: "Live in Dev." }, "claude");
  addNote(store, { projectId, text: "Karim is hard to work with." }, H);
  const meeting = { title: "Steering committee", participants: [], text: "Karim: we may stop in March." };
  addTranscript(store, { owner: { level: "project", id: projectId }, ...meeting }, H);
  const level = { projectId, epicId: null };
  const karim = people.createContact(store, { name: "Karim", level }, H);
  const who = ask(store, { owner: { level: "project", id: projectId }, text: "Who signs off?", askedTo: karim }, H);
  const budget = ask(store, { owner: { level: "topic", id: price }, text: "What budget is left?" }, H);
  return { store, projectId, epicId, karim, ...{ twins, load, price, draft, key, floor, who, budget } };
}

const read = (store: Store, id: number) => docSource(store, id, TODAY);
const made = (store: Store, id: number, { span = "all" as Span, flip = [] as string[] } = {}) => {
  const source = read(store, id);
  const texts = new Texts();
  let ticked = preticked(source);
  for (const one of flip) ticked = toggled(source, span, ticked, texts, one);
  const doc = makeDoc({ source, span, ticked, texts, t, language: "en" });
  const rows = pickRows(source, span, ticked, texts, t);
  return { source, ticked, doc, rows, html: doc ? docBody(doc) : "" };
};
const ticks = (rows: { id: string; checked: unknown }[]) =>
  Object.fromEntries(rows.map(({ id, checked }) => [id, checked]));

describe("what a client may read", () => {
  it("is topics, decisions and open questions; states and tasks wait for a tick", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { store, projectId, twins, draft } = mission();
    const { html, rows } = made(store, projectId);
    for (const said of [
      "Meridel",
      "Remove duplicates",
      "8 Jan 2027",
      "The SIRET is the key",
      "Who signs off?",
      "Karim",
    ])
      expect(html).toContain(said);
    for (const kept of [
      "Password",
      "hard to work",
      "Live in Dev",
      "214",
      "audit",
      "Steering",
      "March",
      "T-1",
      "Q-1",
      "prod.example",
    ])
      expect(html).not.toContain(kept);
    expect(ticks(rows)).toMatchObject({ [`T-${draft}`]: false, [`state-${twins}`]: false, "all-tasks": false });
    const more = made(store, projectId, { flip: ["all-states", "all-tasks"] }).html;
    expect(more).toContain("Live in Dev.");
    expect(more).toContain("Clean the <strong>214</strong> left");
    vi.useRealTimers();
  });

  it("loses all that speaks of a topic that is unticked, its count included", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { store, projectId, price, floor, budget } = mission();
    expect(made(store, projectId).html).toContain("3 topics: 2 active, 1 planned.");
    const { html, rows } = made(store, projectId, { flip: [`T-${price}`] });
    for (const gone of ["My rate", "720", "budget", "Other topics"]) expect(html).not.toContain(gone);
    expect(html).toContain("2 topics: 1 active, 1 planned.");
    expect(ticks(rows)).not.toHaveProperty([`TE-${floor}`]);
    expect(ticks(rows)).not.toHaveProperty([`Q-${budget}`]);
    vi.useRealTimers();
  });

  it("leaves out the next time what was left out, not a draft that was never ticked", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { store, projectId, price, draft, key } = mission();
    const { source, ticked } = made(store, projectId, { flip: [`T-${price}`, `TE-${key}`] });
    const left = leftOut(source, ticked);
    expect(left).toEqual([`T-${price}`, `TE-${key}`]);
    expect(keepLeftOut(store, { projectId, left })).toBe(false);
    records.updateTopic(store, draft, { status: "active" }, H);
    const again = made(store, projectId);
    expect(again.html).not.toContain("My rate");
    expect(again.html).toContain("Sell an audit");
    expect(leftOut(again.source, again.ticked)).toEqual(left);
    expect(refusal(() => keepLeftOut(store, { projectId, left: ["V-1"] }))).toMatch(/^invalid/);
    // The next project may have its number.
    moveToTrash(store, { kind: "project", id: projectId }, H);
    purge(store, [{ kind: "project", id: projectId }]);
    expect(store.localValue(`clientdoc.P-${projectId}`)).toBeNull();
    vi.useRealTimers();
  });

  it("still leaves out what was away the last time, until it is gone for good", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { store, projectId, price, who } = mission();
    const save = (flip: string[] = []) => {
      const { source, ticked } = made(store, projectId, { flip });
      keepLeftOut(store, { projectId, left: leftOut(source, ticked) });
    };
    save([`T-${price}`, `Q-${who}`, "todo"]);
    moveToTrash(store, { kind: "topic", id: price }, H);
    moveToTrash(store, { kind: "question", id: who }, H);
    save();
    restore(store, { kind: "topic", id: price }, H);
    restore(store, { kind: "question", id: who }, H);
    const { html, source } = made(store, projectId);
    for (const kept of ["My rate", "Who signs off", "What is left to do"]) expect(html).not.toContain(kept);
    expect(source.left).toHaveLength(3);
    moveToTrash(store, { kind: "topic", id: price }, H);
    moveToTrash(store, { kind: "question", id: who }, H);
    purge(store, [
      { kind: "topic", id: price },
      { kind: "question", id: who },
    ]);
    expect(read(store, projectId).left).toEqual(["todo"]);
    vi.useRealTimers();
  });

  it("starts a week at midnight here", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { store, projectId, twins } = mission();
    vi.setSystemTime(new Date("2026-12-18T23:59:59"));
    log(store, { topicId: twins, kind: "decision", text: "The day before." }, "claude");
    vi.setSystemTime(new Date("2026-12-19T00:00:00"));
    log(store, { topicId: twins, kind: "decision", text: "The first day." }, "claude");
    const { html } = made(store, projectId, { span: "week" });
    expect(html).toContain("The first day.");
    expect(html).not.toContain("The day before.");
    vi.useRealTimers();
  });

  it("is, for a week, what was decided and finished in it, and what is under way", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { store, projectId, load } = mission();
    vi.setSystemTime(new Date("2026-12-10T10:00:00"));
    records.updateTopic(store, load, { status: "done" }, H);
    const { html } = made(store, projectId, { span: "week" });
    expect(html).toContain("Week of 19 Dec 2026 to 25 Dec 2026");
    expect(html).toContain("Not under 720");
    expect(html).not.toContain("SIRET");
    expect(html).not.toContain("Load contacts");
    vi.setSystemTime(new Date("2026-12-24T10:00:00"));
    records.updateTopic(store, load, { status: "active" }, H);
    records.updateTopic(store, load, { status: "done" }, H);
    expect(made(store, projectId, { span: "week" }).html).toContain("Load contacts");
    vi.useRealTimers();
  });

  it("tells what moved in a week before what is only open", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { store, projectId, price, twins } = mission();
    const titles = () => {
      const { doc } = made(store, projectId, { span: "week" });
      return (doc?.blocks ?? []).flatMap((block) => {
        if (block.kind === "heading" && block.level === 2) return [`# ${textOf(block.runs)}`];
        if (block.kind !== "table") return [];
        return block.rows.map(([cell]) => {
          const [first] = cell ?? [];
          return first?.kind === "text" ? textOf(first.runs) : "";
        });
      });
    };
    expect(titles().slice(0, 6)).toEqual([
      "# Topics this week",
      "My rate",
      "Remove duplicates",
      "# Other topics",
      "Load contacts",
      "# Decisions this week",
    ]);
    trash(store, "topics", price);
    trash(store, "topics", twins);
    expect(titles().slice(0, 2)).toEqual(["# Where the topics stand", "Load contacts"]);
    vi.useRealTimers();
  });

  it("names no record by its number", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { store, projectId, twins, load, price } = mission();
    const said = `**SIRET** kept (Alexandre, kickoff, R-1). Waits for T-${load} and T-${price}.`;
    log(store, { topicId: twins, kind: "decision", text: said }, "claude");
    ask(store, { owner: { level: "project", id: projectId }, text: `Is T-${load} for exercice N-1?` }, H);
    const { html, source } = made(store, projectId, { flip: [`T-${price}`] });
    expect([...source.known].sort()).toEqual(["N-1", "R-1", `T-${load}`, `T-${price}`].sort());
    expect(html).toContain("kept (Alexandre, kickoff). Waits for “Load contacts” and another topic.");
    expect(html).toContain("Is “Load contacts” for exercice N-1?");
    expect(html).not.toMatch(/\b[TR]-\d/);
    // Nor through the title of another.
    records.updateTopic(store, load, { title: `Follow-up of T-${price}` }, H);
    expect(made(store, projectId, { flip: [`T-${price}`] }).html).toContain("Waits for “Follow-up of another topic”");
    vi.useRealTimers();
  });

  it("has nothing of the trash, and is no document when nothing is ticked", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { store, projectId, epicId, twins, who, karim } = mission();
    expect(made(store, projectId).html).toContain("Karim");
    moveToTrash(store, { kind: "contact", id: karim }, H);
    expect(made(store, projectId).html).not.toContain("Karim");
    trash(store, "topics", twins);
    expect(made(store, projectId).html).not.toContain("duplicates");
    expect(made(store, projectId).html).not.toContain("SIRET");
    expect(made(store, projectId, { flip: ["all-topics", "all-topics", `Q-${who}`] }).doc).toBeNull();
    moveToTrash(store, { kind: "epic", id: epicId }, H);
    for (const gone of ["Accounts", "Load contacts"]) expect(made(store, projectId).html).not.toContain(gone);
    vi.useRealTimers();
  });
});

const blocks = (text: string) => new Texts().blocks(text);
const doc = (all: Block[]): ClientDoc => ({ title: "A & <B>", author: "Alexandre", language: "fr", blocks: all });

describe("a text in the document", () => {
  it("says where its links lead, and drops what is not said on screen", () => {
    const said = blocks(
      "[here](https://example.test/x) <!-- not this --> [mine](file:///c/secret) ![plan](A-3)\n\n<!-- nor this -->",
    );
    expect(said).toHaveLength(1);
    const [only] = said;
    expect(only?.kind === "text" && textOf(only.runs)).toBe("here (example.test/x) mine [plan]");
    expect(JSON.stringify(said)).not.toMatch(/not this|nor this|secret/);
    expect(blocks("<https://example.test>")[0]).toMatchObject({ runs: [{ text: "https://example.test" }] });
  });

  it("keeps what is beside a comment", () => {
    const said = (text: string) => blocks(text).map((block) => ("runs" in block ? textOf(block.runs) : block.kind));
    expect(said("<!-- slow payer --> The **key** is X.")).toEqual(["The key is X."]);
    expect(said("<!-- a --> keep this <!-- b -->")).toEqual(["keep this"]);
    expect(said("- <!-- s --> item").join("")).toBe("item");
    expect(said("<div><!-- z --></div>")).toEqual(["<div></div>"]);
    expect(said("<div>\n<!-- secret\n\nmore secret -->\n</div>").join()).not.toContain("secret");
    expect(said("<!-- c --> See [the site][s].\n\n[s]: https://example.test/x")).toEqual([
      "See the site (example.test/x).",
    ]);
    expect(said("<!-- a --> use `<!-- marker -->` here")).toEqual(["use <!-- marker --> here"]);
    expect(JSON.stringify(blocks("```\n<!-- shown -->\n```\n<!-- secret -->"))).toMatch(/shown(?!.*secret)/);
    expect(JSON.stringify(blocks(`<!-- secret -->\n${"*a* ".repeat(3000)}`))).not.toContain("secret");
    expect(said("<!-- never closed\n\nand on")).toEqual([]);
  });

  it("keeps lists, code, tables and quotes", () => {
    expect(blocks("3. a\n   - b\n4. c\n\n> q\n\n```\nx  y\n```\n\n| h |\n|---|\n| v |")).toMatchObject([
      { kind: "item", mark: "3.", list: 1 },
      { kind: "item", mark: "•", indent: 1 },
      { kind: "item", mark: "4.", list: 1 },
      { kind: "text", quote: true },
      { kind: "code", text: "x  y" },
      { kind: "table", rows: [[[{ runs: [{ text: "v" }] }]]] },
    ]);
  });

  it("is text in the page, whatever it holds", () => {
    const html = docPage(doc(blocks('Say `<script>` & <img src=x onerror="a()"> [x](https://e.test/"><b>)')), "");
    expect(html).not.toMatch(/<script|<img|<b>/);
    expect(html).toContain("<title>A &amp; &lt;B&gt;</title>");
  });
});

describe("the numbers of records", () => {
  const known = new Set(["T-3", "T-5", "T-6", "E-1", "Q-2", "R-1", "K-4", "A-4", "N-1", "V-2"]);
  const titleOf = (id: string) => (id === "T-3" ? "Load contacts" : undefined);
  const cleaned = (text: string, language: "en" | "fr" = "en") =>
    textOf(cleanRuns(new Texts().tasks(`- [ ] ${text}`)[0] ?? [], { known, titleOf, t: translator(language) }));

  it.each([
    ["Kept (Inès, kickoff, R-1).", "Kept (Inès, kickoff)."],
    ["Kept (R-1).", "Kept."],
    ["Kept (R-1, Inès) today", "Kept (Inès) today"],
    ["Kept [see T-3#1, T-5 and R-1] today", "Kept today"],
    ["Kept [[T-3]] today", "Kept today"],
    ["Kept (T-3: Load contacts) today", "Kept (Load contacts) today"],
    ["Waits for T-3, T-5.", "Waits for “Load contacts”, another topic."],
    ["Waits for T-3/T-5", "Waits for “Load contacts”/another topic"],
    ["Order: T-5, T-6, T-3", "Order: another topic, another topic, “Load contacts”"],
    ["After T-3, T-5 can start.", "After “Load contacts”, another topic can start."],
    ["At the meeting T-5 was dropped", "At the meeting another topic was dropped"],
    ["Files to send: contract, K-4.", "Files to send: contract, a document."],
    ["Our T-5 is late", "Another topic is late"],
    ["Which first? T-3.", "Which first? “Load contacts”."],
    ["The topics T-5 and T-6 are late", "The topics are late"],
    ["The T-5 is late", "Another topic is late"],
    ["R-1", "The meeting"],
    ["Load contacts T-3 is late", "Load contacts is late"],
    ["Kept (**R-1**) today", "Kept today"],
    ["Kept (T-5, R-1, Inès)", "Kept (Inès)"],
    ["R-1: the key is X", "the key is X"],
    ["The key is X. See R-1.", "The key is X."],
    ["The key is X, R-1", "The key is X"],
    ["Waits for T-3.", "Waits for “Load contacts”."],
    ["T-3 Load contacts is late", "Load contacts is late"],
    ["The topic T-5 is late", "The topic is late"],
    ["T-5 is late", "Another topic is late"],
    ["Decided in R-1, then K-4", "Decided in the meeting, then a document"],
  ])("leave: %s", (text, expected) => expect(cleaned(text)).toBe(expected));

  it("speak French", () => {
    expect(cleaned("Retenu (Inès Morel, réunion de lancement, R-1).", "fr")).toBe(
      "Retenu (Inès Morel, réunion de lancement).",
    );
    expect(cleaned("Attend T-3 et T-5", "fr")).toBe("Attend « Load contacts » et un autre sujet");
    expect(cleaned("Dépend de T-5", "fr")).toBe("Dépend d’un autre sujet");
    expect(cleaned("Dépend de T-5 et T-6", "fr")).toBe("Dépend d’un autre sujet et un autre sujet");
    expect(cleaned("Le T-5 suit celui du T-6", "fr")).toBe("Un autre sujet suit celui d’un autre sujet");
    expect(cleaned("Dépend de T-5 et T-3", "fr")).toBe("Dépend d’un autre sujet et « Load contacts »");
    expect(cleaned("La R-1 a tranché, à la R-1", "fr")).toBe("La réunion a tranché, à la réunion");
    expect(cleaned("Chosen (see topic T-3)", "en")).toBe("Chosen");
    expect(cleaned("Retenu (réunion R-1)", "fr")).toBe("Retenu");
    expect(cleaned("Issu de R-1, voir T-3", "fr")).toBe("Issu de la réunion, voir « Load contacts »");
  });

  it("take no time on long texts", () => {
    const start = performance.now();
    for (const text of [`T-3${" ".repeat(50_000)}x`, "T-5, ".repeat(10_000), "(".repeat(50_000), "T-5/".repeat(10_000)])
      cleanRuns([{ text: `T-3 ${text}` }], { known, titleOf, t });
    expect(performance.now() - start).toBeLessThan(1500);
  });

  it.each([
    "Freeze at T-3 days, gel à T-5 jours",
    "T-3: freeze, T-1: dry run, T0: go-live",
    "Requirement R-1, risque R-1",
    "Exercice N-1 (N-1), format A-4, V-2 of the API, C-19",
    "Vitamin K (K-2), visa (E-3), slip (T-4), fuel, E-85",
    "E-10: supply the fuel, c-19",
    "[ticket](https://example.test/?id=T-3) and x.test/?id=T-3",
    "T-99 and visa E-3, MT-3, T-3.5, T-3-x, x/T-3",
    "`T-3` and `(R-1)`",
    "[T-3](https://example.test/T-3) (year 2026)",
    "- (a, b)",
  ])("are not: %s", (text) => {
    const [runs = []] = new Texts().tasks(`- [ ] ${text}`);
    expect(cleaned(text)).toBe(textOf(runs));
  });
});

it("is checked where it arrives", () => {
  expect(isClientDoc(doc(blocks("# a\n\n- [x] b\n\n| c |\n|---|\n| d |")))).toBe(true);
  const refused = [
    null,
    { ...doc([]), language: "de" },
    doc([{ kind: "text", runs: [{ text: "a", href: "javascript:alert(1)" }] }]),
    doc([{ kind: "text", runs: [], indent: 1.5 }]),
    doc([{ kind: "table", head: [[], []], widths: [1, 1], rows: [[[]]] }]),
    doc([{ kind: "video" } as never]),
  ];
  for (const one of refused) expect(isClientDoc(one)).toBe(false);
});

/** The files of an archive, by its own list. */
function unzip(archive: Buffer): Record<string, string> {
  const files: Record<string, string> = {};
  const end = archive.length - 22;
  let at = archive.readUInt32LE(end + 16);
  for (let n = archive.readUInt16LE(end + 10); n > 0; n--) {
    const [size, name, local] = [
      archive.readUInt32LE(at + 20),
      archive.readUInt16LE(at + 28),
      archive.readUInt32LE(at + 42),
    ];
    const from = local + 30 + archive.readUInt16LE(local + 26);
    files[archive.toString("utf8", at + 46, at + 46 + name)] = inflateRawSync(
      archive.subarray(from, from + size),
    ).toString();
    at += 46 + name;
  }
  return files;
}

describe("a Word file", () => {
  it("is well formed whatever the texts hold, each list counting for itself", () => {
    const odd = blocks("a\u0001 \ud800 & <c>\n\n1. x\n\n---\n\n5. y\n\n[l](https://e.test/?a=1&b=2)");
    const files = unzip(clientDocx(doc([...odd, { kind: "table", head: [[]], widths: [1], rows: [[[]]] }])));
    for (const [name, xml] of Object.entries(files)) {
      const parsed = new DOMParser().parseFromString(xml, "application/xml");
      expect(parsed.querySelector("parsererror"), name).toBeNull();
    }
    expect(files["word/numbering.xml"]).toMatch(/startOverride w:val="1".*startOverride w:val="5"/);
    expect(files["word/_rels/document.xml.rels"]).toContain(
      'Target="https://e.test/?a=1&amp;b=2" TargetMode="External"',
    );
    expect(files["docProps/core.xml"]).toContain("<dc:creator>Alexandre</dc:creator>");
    // The same text twice, and a box among the numbers: Word must count as the sheet does.
    const counted = blocks("1. a\n2. [ ] b\n3. c");
    const numbers = unzip(clientDocx(doc([...counted, ...counted])))["word/numbering.xml"];
    expect([...(numbers ?? "").matchAll(/startOverride w:val="(\d+)"/g)].map(([, n]) => n)).toEqual([
      "1",
      "3",
      "1",
      "3",
    ]);
    // A cell without a paragraph is a file that Word refuses.
    expect(files["word/document.xml"]).toContain("<w:p/></w:tc>");
  });
});
