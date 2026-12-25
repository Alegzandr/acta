// @vitest-environment jsdom
/** What is chosen by typing, while the list it is chosen from is still being read. */
import { act } from "react";
import { expect, test } from "vitest";
import * as people from "../src/core/store/people.ts";
import { levels } from "./helpers.ts";
import { press, type, world } from "./page.tsx";

const field = () => document.querySelector<HTMLInputElement>("[role=combobox]");
const options = () => [...document.querySelectorAll("[role=option]")].map(({ textContent }) => textContent);

test("a new contact is offered only once the contacts were read", async () => {
  const { store, held, draw, settle } = await world();
  const { project } = levels(store);
  const place = { projectId: project, epicId: null };
  const id = people.createContact(store, { name: "Alexandre", level: place }, "human");
  let read = () => {};
  held.set("people.visible", new Promise((done) => (read = done)));
  const { PersonField } = await import("../src/renderer/pickers/person-field.tsx");
  const chosen: unknown[] = [];
  let entered = 0;
  const onChange = (person: unknown) => chosen.push(person);
  await draw(<PersonField label="Asked of" {...{ place, value: null, onChange }} onEnter={() => entered++} />);
  await act(async () => field()?.focus());
  await type(field(), "alexandre");
  expect(options()).toEqual([]);
  await press(field(), "Enter");
  // Nor is the form saved without the name.
  expect([chosen, entered]).toEqual([[], 0]);
  read();
  await settle();
  expect(options()[0]).toContain("Alexandre");
  await press(field(), "Enter");
  expect(chosen).toEqual([{ id, name: "Alexandre" }]);
});

test("Enter chooses nothing among the rows of what was typed before", async () => {
  const { draw, settle } = await world();
  const { pick, PickLayer } = await import("../src/renderer/pick.tsx");
  const answers: (() => void)[] = [];
  const chosen: string[] = [];
  await draw(<PickLayer />);
  await act(async () =>
    pick({
      label: "Go to file",
      rows: (query) =>
        new Promise((done) => answers.push(() => done([{ id: `row of ${query}`, title: `row of ${query}` }]))),
      onPick: (id) => chosen.push(id),
    }),
  );
  const answer = async () => {
    for (const one of answers.splice(0)) one();
    await settle();
  };
  await answer();
  await type(field(), "a");
  await answer();
  expect(options()).toEqual(["row of a"]);
  await type(field(), "ab");
  await press(field(), "Enter");
  expect(chosen).toEqual([]);
  await answer();
  await press(field(), "Enter");
  expect(chosen).toEqual(["row of ab"]);
});
