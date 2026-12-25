// @vitest-environment jsdom
/** With the focus on a row, every command of a record is for that row: never some for it and some for the page. */
import { act } from "react";
import { expect, test } from "vitest";
import * as people from "../src/core/store/people.ts";
import * as records from "../src/core/store/records.ts";
import { COMMANDS } from "../src/renderer/commands/registry.ts";
import { NO_RECORD } from "../src/renderer/tree/model.ts";
import { levels } from "./helpers.ts";
import { press, world } from "./page.tsx";

const OF_RECORD = COMMANDS.map(({ id }) => id).filter((id) => id.startsWith("record."));

/** The page of an epic, with the focus on its topic. Both have a date and someone to report to. */
async function onRow() {
  const page = await world();
  const { store } = page;
  const { epic, topic, project } = levels(store);
  const to = people.createContact(store, { name: "Alexandre", level: { projectId: project, epicId: null } }, "human");
  for (const record of [
    { level: "epic", id: epic },
    { level: "topic", id: topic },
  ] as const) {
    records.setDue(store, { record, dueOn: "2026-12-24" }, "human");
    people.reportToPicked(store, { record: { kind: record.level, id: record.id }, to }, "human");
  }
  const { EpicPage } = await import("../src/renderer/pages/project.tsx");
  const commands = await import("../src/renderer/commands/use-commands.ts");
  await page.draw(<EpicPage id={epic} />);
  const row = document.querySelector<HTMLElement>(`[data-focus="topic:${topic}"]`);
  await act(async () => row?.focus());
  const run = async (id: string) => {
    const handler = commands.commandsAt(document.activeElement).get(id);
    // From the palette, the focus is back on the row when it runs.
    await act(async () => handler?.run());
    await page.settle();
  };
  return { ...page, project, epic, topic, row, run, commands };
}

test("a focused row answers each of them itself", async () => {
  const { row, commands } = await onRow();
  const [ofRow, ofPage] = [commands.commandsAt(row), commands.commandsAt(null)];
  expect(OF_RECORD.length).toBeGreaterThan(10);
  for (const id of OF_RECORD) {
    expect([id, ofRow.get(id) !== undefined]).toEqual([id, true]);
    expect([id, ofRow.get(id) === ofPage.get(id)]).toEqual([id, false]);
  }
});

test("Copy id, the status, the date and the report are those of the row", async () => {
  const { store, run, epic, topic, copied, commands, row } = await onRow();
  await run("record.copy_id");
  expect(copied).toEqual([`T-${topic}`]);
  await run("record.reported");
  expect(records.topic(store, topic).report.at).not.toBeNull();
  await run("record.report_clear");
  await run("record.due_clear");
  await run("record.status.blocked");
  await run("record.priority.high");
  expect(records.topic(store, topic)).toMatchObject({
    priority: "high",
    dueOn: null,
    report: { to: null },
    status: "blocked",
  });
  expect(records.epic(store, epic)).toMatchObject({ dueOn: "2026-12-24", report: { at: null } });
  expect(records.epic(store, epic).report.to?.name).toBe("Alexandre");
  // Nothing left to clear on the row: not offered, and not for the page either.
  const offered = commands.available(row).map(({ command }) => command.id);
  expect(offered).not.toContain("record.due_clear");
  expect(offered).not.toContain("record.report_clear");
  expect(offered).toContain("record.copy_id");
});

test("a row of the tree that is no record answers none of them", () => {
  expect(OF_RECORD.filter((id) => !NO_RECORD[id]?.disabled)).toEqual([]);
});

test("Alt with an arrow passes the next row shown, not those that the filter hides", async () => {
  const { store, epic, project, topic, commands, settle, row, agent } = await onRow();
  const add = (title: string, status: "draft" | "done") =>
    records.createTopic(store, { projectId: project, epicId: epic, title, status }, "human");
  let last = 0;
  await agent(() => {
    add("Done one", "done");
    add("Done two", "done");
    last = add("Backups", "draft");
  });
  const order = () => records.trees(store)[0]?.epics[0]?.topics.map(({ id }) => id);
  const stop = commands.listenToKeys({ mac: false, linux: true, passes: () => false });
  await press(row, "ArrowDown", { altKey: true });
  await settle();
  expect(order()?.slice(-2)).toEqual([last, topic]);
  const now = document.querySelector(`[data-focus="topic:${topic}"]`);
  expect(document.activeElement).toBe(now);
  expect(commands.commandsAt(now).get("record.reorder_down")?.disabled).toBe(true);
  await press(now, "ArrowUp", { altKey: true });
  expect(order()?.indexOf(topic)).toBeLessThan(order()?.indexOf(last) ?? 0);
  stop();
});
