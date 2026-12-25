// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { addDays, type IsoDate, today } from "../src/core/date.ts";
import type { Owner } from "../src/core/model.ts";
import { questionPlaces } from "../src/core/store/drafts.ts";
import * as questions from "../src/core/store/questions.ts";
import * as records from "../src/core/store/records.ts";
import type { Store } from "../src/core/store/store.ts";
import { openStore, trash } from "./helpers.ts";
import { button, click, press, type, world } from "./page.tsx";

function WithHook({ hook: useIt, children }: { hook(): void; children: ReactNode }) {
  useIt();
  return children;
}

afterEach(() => void vi.restoreAllMocks());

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
  due({ level: "project", id: bank }, inDays(-2));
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

  test("puts the most pressing topics of a day first, and says how pressing they are", async () => {
    const page = await world();
    const { town, topics } = seeded(page.store);
    for (const priority of ["low", "critical"] as const) {
      const id = records.createTopic(page.store, { projectId: town, title: priority, priority }, "human");
      records.setDue(page.store, { record: { level: "topic", id }, dueOn: inDays(0) }, "human");
    }
    const { WeekPage } = await import("../src/renderer/pages/week.tsx");
    await page.draw(<WeekPage />);
    expect(titles("Next 7 days").slice(0, 3)).toEqual(["critical", "low", "Today"]);
    const badges = () => [...document.querySelectorAll(".a-badge[data-tone=danger]")].map((one) => one.textContent);
    expect(badges()).toContain("Critical");
    await page.agent(() => records.updateTopic(page.store, topics.today, { priority: "high" }, "claude"));
    expect(titles("Next 7 days").slice(0, 3)).toEqual(["critical", "Today", "low"]);
  });

  test("the row that goes gives the keyboard to the next, and one renamed takes it back", async () => {
    const page = await world();
    const { topics, bank } = seeded(page.store);
    const { WeekPage } = await import("../src/renderer/pages/week.tsx");
    const commands = await import("../src/renderer/commands/use-commands.ts");
    const { useRowKeys } = await import("../src/renderer/list-keys.ts");
    // As Chromium does and jsdom does not: said while the row is still there.
    const { removeChild } = Node.prototype;
    vi.spyOn(Node.prototype, "removeChild").mockImplementation(function <T extends Node>(this: Node, child: T): T {
      const at = document.activeElement;
      if (at !== document.body && child.contains(at)) at?.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
      return removeChild.call(this, child) as T;
    });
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
    // Late now, and still between the same two rows.
    await page.agent(() =>
      records.setDue(page.store, { record: { level: "topic", id: topics.today }, dueOn: inDays(-1) }, "claude"),
    );
    expect(titles("Late")).toEqual(["Late?", "Banque", "Today"]);
    expect(focused()).toBe(`record:T-${topics.today}`);
  });

  test("a question being corrected stays where it is, and comes back open", async () => {
    const page = await world();
    const { asked, town } = seeded(page.store);
    const { WeekPage } = await import("../src/renderer/pages/week.tsx");
    const drawn = await page.draw(<WeekPage />);
    const field = () => document.querySelector<HTMLTextAreaElement>(".a-question-text");
    await click(document.querySelector(`[data-focus="question:${asked.late}"]`));
    await page.settle();
    const editor = field();
    await type(editor, "Late, really?");
    await page.agent(() => questions.setExpected(page.store, { id: asked.late, expectedOn: inDays(3) }, "claude"));
    expect(field()).toBe(editor);
    expect(editor?.closest("section")?.getAttribute("aria-label")).toBe("Late");
    await drawn.close();
    expect(questionPlaces(page.store)).toEqual([`P-${town}`]);
    await page.draw(<WeekPage />);
    await page.settle();
    expect(field()?.value).toBe("Late, really?");
    expect(field()?.closest("section")?.getAttribute("aria-label")).toBe("Next 7 days");
    await act(async () => field()?.focus());
    await press(field(), "Escape");
    await new Promise((done) => setTimeout(done, 60));
    expect(field()).toBeNull();
    expect((document.activeElement as HTMLElement).dataset.focus).toBe(`question:${asked.late}`);
  });

  test("a long section shows its first hundred", async () => {
    const page = await world();
    const { town } = seeded(page.store);
    for (let i = 0; i < 100; i++)
      questions.ask(page.store, { owner: { level: "project", id: town }, text: `Q ${i}?` }, "human");
    const { WeekPage } = await import("../src/renderer/pages/week.tsx");
    await page.draw(<WeekPage />);
    expect(titles("Other answers awaited")).toHaveLength(100);
    await click(button("Show all 102"));
    expect(titles("Other answers awaited")).toHaveLength(102);
  });

  test("says so when nothing is dated or asked", async () => {
    const page = await world();
    records.createProject(page.store, { title: "Mairie" }, "human");
    const { WeekPage } = await import("../src/renderer/pages/week.tsx");
    await page.draw(<WeekPage />);
    expect(document.querySelector(".a-state")?.textContent).toContain("Nothing late");
  });
});
