// @vitest-environment jsdom
import { act } from "react";
import { expect, test } from "vitest";
import * as records from "../src/core/store/records.ts";
import { levels } from "./helpers.ts";
import { type, world } from "./page.tsx";

const DEV = { name: "Dev", url: "https://dev.example.com/" };
const TEST = { name: "Test", url: "https://test.example.com/" };

test("on the page: added, opened, renamed, moved and deleted, each undone", async () => {
  const page = await world();
  const { store } = page;
  const { project } = levels(store);
  const { ProjectPage } = await import("../src/renderer/pages/project.tsx");
  const commands = await import("../src/renderer/commands/use-commands.ts");
  await page.draw(<ProjectPage id={project} />);
  const now = () => records.project(store, project).links;
  const linkOf = (at: number) => document.querySelector<HTMLElement>(`[data-link="${at}"]`) as HTMLElement;
  const run = async (id: string) => {
    await act(async () => commands.commandsAt(document.activeElement).get(id)?.run());
    await page.settle();
  };
  const fill = (at: number, text: string) => type(document.querySelectorAll("dialog input")[at] ?? null, text);
  const submit = async () => {
    await act(async () => document.querySelector<HTMLFormElement>("dialog form")?.requestSubmit());
    await page.settle();
  };

  await run("project.link_add");
  await fill(0, "javascript:alert(1)");
  await submit();
  expect(document.querySelector("dialog [role=alert]")).not.toBeNull();
  expect(now()).toEqual([]);
  await fill(0, "dev.example.com");
  await fill(1, "Dev");
  await submit();
  expect(document.querySelector("dialog")).toBeNull();
  expect(now()).toEqual([DEV]);
  // The button it came from is gone: the keyboard is on what it made.
  expect(document.activeElement).toBe(linkOf(0));
  await run("project.link_add");
  await fill(0, `${TEST.url}${"x".repeat(2_300)}`);
  await submit();
  expect(document.querySelector("dialog [role=alert]")?.textContent).toMatch(/longer than 2,000/);
  // Short as typed, too long as an address.
  await fill(0, `${TEST.url}${"é".repeat(500)}`);
  await submit();
  expect(document.querySelector("dialog [role=alert]")?.textContent).toMatch(/longer than 2,000/);
  await fill(0, "https://old.example.com/");
  await submit();
  await act(async () => linkOf(1).focus());
  // Named by its host: the name follows the address.
  await run("record.rename");
  await fill(0, TEST.url);
  await submit();
  expect(now()[1]).toEqual({ ...TEST, name: "test.example.com" });

  await act(async () => linkOf(0).click());
  expect(page.opened).toEqual([DEV.url]);

  // With the focus on a link, its keys are its own and never the page's.
  await act(async () => linkOf(1).focus());
  await run("record.rename");
  await fill(1, "Test");
  await submit();
  expect(now()).toEqual([DEV, TEST]);

  await act(async () => void linkOf(1).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 })));
  const items = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")];
  await act(async () => items.find((item) => item.textContent === "Move left")?.click());
  await page.settle();
  expect(now()).toEqual([TEST, DEV]);

  await act(async () => linkOf(0).focus());
  await run("record.delete");
  expect(now()).toEqual([DEV]);
  expect(document.activeElement).toBe(linkOf(0));

  const { undo, undoFrom } = await import("../src/renderer/undo.ts");
  undoFrom(page.app, project);
  const back = async () => {
    await act(async () => undo());
    await page.settle();
    return now().map(({ name }) => name);
  };
  expect(await back()).toEqual(["Test", "Dev"]);
  expect(await back()).toEqual(["Dev", "Test"]);
  expect(await back()).toEqual(["Dev", "test.example.com"]);
  expect(await back()).toEqual(["Dev", "old.example.com"]);
  expect(await back()).toEqual(["Dev"]);
  // Twice before the page is drawn again: one change, and the keyboard on what adds a link.
  await act(async () => linkOf(0).focus());
  const gone = commands.commandsAt(document.activeElement).get("record.delete");
  await act(async () => {
    gone?.run();
    gone?.run();
  });
  await page.settle();
  expect(document.activeElement?.textContent).toBe("Link");
  expect(await back()).toEqual(["Dev"]);

  // The page still shows the list as it was: a change made on it takes nothing back.
  records.setLinks(store, { projectId: project, links: [TEST] }, "human");
  await act(async () => linkOf(0).focus());
  await run("record.delete");
  expect(now()).toEqual([TEST]);
  await page.agent(() => records.setLinks(store, { projectId: project, links: [] }, "human"));
  records.setLinks(store, { projectId: project, links: [DEV] }, "human");
  await page.agent(() => {});
  expect(await back()).toEqual([]);
});

test("a dialog left open while the links change loses none of them", async () => {
  const page = await world();
  const { store } = page;
  const { project } = levels(store);
  const PROD = { name: "Prod", url: "https://prod.example.com/" };
  const set = (links: (typeof DEV)[]) => records.setLinks(store, { projectId: project, links }, "human");
  set([DEV, TEST, PROD]);
  const { ProjectPage } = await import("../src/renderer/pages/project.tsx");
  const commands = await import("../src/renderer/commands/use-commands.ts");
  await page.draw(<ProjectPage id={project} />);
  const names = () => records.project(store, project).links.map(({ name }) => name);
  const run = async (id: string) => {
    await act(async () => commands.commandsAt(document.activeElement).get(id)?.run());
    await page.settle();
  };
  const fill = (at: number, text: string) => type(document.querySelectorAll("dialog input")[at] ?? null, text);
  const submit = async () => {
    await act(async () => document.querySelector<HTMLFormElement>("dialog form")?.requestSubmit());
    await page.settle();
  };

  await act(async () => document.querySelector<HTMLElement>('[data-link="1"]')?.focus());
  await run("record.rename");
  await page.agent(() => set([TEST, PROD]));
  await fill(1, "Test 2");
  await submit();
  expect(names()).toEqual(["Test 2", "Prod"]);

  // The page does not know yet: refused, said, and kept by the second try.
  await run("project.link_add");
  await fill(0, DEV.url);
  await fill(1, "Dev");
  set([TEST, PROD, { ...DEV, name: "Extra" }]);
  await submit();
  expect(names()).toEqual(["Test", "Prod", "Extra"]);
  expect(document.querySelector("dialog [role=alert]")?.textContent).toMatch(/changed in the meantime/);
  await page.agent(() => {});
  await submit();
  expect(document.querySelector("dialog")).toBeNull();
  expect(names()).toEqual(["Test", "Prod", "Extra", "Dev"]);

  await run("project.link_add");
  await fill(0, "https://one-more.example.com/");
  await page.agent(() => set(Array.from({ length: 30 }, (_, i) => ({ ...DEV, name: `Site ${i}` }))));
  await submit();
  expect(document.querySelector("dialog [role=alert]")?.textContent).toMatch(/already has 30 links/);
  expect(names()).toHaveLength(30);
});
