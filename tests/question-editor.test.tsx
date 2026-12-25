// @vitest-environment jsdom
/** The person and the day of a question corrected in place are kept as its words are. */
import { act } from "react";
import { expect, test } from "vitest";
import * as people from "../src/core/store/people.ts";
import * as questions from "../src/core/store/questions.ts";
import { typedPerson } from "../src/renderer/people.ts";
import { levels } from "./helpers.ts";
import { button, press, type, world } from "./page.tsx";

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
