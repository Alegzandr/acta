// @vitest-environment jsdom
/** A name typed in its place, whatever takes its field away. */
import { act, StrictMode } from "react";
import { expect, test } from "vitest";
import * as records from "../src/core/store/records.ts";
import { moveToTrash } from "../src/core/store/trash.ts";
import { levels } from "./helpers.ts";
import { button, click, press, type, world } from "./page.tsx";

const field = () => document.querySelector<HTMLInputElement>(".a-title-edit");

/** The page of a topic, with its title being typed. */
async function naming() {
  const page = await world();
  const ids = levels(page.store);
  const { TopicPage } = await import("../src/renderer/pages/topic.tsx");
  const drawn = await page.draw(
    <StrictMode>
      <TopicPage id={ids.topic} />
    </StrictMode>,
  );
  await act(async () => {
    const title = [...document.querySelectorAll("h1 span")].find((one) => one.textContent === "Embed the terminal");
    title?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  });
  expect(field()?.value).toBe("Embed the terminal");
  const written = () => page.calls.filter(({ name }) => name === "records.updateTopic").length;
  return { ...page, ...ids, close: drawn.close, title: () => records.topic(page.store, ids.topic).title, written };
}

test("a name typed is kept once when its page goes by a key", async () => {
  const { close, title, written } = await naming();
  await type(field(), "The terminal");
  await close();
  expect([title(), written()]).toEqual(["The terminal", 1]);
});

test("nothing is written for a page that goes after a blur, Enter, Esc, or with nothing typed", async () => {
  for (const end of ["blur", "Enter", "Escape", "nothing"]) {
    const { close, title, written } = await naming();
    if (end !== "nothing") await type(field(), "The terminal");
    if (end === "blur") await act(async () => field()?.blur());
    else if (end !== "nothing") await press(field(), end);
    const before = written();
    await close();
    expect([end, title(), written() - before]).toEqual([
      end,
      end === "blur" || end === "Enter" ? "The terminal" : "Embed the terminal",
      0,
    ]);
  }
});

test("a name typed is kept when Acta ends, and nothing is said of a record that is gone", async () => {
  const one = await naming();
  await type(field(), "The terminal");
  window.dispatchEvent(new Event("beforeunload"));
  await one.settle();
  expect([one.title(), field()]).toEqual(["The terminal", null]);

  const two = await naming();
  await type(field(), "The terminal");
  await two.agent(() => moveToTrash(two.store, { kind: "topic", id: two.topic }, "claude"));
  await two.close();
  expect(two.toasts).toEqual([]);
});

test("a new topic typed is made when its page goes by a key", async () => {
  const { store, draw } = await world();
  const { project } = levels(store);
  const { ProjectPage } = await import("../src/renderer/pages/project.tsx");
  const drawn = await draw(<ProjectPage id={project} />);
  await click(button("New topic"));
  await type(field(), "Backups");
  await drawn.close();
  expect(records.trees(store)[0]?.looseTopics.map(({ title }) => title)).toContain("Backups");
});
