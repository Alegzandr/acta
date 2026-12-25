import { describe, expect, it } from "vitest";
import { ActaError, toWire } from "../src/core/error.ts";
import { GAINS, type ImportChange } from "../src/core/exchange/changes.ts";
import { emptyReport } from "../src/core/exchange/place.ts";
import type { ProjectTree } from "../src/core/model.ts";
import * as model from "../src/renderer/exchange/model.ts";
import { backupName, handoverName } from "../src/shared/backup-name.ts";
import { translator } from "../src/shared/i18n/index.ts";

const en = translator("en");
const fr = translator("fr");

describe("a new passphrase", () => {
  const hint = (value: string, repeat = "") => model.passphraseNote(en, value, repeat);

  it("is judged as it is typed, and its repeat as soon as it differs", () => {
    expect(hint("")).toBeUndefined();
    expect(hint("short")).toEqual({ text: "At least 8 characters" });
    expect(hint("12345678")).toMatchObject({ tone: "warning" });
    expect(hint("Password1!", "Pass")).not.toHaveProperty("tone");
    expect(hint("Password1!", "Pasta")).toHaveProperty("tone", "danger");
    expect(hint("Password1!", "Password1?")).toEqual({ text: en("export.passphrase.mismatch"), tone: "danger" });
    expect(model.passphraseNote(fr, "court", "")).toEqual({ text: "Au moins 8 caractères" });
  });

  it("may be weak, never too short or mistyped", () => {
    expect(model.passphraseReady("12345678", "12345678")).toBe(true);
    expect(model.passphraseReady("1234567", "1234567")).toBe(false);
    expect(model.passphraseReady("12345678", "12345679")).toBe(false);
  });
});

describe("the topics to hand over", () => {
  // Kitchen (Tiles, Sink), Garden (no topic), then Budget.
  const topic = (id: number, title: string, status = "active") => ({ id, title, status });
  const tree = {
    project: { id: 7, title: "House" },
    epics: [
      { epic: { id: 1, title: "Kitchen" }, topics: [topic(10, "Tiles"), topic(11, "Sink")] },
      { epic: { id: 2, title: "Garden" }, topics: [] },
    ],
    looseTopics: [topic(12, "Budget", "done")],
  } as unknown as ProjectTree;
  const tick = (...ids: string[]) =>
    ids.reduce<model.Ticked>((ticked, id) => model.toggled(tree, ticked, id), new Set());
  const box = (ticked: model.Ticked, id: string) => model.pickRows(tree, ticked).find((row) => row.id === id)?.checked;
  const line = (ticked: model.Ticked, t = en) => model.selectedText(t, "en", model.selected(tree, ticked));

  it("an epic's box stands for its topics", () => {
    expect(box(tick("T-10"), "E-1")).toBe("mixed");
    const full = tick("T-10", "E-1");
    expect([box(full, "E-1"), box(full, "T-10"), box(full, "T-11")]).toEqual([true, true, true]);
    expect(tick("T-10", "E-1", "E-1").size).toBe(0);
    expect(box(tick("E-2"), "E-2")).toBe(true);
  });

  it("a full epic goes whole, a partial one as its topics", () => {
    expect(model.selected(tree, tick("T-10", "T-12"))).toMatchObject({ projectId: 7, epics: [], topics: [10, 12] });
    expect(model.selected(tree, tick("E-1", "T-12"))).toMatchObject({ epics: [1], topics: [10, 11, 12] });
  });

  it("what is gone is no longer ticked", () => {
    expect(model.selected(tree, new Set(["T-10", "T-99", "E-9"]))).toMatchObject({ epics: [], topics: [10] });
  });

  it("the row of the menu is ticked", () => {
    expect([...model.preselected(tree, { level: "topic", id: 11 })]).toEqual(["T-11"]);
    expect([...model.preselected(tree, { level: "epic", id: 1 })]).toEqual(["T-10", "T-11"]);
    expect(model.preselected(tree, { level: "project", id: 7 }).size).toBe(0);
  });

  it("the count says when an epic goes whole", () => {
    expect(line(tick("T-10"))).toBe("1 topic selected");
    expect(line(tick("E-1"))).toBe("2 topics selected, with Kitchen as a whole");
    expect(line(tick("E-1"), fr)).toBe("2 sujets sélectionnés, avec Kitchen en entier");
    expect(line(tick("E-1", "E-2", "T-12"))).toBe("3 topics selected, with 2 epics as a whole");
    expect(line(tick("E-2"))).toBe("1 epic selected");
  });
});

describe("the import", () => {
  const change = (more: Partial<ImportChange>): ImportChange =>
    ({
      ...{ title: "Tiles", status: null, isNew: false, renamedFrom: null, gains: GAINS },
      changed: { status: false, state: false, description: false, priority: false, due: false, report: false },
      ...more,
    }) as ImportChange;

  it("says what changes in a record, in a fixed order", () => {
    const gains = { ...GAINS, entries: 3, entriesChanged: 1, files: 1 };
    const changed = { status: true, state: true, description: false, priority: false, due: false, report: true };
    expect(model.changeText(en, change({ status: "blocked", renamedFrom: "Floor", changed, gains }))).toBe(
      "renamed from Floor, now Blocked, current state updated, Report to changed, 3 new entries, 1 new file, 1 entry changed",
    );
    expect(model.changeText(fr, change({ isNew: true, gains: { ...GAINS, notes: 2 } }))).toBe(
      "nouveau, 2 nouvelles notes",
    );
  });

  it("closes the list with what is outside topics and epics", () => {
    expect(model.elsewhereText(en, { rows: [], elsewhere: GAINS })).toBeUndefined();
    expect(model.elsewhereText(en, { rows: [], elsewhere: { ...GAINS, contacts: 1, knowledgeChanged: 2 } })).toBe(
      "Elsewhere in the project: 1 new contact, 2 documents or memories changed",
    );
  });

  it("refuses in a sentence", () => {
    const say = (...error: ConstructorParameters<typeof ActaError>) =>
      model.importRefusal(en, "en", toWire(new ActaError(...error)));
    expect(say("wrong_passphrase", "x")).toBe("Wrong passphrase.");
    expect(say("damaged", "x")).toBe("This backup is damaged or incomplete. Nothing was imported.");
    expect(say("invalid", "x")).toBe("This is not an Acta backup.");
    expect(say("format_too_new", "x", { found: 99, supported: 8 })).toContain("99");
  });

  it("says where the backup's vault goes, and with which key", () => {
    const say = (kind: string, opened: boolean, here: { unlocked?: boolean; windowsHello?: boolean }, waiting = 0) =>
      model.vaultLine(
        en,
        {
          report: { ...emptyReport(), vault: { kind, waiting } } as never,
          vault: { opened, recovery: true, password: true },
        },
        { unlocked: false, windowsHello: false, ...here },
      );
    expect(say("none", false, {})).toBeNull();
    expect(say("same", false, {})).toBe(en("import.vault_same"));
    expect(say("adopted", true, { windowsHello: true })).toBe(en("import.vault_new"));
    expect(say("adopted", true, {})).toBe(en("import.vault_new_master"));
    expect(say("adopted", false, { windowsHello: true })).toBe(en("import.vault_new_recovery"));
    expect(say("adopted", false, {})).toBe(en("import.vault_new_locked_master"));
    expect(say("other", true, { unlocked: true })).toBeNull();
    expect(say("other", true, { unlocked: true }, 2)).toBe(en("import.vault_other", { n: 2 }));
    expect(say("other", true, {}, 2)).toBe(en("import.vault_other_unlock", { n: 2 }));
    expect(say("other", false, {}, 2)).toBe(en("import.vault_other_locked", { n: 2 }));
  });

  it("sums what it did and says what is left to do", () => {
    const report = {
      ...emptyReport(),
      topics: { created: 2, updated: 1, skipped: 4 },
      filesMissing: ["a.pdf"],
      vaultUnshared: 2,
    };
    report.notes = { created: 1, updated: 0, skipped: 0 };
    const text = model.importedText(en, { report, missing: 1, hadAutomatic: true });
    expect(text).toMatch(/^Imported: 3 created, 1 updated\./);
    expect(text).toContain(en("import.folders", { n: 1 }));
    expect(text).toContain(en("import.files_missing", { n: 1 }));
    expect(text).toContain(en("import.vault_unshared", { n: 2 }));
    expect(text).toContain(en("import.recovered_manual"));
    expect(model.importCounts(en, report).map(({ kind }) => kind)).toEqual(["Topics", "Notes"]);
  });
});

it("a reset names each kind once, and wants the word of the language", () => {
  const none = { vault_entries: 0, projects: 0, topics: 0, notes: 0, documents: 0, memories: 0, files: 0, contacts: 0 };
  expect(model.resetCountsText(en, { ...none, projects: 4, topics: 1, files: 2 })).toBe(
    "4 projects \u00b7 1 topic \u00b7 2 files",
  );
  expect(model.resetCountsText(fr, none)).toBe("");
  expect(model.isResetWord(en, " Reset ")).toBe(true);
  expect(model.isResetWord(fr, "Réinitialiser")).toBe(true);
  expect(model.isResetWord(fr, "reset")).toBe(false);
  expect(model.isResetWord(en, "")).toBe(false);
});

it("a file is named after the project and the day", () => {
  const at = new Date(2026, 11, 16, 12);
  expect(backupName(at)).toBe("acta-2026-12-16.acta-backup");
  expect(handoverName("Alexandre's renovation", at)).toBe(
    "acta-handover-alexandre-s-renovation-2026-12-16.acta-backup",
  );
  expect(handoverName("  Été / 2027 ", at)).toBe("acta-handover-été-2027-2026-12-16.acta-backup");
  expect(handoverName("///", at)).toBe("acta-handover-project-2026-12-16.acta-backup");
  expect(handoverName("x".repeat(90), at).length).toBeLessThan(90);
});
