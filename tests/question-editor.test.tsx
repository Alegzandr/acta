// @vitest-environment jsdom
/** The person and the day of a question corrected in place are kept as its words are. */
import { act } from "react";
import { expect, test } from "vitest";
import { drafts, setDraft } from "../src/core/store/drafts.ts";
import * as filing from "../src/core/store/filing.ts";
import * as notes from "../src/core/store/notes.ts";
import * as people from "../src/core/store/people.ts";
import * as questions from "../src/core/store/questions.ts";
import { typedPerson } from "../src/renderer/people.ts";
import { levels } from "./helpers.ts";
import { button, click, press, type, world } from "./page.tsx";

const words = () => document.querySelector<HTMLTextAreaElement>(".a-question-text");
const person = () => document.querySelector<HTMLInputElement>("[role=combobox]");
const enter = () => act(async () => person()?.focus());

async function editing() {
  const page = await world();
  const { store } = page;
  const ids = levels(store);
  const level = { projectId: ids.project, epicId: null };
  const alexandre = people.createContact(store, { name: "Alexandre Dupont", level }, "human");
  const id = questions.ask(store, { owner: ids.onTopic, text: "Which shell?" }, "human");
  const { QuestionsPage } = await import("../src/renderer/pages/questions.tsx");
  const drawn = await page.draw(<QuestionsPage owner={ids.onTopic} />);
  return { ...page, ...ids, id, alexandre, drawn, Page: QuestionsPage, question: () => questions.question(store, id) };
}

test("a name typed and left without choosing is the contact of that name, or a new one", async () => {
  const { question, alexandre, settle } = await editing();
  await act(async () => button("Edit")?.click());
  await enter();
  await type(person(), "alexandre  dupont");
  await act(async () => words()?.focus());
  expect(person()?.value).toBe("Alexandre Dupont");
  await enter();
  await type(person(), "Alexandre Martin");
  // Another window came in front: what is typed is not finished.
  await act(async () => void person()?.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
  expect(document.querySelector("[role=listbox]")).not.toBeNull();
  await act(async () => words()?.focus());
  expect(person()?.value).toBe("Alexandre Martin");
  await enter();
  await type(person(), "alexandre dupont");
  // Saved from the field itself.
  await press(person(), "Enter", { ctrlKey: true });
  await settle();
  expect(words()).toBeNull();
  expect(question().askedTo).toMatchObject({ id: alexandre, name: "Alexandre Dupont" });
});

test("of two contacts of a name, the nearest is meant", () => {
  const contact = (id: number, projectId: number | null) => ({
    contact: { id, name: "Alexandre", level: { projectId, epicId: null } },
  });
  const all = [contact(1, null), contact(2, 1)] as never;
  expect(typedPerson(all, " alexandre ")).toEqual({ id: 2, name: "Alexandre" });
  expect(typedPerson(all, "Alex")).toEqual({ id: null, name: "Alex" });
  expect(typedPerson(all, " ")).toBeNull();
});

test("whom it is asked of and by when come back with the page, and go once saved", async () => {
  const { store, question, alexandre, drawn, draw, Page, onTopic, id, calls } = await editing();
  await act(async () => button("Edit")?.click());
  await enter();
  await type(person(), "Alexandre Dupont");
  await act(async () => words()?.focus());
  await click(button("Answer by"));
  await type(document.querySelector("[data-autofocus]"), "2030-01-15");
  await press(document.querySelector("[data-autofocus]"), "Enter");
  await drawn.close();
  expect(question()).toMatchObject({ askedTo: null, expectedOn: null });

  const again = await draw(<Page owner={onTopic} />);
  expect(person()?.value).toBe("Alexandre Dupont");
  expect(button("Answer by")?.textContent).toContain("15");
  await click(button("Save"));
  expect(question()).toMatchObject({ askedTo: { id: alexandre }, expectedOn: "2030-01-15", text: "Which shell?" });
  expect(drafts(store, `T-${onTopic.id}`)).toEqual({});
  await again.close();

  // Closed meanwhile, there is nothing left to correct: no draft, no note.
  setDraft(store, { key: `T-${onTopic.id}.asked_${id}`, value: '{"expectedOn":null}', base: "" });
  questions.answer(store, { id, answer: null }, "claude");
  await draw(<Page owner={onTopic} />);
  expect(drafts(store, `T-${onTopic.id}`)).toEqual({});
  expect(calls.some(({ name }) => name === "drafts.toNote")).toBe(false);
});

test("Esc gives them up with the words", async () => {
  const { store, question, onTopic } = await editing();
  await act(async () => button("Edit")?.click());
  await enter();
  await type(person(), "Alexandre Martin");
  await act(async () => words()?.focus());
  await press(words(), "Escape");
  expect(words()).toBeNull();
  expect([question().askedTo, drafts(store, `T-${onTopic.id}`)]).toEqual([null, {}]);
});

test("a draft that cannot be read holds nothing", async () => {
  await world();
  const { readAsked } = await import("../src/renderer/questions/asked-draft.ts");
  for (const text of ["", "null", "[", "[1]", '{"askedTo":{"id":"1","name":"A"},"expectedOn":"soon"}']) {
    expect(readAsked(text)).toEqual({});
  }
  const asked = { askedTo: { id: null, name: "Alexandre" }, expectedOn: null };
  expect(readAsked(JSON.stringify(asked))).toEqual(asked);
});

test("an answer that waits in the inbox is read on its question", async () => {
  const { store, draw, settle } = await world();
  const { project, onTopic } = levels(store);
  const id = questions.ask(store, { owner: onTopic, text: "Which shell?" }, "human");
  questions.answer(store, { id }, "human");
  const note = filing.captureNote(store, { projectId: project, text: "PowerShell 7.", answers: id }, "human");
  const { QuestionsPage } = await import("../src/renderer/pages/questions.tsx");
  await draw(<QuestionsPage owner={onTopic} />);
  await click(button("All"));
  await settle();
  expect(document.body.textContent).toContain("Answer waiting in the inbox");
  expect(document.body.textContent).toContain("PowerShell 7.");
  notes.noteToAnswer(store, { id: note }, "human");
  expect(notes.notesAnswering(store, id)).toEqual([]);
});
