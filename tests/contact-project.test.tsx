// @vitest-environment jsdom
/** The project a note goes to from the page of a contact: that of the contact, never the one seen before. */
import { act } from "react";
import { expect, test } from "vitest";
import { createContact } from "../src/core/store/people.ts";
import { createProject } from "../src/core/store/records.ts";
import { world } from "./page.tsx";

test("a contact on screen says which project a new note is for", async () => {
  const { store, draw, settle } = await world();
  createProject(store, { title: "Halvorsen" }, "human");
  const other = createProject(store, { title: "Mairie" }, "human");
  const id = createContact(store, { name: "Paul Arnal", level: { projectId: other, epicId: null } }, "human");
  await import("../src/renderer/editor/editor.tsx");
  const { ContactPage } = await import("../src/renderer/pages/contacts.tsx");
  const { CaptureLayer } = await import("../src/renderer/capture/layer.tsx");
  const { openCapture } = await import("../src/renderer/capture/open.ts");
  await draw(
    <>
      <ContactPage id={id} />
      <CaptureLayer />
    </>,
  );
  await act(async () => openCapture());
  await settle();
  expect(document.querySelector(".a-palette-scope")?.textContent).toBe("Mairie");
});
