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
import { type Tick, taskAt, tickAt, tickedLine, tickTask } from "../src/core/tasks.ts";
import { applyStep, type Step } from "../src/core/undo.ts";
import { tickChange } from "../src/renderer/steps.ts";
import { openStore } from "./helpers.ts";

const at = (text: string, was: string, checked = true): Tick =>
  tickAt(text, text.split(/\r\n|\r|\n/).indexOf(was), checked) as Tick;
const alone = (was: string, checked = true): Tick => ({ was, checked, nth: 0, among: 1, fenced: false, seen: 0 });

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
    expect(tickTask(text, alone("- [ ] one"))).toEqual({
      text: "\ufeff- [x] one\r\n- [x] two\rend\n",
      item: "one",
    });
    expect(tickTask(text, alone("- [x] two", false))).toMatchObject({
      text: "\ufeff- [ ] one\r\n- [ ] two\rend\n",
    });
  });

  it("is found again where the text moved, never mistaken for another", () => {
    const seen = alone("- [ ] one");
    expect(tickTask("New line\n- [ ] one", seen)).toMatchObject({ text: "New line\n- [x] one" });
    // One written `[X]` was ticked again as `[x]`.
    expect(tickTask("- [x] one", alone("- [X] one", false))).toMatchObject({ text: "- [ ] one" });
    // Which of the two was meant is not known.
    expect(tickTask("- [ ] zero\n- [ ] one\n- [ ] one", seen)).toBeNull();
    expect(tickTask("- [ ] one, reworded", seen)).toBeNull();
    // The second click of a double one.
    expect(tickTask("- [x] one", seen)).toBe("same");
    expect(tickedLine(seen)).toBe("- [x] one");
  });

  it("is told from others that say the same, or left alone", () => {
    const text = "## API\n- [ ] Write tests\n\n## UI\n- [ ] Write tests";
    const [api, ui] = [tickAt(text, 1, true) as Tick, tickAt(text, 4, true) as Tick];
    expect(tickTask(text, ui)).toMatchObject({ text: text.replace(/\[ \](?=[^[]*$)/, "[x]") });
    // Whatever else was ticked, and however the lines end.
    const crlf = text.replace("[ ]", "[x]").replaceAll("\n", "\r\n");
    expect(tickTask(crlf, api)).toBe("same");
    expect(tickTask(crlf, ui)).toMatchObject({ text: crlf.replace("[ ]", "[x]") });
    const others = [
      `1\n2\n3\n${text}`,
      "## UI\n- [ ] Write tests",
      `${text}\n- [x] Write tests`,
      "## UI\n- [ ] Write tests\n\n## API\n- [ ] Write tests",
      text.replace("API", "New"),
    ];
    for (const other of others) expect(tickTask(other, api), other).toBeNull();
    for (const [one, two] of [
      ["## API\n### Tasks\n- [ ] W\n", "## UI\n### Tasks\n- [ ] W\n"],
      ["- API\n  - [ ] W\n", "- UI\n  - [ ] W\n"],
      ["API\n---\n- [ ] W\n", "UI\n---\n- [ ] W\n"],
      ["**API**\n- [ ] W\n", "**UI**\n- [ ] W\n"],
    ] as const) {
      const line = (one + two).split("\n").findIndex((l) => l.includes("[ ]"));
      expect(tickTask(two + one, tickAt(one + two, line, true) as Tick)).toBeNull();
    }
    // One alone is itself under any heading.
    const only = tickAt("# A\n- [ ] Write tests", 1, true) as Tick;
    expect(tickTask("# B\n- [ ] Write tests", only)).toMatchObject({ text: "# B\n- [x] Write tests" });
  });

  it("is never an example in code", () => {
    const seen = alone("- [ ] one");
    expect(tickTask("```md\n- [ ] one\n```", seen)).toBeNull();
    const text = "- a\n  ~~~\n  ```\n- [ ] one\n  ~~~~\n- [ ] one";
    expect(tickTask(text, seen)).toMatchObject({ text: `${text.slice(0, -9)}- [x] one` });
  });

  it("asked for without sense changes nothing", () => {
    for (const odd of [{}, { was: 1 }, { ...alone("- [ ] one"), nth: -1 }, { ...alone("- [ ] one"), nth: "length" }]) {
      expect(tickTask("- [ ] one", odd as Tick)).toBeNull();
    }
  });

  it("names itself in few words", () => {
    const was = `- [ ] ${"é".repeat(80)}`;
    expect(tickTask(was, alone(was))).toMatchObject({ item: `${"é".repeat(60)}…` });
  });
});

describe("ticking a stored text", () => {
  let store: Store;
  let projectId: number;
  let topic: Owner;
  const text = "Before\n\n- [ ] one\n- [x] two";
  const tick = at(text, "- [ ] one");
  const back = { ...tick, was: tickedLine(tick), checked: false };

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
