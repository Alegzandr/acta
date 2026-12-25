// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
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
  const links = [...page.host.querySelectorAll<HTMLElement>("[data-path]")];
  expect(links.map(({ textContent }) => textContent)).toEqual(["src/webhook.ts:42", "src/queue.ts", "the queue"]);
  expect(page.host.textContent).toContain("As src/queue.ts does, and/or the queue.");
  // One question for the whole page.
  expect(calls.filter(({ name }) => name === "files.named")).toHaveLength(1);

  await click(links[0]);
  expect(went).toEqual([{ page: "file", folder, path: "src/webhook.ts", from: `P-${project}` }]);
  expect(wantedLine.get()).toEqual({ folder, path: "src/webhook.ts", line: 42 });
  await click(links[1]);
  expect(wantedLine.get()).toBeNull();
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
  await click(host.querySelector("[data-path]"));
  expect(go).toHaveBeenCalledWith({ page: "file", folder: own, path: "a.ts", from: `T-${topic}` });
});
