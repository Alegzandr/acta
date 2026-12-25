import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draft, draftedEntries, drafts, draftToNote, setDraft, settleDrafts } from "../src/core/store/drafts.ts";
import { addNote, dismissNotes, inbox } from "../src/core/store/notes.ts";
import * as people from "../src/core/store/people.ts";
import { purge } from "../src/core/store/purge.ts";
import { answer, ask, moveQuestion, putQuestion, question } from "../src/core/store/questions.ts";
import { log } from "../src/core/store/timeline.ts";
import { type Draft, DraftBook, draftValue } from "../src/renderer/draft-book.ts";
import { levels, openStore, refusal, trash } from "./helpers.ts";

/** A store in memory: what is kept by key, what became a note, how many writes. */
const over = (text: string, base = "") => ({ text, base });

function setup(kept: Record<string, string> = {}) {
  const saved = new Map(Object.entries(kept).map(([key, text]) => [key, over(text)] as [string, Draft]));
  let failing = false;
  const rescued: string[] = [];
  let writes = 0;
  const book = new DraftBook({
    read: async (key) => (failing ? undefined : (saved.get(key) ?? null)),
    write: async (key, draft) => {
      writes++;
      if (failing) return false;
      if (draft === null) saved.delete(key);
      else saved.set(key, draft);
      return true;
    },
    rescue: (_, text) => rescued.push(text),
  });
  const open = async () => {
    const editor = book.open("T-1.state");
    await editor.read();
    return { ...editor, type: (text: string | null) => editor.type(text === null ? null : over(text)) };
  };
  const fail = (on: boolean) => {
    failing = on;
  };
  return { book, open, fail, saved: () => saved.get("T-1.state")?.text ?? null, rescued, writes: () => writes };
}

describe("the drafts of open editors", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("are written shortly after typing, once, and go when saved", async () => {
    const { open, saved, writes } = setup();
    const editor = await open();
    for (const text of ["a", "ab", "abc"]) editor.type(text);
    expect(saved()).toBeNull();
    vi.advanceTimersByTime(1000);
    expect([saved(), writes()]).toEqual(["abc", 1]);
    editor.done();
    expect(saved()).toBeNull();
  });

  it("are written at once when the editor or the window closes", async () => {
    const { book, open, saved } = setup();
    const first = await open();
    first.type("closed page");
    first.close();
    expect(saved()).toBe("closed page");
    const again = await open();
    again.type("closed window");
    book.flush();
    expect(saved()).toBe("closed window");
  });

  it("go when a save ends after the editor did, but not what was typed since", async () => {
    const { open, saved, rescued } = setup();
    const first = await open();
    first.type("saved");
    first.close();
    expect(saved()).toBe("saved");
    first.done("saved");
    await vi.advanceTimersByTimeAsync(1000);
    expect(saved()).toBeNull();

    // Typed on after Save, then closed.
    const second = await open();
    second.type("saved, and more");
    second.close();
    second.done("saved");
    await vi.advanceTimersByTimeAsync(1000);
    expect(saved()).toBe("saved, and more");

    // The page opened again meanwhile, and more was typed there.
    const third = await open();
    third.type("newer");
    second.done();
    await vi.advanceTimersByTimeAsync(1000);
    third.close();
    expect([saved(), rescued]).toEqual(["newer", []]);
  });

  it("go when the text is back to what is stored", async () => {
    const { open, saved } = setup({ "T-1.state": "half" });
    (await open()).type(null);
    expect(saved()).toBeNull();
    expect(draftValue("same\n", "same")).toBeNull();
    expect(draftValue("other", "same")).toEqual(over("other", "same"));
  });

  it("of another tab are neither overwritten nor erased", async () => {
    const { open, saved, rescued } = setup();
    const [one, two] = [await open(), await open()];
    one.type("typed in one");
    two.type("typed in two");
    // Saving, giving up or emptying the second leaves the first's alone.
    two.type(null);
    two.done();
    vi.advanceTimersByTime(1000);
    expect(saved()).toBe("typed in one");
    two.type("typed in two again");
    two.close();
    expect(saved()).toBe("typed in one");
    expect(rescued).toEqual(["typed in two again"]);
  });

  it("take the place another tab left free", async () => {
    const { open, saved, rescued } = setup();
    const [one, two] = [await open(), await open()];
    one.type("one");
    two.type("two");
    one.done();
    two.close();
    expect(saved()).toBe("two");
    expect(rescued).toEqual([]);
  });

  it("typed before the stored one was read win over it", async () => {
    const { book, saved } = setup();
    const editor = book.open("T-1.state");
    const read = editor.read();
    editor.type(over("fast"));
    await read;
    editor.close();
    expect(saved()).toBe("fast");
  });

  it("of two editors are both kept when the window closes, once", async () => {
    const { book, open, saved, rescued } = setup();
    const [one, two] = [await open(), await open()];
    one.type("one");
    two.type("two");
    book.flush();
    book.flush();
    expect([saved(), rescued]).toEqual(["one", ["two"]]);
  });

  it("are written again when that failed, even once the editor is gone", async () => {
    const { open, fail, saved } = setup();
    const editor = await open();
    fail(true);
    editor.type("not lost");
    editor.close();
    await vi.advanceTimersByTimeAsync(3000);
    expect(saved()).toBeNull();
    fail(false);
    await vi.advanceTimersByTimeAsync(3000);
    expect(saved()).toBe("not lost");
  });

  it("that failed to be written are found by an editor opened again, and never written over it", async () => {
    const { open, fail, saved } = setup();
    const first = await open();
    fail(true);
    first.type("old");
    first.close();
    // While the write is under way.
    const again = await open();
    again.type("newer");
    fail(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(saved()).toBe("newer");
    fail(true);
    again.done();
    again.close();
    const third = await open();
    fail(false);
    third.type("typed after");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(saved()).toBe("typed after");
  });

  it("that could not be read are not written over", async () => {
    const { open, fail, saved, rescued } = setup({ "T-1.state": "there" });
    fail(true);
    const editor = await open();
    fail(false);
    editor.type("new");
    editor.close();
    expect([saved(), rescued]).toEqual(["there", ["new"]]);
  });
});

describe("the stored drafts", () => {
  function pages() {
    const store = openStore();
    return { store, ...levels(store) };
  }

  it("are listed by page and by field", () => {
    const { store } = pages();
    setDraft(store, { key: "T-1.description", value: "d" });
    setDraft(store, { key: "T-1.entry_7", value: "e" });
    setDraft(store, { key: "T-2.state", value: "other page" });
    setDraft(store, { key: "capture", value: "note" });
    expect(drafts(store, "T-1")).toEqual({ description: "d", entry_7: "e" });
    expect(drafts(store, "capture")).toEqual({ "": "note" });
    setDraft(store, { key: "T-1.description", value: null });
    expect(drafts(store, "T-1")).toEqual({ entry_7: "e" });
  });

  it("name the memories left while they were written", () => {
    const { store } = pages();
    store.setLocalValue("draft.K-2.doc", "typed");
    store.setLocalValue("draft.K-20.doc", "typed");
    expect(draftedEntries(store, [3, 2])).toEqual([2]);
  });

  it("take no other key", () => {
    const store = openStore();
    for (const key of ["", "T-1.a.b", "T-1.Title", "x-1", "theme", "T-1.%"]) {
      expect(refusal(() => setDraft(store, { key, value: "x" }))).toMatch(/^invalid/);
    }
    expect(refusal(() => drafts(store, "T-%"))).toMatch(/^invalid/);
  });

  it("of the Rust app are read, and give way to new ones", () => {
    const { store } = pages();
    store.write(() => {
      store.setLocalValue("draft.T-1.entry", JSON.stringify([7, "old entry"]));
      store.setLocalValue("draft.C-2.name", JSON.stringify(["Alexandre D", "Alexandre"]));
      store.setLocalValue("draft.T-1.question", "broken");
    });
    expect(drafts(store, "T-1")).toEqual({ entry_7: "old entry" });
    expect(drafts(store, "C-2")).toEqual({ name: "Alexandre D" });
    expect(draft(store, "C-2.name")).toEqual({ text: "Alexandre D", base: "Alexandre" });
    // Another item of the page is none of its business.
    setDraft(store, { key: "T-1.entry_8", value: null });
    expect(drafts(store, "T-1")).toEqual({ entry_7: "old entry" });
    setDraft(store, { key: "T-1.entry_7", value: null });
    expect(drafts(store, "T-1")).toEqual({});
  });

  it("become notes once their item is gone or filed", () => {
    const store = openStore();
    const { project, topic, onTopic } = levels(store);
    const { id: gone } = log(store, { topicId: topic, kind: "discussion", text: "a" }, "human");
    const { id: here } = log(store, { topicId: topic, kind: "discussion", text: "b" }, "human");
    const question = ask(store, { owner: onTopic, text: "Q?" }, "human");
    trash(store, "entries", gone);
    trash(store, "questions", question);
    const place = `T-${topic}`;
    setDraft(store, { key: `${place}.entry_${gone}`, value: "lost entry" });
    setDraft(store, { key: `${place}.entry_${here}`, value: "still open" });
    setDraft(store, { key: `${place}.question_${question}`, value: "lost question" });
    setDraft(store, { key: `${place}.description`, value: "stays" });
    expect(settleDrafts(store, { place, projectId: project }, "human")).toBe(2);
    expect(drafts(store, place)).toEqual({ [`entry_${here}`]: "still open", description: "stays" });
    const texts = () => inbox(store, project, { limit: 9 }).items.map(({ text }) => text);
    expect(texts().sort()).toEqual(["lost entry", "lost question"]);
    expect(settleDrafts(store, { place, projectId: project }, "human")).toBe(false);

    const note = addNote(store, { projectId: project, text: "n" }, "human");
    dismissNotes(store, [note], "human");
    setDraft(store, { key: `P-${project}.note_${note}`, value: "more" });
    expect(settleDrafts(store, { place: `P-${project}`, projectId: project }, "human")).toBe(1);
    expect(draftToNote(store, { projectId: project, text: "  " }, "human")).toBe(false);
  });

  it("of whom a question is asked go with those of its words, and are never a note", () => {
    const { store, project, topic, onTopic } = pages();
    const [here, closed, gone] = ["Here?", "Closed?", "Gone?"].map((text) =>
      ask(store, { owner: onTopic, text }, "human"),
    ) as [number, number, number];
    answer(store, { id: closed, answer: "Friday" }, "human");
    trash(store, "questions", gone);
    const place = `T-${topic}`;
    const asked = JSON.stringify({ askedTo: { id: null, name: "Alexandre" } });
    for (const id of [here, closed, gone]) setDraft(store, { key: `${place}.asked_${id}`, value: asked, base: "" });
    // No note was made: nothing on screen changed.
    expect(settleDrafts(store, { place, projectId: project }, "human")).toBe(false);
    expect(drafts(store, place)).toEqual({ [`asked_${here}`]: asked });
    setDraft(store, { key: `${place}.asked_${closed}`, value: asked });
    setDraft(store, { key: `${place}.question_${closed}`, value: "Closed at last?" });
    expect(settleDrafts(store, { place, projectId: project }, "human")).toBe(1);
    expect(drafts(store, place)).toEqual({ [`asked_${here}`]: asked });
    expect(inbox(store, project, { limit: 9 }).items.map(({ text }) => text)).toEqual(["Closed at last?"]);
  });

  it("keep the version they were typed over", () => {
    const { store } = pages();
    setDraft(store, { key: "T-1.state", value: "mine", base: "before" });
    expect(draft(store, "T-1.state")).toEqual({ text: "mine", base: "before" });
    expect(drafts(store, "T-1")).toEqual({ state: "mine" });
    setDraft(store, { key: "T-1.state", value: null });
    expect(draft(store, "T-1.state")).toBeNull();
    expect(store.localValues("draft.").size).toBe(0);
    // Typed like the pair the Rust app kept, it is still a text.
    people.createContact(store, { name: "Alexandre", level: { projectId: null, epicId: null } }, "human");
    setDraft(store, { key: "C-1.name", value: '["x","y"]', base: "" });
    expect(drafts(store, "C-1")).toEqual({ name: '["x","y"]' });
  });

  it("follow a question to its new page, and become notes once it is closed", () => {
    const { store, project, topic, onTopic, onProject } = pages();
    const id = ask(store, { owner: onTopic, text: "When?" }, "human");
    const settle = (place: string) => settleDrafts(store, { place, projectId: project }, "human");
    setDraft(store, { key: `T-${topic}.question_${id}`, value: "When exactly?", base: "When?" });
    setDraft(store, { key: `T-${topic}.asked_${id}`, value: "{}" });
    const before = question(store, id);
    moveQuestion(store, { id, to: onProject }, "human");
    expect(drafts(store, `T-${topic}`)).toEqual({});
    expect(draft(store, `P-${project}.asked_${id}`)?.text).toBe("{}");
    setDraft(store, { key: `P-${project}.asked_${id}`, value: null });
    expect(draft(store, `P-${project}.question_${id}`)).toEqual({ text: "When exactly?", base: "When?" });
    expect(settle(`P-${project}`)).toBe(false);
    putQuestion(store, before, "human");
    expect(drafts(store, `T-${topic}`)).toEqual({ [`question_${id}`]: "When exactly?" });
    // Its words are not its answer.
    answer(store, { id, answer: "Friday" }, "human");
    setDraft(store, { key: `T-${topic}.answer_${id}`, value: "Friday at noon", base: "Friday" });
    expect(settle(`T-${topic}`)).toBe(1);
    expect(drafts(store, `T-${topic}`)).toEqual({ [`answer_${id}`]: "Friday at noon" });
    expect(inbox(store, project, { limit: 5 }).items.map(({ text }) => text)).toEqual(["When exactly?"]);
  });

  it("go with what is purged, and wait for no record that takes its id", () => {
    const { store, topic, onTopic } = pages();
    const { id } = log(store, { topicId: topic, kind: "discussion", text: "a" }, "human");
    const key = `T-${topic}.entry_${id}`;
    setDraft(store, { key, value: "more", base: "a" });
    trash(store, "entries", id);
    const question = ask(store, { owner: onTopic, text: "When?" }, "human");
    setDraft(store, { key: `T-${topic}.asked_${question}`, value: "{}", base: "" });
    setDraft(store, { key: `capture.about_${question}`, value: "Friday" });
    trash(store, "questions", question);
    purge(store, [
      { kind: "entry", id },
      { kind: "question", id: question },
    ]);
    expect(store.localValues("draft.").size).toBe(0);
    expect(refusal(() => setDraft(store, { key: "T-99.state", value: "late" }))).toMatch(/^not_found/);
    expect(refusal(() => setDraft(store, { key: "T-1.state", value: 3 as never }))).toMatch(/^invalid/);
  });

  it("without a project are kept in the first one", () => {
    const { store, project } = pages();
    draftToNote(store, { projectId: null, text: "a name" }, "human");
    expect(inbox(store, project, { limit: 5 }).items).toHaveLength(1);
  });
});
