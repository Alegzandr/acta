import { describe, expect, it } from "vitest";
import type { Owner, RecordRef } from "../src/core/model.ts";
import * as people from "../src/core/store/people.ts";
import { purge } from "../src/core/store/purge.ts";
import { ask } from "../src/core/store/questions.ts";
import * as records from "../src/core/store/records.ts";
import { log } from "../src/core/store/timeline.ts";
import * as transcripts from "../src/core/store/transcripts.ts";
import { moveToTrash, restore } from "../src/core/store/trash.ts";
import { levels, openStore, refusal } from "./helpers.ts";

const H = "human";
const C = "claude";
const TEXT = [
  "[00:00:03] Alexandre Martin: We ship the export on the 15th.",
  "[00:00:09] Marie Dubois: Legal must confirm the licence wording.",
].join("\n");
const ref = (kind: RecordRef["kind"], id: number): RecordRef => ({ kind, id });

function setup() {
  const store = openStore();
  const at = levels(store);
  const contact = (name: string, epicId: number | null) =>
    people.createContact(store, { name, level: { projectId: at.project, epicId } }, H);
  const alexandre = contact("Alexandre Martin", null);
  const marie = contact("Marie Dubois", at.epic);
  const add = (owner: Owner, title: string, metOn: string | null = "2026-11-28") =>
    transcripts.addTranscript(
      store,
      { owner, title, metOn, participants: [alexandre, marie], source: "sync\t1.vtt", text: `${TEXT}\r\n\n` },
      H,
    );
  return { store, ...at, alexandre, marie, contact, add };
}
const ids = (list: { id: number }[]) => list.map((t) => t.id);

describe("transcripts", () => {
  it("keep their text, their day and who was there", () => {
    const { store, project, onTopic, alexandre, marie, add } = setup();
    const id = add(onTopic, "  Weekly   sync ");
    expect(transcripts.transcript(store, id)).toMatchObject({
      ...{ projectId: project, owner: onTopic, title: "Weekly sync", metOn: "2026-11-28", source: "sync 1.vtt" },
      ...{ lines: 2, chars: TEXT.length, processedAt: null, outputs: [], createdBy: H },
      participants: [
        { id: alexandre, name: "Alexandre Martin", inTrash: false },
        { id: marie, name: "Marie Dubois", inTrash: false },
      ],
    });
    expect(transcripts.transcriptText(store, id)).toBe(TEXT);
    const patch = { title: "Week 48", metOn: null, participants: [marie] };
    expect(transcripts.editTranscript(store, id, patch, H)).toBe(true);
    expect(transcripts.editTranscript(store, id, patch, H)).toBe(false);
    expect(transcripts.transcript(store, id)).toMatchObject({ title: "Week 48", metOn: null });
    expect(ids(transcripts.transcript(store, id).participants)).toEqual([marie]);
  });

  it("are listed the newest meeting first, for a place and for a contact", () => {
    const { store, topic, onTopic, onEpic, onProject, marie, add } = setup();
    const undated = add(onTopic, "No date", null);
    const old = add(onTopic, "Kick-off", "2026-10-02");
    const recent = add(onEpic, "Review", "2026-12-01");
    const trashed = add(onEpic, "Trashed");
    moveToTrash(store, ref("transcript", trashed), H);
    expect(ids(transcripts.transcripts(store, onEpic))).toEqual([recent]);
    expect(ids(transcripts.transcripts(store, onTopic))).toEqual([old, undated]);
    const all = [recent, old, undated];
    expect(ids(transcripts.transcriptsUnder(store, onEpic).items)).toEqual(all);
    expect(ids(transcripts.transcriptsUnder(store, onProject).items)).toEqual(all);
    expect(ids(transcripts.transcriptsWith(store, marie))).toEqual(all);
    transcripts.markProcessed(store, { id: recent, outputs: [] }, C);
    const page = transcripts.transcriptsPage(store, onEpic, 2);
    expect([ids(page.items), page.total, page.open]).toEqual([[old, undated], 3, 2]);
    expect(transcripts.unprocessedTranscripts(store, onEpic)).toEqual([
      { id: undated, owner: onTopic, title: "No date" },
      { id: old, owner: onTopic, title: "Kick-off" },
    ]);
    moveToTrash(store, ref("topic", topic), H);
    expect(ids(transcripts.transcriptsWith(store, marie))).toEqual([recent]);
    restore(store, ref("topic", topic), H);
    expect(ids(transcripts.transcriptsWith(store, marie))).toEqual(all);
  });

  it("go on a whole project, whose list has its own first and is read by pages", () => {
    const { store, project, topic, onTopic, onEpic, onProject, alexandre, marie } = setup();
    const add = (owner: Owner, title: string, metOn: string, participants = [alexandre]) =>
      transcripts.addTranscript(store, { owner, title, metOn, participants, text: TEXT }, H);
    const steering = add(onProject, "Steering", "2026-10-01");
    const design = add(onTopic, "Design", "2026-12-01");
    const review = add(onEpic, "Review", "2026-11-01");
    const kickOff = add(onProject, "Kick-off", "2026-09-01");
    expect(transcripts.transcript(store, steering)).toMatchObject({ projectId: project, owner: onProject });
    expect(ids(transcripts.transcripts(store, onProject))).toEqual([steering, kickOff]);
    const first = transcripts.transcriptsUnder(store, onProject, { limit: 3 });
    expect([ids(first.items), first.total]).toEqual([[steering, kickOff, design], 4]);
    expect(first.items[2]).toEqual({
      ...{ id: design, owner: onTopic, title: "Design", metOn: "2026-12-01", processed: false },
    });
    expect(ids(transcripts.transcriptsUnder(store, onProject, { limit: 3, offset: 3 }).items)).toEqual([review]);
    expect(ids(transcripts.transcriptsUnder(store, onEpic).items)).toEqual([review, design]);
    // A contact of one epic is not seen from the project.
    expect(refusal(() => add(onProject, "Sync", "2026-12-02", [marie]))).toMatch(/^out_of_scope/);
    const out = [ref("topic", topic)];
    transcripts.markProcessed(store, { id: steering, outputs: out }, C);
    expect(transcripts.transcript(store, steering).outputs.map((o) => o.record)).toEqual(out);

    moveToTrash(store, ref("topic", topic), H);
    expect(ids(transcripts.transcriptsUnder(store, onProject).items)).toEqual([steering, kickOff, review]);
    moveToTrash(store, ref("project", project), H);
    restore(store, ref("project", project), H);
    expect(ids(transcripts.transcripts(store, onProject))).toEqual([steering, kickOff]);
    moveToTrash(store, ref("transcript", kickOff), H);
    expect(purge(store, [ref("transcript", kickOff)]).counts).toEqual({ transcript: 1 });
  });

  it("are the user's to add and edit, within the limits", () => {
    const { store, project, onTopic, add, marie } = setup();
    const id = add(onTopic, "Sync");
    const input = { owner: onTopic, title: "Sync", text: TEXT };
    const why = (change: object, author: "human" | "claude" = H) =>
      refusal(() => transcripts.addTranscript(store, { ...input, ...change }, author)).replace("invalid: ", "");
    expect(why({}, C)).toMatch(/^only the user adds/);
    expect(refusal(() => transcripts.editTranscript(store, id, { title: "x" }, C))).toMatch(/only the user edits/);
    expect(why({ title: " " })).toBe("a transcript needs a title");
    expect(why({ title: "t".repeat(121) })).toMatch(/121 chars/);
    expect(why({ text: " \n " })).toBe("a transcript must not be empty");
    expect(why({ metOn: "28/11/2026" })).toMatch(/YYYY-MM-DD/);
    expect(why({ participants: Array(31).fill(marie) })).toMatch(/at most 30/);
    // Marie belongs to an epic.
    const other = records.createEpic(store, { projectId: project, title: "Other" }, H);
    expect(why({ owner: { level: "epic", id: other }, participants: [marie] })).toMatch(/^out_of_scope/);
  });

  it("keep a participant who went to the trash, and take no new one from there", () => {
    const { store, onTopic, onEpic, alexandre, marie, contact, add } = setup();
    const [named, other] = [add(onTopic, "Sync"), add(onEpic, "Planning")];
    transcripts.editTranscript(store, other, { participants: [alexandre] }, H);
    moveToTrash(store, ref("contact", marie), H);
    const lea = contact("Léa", null);
    transcripts.editTranscript(store, named, { participants: [alexandre, marie, lea] }, H);
    expect(ids(transcripts.transcript(store, named).participants)).toEqual([alexandre, marie, lea]);
    expect(transcripts.transcript(store, named).participants[1]?.inTrash).toBe(true);
    const add2 = () => transcripts.editTranscript(store, other, { participants: [alexandre, marie] }, H);
    expect(refusal(add2)).toMatch(/^not_found/);
    // A contact named is not deleted for good, and the names go with a transcript.
    expect(purge(store, [ref("contact", marie)]).skipped).toHaveLength(1);
    moveToTrash(store, ref("transcript", named), H);
    expect(purge(store, [ref("transcript", named)]).counts).toEqual({ transcript: 1 });
    expect(purge(store, [ref("contact", marie)]).counts).toEqual({ contact: 1 });
  });
});

describe("the processed mark", () => {
  it("names what came out, and is taken back and given back", () => {
    const { store, topic, onTopic, add } = setup();
    const id = add(onTopic, "Sync");
    const entry = ref("entry", log(store, { topicId: topic, kind: "decision", text: "Ship on the 15th" }, C).id);
    const question = ref("question", ask(store, { owner: onTopic, text: "Does legal confirm?" }, C));
    transcripts.markProcessed(store, { id, outputs: [entry, question, entry] }, C);
    const marked = transcripts.transcript(store, id);
    expect(marked.processedBy).toBe(C);
    expect(marked.outputs.map((o) => o.record)).toEqual([entry, question]);

    expect(transcripts.clearProcessed(store, id, H)).toBe(true);
    expect(transcripts.clearProcessed(store, id, H)).toBe(false);
    expect(transcripts.transcript(store, id)).toMatchObject({ processedAt: null, outputs: marked.outputs });
    const mark = { id, at: marked.processedAt as number, by: C, outputs: marked.outputs } as const;
    expect(refusal(() => transcripts.restoreProcessed(store, mark, C))).toMatch(/only the user/);
    transcripts.restoreProcessed(store, mark, H);
    expect(transcripts.transcript(store, id)).toMatchObject({
      ...{ processedAt: marked.processedAt, processedBy: C, outputs: marked.outputs },
    });
  });

  it("refuses what is elsewhere, gone, or no output", () => {
    const { store, onTopic, add, topic } = setup();
    const id = add(onTopic, "Sync");
    const projectId = records.createProject(store, { title: "Other" }, H);
    const elsewhere = records.createTopic(store, { projectId, title: "Elsewhere" }, H);
    const mark = (record: RecordRef) =>
      refusal(() => transcripts.markProcessed(store, { id, outputs: [record] }, C)).replace("invalid: ", "");
    expect(mark(ref("topic", elsewhere))).toMatch(/is in another project/);
    expect(mark(ref("transcript", id))).toMatch(/cannot be an output/);
    expect(mark(ref("topic", 99))).toBe("not_found: T-99 not found");
    expect(mark(ref("topic", topic))).toBe("no error");
  });

  it("reads a list it does not know", () => {
    const { store, onTopic, add } = setup();
    const id = add(onTopic, "Sync");
    const read = (json: string) => {
      store.write(() => store.run("UPDATE transcripts SET outputs = ?", json));
      return transcripts.transcript(store, id).outputs;
    };
    expect(read("{}")).toEqual([]);
    expect(read('[{"kind":"video","uuid":"u"},{"kind":3},null]')).toEqual([{ kind: "video", uuid: "u", record: null }]);
  });
});
