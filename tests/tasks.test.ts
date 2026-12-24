import { beforeEach, describe, expect, it } from "vitest";
import { commands, queries } from "../src/core/api.ts";
import type { Owner } from "../src/core/model.ts";
import * as kb from "../src/core/store/kb.ts";
import { qualityReport } from "../src/core/store/kb-log.ts";
import * as notes from "../src/core/store/notes.ts";
import * as questions from "../src/core/store/questions.ts";
import * as records from "../src/core/store/records.ts";
import type { Store } from "../src/core/store/store.ts";
import type { TaskText } from "../src/core/store/ticks.ts";
import * as timeline from "../src/core/store/timeline.ts";
import { type Tick, taskAt, tickedLine, tickTask } from "../src/core/tasks.ts";
import { applyStep, type Step } from "../src/core/undo.ts";
import { tickChange } from "../src/renderer/steps.ts";
import { openStore } from "./helpers.ts";

const at = (text: string, was: string, checked = true): Tick => ({
  line: text.split(/\r\n|\r|\n/).indexOf(was),
  was,
  checked,
});

describe("a task", () => {
  it("is a box after a list marker", () => {
    for (const line of [
      "- [ ] a",
      "> 1. [ ] a [x]",
      "  * [ ] a",
      "- - [ ] a",
      "+\t[ ] a",
      "12) [X] a",
      "> > - [x] a",
    ]) {
      expect(taskAt(line), line).toBe(line.search(/\[.\]/) + 1);
    }
    for (const line of [
      "[ ] a",
      "-[ ] a",
      "text [ ] a",
      "- a [ ] b",
      "- > [ ] a",
      "- [ ]a",
      "- [y] a",
      "",
      "> [ ] a",
    ]) {
      expect(taskAt(line), line).toBe(-1);
    }
  });

  it("changes by one character, whatever ends the lines", () => {
    const text = "\ufeff- [ ] one\r\n- [x] two\rend\n";
    expect(tickTask(text, at("- [ ] one", "- [ ] one"))).toEqual({
      text: "\ufeff- [x] one\r\n- [x] two\rend\n",
      item: "one",
    });
    expect(tickTask(text, { line: 1, was: "- [x] two", checked: false })).toMatchObject({
      text: "\ufeff- [ ] one\r\n- [ ] two\rend\n",
    });
  });

  it("is found again where the text moved, never mistaken for another", () => {
    const seen = { line: 0, was: "- [ ] one", checked: true };
    expect(tickTask("New line\n- [ ] one", seen)).toMatchObject({ text: "New line\n- [x] one" });
    // One written `[X]` was ticked again as `[x]`.
    expect(tickTask("- [x] one", { line: 0, was: "- [X] one", checked: false })).toMatchObject({ text: "- [ ] one" });
    // Which of the two was meant is not known.
    expect(tickTask("- [ ] zero\n- [ ] one\n- [ ] one", seen)).toBeNull();
    expect(tickTask("- [ ] one, reworded", seen)).toBeNull();
    // The second click of a double one.
    expect(tickTask("- [x] one", seen)).toBe("same");
    expect(tickedLine(seen)).toBe("- [x] one");
  });

  it("names itself in few words", () => {
    const was = `- [ ] ${"é".repeat(80)}`;
    expect(tickTask(was, { line: 0, was, checked: true })).toMatchObject({ item: `${"é".repeat(60)}…` });
  });
});

describe("ticking a stored text", () => {
  let store: Store;
  let projectId: number;
  let topic: Owner;
  const text = "Before\n\n- [ ] one\n- [x] two";
  const tick = at(text, "- [ ] one");
  const back = { line: tick.line, was: tickedLine(tick), checked: false };

  beforeEach(() => {
    store = openStore();
    projectId = records.createProject(store, { title: "Alexandre's app" }, "human");
    const id = records.createTopic(store, { projectId, title: "Ship", description: text }, "human");
    topic = { level: "topic", id };
  });

  const texts = (): [TaskText, () => string | null][] => {
    records.updateTopic(store, topic.id, { state: text }, "claude");
    const epic = records.createEpic(store, { projectId, title: "Storage", description: text }, "human");
    records.updateProject(store, projectId, { description: text }, "human");
    const entry = timeline.log(store, { topicId: topic.id, kind: "progress", text }, "claude").id;
    const note = notes.addNote(store, { projectId, text }, "human");
    const question = questions.ask(store, { owner: topic, text: "Which?" }, "human");
    questions.answer(store, { id: question, answer: text }, "human");
    const doc = kb.create(
      store,
      { owner: topic, kind: "memory", title: "Plan", summary: "The plan", body: text },
      "claude",
    );
    return [
      [{ kind: "description", owner: topic }, () => records.topic(store, topic.id).description],
      [{ kind: "state", owner: topic }, () => records.topic(store, topic.id).state],
      [{ kind: "description", owner: { level: "epic", id: epic } }, () => records.epic(store, epic).description],
      [
        { kind: "description", owner: { level: "project", id: projectId } },
        () => records.project(store, projectId).description,
      ],
      [{ kind: "entry", id: entry }, () => timeline.entry(store, entry).text],
      [{ kind: "note", id: note }, () => notes.note(store, note).text],
      [{ kind: "answer", id: question }, () => questions.question(store, question).answer],
      [{ kind: "kb", id: doc }, () => kb.entry(store, doc).body],
    ];
  };

  it("works on every text a person may edit, and back", () => {
    for (const [of, read] of texts()) {
      expect(queries["tasks.canTick"](store, { of, tick: back }), JSON.stringify(of)).toBe(false);
      expect(commands["tasks.tick"](store, { of, tick })).toBe("done");
      expect(read()).toBe(text.replace("[ ]", "[x]"));
      expect(commands["tasks.tick"](store, { of, tick })).toBe("same");
      expect(queries["tasks.canTick"](store, { of, tick: back })).toBe(true);
      expect(commands["tasks.tick"](store, { of, tick: back })).toBe("done");
      expect(read()).toBe(text);
    }
  });

  it("is undone and done again, whatever else was written since", () => {
    const of = { kind: "description", owner: topic } as const;
    const step = (one: Step) => applyStep(store, one, queries, commands);
    const read = () => records.topic(store, topic.id).description;
    commands["tasks.tick"](store, { of, tick });
    const change = tickChange(projectId, of, tick);
    records.updateTopic(store, topic.id, { description: `Above\n${read()}` }, "claude");
    expect(step(change.undo)).toBe(true);
    expect(read()).toBe(`Above\n${text}`);
    expect(step(change.undo)).toBe(false);
    expect(step(change.redo)).toBe(true);
    expect(read()).toBe(`Above\n${text.replace("[ ]", "[x]")}`);
  });

  it("leaves a list that changed as it is", () => {
    records.updateTopic(store, topic.id, { description: "- [ ] one, but later" }, "claude");
    const of = { kind: "description", owner: topic } as const;
    expect(commands["tasks.tick"](store, { of, tick })).toBe("stale");
    expect(records.topic(store, topic.id).description).toBe("- [ ] one, but later");
  });

  it("is said in the history of a memory, and counts as a correction by the human", () => {
    const [of] = texts().at(-1) as [TaskText & { id: number }, unknown];
    commands["tasks.tick"](store, { of, tick });
    const [last] = kb.history(store, of.id).items;
    expect(last).toMatchObject({ change: "checked", section: "one", author: "human" });
    expect(qualityReport(store, projectId, 0)).toMatchObject({ humanCorrections: 1 });
  });
});
