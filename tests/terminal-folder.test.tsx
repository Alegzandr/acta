// @vitest-environment jsdom
/** The folder of a page changed from the terminal: said when it fails, undone like any other. */
import { expect, test } from "vitest";
import * as folders from "../src/core/store/folders.ts";
import { viewTab } from "../src/shared/layout.ts";
import type { Instance } from "../src/shared/sessions.ts";
import { levels, tempDir } from "./helpers.ts";
import { button, click, world } from "./page.tsx";

test("another folder is started in only once it is the page's, and undone", async () => {
  const { store, app, draw, failing, toasts, restarted, settle } = await world();
  const { project, topic, onTopic } = levels(store);
  const [gone, other] = [tempDir(), tempDir()].map((path) =>
    folders.addFolder(store, { owner: onTopic, path }, "human"),
  ) as [number, number];
  folders.setActiveFolder(store, { owner: onTopic, folderId: gone }, "human");
  folders.setFolderName(store, { id: other, name: "Other" }, "human");
  const active = () => folders.visibleFolders(store, onTopic).find((one) => one.active)?.folder.id;

  app.route = { page: "topic", id: topic };
  const { TerminalView } = await import("../src/renderer/terminal/tools.tsx");
  const { sessions } = await import("../src/renderer/sessions.ts");
  const { undo, undoFrom } = await import("../src/renderer/undo.ts");
  undoFrom(app, project);
  const instance = {
    ...{ key: "one", page: `T-${topic}`, n: 1, run: 1, title: null, provider: "claude", cwd: null, token: "token" },
    ...{ leftOut: [], rules: null, state: { phase: "missing", path: "/gone" } },
  } as unknown as Instance;
  sessions.set({ instances: [instance], live: [], usage: {}, skipped: false });
  const { GroupContext } = await import("../src/renderer/workbench/group.ts");
  await draw(
    <GroupContext value={{ place: "bottom", index: 0, group: { tabs: [viewTab("terminal")], active: 0 } }}>
      <TerminalView />
    </GroupContext>,
  );

  failing.add("folders.setActive");
  await click(button("Other"));
  expect(toasts).toEqual(["Could not save the change. Try again."]);
  expect(restarted).toEqual([]);

  failing.clear();
  await click(button("Other"));
  expect([active(), restarted]).toEqual([other, ["one"]]);
  undo();
  await settle();
  expect(active()).toBe(gone);
});
