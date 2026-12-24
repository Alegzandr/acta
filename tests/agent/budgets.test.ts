/** Every answer stays within its budget, and says what it left out, whatever the database holds. */
import { expect, test } from "vitest";
import { INSTRUCTIONS } from "../../src/core/agent/agent.ts";
import { BUDGET } from "../../src/core/agent/render.ts";
import { create as createKb } from "../../src/core/store/kb.ts";
import { addNote } from "../../src/core/store/notes.ts";
import { createContact } from "../../src/core/store/people.ts";
import { ask } from "../../src/core/store/questions.ts";
import { createEpic, createProject, createTopic, setDue, updateTopic } from "../../src/core/store/records.ts";
import { log } from "../../src/core/store/timeline.ts";
import { addTranscript } from "../../src/core/store/transcripts.ts";
import { openStore } from "../helpers.ts";
import { type ClaudeSession, Desk, quietDesk } from "./desk.ts";

quietDesk();

/** `n` characters, some of two UTF-16 units. */
const long = (word: string, n: number) => [...`${word} 𝒜é `.repeat(n)].slice(0, n).join("").trimEnd().padEnd(n, "x");
const chars = (text: string) => [...text].length;

/** 126 topics, 40 long entries, 30 notes, questions, contacts and memories, all at their longest and all late. */
function crowded() {
  const store = openStore();
  const projectId = createProject(store, { title: long("Acta", 120) }, "human");
  const topics: number[] = [];
  for (let e = 0; e < 12; e++) {
    const epicId = createEpic(store, { projectId, title: long(`Epic${e} storage`, 120) }, "human");
    for (let t = 0; t < 8; t++) {
      const title = long(`Topic${e}x${t} keychain`, 120);
      topics.push(createTopic(store, { projectId, epicId, title }, "human"));
    }
  }
  for (let t = 0; t < 30; t++) createTopic(store, { projectId, title: long(`Loose${t} keychain`, 120) }, "human");
  for (const id of topics) {
    updateTopic(store, id, { status: "active" }, "human");
    setDue(store, { record: { level: "topic", id }, dueOn: "2026-12-01" }, "human");
  }
  const [topicId = 0] = topics;
  for (let i = 0; i < 40; i++) {
    const text = long(`keychain decision ${i}`, 1_500);
    log(store, { topicId, kind: "decision", text, state: long("state keychain", 600) }, "claude");
  }
  const topic = { level: "topic", id: topicId } as const;
  const project = { level: "project", id: projectId } as const;
  for (let i = 0; i < 30; i++) {
    const contact = createContact(
      store,
      { name: long(`Marie${i} keychain`, 80), level: { projectId, epicId: null } },
      "human",
    );
    addNote(store, { projectId, text: long(`note${i} keychain`, 1_500) }, "human");
    const text = long(`Question${i} keychain`, 300);
    ask(store, { owner: topic, text, askedTo: contact, expectedOn: "2026-12-02" }, "human");
    const memory = { title: long(`Memory${i} keychain fact`, 120), summary: long(`Summary${i}`, 120) };
    createKb(store, { ...memory, kind: "memory", owner: topic, body: long("body keychain", 800) }, "claude");
    const words = Array.from({ length: 300 }, (_, n) => `Speaker${n % 40}: ${long("said keychain", 400)}`).join("\n");
    addTranscript(store, { owner: topic, title: long(`Call${i}`, 120), text: words }, "human");
  }
  const sections = Array.from({ length: 60 }, (_, i) => `# Section ${i} keychain\n\n${long("text", 1_000)}\n\n`).join(
    "",
  );
  const documents = {
    outlined: `Intro\n\n${sections}`,
    flat: Array.from({ length: 2_000 }, (_, i) => `line ${i} keychain\n`).join(""),
    oneLine: long("word", 30_000),
  };
  const doc = (body: string) =>
    createKb(
      store,
      { kind: "document", title: long("Doc", 120), summary: long("What", 120), owner: project, body },
      "human",
    );
  const [outlined, flat, oneLine] = [doc(documents.outlined), doc(documents.flat), doc(documents.oneLine)];
  const desk = new Desk(store);
  const session = desk.session("s1", { ACTA_PROJECT: `P-${projectId}`, ACTA_TOPIC: `T-${topicId}` });
  return { desk, session, outlined, flat, oneLine };
}

async function within(session: ClaudeSession, budget: number, name: string, args: Record<string, unknown> = {}) {
  const text = await session.call(name, args);
  expect(text).not.toMatch(/^refused/);
  expect(chars(text), `${name} ${JSON.stringify(args)}`).toBeLessThanOrEqual(budget);
  // Cut between items, never by the last net.
  expect(text).not.toContain("[cut at the size budget]");
  const fence = /\[acta data ([\da-f]{8})\]/.exec(text)?.[1];
  if (fence) expect(text).toContain(`[end acta data ${fence}]`);
  return text;
}

test("what a session costs before its first call", async () => {
  expect(INSTRUCTIONS.length).toBeLessThan(BUDGET.instructions);
  const session = new Desk().session();
  const { result } = (await session.rpc("tools/list")) as unknown as { result: { tools: { name: string }[] } };
  expect(result.tools.map(({ name }) => name)).not.toContain("hook");
  expect(JSON.stringify(result).length).toBeLessThan(7_000);
});

test("every read stays within its budget on a crowded database", { timeout: 60_000 }, async () => {
  const { session, desk, outlined, flat, oneLine } = crowded();
  const { brief, entries, entryFull, find, kb, kbRead } = BUDGET;
  expect(await within(session, brief, "brief")).toContain("· focus");
  await within(session, brief, "brief", { id: "E-1" });
  expect(await within(session, brief, "brief", { id: "P-1" })).toContain("more");
  expect(await within(session, entries, "entries")).toContain("older: before=");
  await within(session, entryFull, "entries", { limit: 20 });
  expect(chars(await within(session, entryFull, "entries", { id: "T-1#3" }))).toBeGreaterThan(1_500);
  for (const kind of ["topic", "epic", "note", "question", "contact"]) {
    await within(session, find, "find", { kind });
    if (kind !== "contact") await within(session, find, "find", { kind, status: "all", limit: 20 });
  }
  expect(await within(session, find, "find", { query: "keychain" })).toContain("cursor=");
  for (const args of [{ due: "overdue" }, { due: "week", limit: 20 }, { person: "C-1" }])
    await within(session, find, "find", args);
  expect(await within(session, kb, "kb")).toContain("more: cursor=");
  await within(session, kb, "kb", { query: "keychain" });
  await within(session, kb, "kb", { cursor: 10 });
  await within(session, kbRead, "transcript");
  await within(session, kbRead, "transcript", { id: "R-1" });
  await within(session, kbRead, "transcript", { id: "R-1", lines: "290-300" });

  const read = (id: number, more = {}) => within(session, kbRead, "kb_read", { id: `K-${id}`, ...more });
  expect(await read(outlined)).toContain("outline");
  await read(outlined, { section: "7" });
  expect(await read(flat, { lines: "1-2000" })).toContain("read on with lines=");
  expect(await read(oneLine)).toContain("no headings (75 lines)");

  const compact = JSON.parse(await session.call("hook", { event: "compact" })).hookSpecificOutput;
  expect(compact.additionalContext).toContain("compacted");
  expect(chars(compact.additionalContext)).toBeLessThanOrEqual(BUDGET.briefing);
  const subagent = JSON.parse(await session.call("hook", { event: "subagent" })).hookSpecificOutput;
  expect(chars(subagent.additionalContext)).toBeLessThanOrEqual(BUDGET.subagent);
  const start = await desk.run(["hook", "session-start"], {
    input: JSON.stringify({ cwd: desk.repo.dir }),
    env: { ACTA_TOPIC: "T-1" },
  });
  expect(chars(JSON.parse(start).hookSpecificOutput.additionalContext)).toBeLessThanOrEqual(BUDGET.briefing);
});

test("every acknowledgement stays short, for the longest writes", { timeout: 60_000 }, async () => {
  const { session } = crowded();
  const text = long("did", 1_500);
  await within(session, BUDGET.ack, "log", { type: "progress", text, state: long("now", 600), status: "blocked" });
  await within(session, BUDGET.ack, "update", { id: "T-1", title: long("t", 120) });
  const items = Array.from({ length: 10 }, (_, i) => ({
    ...{ kind: "topic", title: long(`New${i}`, 120), from_notes: [`N-${i * 2 + 1}`, `N-${i * 2 + 2}`] },
  }));
  const dismiss = Array.from({ length: 10 }, (_, i) => `N-${i + 21}`);
  await within(session, BUDGET.create, "create", { items, dismiss });
  const doc = { kind: "document", level: "project", title: long("D", 120), summary: long("S", 120) };
  await within(session, BUDGET.ack, "kb_write", { ...doc, text: long("x", 16_000) });
});

test("the pages of a list hold everything once", { timeout: 60_000 }, async () => {
  const { session } = crowded();
  const lists = [
    [{ query: "keychain", kind: "topic" }, 126],
    [{ due: "overdue" }, 96],
    [{ kind: "topic", status: "all" }, 126],
  ] as const;
  for (const [args, total] of lists) {
    const seen: string[] = [];
    let cursor: number | undefined;
    do {
      const text = await session.call("find", { ...args, ...(cursor !== undefined && { cursor }) });
      seen.push(...[...text.matchAll(/^([TEQNK]-\d+)/gm)].map((m) => m[1] ?? ""));
      const next = /cursor=(\d+)/.exec(text)?.[1];
      cursor = next === undefined ? undefined : Number(next);
    } while (cursor !== undefined);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length, JSON.stringify(args)).toBe(total);
  }
});
