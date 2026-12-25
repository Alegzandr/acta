// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { act } from "react";
import { expect, test, vi } from "vitest";
import { addFolder } from "../src/core/store/folders.ts";
import { createProject, createTopic } from "../src/core/store/records.ts";
import type { Route } from "../src/shared/route.ts";
import { tempDir } from "./helpers.ts";
import { click, world } from "./page.tsx";

function folderWith(...files: string[]): string {
  const dir = fs.realpathSync(tempDir());
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), "one\n");
  }
  return dir;
}

/** The disk answers when it can: nothing says how long that takes. */
const until = (check: () => void) =>
  vi.waitFor(
    async () => {
      // What came is drawn when `act` ends.
      await act(async () => {});
      check();
    },
    { timeout: 5_000, interval: 20 },
  );

test("a file that a decision names opens at its line, and one that is not there stays a word", async () => {
  const { store, app, calls, draw } = await world();
  const project = createProject(store, { title: "Meridel" }, "human");
  const folder = addFolder(
    store,
    { owner: { level: "project", id: project }, path: folderWith("src/webhook.ts", "src/queue.ts") },
    "human",
  );
  const went: Route[] = [];
  app.go = (route) => void went.push(route);
  const { Markdown } = await import("../src/renderer/markdown.tsx");
  const { wantedLine } = await import("../src/renderer/repo/state.ts");
  const page = await draw(
    <>
      <Markdown projectId={project} text={"Retry in `src/webhook.ts:42`, not in `src/gone.ts`."} />
      <Markdown projectId={project} text="As src/queue.ts does, and/or [the queue](src/queue.ts)." />
      <Markdown text="No project: src/queue.ts." />
    </>,
  );
  await until(() => expect(page.host.querySelectorAll("[data-path]")).toHaveLength(3));
  const links = [...page.host.querySelectorAll<HTMLElement>("[data-path]")];
  expect(links.map(({ textContent }) => textContent)).toEqual(["src/webhook.ts:42", "src/queue.ts", "the queue"]);
  expect(page.host.textContent).toContain("As src/queue.ts does, and/or the queue.");
  // One question for the whole page.
  expect(calls.filter(({ name }) => name === "files.named")).toHaveLength(1);

  await click(links[0]);
  const route = { page: "file", folder, path: "src/webhook.ts", from: `P-${project}` };
  expect(went).toEqual([route]);
  expect(wantedLine.get()).toEqual({ route, line: 42 });
  await click(links[1]);
  expect(wantedLine.get()).toBeNull();
});

test("a file made while the page is open becomes a link once the window is back", async () => {
  const { store, draw } = await world();
  const project = createProject(store, { title: "Meridel" }, "human");
  const dir = folderWith("a.ts");
  addFolder(store, { owner: { level: "project", id: project }, path: dir }, "human");
  const { Markdown } = await import("../src/renderer/markdown.tsx");
  const { host } = await draw(<Markdown projectId={project} text="a.ts, then b.ts" />);
  const links = () => [...host.querySelectorAll("[data-path]")].map(({ textContent }) => textContent);
  await until(() => expect(links()).toEqual(["a.ts"]));
  fs.writeFileSync(path.join(dir, "b.ts"), "");
  window.dispatchEvent(new Event("focus"));
  await until(() => expect(links()).toEqual(["a.ts", "b.ts"]));
});

test("a line goes to the page that asked for it, and a file without lines leaves none waiting", async () => {
  const { store, draw } = await world();
  vi.stubGlobal("Highlight", class {});
  vi.stubGlobal("CSS", { highlights: new Map(), escape: (text: string) => text });
  const project = createProject(store, { title: "Meridel" }, "human");
  const dir = folderWith("a.txt");
  fs.writeFileSync(path.join(dir, "empty.txt"), "");
  const folder = addFolder(store, { owner: { level: "project", id: project }, path: dir }, "human");
  const { FilePage } = await import("../src/renderer/repo/file.tsx");
  const { wantedLine } = await import("../src/renderer/repo/state.ts");
  const at = (file: string, from: string) => ({ page: "file", folder, path: file, from }) as const;
  wantedLine.set({ route: at("a.txt", "T-2"), line: 1 });
  const beside = await draw(<FilePage route={at("a.txt", "T-1")} />);
  expect(beside.host.querySelector("[data-marked]")).toBeNull();
  const page = await draw(<FilePage route={at("a.txt", "T-2")} />);
  await until(() => expect(page.host.querySelector("[data-marked]")?.getAttribute("data-row")).toBe("0"));
  expect(beside.host.querySelector("[data-marked]")).toBeNull();
  expect(wantedLine.get()).toBeNull();
  wantedLine.set({ route: at("empty.txt", "T-1"), line: 3 });
  await draw(<FilePage route={at("empty.txt", "T-1")} />);
  await until(() => expect(wantedLine.get()).toBeNull());
});

test("a topic looks in its own folder first", async () => {
  const { store, app, draw } = await world();
  const project = createProject(store, { title: "Meridel" }, "human");
  const topic = createTopic(store, { projectId: project, title: "Webhooks" }, "human");
  addFolder(store, { owner: { level: "project", id: project }, path: folderWith("a.ts") }, "human");
  const own = addFolder(store, { owner: { level: "topic", id: topic }, path: folderWith("a.ts") }, "human");
  const go = vi.fn();
  Object.assign(app, { go, route: { page: "topic", id: topic } });
  const { Markdown } = await import("../src/renderer/markdown.tsx");
  const { host } = await draw(<Markdown projectId={project} text="`a.ts`" />);
  await until(() => expect(host.querySelector("[data-path]")).not.toBeNull());
  await click(host.querySelector("[data-path]"));
  expect(go).toHaveBeenCalledWith({ page: "file", folder: own, path: "a.ts", from: `T-${topic}` });
});
