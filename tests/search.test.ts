import { expect, it } from "vitest";
import { ALL_PROJECTS } from "../src/core/model.ts";
import { addNote } from "../src/core/store/notes.ts";
import * as people from "../src/core/store/people.ts";
import { answer, ask } from "../src/core/store/questions.ts";
import * as records from "../src/core/store/records.ts";
import { excerpt, ftsQuery, type SearchQuery, SNIPPET_CLOSE, SNIPPET_OPEN, search } from "../src/core/store/search.ts";
import type { Store } from "../src/core/store/store.ts";
import { entries, log } from "../src/core/store/timeline.ts";
import { insertAttachment, insertKb, insertTranscript, levels, openStore, refusal, trash } from "./helpers.ts";

const find = (store: Store, text: string, query: Omit<SearchQuery, "text"> = {}) =>
  search(store, { text, ...query }).items.map(({ record }) => `${record.kind} ${record.id}`);

it("nothing typed is syntax", () => {
  expect(ftsQuery("key chain")).toBe('"key" AND "chain"*');
  expect(ftsQuery('a" OR b')).toBe('"a" AND "OR" AND "b"*');
  expect(ftsQuery("fichiers configured")).toBe('("fichiers" OR "fichi"*) AND ("configured"* OR "configur"*)');
  expect([ftsQuery("  - * "), ftsQuery("")]).toEqual([null, null]);
  const store = openStore();
  levels(store);
  for (const text of ["title : x", "NEAR(a b)", "it's", "a AND", "(", "^x", "x -y", "{title}", "a\0b"])
    find(store, text);
  expect(search(store, { text: '"' })).toEqual({ items: [], total: 0, offset: 0, capped: false });
});

it("every kind is found by a word of its content", () => {
  const store = openStore();
  const { project: p, epic, topic: t, onTopic } = levels(store);
  records.updateProject(store, p, { description: "A tracker with a lighthouse logo" }, "human");
  records.updateEpic(store, epic, { description: "The vault format", state: "Waiting on the walrus" }, "human");
  records.updateTopic(store, t, { description: "Mention the gondola", state: "Next: the narwhal" }, "human");
  const entry = log(store, { topicId: t, kind: "decision", text: "Chose the zeppelin" }, "claude").id;
  const note = addNote(store, { projectId: p, text: "Remember the quokka" }, "human");
  const q = ask(store, { owner: onTopic, text: "Which cipher?" }, "human");
  answer(store, { id: q, answer: "Use the axolotl suite" }, "human");
  const level = { projectId: p, epicId: null };
  const contact = people.createContact(store, { name: "Marie", level }, "human");
  people.updateContact(store, contact, { jobTitle: "Head of pelicans", company: "Toucan Industries" }, "human");
  const kb = insertKb(store, { project_id: p, body: "Named after the platypus" });
  const file = insertAttachment(store, { project_id: p, topic_id: t, name: "meerkat-plan.txt" });
  const transcript = insertTranscript(store, { project_id: p, topic_id: t, text: "We saw a wombat" });
  for (const [word, record] of Object.entries({
    ...{ lighthouse: `project ${p}`, vault: `epic ${epic}`, walrus: `epic ${epic}` },
    ...{ gondola: `topic ${t}`, narwhal: `topic ${t}`, zeppelin: `entry ${entry}`, quokka: `note ${note}` },
    ...{ axolotl: `question ${q}`, pelican: `contact ${contact}`, toucan: `contact ${contact}` },
    ...{ platypus: `kb ${kb}`, meerkat: `attachment ${file}`, wombat: `transcript ${transcript}` },
  })) {
    expect(find(store, word)).toEqual([record]);
  }
  const [hit] = search(store, { text: "zeppelin" }).items;
  expect(hit).toMatchObject({ projectId: p, topicId: t, title: "", inTitle: false });

  store.write(() => store.run("UPDATE kb_entries SET state = 'retired' WHERE id = ?", kb));
  trash(store, "attachments", file);
  expect([find(store, "platypus"), find(store, "meerkat")]).toEqual([[], []]);
  trash(store, "topics", t);
  expect(find(store, "zeppelin")).toEqual([]);
});

it("filters by project, kind, status and epic", () => {
  const store = openStore();
  const a = levels(store);
  const b = levels(store);
  const everywhere = people.createContact(store, { name: "Heron", level: ALL_PROJECTS }, "human");
  people.createContact(store, { name: "Heron", level: { projectId: b.project, epicId: null } }, "human");
  const note = addNote(store, { projectId: a.project, text: "A heron" }, "human");
  addNote(store, { projectId: b.project, text: "A heron" }, "human");
  const text = "heron";
  const inEpic = log(store, { topicId: a.topic, kind: "progress", text }, "human").id;
  const loose = log(store, { topicId: a.loose, kind: "progress", text }, "human").id;
  log(store, { topicId: b.topic, kind: "progress", text }, "human");
  records.updateTopic(store, a.loose, { status: "active", description: text }, "human");

  const inA = { projectId: a.project };
  const sorted = (query: Omit<SearchQuery, "text">) => find(store, text, query).toSorted();
  expect(sorted(inA)).toEqual(
    [`contact ${everywhere}`, `entry ${inEpic}`, `entry ${loose}`, `note ${note}`, `topic ${a.loose}`].toSorted(),
  );
  expect(sorted({ ...inA, kinds: ["entry"] })).toEqual([`entry ${inEpic}`, `entry ${loose}`].toSorted());
  expect(sorted({ ...inA, kinds: ["entry", "topic"], statuses: ["active"] })).toEqual([
    `entry ${loose}`,
    `topic ${a.loose}`,
  ]);
  expect(sorted({ epicId: a.epic })).toEqual([`entry ${inEpic}`]);
  expect(sorted({ epicId: a.epic, kinds: ["note"] })).toEqual([]);
  expect(refusal(() => find(store, text, { kinds: ["folder" as "note"] }))).toMatch(/^invalid: kinds are/);
});

it("accents and endings meet, in English and in French", () => {
  const store = openStore();
  const { project: projectId } = levels(store);
  const french = `note ${addNote(store, { projectId, text: "Le fichier de l'élève est configuré" }, "human")}`;
  const english = `note ${addNote(store, { projectId, text: "The configuration files are ready" }, "human")}`;
  for (const text of ["eleve", "Élève", "fichiers"]) expect(find(store, text)).toEqual([french]);
  expect(find(store, "configured").toSorted()).toEqual([french, english]);
  expect(find(store, "file")).toEqual([english]);
});

it("quotes each record with its own words", () => {
  const store = openStore();
  const projectId = records.createProject(store, { title: "Meridel" }, "human");
  for (const word of ["accounts", "contacts", "roles"]) {
    const topic = { projectId, title: word, status: "active", description: `heron of ${word}` } as const;
    const topicId = records.createTopic(store, topic, "human");
    log(store, { topicId, kind: "decision", text: `${word} said heron` }, "human");
  }
  const { items } = search(store, { text: "heron" });
  expect(items.map(({ snippet }) => snippet.replace(SNIPPET_OPEN, "").replace(SNIPPET_CLOSE, ""))).toEqual(
    expect.arrayContaining(
      ["accounts", "contacts", "roles"].flatMap((word) => [`heron of ${word}`, `${word} said heron`]),
    ),
  );
});

it("a match in the title comes first, and the snippet marks the word", () => {
  const store = openStore();
  const { project: projectId, topic } = levels(store);
  records.updateTopic(store, topic, { description: "heron heron heron heron" }, "human");
  const title = "Heron migration with many other words in the title";
  const titled = records.createTopic(store, { projectId, title }, "human");
  const { items } = search(store, { text: "heron" });
  expect(items.map((hit) => [hit.record.id, hit.inTitle])).toEqual([
    [titled, true],
    [topic, false],
  ]);
  expect(items[1]?.snippet).toContain(`${SNIPPET_OPEN}heron${SNIPPET_CLOSE}`);
});

it("a long document is quoted around its first match", () => {
  const store = openStore();
  const { project } = levels(store);
  const filler = "lorem ipsum ".repeat(5_000);
  insertKb(store, { project_id: project, body: `${filler}le Héron, posé là ${filler}` });
  const [hit] = search(store, { text: "heron" }).items;
  expect(hit?.snippet).toMatch(/^….*…$/);
  expect(hit?.snippet).toContain(`le ${SNIPPET_OPEN}Héron${SNIPPET_CLOSE}, posé`);
  expect(hit?.snippet.length).toBeLessThan(300);

  const quoted = (text: string, typed: string) => excerpt(text, ftsQuery(typed) as string);
  expect(quoted("One heron", "heron")).toBe(`One ${SNIPPET_OPEN}heron${SNIPPET_CLOSE}`);
  // Inside a word is no match, and a text without one is quoted from its start.
  expect(quoted("aheron", "heron")).toBe("aheron");
  // Only the last word typed is the start of one, punctuation counts for nothing, any accent for none.
  expect(quoted("article, an art museum", "art museum")).toBe(
    `article, an ${SNIPPET_OPEN}art${SNIPPET_CLOSE} ${SNIPPET_OPEN}museum${SNIPPET_CLOSE}`,
  );
  expect(quoted("run check now", "--check")).toContain(`${SNIPPET_OPEN}check${SNIPPET_CLOSE}`);
  expect(quoted("see(heron)", "(heron)")).toContain(`${SNIPPET_OPEN}heron${SNIPPET_CLOSE}`);
  expect(quoted("une Škoda", "skoda")).toBe(`une ${SNIPPET_OPEN}Škoda${SNIPPET_CLOSE}`);
  expect(quoted("la cafétéria, un café noir", "café noir")).toBe(
    `la cafétéria, un ${SNIPPET_OPEN}café${SNIPPET_CLOSE} ${SNIPPET_OPEN}noir${SNIPPET_CLOSE}`,
  );
  expect(quoted("20 m² ici", "m²")).toContain(`${SNIPPET_OPEN}m²${SNIPPET_CLOSE}`);
  // Accents without end: this took half a minute.
  expect(quoted(`e${"\u0301".repeat(20_000)}${" ".repeat(40_000)}`, "e-b")).not.toContain(SNIPPET_OPEN);
  // A text without a space, and what a pattern would read.
  expect(quoted("x".repeat(60_000), "xx").length).toBeLessThan(60_010);
  expect(quoted("a (b", "(b")).toContain(SNIPPET_OPEN);
});

it("says when there may be more than it counted", () => {
  const store = openStore();
  const { loose } = levels(store);
  const add = (n: number) => {
    for (let i = 0; i < n; i++) log(store, { topicId: loose, kind: "progress", text: `keychain ${i}` }, "human");
  };
  add(3);
  expect(search(store, { text: "keych" })).toMatchObject({ total: 3, capped: false });
  store.write(() => add(198));
  // Of each kind, the newest are kept.
  const all = [0, 200].flatMap((offset) => search(store, { text: "keychain" }, { offset, limit: 200 }).items);
  const newest = Math.max(...entries(store, loose, {}, { limit: 1 }).items.map((e) => e.id));
  expect(Math.max(...all.map((hit) => hit.record.id))).toBe(newest);
  const page = search(store, { text: "keychain" }, { offset: 195, limit: 50 });
  expect([page.total, page.capped, page.items.length]).toEqual([200, true, 5]);
});
