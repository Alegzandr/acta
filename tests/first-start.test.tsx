// @vitest-environment jsdom
/** What the first project and the first notes go through. */
import fs from "node:fs";
import path from "node:path";
import { act } from "react";
import { expect, test, vi } from "vitest";
import * as notes from "../src/core/store/notes.ts";
import { PreferencesFile } from "../src/main/preferences.ts";
import { languageOf } from "../src/shared/preferences.ts";
import { levels, tempDir } from "./helpers.ts";
import { world } from "./page.tsx";

test("a first start speaks the system's language, when Acta does", () => {
  expect(languageOf(["fr-CA", "en-US"])).toBe("fr");
  expect(languageOf(["de-DE", "fr", "en"])).toBe("fr");
  expect(languageOf(["fil-PH"])).toBe("en");
  expect(languageOf([])).toBe("en");
});

test("only an install without preferences is new", () => {
  const dir = tempDir();
  expect(new PreferencesFile(dir).isNew).toBe(true);
  fs.writeFileSync(path.join(dir, "preferences.json"), "damaged");
  expect(new PreferencesFile(dir).isNew).toBe(false);
});

function Commands({ use }: { use: () => void }) {
  use();
  return null;
}

test("without a project, capture and the list of projects choose the first folder", async () => {
  const { draw, app, settle } = await world();
  const go = vi.spyOn(app, "go");
  const pickFolder = vi.fn(async () => tempDir());
  // The bridge of the tests makes its parts up: this one is set on it.
  Object.assign(window, {
    acta: new Proxy(window.acta, { get: (all, name) => (name === "pickFolder" ? pickFolder : Reflect.get(all, name)) }),
  });
  const { useAppCommands } = await import("../src/renderer/commands/app-commands.ts");
  const { runCommand } = await import("../src/renderer/commands/use-commands.ts");
  const { VaultProvider } = await import("../src/renderer/vault/provider.tsx");
  await draw(
    <VaultProvider>
      <Commands use={useAppCommands} />
    </VaultProvider>,
  );
  await settle();
  await act(async () => runCommand("capture", null));
  await settle();
  expect(pickFolder).toHaveBeenCalledTimes(1);
  expect(go).toHaveBeenCalledWith({ page: "inbox", id: 1 });
});

test("a topic made from a note is named, and opens from there only", async () => {
  const { store, app, toasts } = await world();
  const go = vi.spyOn(app, "go");
  const { project } = levels(store);
  const id = notes.addNote(store, { projectId: project, text: "Extend the customer table" }, "human");
  const { file } = await import("../src/renderer/inbox/actions.ts");
  await file(app, notes.note(store, id), { kind: "topic", epicId: null });
  expect(go).not.toHaveBeenCalled();
  expect(toasts).toEqual([expect.stringMatching(/^Filed as T-\d+ Extend the customer table$/)]);
});
