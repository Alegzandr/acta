// @vitest-environment jsdom
/** A page left while what was typed on it is being saved: its text does not come back as a draft. */
import { act } from "react";
import { expect, test } from "vitest";
import { drafts } from "../src/core/store/drafts.ts";
import * as people from "../src/core/store/people.ts";
import * as records from "../src/core/store/records.ts";
import { levels } from "./helpers.ts";
import { button, press, type, world } from "./page.tsx";

/** Makes calls of that name wait. Returns what lets them go. */
function hold(held: Map<string, Promise<void>>, name: string) {
  let go = () => {};
  held.set(
    name,
    new Promise((done) => {
      go = done;
    }),
  );
  return go;
}

test("a text of a record", async () => {
  const { store, app, draw, settle, held } = await world();
  const { topic, project, onTopic } = levels(store);
  const { TextEdit } = await import("../src/renderer/record/text-edit.tsx");
  const { saveText } = await import("../src/renderer/record/actions.ts");
  await import("../src/renderer/editor/editor.tsx");
  const { EditorView } = await import("@codemirror/view");
  const drawn = await draw(
    <TextEdit
      label="State"
      draftKey={`T-${topic}.state`}
      projectId={project}
      stored=""
      onSave={(text, base) =>
        saveText(app, { owner: onTopic, projectId: project }, "state", { text, base, stored: "" })
      }
      onClose={() => {}}
    />,
  );
  const view = EditorView.findFromDOM(document.querySelector<HTMLElement>(".cm-content") as HTMLElement);
  await act(async () => view?.dispatch({ changes: { from: 0, insert: "Half done" }, userEvent: "input.type" }));
  const go = hold(held, "records.saveText");
  await act(async () => button("Save")?.click());
  await drawn.close();
  expect(drafts(store, `T-${topic}`)).toEqual({ state: "Half done" });
  go();
  await settle();
  expect(records.topic(store, topic).state).toBe("Half done");
  expect(drafts(store, `T-${topic}`)).toEqual({});
});

test("a detail of a contact", async () => {
  const { store, draw, settle, held } = await world();
  const { project } = levels(store);
  const level = { projectId: project, epicId: null };
  const id = people.createContact(store, { name: "Alexandre", level }, "human");
  const { FieldEdit } = await import("../src/renderer/contacts/field.tsx");
  const contact = people.contact(store, id);
  const drawn = await draw(
    <FieldEdit contact={contact} field="company" label="Company" quiet={false} onClose={() => {}} />,
  );
  await type(document.querySelector("input"), "Acme");
  const go = hold(held, "people.update");
  await press(document.querySelector("input"), "Enter");
  await drawn.close();
  go();
  await settle();
  expect(people.contact(store, id).company).toBe("Acme");
  expect(drafts(store, `C-${id}`)).toEqual({});
});
