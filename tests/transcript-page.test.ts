import { describe, expect, it } from "vitest";
import { commands, queries } from "../src/core/api.ts";
import { type IsoDate, parseIsoDate } from "../src/core/date.ts";
import type { ActaError } from "../src/core/error.ts";
import type { ContactSummary, Transcript } from "../src/core/model.ts";
import { contact, createContact } from "../src/core/store/people.ts";
import { ask } from "../src/core/store/questions.ts";
import { log } from "../src/core/store/timeline.ts";
import { transcriptOutputs } from "../src/core/store/transcript-outputs.ts";
import { addTranscript, importTranscript, markProcessed, transcript } from "../src/core/store/transcripts.ts";
import { moveToTrash } from "../src/core/store/trash.ts";
import { parseTranscriptFile } from "../src/core/transcript.ts";
import { applyStep } from "../src/core/undo.ts";
import { processedCleared, transcriptAdded, transcriptChange } from "../src/renderer/steps.ts";
import { type AddDraft, draftText, readDraft } from "../src/renderer/transcripts/draft.ts";
import {
  defaultTitle,
  excerpt,
  findLines,
  linesOf,
  matchSpeakers,
  readable,
  refusalText,
  sectionRows,
  shortTime,
  withPerson,
} from "../src/renderer/transcripts/model.ts";
import { translator } from "../src/shared/i18n/index.ts";
import { levels, openStore } from "./helpers.ts";

const [en, fr] = [translator("en"), translator("fr")];
const H = "human";
const DAY = parseIsoDate("2026-12-01") as IsoDate;

describe("the dialog", () => {
  it("proposes the file's name or the meeting's day as the title", () => {
    const title = (file: string | null) => defaultTitle(en, "en", file, DAY);
    expect(title("Weekly sync.vtt")).toBe("Weekly sync");
    expect(title("notes.2026.md")).toBe("notes.2026");
    expect(title(".vtt")).toBe(".vtt");
    expect(title("README")).toBe("README");
    expect(title(null)).toBe("Meeting 1 Dec 2026");
    expect(defaultTitle(fr, "fr", null, DAY)).toMatch(/^Réunion du/);
    expect(title(`${"a".repeat(300)}.txt`)).toHaveLength(120);
  });

  it("has a line for each refusal", () => {
    const line = (data: object, size = 0) => refusalText(en, "en", { data: data as ActaError["data"] }, size);
    expect(line({ problem: "unsupported" })).toMatch(/^This kind of file can’t be read/);
    const large = { problem: "tooLarge", limit: 10 * 1024 * 1024 };
    expect(line(large, 12 * 1024 * 1024)).toBe("This file is too large: 12 MB. The limit is 10 MB.");
    expect(line({ problem: "tooManyLines", limit: 20_000 })).toBe("This transcript is over the limit of 20,000 lines.");
    expect(line({ problem: "tooLong", limit: 1 })).toMatch(/Split it in two/);
    expect(line({ problem: "tooLargeUnpacked", limit: 5 * 1024 * 1024 })).toMatch(/unpacked. The limit is 5(\.0)? MB/);
    expect(line({ problem: "empty" })).toBe("There is no text in it.");
    expect(line({ problem: "notWord" })).toMatch(/^This Word document/);
    expect(line({})).toMatch(/^This file can’t be read. Check/);
    expect([readable("Weekly sync.VTT"), readable("Weekly sync.mp4"), readable("vtt")]).toEqual([true, false, false]);
  });

  it("gets the limits from the parser", () => {
    try {
      parseTranscriptFile("a.txt", Buffer.from("Alexandre: hello\nMarie: hi\n".repeat(10_001)));
      expect.unreachable();
    } catch (error) {
      expect((error as ActaError).data).toEqual({ problem: "tooManyLines", limit: 20_000 });
    }
  });

  it("matches speakers to live contacts by their whole name", () => {
    const one = (id: number, name: string, deletedAt: number | null = null) =>
      ({ contact: { id, name, deletedAt } }) as ContactSummary;
    const visible = [
      one(1, "Alexandre Martin"),
      one(2, "alexandre  martin"),
      one(3, "Marie Dubois", 1),
      one(4, "Hélène Lefèvre"),
    ];
    const found = matchSpeakers(["Alexandre Martin", "Marie Dubois", "Alexandre", "helene lefevre"], visible);
    expect(found.map(({ contact }) => contact?.id ?? null)).toEqual([1, null, null, 4]);
  });

  it("names a person once, and thirty at most", () => {
    const people = withPerson([{ id: null, name: "Léa" }], { id: null, name: "lea" });
    expect(people).toHaveLength(1);
    expect(withPerson(people, { id: 3, name: "Léa" })).toHaveLength(2);
    const many = Array.from({ length: 30 }, (_, id) => ({ id, name: `P${id}` }));
    expect(withPerson(many, { id: 99, name: "x" })).toHaveLength(30);
  });
});

describe("the dialog's draft", () => {
  const one = (id: number, uuid: string, name: string, deletedAt: number | null = null) =>
    ({ contact: { id, uuid, name, deletedAt } }) as ContactSummary;
  const visible = [one(1, "u1", "Alexandre Martin"), one(2, "u2", "Marie Dubois")];
  const nothing: AddDraft = { title: null, day: null, people: [] };

  it("keeps what was typed and chosen, and nothing of an untouched dialog", () => {
    expect(draftText(nothing, visible)).toBe("");
    expect(draftText({ ...nothing, title: "  " }, visible)).toBe("");
    const people = [
      { id: 1, name: "Alexandre Martin" },
      { id: null, name: "Léa" },
    ];
    const draft = { title: "Weekly sync", day: DAY, people };
    expect(readDraft(draftText(draft, visible), visible)).toEqual(draft);
    expect(readDraft(draftText({ ...nothing, day: DAY }, visible), visible)).toEqual({ ...nothing, day: DAY });
  });

  it("never names another contact, nor makes one again", () => {
    const people = [
      { id: 1, name: "Alexandre Martin" },
      { id: 2, name: "Marie Dubois" },
      { id: 9, name: "Not seen from here" },
    ];
    const text = draftText({ ...nothing, people }, visible);
    // The first was purged and its id used again, the second renamed.
    const later = [one(1, "u7", "Hugo"), one(2, "u2", "Marie Lefèvre")];
    expect(readDraft(text, later).people).toEqual([{ id: 2, name: "Marie Lefèvre" }]);
    expect(readDraft(text, [one(2, "u2", "Marie", 1)]).people).toEqual([]);
  });

  it.each(["", "{", "null", "[]", '{"title":3,"day":"tomorrow","people":[null,{}]}'])("reads %j as nothing", (text) =>
    expect(readDraft(text, visible)).toEqual(nothing),
  );
});

describe("the page", () => {
  const talk = linesOf(
    [
      "[00:00:01] Alexandre Martin: Hello, shall we start?",
      "[00:00:04] Alexandre Martin: The start of the plan.",
      "[00:00:09] Marie Dubois: Yes, Alexandre.",
      "[00:00:12] no speaker here",
    ].join("\n"),
  );

  it("finds in the words and in the names shown, in the order they are read", () => {
    const find = (query: string) => findLines(talk.lines, query).matches;
    expect(find("START")).toEqual([
      [0, 16, "words"],
      [1, 4, "words"],
    ]);
    expect(find("alexandre")).toEqual([
      [0, 0, "speaker"],
      [2, 5, "words"],
    ]);
    expect([find("0:04"), find("")]).toEqual([[], []]);
    const many = findLines(linesOf("aaaa\n".repeat(3_000)).lines, "a");
    expect([many.matches.length, many.capped]).toEqual([10_000, true]);
  });

  it("copies who said each line and when, and a part of one line alone", () => {
    const copy = (from: [number, number], to: [number, number]) =>
      excerpt(talk, { row: from[0], column: from[1] }, { row: to[0], column: to[1] });
    expect(copy([0, 7], [2, 3])).toBe(
      "0:01 Alexandre Martin: shall we start?\n0:04 Alexandre Martin: The start of the plan.\n0:09 Marie Dubois: Yes",
    );
    expect(copy([0, 0], [0, 5])).toBe("Hello");
    // Three clicks: the selection ends at the start of the next line.
    expect(copy([1, 0], [2, 0])).toBe("0:04 Alexandre Martin: The start of the plan.");
    expect(copy([1, 22], [2, 3])).toBe("Yes");
    expect(copy([3, 0], [4, 0])).toBe("0:12 no speaker here");
    expect(excerpt(linesOf("Hello.\nBye."), { row: 0, column: 0 }, { row: 1, column: 4 })).toBe("Hello.\nBye.");
  });

  it("shows the speaker only when it changes, and times in one form", () => {
    const { lines, timed } = linesOf(
      [
        "[00:00:01] Alexandre Martin: Hello.",
        "[00:00:04] Alexandre Martin: Shall we start?",
        "[00:00:09] Marie Dubois: Yes.",
        "[00:00:12] no speaker here",
        "[00:00:15] Marie Dubois: Next.",
        "[00:00:20] Alexandre Martin: Done.",
      ].join("\n"),
    );
    expect(timed).toBe(true);
    const [a, m] = ["Alexandre Martin", "Marie Dubois"];
    expect(lines.map(({ speaker }) => speaker)).toEqual([a, undefined, m, undefined, undefined, a]);
    expect(lines[1]?.text).toBe("Shall we start?");
    expect(lines[0]?.time).toBe("0:01");
    const plain = linesOf("Alexandre: One.\nTwo.");
    expect([plain.timed, plain.lines[1]?.time]).toEqual([false, undefined]);
  });

  it.each([
    [245, 599, "4:05"],
    [245, 600, "04:05"],
    [845, 3599, "14:05"],
    [245, 3600, "0:04:05"],
    [3845, 3845, "1:04:05"],
  ])("writes %i s of %i as the last time needs", (at, last, text) => expect(shortTime(at, last)).toBe(text));

  it("lists an epic's own first, then its topics'", () => {
    const one = (id: number, level: "epic" | "topic", owner: number) =>
      ({ id, owner: { level, id: owner } }) as Transcript;
    const all = [one(1, "topic", 7), one(2, "epic", 1), one(3, "topic", 8), one(4, "epic", 1)];
    expect(sectionRows({ level: "epic", id: 1 }, all).map(({ id }) => id)).toEqual([2, 4, 1, 3]);
  });

  it("lists what came out of it, with what was deleted since", () => {
    const store = openStore();
    const { onTopic, topic } = levels(store);
    const id = addTranscript(store, { owner: onTopic, title: "Sync", text: "Alexandre: hello" }, H);
    const entry = log(store, { topicId: topic, kind: "decision", text: "Ship it\non the 15th" }, H);
    const question = ask(store, { owner: onTopic, text: "Which shells?" }, H);
    const outputs = [
      { kind: "entry", id: entry.id },
      { kind: "question", id: question },
      { kind: "topic", id: topic },
    ] as const;
    markProcessed(store, { id, outputs }, "claude");
    const rows = () => transcriptOutputs(store, id);
    expect(rows()).toMatchObject([
      { ref: `T-${topic}#${entry.seq}`, found: { title: "Ship it", entryKind: "decision", on: onTopic } },
      { ref: `Q-${question}`, found: { title: "Which shells?", on: onTopic } },
      { ref: `T-${topic}`, found: { status: expect.any(String) } },
    ]);
    moveToTrash(store, { kind: "entry", id: entry.id }, H);
    expect(rows()[0]).toMatchObject({ ref: `T-${topic}#${entry.seq}`, found: null });
  });
});

describe("undo", () => {
  function setup() {
    const store = openStore();
    const at = levels(store);
    const alexandre = createContact(store, { name: "Alexandre", level: { projectId: at.project, epicId: null } }, H);
    const apply = (step: Parameters<typeof applyStep>[1]) => applyStep(store, step, queries, commands);
    const { id, made } = importTranscript(
      store,
      { owner: at.onTopic, title: "Sync", text: "Alexandre: hello", people: [alexandre, { name: "Marie Dubois" }] },
      H,
    );
    return { store, ...at, alexandre, id, made, apply };
  }

  it("takes back a transcript with the contacts made for it, and puts them back", () => {
    const { store, project, alexandre, id, made, apply } = setup();
    const { undo, redo } = transcriptAdded(project, id, made);
    expect(apply(undo)).toBe(true);
    expect(() => transcript(store, id)).toThrow();
    expect(() => contact(store, made[0] as number)).toThrow();
    expect(contact(store, alexandre).name).toBe("Alexandre");
    expect(apply(redo)).toBe(true);
    expect(transcript(store, id).participants.map(({ id, inTrash }) => [id, inTrash])).toEqual([
      [alexandre, false],
      [made[0], false],
    ]);
  });

  it("takes back a person added with a new contact, unless it changed since", () => {
    const { store, id, apply } = setup();
    const before = transcript(store, id);
    const added = commands["transcripts.addPerson"](store, { id, person: { name: "Léa" } });
    if (!added) return expect.unreachable();
    const ids = [...before.participants.map((one) => one.id), added.contactId];
    const { undo, redo } = transcriptChange(before, { participants: ids }, added.made);
    expect(commands["transcripts.addPerson"](store, { id, person: added.contactId })).toBe(false);
    expect(apply(undo)).toBe(true);
    expect(transcript(store, id).participants).toEqual(before.participants);
    expect(() => contact(store, added.contactId)).toThrow();
    expect(apply(redo)).toBe(true);
    commands["transcripts.edit"](store, { id, patch: { participants: [] } });
    expect(apply(undo)).toBe(false);
  });

  it("puts back the mark as it was", () => {
    const { store, topic, id, apply } = setup();
    markProcessed(store, { id, outputs: [{ kind: "topic", id: topic }] }, "claude");
    const before = transcript(store, id);
    commands["transcripts.clearProcessed"](store, { id });
    const mark = { ...before, processedAt: before.processedAt as number, processedBy: "claude" as const };
    const { undo, redo } = processedCleared(mark);
    expect(apply(undo)).toBe(true);
    expect(transcript(store, id)).toMatchObject({
      processedAt: before.processedAt,
      processedBy: "claude",
      outputs: before.outputs,
    });
    expect(apply(redo)).toBe(true);
    expect(transcript(store, id).processedAt).toBeNull();
  });
});
