// @vitest-environment jsdom
/** "Export for the client": the sheet shown is the one that is sent. */
import { expect, test } from "vitest";
import * as records from "../src/core/store/records.ts";
import type { ClientDoc } from "../src/shared/client-doc.ts";
import { button, click, world } from "./page.tsx";

test("what is unticked leaves the sheet and the file, and is remembered once saved", async () => {
  const { store, draw, exchange, calls } = await world();
  const projectId = records.createProject(store, { title: "Meridel" }, "human");
  records.createTopic(store, { projectId, title: "Load contacts", status: "active" }, "human");
  const rate = records.createTopic(store, { projectId, title: "My rate", status: "active" }, "human");
  const sent: { doc: ClientDoc; format: string; name: string }[] = [];
  let answer: unknown = { error: { code: "disk", message: "", data: { problem: "EBUSY" } } };
  exchange.clientDoc = async (what: never) => {
    sent.push(what);
    return answer;
  };
  const { ExportForClient } = await import("../src/renderer/client-doc/dialog.tsx");
  let closed = 0;
  await draw(<ExportForClient projectId={projectId} onClose={() => closed++} />);
  const sheet = () => [...document.querySelectorAll("*")].find((node) => node.shadowRoot)?.shadowRoot?.textContent;
  expect(sheet()).toContain("My rate");
  const row = [...document.querySelectorAll('[role="treeitem"]')].find((node) => node.textContent?.includes("My rate"));
  await click(row as HTMLElement);
  expect(sheet()).toContain("Load contacts");
  expect(sheet()).not.toContain("My rate");

  // A file that Word holds: it says so, and nothing is lost.
  await click(button("Save…"));
  expect(document.body.textContent).toContain("close it there and try again");
  expect(closed).toBe(0);
  answer = { ok: { name: "a.docx" } };
  await click(button("Save…"));
  expect(closed).toBe(1);
  expect(sent[1]).toMatchObject({ format: "docx", doc: { title: "Meridel" } });
  expect(JSON.stringify(sent)).not.toContain("My rate");
  expect(calls.at(-1)).toEqual({ name: "clientDoc.keepLeftOut", args: { projectId, left: [`T-${rate}`] } });
});
