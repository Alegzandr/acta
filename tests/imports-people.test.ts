/**
 * People and ids over time (ADR 0020): a contact merged and then deleted for
 * good is still who it became, and an id that SQLite gives again names nobody
 * the import knew. Memories that ended in one of an import too.
 */
import { describe, expect, test } from "vitest";
import { fileValue, importItems, uuidOf } from "../src/core/store/imports.ts";
import { entry as knowledge } from "../src/core/store/kb.ts";
import { pairsOf, recheck } from "../src/core/store/kb-pairs.ts";
import { makeLive, replaceWith, retire } from "../src/core/store/kb-states.ts";
import { mergeContacts, setReportTo } from "../src/core/store/people.ts";
import { purge } from "../src/core/store/purge.ts";
import { topic } from "../src/core/store/records.ts";
import { restoreMany } from "../src/core/store/trash.ts";
import { endedInAnImport, NEWER, ownWorld, RULE, ref, World } from "./fill-world.ts";

const reported = (w: World, id: number) => topic(w.store, id).report.to?.id ?? null;
const report = (w: World, contactId: number | null) =>
  setReportTo(w.store, { record: { kind: "topic", id: 1 }, contactId }, "human");
/** The contact an outline line is found to be. */
const existing = async (w: World, outline: string) => /existing: (C-\d+)/.exec(await w.dry(outline))?.[1];

function merge(w: World, from: number, into: number, purged: boolean): void {
  mergeContacts(w.store, { from, into }, "human");
  if (!purged) return;
  purge(w.store, [ref("contact", from)]);
  w.whole();
}

describe("an id given again", () => {
  test("is not the person before", async () => {
    const w = ownWorld();
    await w.fill('topic "Lights" [t:1]');
    const anna = w.contactOf("Anna");
    const paul = w.contactOf("Paul");
    await w.fill('topic "Lights" · report Paul [t:1]');
    const id = await w.import('topic "Lights" · report Anna [t:1]');
    w.purge(ref("contact", paul));
    expect(w.contactOf("Zoe")).toBe(paul);
    expect(await w.undo(id)).toMatchObject({ values: 0, valuesKept: 1 });
    expect(reported(w, 1)).toBe(anna);
  });

  test("is not the value an import wrote", async () => {
    const w = ownWorld();
    w.contactOf("Anna");
    const paul = w.contactOf("Paul");
    await w.fill('topic "Lights" · report Paul [t:1]');
    report(w, null);
    w.purge(ref("contact", paul));
    const zoe = w.contactOf("Zoe");
    expect(zoe).toBe(paul);
    report(w, zoe);
    expect(await w.dry('topic "Lights" · report Anna [t:1]')).toContain("0 updated, 1 field kept");
  });

  test("of a topic has no key of the one before", async () => {
    const w = ownWorld();
    w.topicOf("Old");
    const outline = 'topic = T-1\n  question "How many?"';
    await w.fill(outline);
    w.purge(ref("topic", 1));
    expect(w.topicOf("New")).toBe(1);
    expect(await w.dry(outline)).toContain("\ncode ");
  });

  test("of a memory is not what replaced another", async () => {
    // K-1 is superseded by K-2 of the import, then by another K-2.
    const w = ownWorld();
    await w.fill(RULE);
    const id = await w.import(`${NEWER}topic "Lights"`);
    makeLive(w.store, 1, "human");
    w.purge(ref("kb", 2));
    expect(w.memoryOf("Clippy", "Alexandre runs it by hand.")).toBe(2);
    replaceWith(w.store, 2, [1], "human");
    expect(await w.undo(id)).toMatchObject({ values: 0, valuesKept: 1 });
    expect(knowledge(w.store, 1).supersededBy).toBe(2);

    // Nor does a history that says K-2 mean the one there now.
    const told = ownWorld();
    told.memoryOf("Gates", "The gates open at seven.");
    replaceWith(told.store, told.memoryOf("Clippy", "Alexandre runs it by hand."), [1], "human");
    told.purge(ref("kb", 2));
    await told.fill(RULE);
    await told.undo(1);
    makeLive(told.store, 1, "human");
    expect((await told.back(1)).values).toBe(0);
  });

  test("of a folder is not in a source's file, which names it by UUID", async () => {
    const w = new World();
    w.file("RULES.md", "one\n");
    const rule = 'memory project "Clippy rules" [file:RULES.md]\n  summary: One.\n  > Run clippy.';
    await w.fill(`project "Harbour" · link keep-memory\n${rule}`);
    const folder = uuidOf(w.store, ref("folder", 1));
    const file = fileValue(w.store, 1, { folder, path: "RULES.md" });
    expect(JSON.parse(file)).toMatchObject({ folder, linked: true });
  });
});

describe.each([false, true])("a merged contact, purged: %s", (purged) => {
  test("is who the person from before became", async () => {
    const w = ownWorld();
    const [paul, line, last] = ["Paul", "Pauline", "P. Morel", "Anna"].map((name) => w.contactOf(name)) as number[];
    await w.fill('topic "Lights" · report Paul [t:1]');
    const id = await w.import('topic "Lights" · report Anna [t:1]\ntopic "Gates"');
    merge(w, paul as number, line as number, purged);
    merge(w, line as number, last as number, purged);
    expect(await w.undo(id)).toMatchObject({ values: 1, valuesKept: 0 });
    expect(reported(w, 1)).toBe(last);
    // Back already, under the new name.
    expect((await w.back(id)).values).toBe(1);
    expect((await w.undo(id)).values).toBe(0);
  });

  test("put back by hand under the new name leaves nothing to do", async () => {
    const w = ownWorld();
    const [paul, line] = ["Paul", "Pauline", "Anna"].map((name) => w.contactOf(name)) as [number, number];
    await w.fill('topic "Lights" · report Paul [t:1]');
    const id = await w.import('topic "Lights" · report Anna [t:1]');
    merge(w, paul, line, purged);
    report(w, line);
    expect(await w.undo(id)).toMatchObject({ values: 0, valuesKept: 0 });
  });

  test("is no change of the import's records", async () => {
    const w = ownWorld();
    const id = await w.import('contact "Paul" [c:1]\ntopic "Lights" · report Paul [t:1]');
    const line = w.contactOf("Pauline");
    merge(w, 1, line, purged);
    expect((await w.preview(id)).edited).toBe(0);
    // Shown as the person, by the id a click can open.
    const shown = importItems(w.store, id).find(({ record }) => record.kind === "contact");
    expect(shown?.record.id).toBe(purged ? line : 1);
  });

  // It stays, whatever became of what was merged on the way.
  test("with the person's own in it stays", async () => {
    const w = ownWorld();
    const theirs = w.contactOf("M. Dubois");
    const id = await w.import('contact "Marie" [c:1]\ncontact "Marie Dubois" [c:2]\ntopic "L"');
    merge(w, theirs, 2, purged);
    merge(w, 2, 3, purged);
    expect(await w.undo(id)).toMatchObject({ records: 1, contactsKept: 1 });
  });

  test.each(["", " [c:1]"])("gives its key%s and takes its own", async (key) => {
    const w = ownWorld();
    const one = await w.import(`contact "Cid"${key}\ntopic "One"`);
    merge(w, 1, w.contactOf("Bob"), purged);
    const two = await w.import('contact = C-2 [c:2]\ntopic "Two"');
    for (const outline of [`contact "Cid"${key}`, 'contact "Bob" [c:2]']) {
      expect(await existing(w, outline)).toBe("C-2");
    }
    await w.undo(two);
    await w.undo(one);
    // In any order, each on its own.
    await w.back(two);
    await w.undo(two);
    await w.back(one);
    await w.back(two);
    expect(w.keys()).toHaveLength(4);
  });
});

test("an undo releases the key of a merged contact purged since", async () => {
  const w = ownWorld();
  const a = await w.import('contact "Bob" [c:1]\ntopic "One" [t:1]');
  await w.undo(a);
  const b = await w.import('contact "Bob" [c:1]\ntopic "Other" [t:9]');
  merge(w, 2, w.contactOf("Robert"), true);
  expect((await w.heldBack(a)).shown).toEqual({ rebound: b });
  await w.undo(b);
  expect(w.keys()).toEqual([]);
  await w.back(a);
  await w.undo(a);
  // The other comes back with its key, which still leads to the person.
  await w.back(b);
  expect(await existing(w, 'contact "Bob" [c:1]')).toBe("C-3");
});

describe("memories that ended", () => {
  test("a line for one replaces nothing", async () => {
    const w = ownWorld();
    await w.fill(RULE);
    await w.fill(NEWER);
    const dry = await w.dry(
      'memory project "Clippy runs with -D warnings everywhere" · supersedes K-2 [m:1]\n  summary: CI fails on any clippy warning.\n  > The CI job runs cargo clippy with -D warnings.\n',
    );
    expect(dry).toContain('line 1: K-1 was superseded by K-2 in Acta, so it cannot supersede K-2; drop "· supersedes"');
    expect(dry).toContain("no code: settle line 1");
    // The same outline run again: what it superseded is settled.
    expect(await w.dry(NEWER)).toMatch(/Acta already has all of it$/);
    retire(w.store, 2, "human");
    await w.fill('memory project "Tides" [m:3]\n  summary: Six hours.\n  > Read the table.\n');
    expect(await w.dry(NEWER.replace("K-1", "K-3"))).toContain("line 1: K-2 is retired in Acta");
  });

  /** K-1 of the person's ended in K-3 of the import, and was in the trash when the import was undone. */
  describe("one back alone", () => {
    const stateOf = (w: World) => {
      const { state, supersededBy } = knowledge(w.store, 1);
      return { state, supersededBy };
    };
    const back = (w: World) => restoreMany(w.store, [ref("kb", 1)], "human");
    const LIVE = { state: "live", supersededBy: null };
    const ENDED = { state: "superseded", supersededBy: 3 };
    const trashed = async () => {
      const w = await endedInAnImport();
      w.trash(ref("kb", 1));
      return w;
    };

    test("is live when what replaced it is not there", async () => {
      const w = await trashed();
      expect((await w.undo(1)).values).toBe(1);
      back(w);
      expect(stateOf(w)).toEqual(LIVE);
      // Beside the import, as those the undo made live.
      await w.back(1);
      expect(stateOf(w)).toEqual(LIVE);
    });

    test("stays ended when the import came back first", async () => {
      const w = await trashed();
      await w.undo(1);
      await w.back(1);
      back(w);
      expect(stateOf(w)).toEqual(ENDED);
    });

    test("is live when the import is gone for good", async () => {
      const w = await trashed();
      await w.undo(1);
      purge(w.store, [ref("import", 1)]);
      back(w);
      expect(stateOf(w)).toEqual(LIVE);
    });

    test("stays ended when the person deleted the other", async () => {
      const w = await trashed();
      w.trash(ref("kb", 3));
      back(w);
      expect(stateOf(w)).toEqual(ENDED);
    });
  });

  /** K-1 ended in one of the second import, and that in one of the first: it is live nowhere once both are undone. */
  test("one that ended through two imports is live again", async () => {
    const line = (title: string, key: string) =>
      `memory project "${title}" [${key}]\n  summary: ${title}.\n  > ${title}, says Alexandre.\n`;
    const twoImports = async () => {
      const w = ownWorld();
      w.memoryOf("Large boats wait", "At the outer wall.");
      const one = await w.import(line("Radio channel sixteen", "m:1"));
      const two = await w.import(line("Fuel barge on Monday", "m:2"));
      replaceWith(w.store, 3, [1], "human");
      replaceWith(w.store, 2, [3], "human");
      expect((await w.undo(two)).values).toBe(0);
      return { w, one, two };
    };
    const { w, one, two } = await twoImports();
    expect((await w.undo(one)).values).toBe(1);
    expect(knowledge(w.store, 1).state).toBe("live");
    // Back alone, the one between is not replaced by what is in the trash.
    await w.back(two);
    expect(knowledge(w.store, 3).state).toBe("live");

    // The one between deleted for good meanwhile.
    const gone = await twoImports();
    purge(gone.w.store, [ref("import", gone.two)]);
    expect((await gone.w.undo(gone.one)).values).toBe(1);
    expect(knowledge(gone.w.store, 1).state).toBe("live");
  });
});

test("a restore does not fail on an open pair with the trash", async () => {
  const w = ownWorld();
  const gates = "The harbour gates open at seven every single day of the week.";
  const one = w.memoryOf("The harbour gates open at seven", gates);
  const two = w.memoryOf("The harbour gates open at seven daily", gates);
  recheck(w.store, two, "human");
  w.trash(ref("kb", two));
  await w.fill(NEWER);
  await w.undo(1);
  expect((await w.back(1)).values).toBe(1);
  // Not looked at, so not settled: it shows again with the other.
  expect(pairsOf(w.store, one)[0]?.state).toBe("open");
  // Neither does the check of an edit by hand.
  recheck(w.store, one, "human");
  expect(pairsOf(w.store, one)[0]?.state).toBe("open");
});
