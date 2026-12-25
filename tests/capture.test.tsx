// @vitest-environment jsdom
/** Quick capture: a note, and one that answers a question, each with its own draft. */
import { act } from "react";
import { expect, test } from "vitest";
import { drafts, setDraft } from "../src/core/store/drafts.ts";
import { inbox } from "../src/core/store/notes.ts";
import * as questions from "../src/core/store/questions.ts";
import { createProject } from "../src/core/store/records.ts";
import { levels } from "./helpers.ts";
import { button, click, world } from "./page.tsx";

async function capture() {
  const page = await world();
  const { store, draw, settle } = page;
  const { project, onTopic } = levels(store);
  const id = questions.ask(store, { owner: onTopic, text: "Which shell?" }, "human");
  await import("../src/renderer/editor/editor.tsx");
  const { CaptureLayer } = await import("../src/renderer/capture/layer.tsx");
  const { closeCapture, openCapture } = await import("../src/renderer/capture/open.ts");
  await draw(<CaptureLayer />);
  const open = async (answers?: { questionId: number; projectId: number }) => {
    await act(async () => openCapture(answers && { answers }));
    await settle();
  };
  const leave = async () => {
    await act(async () => closeCapture());
    await settle();
  };
  const content = () => document.querySelector(".cm-content");
  const lines = () => [...(content()?.querySelectorAll(".cm-line") ?? [])];
  /** Without the words that an empty one shows. */
  const words = () =>
    content()?.querySelector(".cm-placeholder")
      ? ""
      : lines()
          .map((l) => l.textContent)
          .join("\n");
  const write = (text: string) =>
    act(async () => {
      const { EditorView } = await import("@codemirror/view");
      const view = EditorView.findFromDOM(content() as HTMLElement);
      view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, userEvent: "input.type" });
    });
  const notes = () => inbox(store, project, { limit: 9 }).items.map(({ text, answersId }) => [text, answersId]);
  const chip = () =>
    [...document.querySelectorAll(".a-chip")].map((l) => l.textContent).find((text) => text?.includes("Q-"));
  return { ...page, id, answers: { questionId: id, projectId: project }, open, leave, words, write, notes, chip };
}

test("an answer has its own draft, and the note being written stays as it was", async () => {
  const { store, id, answers, open, leave, words, write, notes, chip } = await capture();
  setDraft(store, { key: "capture", value: "Buy milk" });
  await open(answers);
  expect([words(), chip()]).toEqual(["", `Answer to Q-${id}`]);
  const label = () => document.querySelector(".cm-content")?.getAttribute("aria-label");
  expect(label()).toBe("Answer to: Which shell?");
  await write("The one of the system");
  await leave();
  await open();
  expect(label()).not.toContain("Which shell?");
  expect([words(), chip()]).toEqual(["Buy milk", undefined]);
  await click(button("Add"));
  expect(notes()).toEqual([["Buy milk", null]]);
  // With no other note left open, the answer comes back, still one.
  await open();
  expect([words(), chip()]).toEqual(["The one of the system", `Answer to Q-${id}`]);
  await click(button("Add"));
  expect(notes()).toContainEqual(["The one of the system", id]);
  expect(drafts(store, "capture")).toEqual({});
});

test("an answer closed without a word leaves nothing for the next note", async () => {
  const { answers, open, leave, words, chip } = await capture();
  await open(answers);
  await leave();
  await open();
  expect([words(), chip()]).toEqual(["", undefined]);
});

test("a note said not to answer the question is still not one when it comes back", async () => {
  const { store, answers, open, leave, words, write, notes, chip } = await capture();
  await open(answers);
  await write("Something else");
  await click(button("Clear"));
  await leave();
  await open();
  expect([words(), chip()]).toEqual(["Something else", undefined]);
  await click(button("Add"));
  expect(notes()).toEqual([["Something else", null]]);
  expect(drafts(store, "capture")).toEqual({});
});

test("a note that answers no more says so", async () => {
  const { answers, open } = await capture();
  const words = () => document.querySelector(".cm-content")?.getAttribute("aria-label");
  await open(answers);
  expect(words()).toBe("Answer to: Which shell?");
  await click(document.querySelector(".a-chip-group button"));
  expect(words()).toMatch(/^Note for/);
  expect(document.querySelector(".cm-placeholder")?.textContent).toMatch(/^Note for/);
});

test("a note left open stays for the project it was written for", async () => {
  const { store, agent, open, leave, words, write, notes } = await capture();
  let other = 0;
  await agent(() => {
    other = createProject(store, { title: "Mairie" }, "human");
  });
  const scope = () => document.querySelector<HTMLElement>(".a-palette-scope");
  await open();
  const here = scope()?.textContent;
  await write("Two pages for the mayor");
  await click(scope());
  await click([...document.querySelectorAll("[role^=menuitem]")].find((l) => l.textContent?.includes("Mairie")));
  await leave();
  await open();
  expect([words(), scope()?.textContent]).toEqual(["Two pages for the mayor", "Mairie"]);
  await click(button("Add"));
  expect(notes()).toEqual([]);
  expect(inbox(store, other, { limit: 9 }).items.map(({ text }) => text)).toEqual(["Two pages for the mayor"]);
  expect(drafts(store, "capture")).toEqual({});
  await open();
  expect(scope()?.textContent).toBe(here);
});

test("a note said not to answer its question keeps the project chosen since", async () => {
  const { agent, store, answers, open, leave, words, write } = await capture();
  await agent(() => createProject(store, { title: "Mairie" }, "human"));
  const scope = () => document.querySelector<HTMLElement>(".a-palette-scope");
  await open(answers);
  await write("For the mayor");
  await click(document.querySelector(".a-chip-group button"));
  await click(scope());
  await click([...document.querySelectorAll("[role^=menuitem]")].find((l) => l.textContent?.includes("Mairie")));
  await leave();
  await open();
  expect([words(), scope()?.textContent]).toEqual(["For the mayor", "Mairie"]);
});
