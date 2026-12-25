// @vitest-environment jsdom
/** What could not be read or done is said, never passed over. */
import { act } from "react";
import { expect, test } from "vitest";
import * as folders from "../src/core/store/folders.ts";
import { TestRepo } from "./git/repo.ts";
import { levels } from "./helpers.ts";
import { world } from "./page.tsx";

const SAVE = "Could not save the change. Try again.";

test("a topic that could not be moved", async () => {
  const { store, app, failing, toasts } = await world();
  const { project, onTopic } = levels(store);
  const { reorderTo } = await import("../src/renderer/record/actions.ts");
  failing.add("records.orderIndex");
  await reorderTo(app, { owner: onTopic, projectId: project }, 1);
  expect(toasts).toEqual([SAVE]);
  // Once, by the write itself.
  failing.clear();
  failing.add("records.reorder");
  await reorderTo(app, { owner: onTopic, projectId: project }, 1);
  expect(toasts).toEqual([SAVE, SAVE]);
});

test("the branches of a folder that git does not list", async () => {
  const { store, draw, failing, toasts, settle } = await world();
  const { project, onProject } = levels(store);
  const { dir } = new TestRepo();
  const id = folders.addFolder(store, { owner: onProject, path: dir }, "human");
  folders.setActiveFolder(store, { owner: onProject, folderId: id }, "human");
  failing.add("git.branches");
  const { FoldersDialog } = await import("../src/renderer/folders/dialog.tsx");
  await draw(<FoldersDialog start="branch" owner={onProject} projectId={project} onClose={() => {}} />);
  for (let i = 0; i < 40 && toasts.length === 0; i++) await settle();
  expect(toasts).toEqual(["Git refused, and nothing was changed: "]);
});

function Commands({ use }: { use: () => void }) {
  use();
  return null;
}

test("the contacts to go to", async () => {
  const { draw, failing, toasts, settle } = await world();
  const { useAppCommands } = await import("../src/renderer/commands/app-commands.ts");
  const { runCommand } = await import("../src/renderer/commands/use-commands.ts");
  const { VaultProvider } = await import("../src/renderer/vault/provider.tsx");
  await draw(
    <VaultProvider>
      <Commands use={useAppCommands} />
    </VaultProvider>,
  );
  failing.add("people.contacts");
  await act(async () => runCommand("go.contact", null));
  await settle();
  expect(toasts).toEqual(["Could not open this page"]);
});
