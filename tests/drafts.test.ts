import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drafts, draftToNote, setDraft, settleDrafts } from "../src/core/store/drafts.ts";
import { addNote, dismissNotes, inbox } from "../src/core/store/notes.ts";
import { ask } from "../src/core/store/questions.ts";
import { log } from "../src/core/store/timeline.ts";
import { DraftBook, type DraftEditor, draftValue } from "../src/renderer/draft-book.ts";
import { levels, openStore, refusal, trash } from "./helpers.ts";

/** A store in memory: what is kept by key, what became a note, how many writes. */
function setup(kept: Record<string, string> = {}) {
  const saved = new Map(Object.entries(kept));
  const rescued: string[] = [];
  let writes = 0;
  const book = new DraftBook({
    read: async (key) => saved.get(key) ?? null,
    write: (key, value) => {
      writes++;
      if (value === null) saved.delete(key);
      else saved.set(key, value);
    },
    rescue: (_, text) => rescued.push(text),
  });
  const open = async (): Promise<DraftEditor> => {
    const editor = book.open("T-1.state");
    await editor.read();
    return editor;
  };
  return { book, open, saved: () => saved.get("T-1.state") ?? null, rescued, writes: () => writes };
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

  it("go when the text is back to what is stored", async () => {
    const { open, saved } = setup({ "T-1.state": "half" });
    (await open()).type(null);
    expect(saved()).toBeNull();
    expect(draftValue("same\n", "same")).toBeNull();
    expect(draftValue("other", "same")).toBe("other");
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
    editor.type("fast");
    await read;
    editor.close();
    expect(saved()).toBe("fast");
  });
});

describe("the stored drafts", () => {
  it("are listed by page and by field", () => {
    const store = openStore();
    setDraft(store, { key: "T-1.description", value: "d" });
    setDraft(store, { key: "T-1.entry_7", value: "e" });
    setDraft(store, { key: "T-12.state", value: "other page" });
    setDraft(store, { key: "capture", value: "note" });
    expect(drafts(store, "T-1")).toEqual({ description: "d", entry_7: "e" });
    expect(drafts(store, "capture")).toEqual({ "": "note" });
    setDraft(store, { key: "T-1.description", value: null });
    expect(drafts(store, "T-1")).toEqual({ entry_7: "e" });
  });

  it("take no other key", () => {
    const store = openStore();
    for (const key of ["", "T-1.a.b", "T-1.Title", "x-1", "theme", "T-1.%"]) {
      expect(refusal(() => setDraft(store, { key, value: "x" }))).toMatch(/^invalid/);
    }
    expect(refusal(() => drafts(store, "T-%"))).toMatch(/^invalid/);
  });

  it("of the Rust app are read, and give way to new ones", () => {
    const store = openStore();
    store.write(() => {
      store.setLocalValue("draft.T-1.entry", JSON.stringify([7, "old entry"]));
      store.setLocalValue("draft.C-2.name", JSON.stringify(["Alexandre D", "Alexandre"]));
      store.setLocalValue("draft.T-1.question", "broken");
    });
    expect(drafts(store, "T-1")).toEqual({ entry_7: "old entry" });
    expect(drafts(store, "C-2")).toEqual({ name: "Alexandre D" });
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
});
