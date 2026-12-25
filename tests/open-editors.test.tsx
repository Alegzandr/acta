// @vitest-environment jsdom
/** What is being corrected on a page stays open while an agent files, answers or deletes it. */
import { act } from "react";
import { expect, test } from "vitest";
import * as notes from "../src/core/store/notes.ts";
import * as people from "../src/core/store/people.ts";
import * as questions from "../src/core/store/questions.ts";
import { moveToTrash } from "../src/core/store/trash.ts";
import { levels } from "./helpers.ts";
import { button, click, type, world } from "./page.tsx";

const chosen = () => document.querySelector(".a-list-scroll [aria-current]")?.textContent;
const editor = () => document.querySelector(".a-reader .cm-content");
/** Typed in the Markdown editor. */
const write = (text: string) =>
  act(async () => {
    const { EditorView } = await import("@codemirror/view");
    const view = EditorView.findFromDOM(editor() as HTMLElement);
    view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, userEvent: "input.type" });
  });

async function inbox() {
  const page = await world();
  const { project, topic } = levels(page.store);
  const add = (text: string) => notes.addNote(page.store, { projectId: project, text }, "human");
  const ids = [add("Oldest"), add("Middle"), add("Newest")] as [number, number, number];
  const { InboxPage } = await import("../src/renderer/pages/inbox.tsx");
  await import("../src/renderer/editor/editor.tsx");
  await page.draw(<InboxPage id={project} />);
  await click(document.querySelectorAll(".a-list-scroll .a-item")[1]);
  expect(chosen()).toContain("Middle");
  await click(button("Edit"));
  await write("Middle, corrected");
  return {
    ...page,
    ids,
    file: (id: number) => notes.fileNotes(page.store, { notes: [id], to: { level: "topic", id: topic } }, "claude"),
  };
}

test("a note filed while it is corrected stays chosen, and what is saved goes to it", async () => {
  const { store, agent, ids, file } = await inbox();
  const [oldest, middle, newest] = ids;
  await agent(() => file(middle));
  expect(chosen()).toContain("Middle");
  expect(editor()?.textContent).toBe("Middle, corrected");
  await agent(() => file(newest));
  expect(editor()?.textContent).toBe("Middle, corrected");
  await click(button("Save"));
  expect(notes.note(store, middle).text).toBe("Middle, corrected");
  expect(notes.note(store, oldest).text).toBe("Oldest");
  // Once its editor closes, it is where it was filed.
  expect(chosen()).toContain("Oldest");
  expect(document.querySelectorAll(".a-list-scroll .a-item")).toHaveLength(1);
});

test("a note deleted while it is corrected is said not to be saved, and stays a draft", async () => {
  const { agent, toasts, store, ids } = await inbox();
  await agent(() => moveToTrash(store, { kind: "note", id: ids[1] }, "claude"));
  await click(button("Save"));
  expect(toasts).toEqual(["Could not save the change. Try again."]);
  expect(editor()?.textContent).toBe("Middle, corrected");
});

test("a question answered while it is corrected keeps its editor, and its answer", async () => {
  const { store, agent, draw, app, settle } = await world();
  const { project, onTopic } = levels(store);
  const ask = (text: string) => questions.ask(store, { owner: onTopic, text }, "human");
  const [one] = [ask("Which shell?"), ask("Which font?")];
  const { QuestionsPage } = await import("../src/renderer/pages/questions.tsx");
  await draw(<QuestionsPage owner={onTopic} />);
  expect(chosen()).toContain("Which shell?");
  await click(button("Edit"));
  const words = () => document.querySelector<HTMLTextAreaElement>(".a-question-text");
  await type(words(), "Which shell on Windows?");
  await agent(() => questions.answer(store, { id: one, answer: "PowerShell" }, "claude"));
  expect(chosen()).toContain("Which shell?");
  expect(words()?.value).toBe("Which shell on Windows?");
  await click(button("Save"));
  const saved = { text: "Which shell on Windows?", status: "answered", answer: "PowerShell" };
  expect(questions.question(store, one)).toMatchObject(saved);
  expect(words()).toBeNull();
  expect(chosen()).toContain("Which font?");
  // Undone, the question is as the agent left it.
  const { undo, undoFrom } = await import("../src/renderer/undo.ts");
  undoFrom(app, project);
  undo();
  await settle();
  expect(questions.question(store, one)).toMatchObject({ ...saved, text: "Which shell?" });
});

test.each(["topic", "contact"] as const)("on the page of a %s too, whatever is answered", async (where) => {
  const { store, agent, draw } = await world();
  const { project, onTopic } = levels(store);
  const person = people.createContact(
    store,
    { name: "Alexandre", level: { projectId: project, epicId: null } },
    "human",
  );
  const ask = (text: string) => questions.ask(store, { owner: onTopic, text, askedTo: person }, "human");
  const ids = ["First?", "Second?", "Third?"].map(ask) as [number, number, number];
  if (where === "topic") {
    const { TopicPage } = await import("../src/renderer/pages/topic.tsx");
    await draw(<TopicPage id={onTopic.id} />);
  } else {
    const { ContactReader } = await import("../src/renderer/contacts/reader.tsx");
    await draw(<ContactReader contact={people.contact(store, person)} onGone={() => {}} />);
  }
  const row = (id: number) => document.querySelector(`[data-focus="question:${id}"]`);
  const words = () => [...document.querySelectorAll<HTMLTextAreaElement>(".a-question-text")].map(({ value }) => value);
  await click(row(ids[0]));
  await click(row(ids[1]));
  await type(document.querySelector(".a-question-text"), "First, corrected?");
  await agent(() => {
    for (const id of [ids[0], ids[1]]) questions.answer(store, { id, answer: "Yes" }, "claude");
  });
  expect(words()).toEqual(["First, corrected?", "Second?"]);
  await click(button("Save"));
  expect(words()).toEqual(["Second?"]);
  const saved = { text: "First, corrected?", status: "answered", answer: "Yes" };
  expect(questions.question(store, ids[0])).toMatchObject(saved);
  await click(button("Cancel"));
  // Each is then where it was put.
  expect(document.querySelectorAll('[data-focus^="question:"]')).toHaveLength(1);
});

test("a note chosen among the older ones is still chosen when its page comes back", async () => {
  const { store, draw } = await world();
  const { project } = levels(store);
  const count = 60;
  for (let n = count; n > 0; n--) notes.addNote(store, { projectId: project, text: `Note ${n}.` }, "human");
  const { InboxPage } = await import("../src/renderer/pages/inbox.tsx");
  const page = await draw(<InboxPage id={project} />);
  const rows = () => document.querySelectorAll(".a-list-scroll .a-item");
  expect(rows().length).toBeLessThan(count);
  await click(button("Show more"));
  await click(rows()[count - 1]);
  expect(chosen()).toContain("Note 60.");
  await page.close();
  await draw(<InboxPage id={project} />);
  expect(chosen()).toContain("Note 60.");
});

test("the Inbox opened on a note by an import lists its notes", async () => {
  const { store, draw } = await world();
  const { project } = levels(store);
  const id = notes.addNote(store, { projectId: project, text: "Imported" }, "human");
  const { routeOf } = await import("../src/renderer/imports/actions.ts");
  expect(await routeOf({ kind: "note", id })).toEqual({ page: "inbox", id: project });
  const { InboxPage } = await import("../src/renderer/pages/inbox.tsx");
  await draw(<InboxPage id={project} />);
  expect(chosen()).toContain("Imported");
});
