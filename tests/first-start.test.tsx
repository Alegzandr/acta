// @vitest-environment jsdom
/** What the first project and the first notes go through. */
import fs from "node:fs";
import path from "node:path";
import { act } from "react";
import { expect, test, vi } from "vitest";
import * as notes from "../src/core/store/notes.ts";
import * as questions from "../src/core/store/questions.ts";
import * as records from "../src/core/store/records.ts";
import { PreferencesFile } from "../src/main/preferences.ts";
import { languageOf } from "../src/shared/preferences.ts";
import { levels, tempDir } from "./helpers.ts";
import { press, type, world } from "./page.tsx";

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
  const pickFolder = vi.fn(async (): Promise<string | null> => tempDir());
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
  // Nothing is chosen the first time.
  pickFolder.mockResolvedValueOnce(null);
  await act(async () => runCommand("go.project", null));
  await settle();
  expect([pickFolder.mock.calls.length, go.mock.calls.length]).toEqual([1, 0]);
  await act(async () => runCommand("capture", null));
  await settle();
  expect(pickFolder).toHaveBeenCalledTimes(2);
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

test("a new project takes its folder, or the name typed", async () => {
  const { store, draw, settle } = await world();
  const { useNewRecords } = await import("../src/renderer/workbench/new-records.ts");
  const { PickLayer } = await import("../src/renderer/pick.tsx");
  let open = () => {};
  await draw(
    <>
      <Commands
        use={() => {
          open = useNewRecords().newProject;
        }}
      />
      <PickLayer />
    </>,
  );
  await act(async () => open());
  await settle();
  const options = () => [...document.querySelectorAll("[role=option]")].map(({ textContent }) => textContent);
  const field = () => document.querySelector<HTMLInputElement>("[role=combobox]");
  expect(options()).toEqual(["Choose a folder"]);
  // Its letters are in "Choose a folder" too.
  await type(field(), "Code");
  await settle();
  expect(options()).toEqual(["Code"]);
  await press(field(), "Enter");
  await settle();
  expect(records.trees(store).map(({ project }) => project.title)).toEqual(["Code"]);
});

test("the project worked on is one that was opened, or the only one", async () => {
  const { store, draw } = await world();
  const { project } = levels(store);
  const { reload } = await import("../src/renderer/data.ts");
  const { useActiveProject, useProjectWorkedOn } = await import("../src/renderer/places.ts");
  let seen: (number | null)[] = [];
  const use = () => {
    seen = [useProjectWorkedOn(), useActiveProject()];
  };
  const { close } = await draw(<Commands use={use} />);
  expect(seen).toEqual([project, project]);
  await close();
  records.createProject(store, { title: "Other" }, "human");
  reload();
  await draw(<Commands use={use} />);
  // The first of the tree will do for a view, not for where a secret goes.
  expect(seen).toEqual([null, project]);
});

test("a late question counts as overdue, and leads to the questions", async () => {
  const { store, app, draw, settle } = await world();
  const { reload } = await import("../src/renderer/data.ts");
  const go = vi.spyOn(app, "go");
  const { project, onProject, onLoose } = levels(store);
  questions.ask(store, { owner: onLoose, text: "Which agency goes first?", expectedOn: "2026-01-05" }, "human");
  questions.ask(store, { owner: onLoose, text: "Who signs?" }, "human");
  const { useOverview } = await import("../src/renderer/record/use-overview.tsx");
  let figures: ReturnType<typeof useOverview>["figures"] = [];
  const view = { chip: null, filter: "open", sort: null } as never;
  const onFilter = vi.fn();
  const use = () => {
    figures = useOverview({ owner: onProject as never, projectId: project, view, onFilter }).figures;
  };
  await draw(<Commands use={use} />);
  const figure = (id: string) => figures.find((one) => one.id === id);
  expect(figure("overdue")?.value).toBe(1);
  expect(figure("questions")).toMatchObject({ value: 2, badge: { text: "1 overdue" } });
  figure("overdue")?.onOpen?.();
  expect([go.mock.calls.length, onFilter.mock.calls.length]).toEqual([1, 0]);
  // With a late topic, the table shows it.
  records.setDue(store, { record: onLoose, dueOn: "2026-01-05" }, "human");
  await act(async () => reload());
  await settle();
  expect(figure("overdue")?.value).toBe(2);
  figure("overdue")?.onOpen?.();
  expect([go.mock.calls.length, onFilter.mock.calls.length]).toEqual([1, 1]);
});

test("the first window makes a project from a name alone", async () => {
  const { store, draw, settle } = await world();
  const { NoPage } = await import("../src/renderer/pages/first-run.tsx");
  const { PickLayer } = await import("../src/renderer/pick.tsx");
  await draw(
    <>
      <NoPage />
      <PickLayer />
    </>,
  );
  await settle();
  const button = [...document.querySelectorAll("button")].find((b) => b.textContent === "Without a folder…");
  await act(async () => button?.click());
  await settle();
  await type(document.querySelector("input") as HTMLInputElement, "Audit");
  await press(document.querySelector("input"), "Enter");
  await settle();
  expect(records.projects(store).map(({ title }) => title)).toEqual(["Audit"]);
});

test("the first start asks for one agent of the three, not for Claude Code", async () => {
  const { draw, app } = await world();
  const { setups } = await import("../src/renderer/settings/state.ts");
  const { NoPage } = await import("../src/renderer/pages/first-run.tsx");
  const setUp = { check: { files: true, plugin: true, rule: true }, checked: true, busy: false, cli: null };
  const absent = { ...setUp, check: { files: true, plugin: false, rule: false } };
  let found = setUp;
  let answer = false;
  const check = vi.fn(async () => {
    if (answer) setups.set({ claude: found });
  });
  Object.assign(window, {
    acta: new Proxy(window.acta, {
      get: (all, name) => (name === "agents" ? { check } : Reflect.get(all, name)),
    }),
  });
  const setPreferences = vi.spyOn(app, "setPreferences");
  const { host, render } = await draw(<NoPage />);
  const choices = () => [...host.querySelectorAll<HTMLElement>("[role=radio]")];
  expect(choices().map((one) => one.textContent)).toEqual(["Claude Code", "Codex", "Gemini"]);
  expect(check).toHaveBeenCalledTimes(1);
  // Chosen before the check answered, and Acta is in Claude Code: only Settings, which says what goes, takes it out.
  answer = true;
  await act(async () => choices()[1]?.click());
  expect(setPreferences).not.toHaveBeenCalled();
  expect(choices()).toEqual([]);
  found = absent;
  await act(async () => setups.set({ claude: found }));
  await render(<NoPage />);
  await act(async () => choices()[1]?.click());
  expect(setPreferences).toHaveBeenCalledWith({ providers: ["codex"] });
});
