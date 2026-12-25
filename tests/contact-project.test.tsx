// @vitest-environment jsdom
/** The project a note goes to from the page of a contact: that of the contact, never the one seen before. */
import { act, type ReactNode } from "react";
import { expect, test } from "vitest";
import { createContact } from "../src/core/store/people.ts";
import { createProject } from "../src/core/store/records.ts";
import { moveToTrash } from "../src/core/store/trash.ts";
import { button, click, world } from "./page.tsx";

/** A page of this project, open before. */
function Worked({ on, usePageProject }: { on: number; usePageProject: (id: number) => void }) {
  usePageProject(on);
  return null;
}

async function contact() {
  const page = await world();
  const { store, draw, settle } = page;
  createProject(store, { title: "Halvorsen" }, "human");
  const mairie = createProject(store, { title: "Mairie" }, "human");
  const id = createContact(store, { name: "Paul Arnal", level: { projectId: mairie, epicId: null } }, "human");
  await import("../src/renderer/editor/editor.tsx");
  const { ContactPage, ContactsPage } = await import("../src/renderer/pages/contacts.tsx");
  const { usePageProject } = await import("../src/renderer/places.ts");
  const { CaptureLayer } = await import("../src/renderer/capture/layer.tsx");
  const { openCapture } = await import("../src/renderer/capture/open.ts");
  /** The project a note is for, on this page. */
  const noteFor = async (node: ReactNode) => {
    await draw(
      <>
        {node}
        <CaptureLayer />
      </>,
    );
    await act(async () => openCapture());
    await settle();
    return document.querySelector(".a-palette-scope")?.textContent;
  };
  return { ...page, mairie, id, ContactPage, ContactsPage, usePageProject, noteFor };
}

test("a contact on screen says which project a new note is for", async () => {
  const { id, ContactPage, noteFor } = await contact();
  expect(await noteFor(<ContactPage id={id} />)).toBe("Mairie");
});

test("a contact deleted with its project leaves the project worked on as it was", async () => {
  const { store, id, mairie, draw, ContactPage, usePageProject, noteFor, settle, toasts } = await contact();
  const current = createProject(store, { title: "Current" }, "human");
  moveToTrash(store, { kind: "project", id: mairie }, "human");
  await draw(<Worked on={current} usePageProject={usePageProject} />);
  expect(await noteFor(<ContactPage id={id} />)).toBe("Current");
  await click(button("Restore"));
  await settle();
  expect(toasts).toEqual([`Restore P-${mairie} Mairie first`]);
});

test("the first row of the contacts, which nobody chose, says nothing of the project", async () => {
  const { store, draw, ContactsPage, usePageProject, noteFor } = await contact();
  const current = createProject(store, { title: "Current" }, "human");
  await draw(<Worked on={current} usePageProject={usePageProject} />);
  expect(await noteFor(<ContactsPage />)).toBe("Current");
});
