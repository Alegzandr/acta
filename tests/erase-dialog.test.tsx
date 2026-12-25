// @vitest-environment jsdom
/** Deleting for good, with the snapshots only when asked, and what is lost said before. */
import { expect, test } from "vitest";
import { purgePreview } from "../src/core/store/purge.ts";
import { createProject } from "../src/core/store/records.ts";
import { moveToTrash } from "../src/core/store/trash.ts";
import { button, click, world } from "./page.tsx";

async function dialog() {
  const { store, exchange, toasts, draw } = await world();
  const id = createProject(store, { title: "Meridel" }, "human");
  store.snapshot("daily");
  store.snapshot("import");
  moveToTrash(store, { kind: "project", id }, "human");
  const sent: unknown[] = [];
  exchange.eraseSnapshots = async (records: unknown) => {
    sent.push(records);
    return { ok: { purged: true, snapshots: "gone", left: 0 } };
  };
  const { ConfirmPurge } = await import("../src/renderer/trash/confirm.tsx");
  const deleted: unknown[] = [];
  let closed = 0;
  await draw(
    <ConfirmPurge
      goes={purgePreview(store)}
      all={false}
      onClose={() => closed++}
      onDelete={(records) => deleted.push(records)}
    />,
  );
  return { id, sent, deleted, toasts, closed: () => closed };
}
const text = () => document.querySelector("dialog")?.textContent ?? "";

test("the snapshots stay unless asked", async () => {
  const { id, sent, deleted } = await dialog();
  expect(text()).toContain("Snapshots made before now still hold them");
  expect(text()).not.toContain("all your projects");
  await click(button("Delete permanently"));
  expect(deleted).toEqual([[{ kind: "project", id }]]);
  expect(sent).toEqual([]);
});

test("asked, the dialog says what is lost, then deletes both", async () => {
  const { id, sent, deleted, toasts, closed } = await dialog();
  await click(document.querySelector("[role=checkbox]"));
  expect(text()).not.toContain("still hold them");
  expect(text()).toContain("They hold all your projects, the oldest as of");
  expect(text()).toContain("Acta first makes a new snapshot");
  await click(button("Delete permanently"));
  expect(sent).toEqual([[{ kind: "project", id }]]);
  expect(deleted).toEqual([]);
  expect(toasts).toEqual(["The older snapshots are deleted. A new one is kept."]);
  expect(closed()).toBe(1);
});
