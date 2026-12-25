// @vitest-environment jsdom
/** A record deleted with its project, and the button of its page that puts it back. */
import { expect, test } from "vitest";
import { moveToTrash } from "../src/core/store/trash.ts";
import { levels } from "./helpers.ts";
import { button, click, world } from "./page.tsx";

test("a topic whose project is in the trash says which project comes back first", async () => {
  const { store, draw, settle, toasts } = await world();
  const { project, topic } = levels(store);
  moveToTrash(store, { kind: "project", id: project }, "human");
  const { Restore } = await import("../src/renderer/record/page-parts.tsx");
  await draw(<Restore record={{ kind: "topic", id: topic }} />);
  await settle();
  await click(button("Restore"));
  await settle();
  expect(toasts).toEqual([expect.stringMatching(new RegExp(`^Restore P-${project} .+ first`))]);
});
