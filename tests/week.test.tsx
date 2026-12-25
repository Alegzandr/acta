// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { describe, expect, test } from "vitest";
import { addDays, type IsoDate, today } from "../src/core/date.ts";
import type { Owner } from "../src/core/model.ts";
import * as questions from "../src/core/store/questions.ts";
import * as records from "../src/core/store/records.ts";
import type { Store } from "../src/core/store/store.ts";
import { openStore, trash } from "./helpers.ts";
import { button, click, press, world } from "./page.tsx";

function WithHook({ hook: useIt, children }: { hook(): void; children: ReactNode }) {
  useIt();
  return children;
}

const now = today();
const inDays = (n: number) => addDays(now, n);

function seeded(store: Store) {
  const project = (title: string) => records.createProject(store, { title }, "human");
  const [town, bank] = [project("Mairie"), project("Banque")];
  const epicId = records.createEpic(store, { projectId: town, title: "Accueil" }, "human");
  const due = (record: Owner, on: IsoDate) => records.setDue(store, { record, dueOn: on }, "human");
  const topic = (projectId: number, title: string, on: number | null, status: "planned" | "done" = "planned") => {
    const id = records.createTopic(store, { projectId, title, status }, "human");
    if (on !== null) due({ level: "topic", id }, inDays(on));
    return id;
  };
  const ask = (owner: Owner, text: string, on: number | null) =>
    questions.ask(store, { owner, text, expectedOn: on === null ? null : inDays(on) }, "human");
  due({ level: "epic", id: epicId }, inDays(7));
  due({ level: "project", id: bank }, inDays(-1));
  const topics = {
    late: topic(bank, "Late", -3),
    today: topic(town, "Today", 0),
    nextWeek: topic(town, "In 8 days", 8),
    done: topic(town, "Done", -5, "done"),
    undated: topic(bank, "Undated", null),
  };
  const asked = {
    late: ask({ level: "project", id: town }, "Late?", -4),
    soon: ask({ level: "topic", id: topics.today }, "Tomorrow?", 1),
    far: ask({ level: "project", id: bank }, "In a month?", 30),
    undated: ask({ level: "project", id: town }, "Some day?", null),
  };
  questions.answer(store, { id: ask({ level: "project", id: town }, "Answered?", -9), answer: "Yes" }, "human");
  return { town, bank, epicId, topics, asked };
}

test("the open questions of every project, by date, without those of a project in the trash", () => {
  const store = openStore();
  const { asked, bank } = seeded(store);
  const ids = () => questions.openQuestions(store).map(({ id }) => id);
  expect(ids()).toEqual([asked.late, asked.soon, asked.far, asked.undated]);
  trash(store, "projects", bank);
  expect(ids()).toEqual([asked.late, asked.soon, asked.undated]);
});

describe("the page", () => {
  const titles = (section: string) =>
    [...document.querySelectorAll(`section[aria-label="${section}"] .a-item-text`)].map((one) => one.textContent);

  test("lists what is late, due and awaited of all projects, each once", async () => {
    const page = await world();
    const { topics } = seeded(page.store);
    const went: unknown[] = [];
    page.app.go = (route) => void went.push(route);
    const { WeekPage } = await import("../src/renderer/pages/week.tsx");
    await page.draw(<WeekPage />);
    expect(titles("Late")).toEqual(["Late?", "Late", "Banque"]);
    expect(titles("Next 7 days")).toEqual(["Today", "Tomorrow?", "Accueil"]);
    expect(titles("Other answers awaited")).toEqual(["In a month?", "Some day?"]);
    expect(document.querySelector(".a-head")?.textContent).toContain("3 late, 3 in the next 7 days");

    const row = document.querySelector<HTMLElement>(`[data-focus="record:T-${topics.late}"]`);
    expect(row?.textContent).toContain("Banque");
    await click(row);
    await click(button("Today"));
    expect(went).toEqual([
      { page: "topic", id: topics.late },
      { page: "topic", id: topics.today },
    ]);
  });

  test("the row that goes gives the keyboard to the next, and one renamed takes it back", async () => {
    const page = await world();
    const { topics, bank } = seeded(page.store);
    const { WeekPage } = await import("../src/renderer/pages/week.tsx");
    const commands = await import("../src/renderer/commands/use-commands.ts");
    const { useRowKeys } = await import("../src/renderer/list-keys.ts");
    await page.draw(
      <WithHook hook={useRowKeys}>
        <WeekPage />
      </WithHook>,
    );
    const run = async (id: string) => {
      await act(async () => commands.runCommand(id));
      await page.settle();
    };
    const focused = () => (document.activeElement as HTMLElement).dataset.focus;
    await act(async () => document.querySelector<HTMLElement>(`[data-focus="record:T-${topics.late}"]`)?.focus());
    await run("record.rename");
    expect((document.activeElement as HTMLInputElement).value).toBe("Late");
    await press(document.activeElement, "Escape");
    await page.settle();
    expect(focused()).toBe(`record:T-${topics.late}`);
    await run("record.status.done");
    expect(titles("Late")).toEqual(["Late?", "Banque"]);
    expect(focused()).toBe(`record:P-${bank}`);
    // The sections are one list.
    await press(document.activeElement, "ArrowDown");
    expect(focused()).toBe(`record:T-${topics.today}`);
  });

  test("says so when nothing is dated or asked", async () => {
    const page = await world();
    records.createProject(page.store, { title: "Mairie" }, "human");
    const { WeekPage } = await import("../src/renderer/pages/week.tsx");
    await page.draw(<WeekPage />);
    expect(document.querySelector(".a-state")?.textContent).toContain("Nothing late");
  });
});
