import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { connect, DB_FILE, userVersion } from "../src/core/db.ts";
import { Key, KeyFile, LEGACY_KEYCHAIN_ACCOUNT, MemoryKeyStore, osKeyStores } from "../src/core/keys.ts";
import { baseDirsFromEnv, dataDir, legacyDataDir } from "../src/core/paths.ts";
import { MIGRATIONS, SCHEMA_VERSION } from "../src/core/schema.ts";
import { dailyMaintenance } from "../src/core/store/maintenance.ts";
import * as records from "../src/core/store/records.ts";
import { search } from "../src/core/store/search.ts";
import { Store } from "../src/core/store/store.ts";
import * as timeline from "../src/core/store/timeline.ts";
import { addTranscript, transcript, transcriptText } from "../src/core/store/transcripts.ts";
import { legacyFixture, openStore, tempDir } from "./helpers.ts";

const digest = (dir: string) =>
  Object.fromEntries(
    fs.readdirSync(dir).map((name) => [
      name,
      createHash("sha256")
        .update(fs.readFileSync(path.join(dir, name)))
        .digest("hex"),
    ]),
  );
const code = (action: () => unknown) => {
  try {
    action();
    return "no error";
  } catch (error) {
    return (error as { code?: string }).code;
  }
};

describe("opening", () => {
  it("creates an encrypted database and opens it again", () => {
    const dir = tempDir();
    const keys = new MemoryKeyStore();
    const first = openStore(dir, keys);
    expect(first.outcome).toBe("created");
    records.createProject(first, { title: "Zanzibar marker" }, "human");
    for (const name of fs.readdirSync(dir)) {
      const bytes = fs.readFileSync(path.join(dir, name)).toString("latin1");
      expect(bytes).not.toContain("Zanzibar");
      if (name.startsWith(DB_FILE)) expect(bytes).not.toContain("SQLite format 3");
    }
    const second = openStore(dir, keys);
    expect(second.outcome).toBe("existing");
    expect(records.projects(second)[0]?.title).toBe("Zanzibar marker");
  });

  it("touches nothing when the key is lost, wrong or unreachable", () => {
    const dir = tempDir();
    const keys = new MemoryKeyStore();
    openStore(dir, keys).close();
    const before = digest(dir);
    const kept = keys.key;
    keys.key = null;
    expect(code(() => openStore(dir, keys))).toBe("key_missing");
    expect(keys.key).toBeNull();
    keys.key = Key.generate();
    expect(code(() => openStore(dir, keys))).toBe("key_wrong");
    keys.failing = true;
    expect(code(() => openStore(dir, keys))).toBe("key_store");
    expect(digest(dir)).toEqual(before);
    keys.failing = false;
    keys.key = kept;
    expect(openStore(dir, keys).outcome).toBe("existing");
  });

  it("upgrades from every earlier schema, with a snapshot first", () => {
    for (const from of [1, 6, SCHEMA_VERSION - 1]) {
      const dir = tempDir();
      const keys = new MemoryKeyStore();
      keys.key = Key.generate();
      const db = connect(path.join(dir, DB_FILE), keys.key, { create: true });
      for (const sql of MIGRATIONS.slice(0, from)) db.exec(sql);
      db.pragma(`user_version = ${from}`);
      db.exec(`INSERT INTO projects (uuid, title, position, created_at, updated_at, updated_by)
               VALUES ('u', 'Kept', 0, 1, 1, 'human')`);
      db.close();
      const store = openStore(dir, keys);
      expect(records.projects(store)[0]?.title).toBe("Kept");
      expect(store.snapshots().map((s) => s.kind)).toEqual(["migration"]);
    }
  });

  it("keeps the transcripts, their people and their words when they may be on a project", () => {
    const dir = tempDir();
    const keys = new MemoryKeyStore();
    keys.key = Key.generate();
    const db = connect(path.join(dir, DB_FILE), keys.key, { create: true });
    for (const sql of MIGRATIONS.slice(0, 16)) db.exec(sql);
    db.pragma("user_version = 16");
    db.exec(`
      INSERT INTO projects (id, uuid, title, position, created_at, updated_at, updated_by)
        VALUES (1, 'p', 'Kept', 0, 1, 1, 'human');
      INSERT INTO epics (id, uuid, project_id, title, position, created_at, updated_at, updated_by)
        VALUES (2, 'e', 1, 'Epic', 0, 1, 1, 'human');
      INSERT INTO contacts (id, uuid, project_id, name, name_key, created_by, created_at, updated_at, updated_by)
        VALUES (3, 'c', 1, 'Alexandre', 'alexandre', 'human', 1, 1, 'human');
      INSERT INTO transcripts (id, uuid, project_id, epic_id, title, met_on, source, text, lines, chars, processed_at,
                               processed_by, outputs, created_by, created_at, updated_at, updated_by)
        VALUES (7, 't', 1, 2, 'Sync', '2026-12-01', 'sync.vtt', 'Alexandre: the ledger', 1, 21, 5, 'claude',
                '[{"kind":"epic","uuid":"e"}]', 'human', 2, 3, 'human');
      INSERT INTO transcript_people (transcript_id, contact_id, position) VALUES (7, 3, 0)`);
    db.close();
    const store = openStore(dir, keys);
    const owner = { level: "epic", id: 2 };
    expect(transcript(store, 7)).toMatchObject({
      ...{ owner, title: "Sync", metOn: "2026-12-01", source: "sync.vtt", lines: 1, chars: 21, createdAt: 2 },
      ...{ processedAt: 5, processedBy: "claude", outputs: [{ record: { kind: "epic", id: 2 } }] },
      participants: [{ id: 3, name: "Alexandre" }],
    });
    expect(transcriptText(store, 7)).toBe("Alexandre: the ledger");
    const found = (text: string) => search(store, { text }).items.map(({ record }) => record);
    expect(found("ledger")).toEqual([{ kind: "transcript", id: 7 }]);
    const added = { owner: { level: "project", id: 1 }, title: "Steering", text: "Marie: the budget" } as const;
    expect(found("budget")).toEqual([]);
    const id = addTranscript(store, added, "human");
    expect(found("budget")).toEqual([{ kind: "transcript", id }]);
    expect(store.all("PRAGMA foreign_key_check")).toEqual([]);
  });
});

describe("the data of Acta 0.7", () => {
  it("is imported from a copy, the original left byte for byte", () => {
    const legacy = legacyFixture();
    const before = digest(legacy);
    const dir = tempDir();
    const keys = new MemoryKeyStore();
    const store = openStore(dir, keys, legacy);
    expect(store.outcome).toBe("imported");
    expect(digest(legacy)).toEqual(before);
    expect(keys.key?.equals(new KeyFile(legacy).load())).toBe(false);
    expect(fs.readdirSync(dir).filter((n) => n.startsWith("import"))).toEqual([]);

    const [first, second] = records.trees(store);
    expect(first?.project).toMatchObject({ title: "Atelier", inbox: 2, progress: { done: 0, total: 3 } });
    expect(second?.project.title).toBe("Second project");
    expect(first?.looseTopics.map((t) => t.title)).toEqual(["Naming"]);
    expect(first?.epics[0]?.topics.map((t) => [t.title, t.status])).toEqual([
      ["Embed the terminal", "active"],
      ["Scrollback", "blocked"],
      ["Old idea", "dropped"],
    ]);
    const page = timeline.entries(store, 1);
    expect(page.items.map((e) => [e.seq, e.kind, e.author])).toEqual([
      [2, "decision", "human"],
      [1, "progress", "claude"],
    ]);
    // The full-text indexes came along, accents folded.
    expect(store.all("SELECT rowid FROM entries_fts WHERE entries_fts MATCH 'decision'")).toHaveLength(1);
    expect(store.value("PRAGMA integrity_check")).toBe("ok");
    expect(store.all("PRAGMA foreign_key_check")).toEqual([]);
    expect(openStore(dir, keys, legacy).outcome).toBe("existing");
  });

  it("includes what was still in the WAL of a running app", () => {
    const legacy = legacyFixture();
    const key = new KeyFile(legacy).load() as Key;
    const running = connect(path.join(legacy, DB_FILE), key);
    running.exec("UPDATE projects SET title = 'Renamed' WHERE id = 1");
    const before = digest(legacy);
    expect(records.projects(openStore(tempDir(), new MemoryKeyStore(), legacy))[0]?.title).toBe("Renamed");
    expect(digest(legacy)).toEqual(before);
    running.close();
  });

  it("comes over whole when it is larger than the page cache", () => {
    const legacy = legacyFixture();
    const old = connect(path.join(legacy, DB_FILE), new KeyFile(legacy).load() as Key);
    // Sizes that broke a copy written with a rollback journal: most others did not.
    old.transaction(() => {
      const chunks = 40;
      old
        .prepare(
          `INSERT INTO attachment_blobs (id, hash, size, media_type, complete, created_at)
           VALUES (1, 'a', ?, 'x', 1, 1)`,
        )
        .run(chunks * 262_144);
      const chunk = old.prepare("INSERT INTO attachment_chunks (blob_id, seq, data) VALUES (1, ?, ?)");
      for (let seq = 0; seq < chunks; seq++) chunk.run(seq, Buffer.alloc(262_144, seq + 1));
      const entry = old.prepare(
        `INSERT INTO entries (uuid, topic_id, seq, kind, author, text, created_at, updated_at, updated_by)
         VALUES (?, 1, ?, 'progress', 'human', ?, 1, 1, 'human')`,
      );
      for (let i = 0; i < 11_000; i++) entry.run(`entry-${i}`, 1000 + i, `Step ${i} ${"x".repeat(i % 300)}`);
    })();
    const content = (all: (sql: string) => unknown[]) => [
      all("SELECT seq, hex(substr(data, 1, 1)) AS first, length(data) AS size FROM attachment_chunks ORDER BY seq"),
      all("SELECT uuid, text FROM entries ORDER BY id"),
    ];
    const before = content((sql) => old.prepare(sql).all());
    old.close();

    const store = openStore(tempDir(), new MemoryKeyStore(), legacy);
    expect(store.value("PRAGMA integrity_check")).toBe("ok");
    expect(content((sql) => store.all(sql))).toEqual(before);
  });

  it("leaves no database behind when it cannot be read", () => {
    const legacy = legacyFixture();
    fs.rmSync(path.join(legacy, "acta.key"));
    const dir = tempDir();
    expect(code(() => openStore(dir, new MemoryKeyStore(), legacy))).toBe("key_missing");
    expect(fs.existsSync(path.join(dir, DB_FILE))).toBe(false);
  });

  it("leaves nothing of an import that fails at its end, and the next one goes through", () => {
    const legacy = legacyFixture();
    const dir = tempDir();
    const keys = new MemoryKeyStore();
    const rename = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
      throw new Error("held by another program");
    });
    expect(() => openStore(dir, keys, legacy)).toThrow("held by another program");
    rename.mockRestore();
    expect(fs.readdirSync(dir).filter((n) => n.startsWith("import") || n.startsWith(DB_FILE))).toEqual([]);
    expect(openStore(dir, keys, legacy).outcome).toBe("imported");
  });

  it("has the schema this app creates", () => {
    const shape = (store: ReturnType<typeof openStore>) =>
      store.all("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name");
    expect(shape(openStore(tempDir(), new MemoryKeyStore(), legacyFixture()))).toEqual(shape(openStore()));
  });
});

describe("records and timeline", () => {
  it("logs an entry with a state and a status in one commit", () => {
    const store = openStore();
    const projectId = records.createProject(store, { title: " Acta " }, "human");
    const epicId = records.createEpic(store, { projectId, title: "Terminal" }, "human");
    const topicId = records.createTopic(store, { projectId, epicId, title: "Embed" }, "human");
    const logged = timeline.log(
      store,
      { topicId, kind: "progress", text: "Works", state: "Done soon", status: "active" },
      "claude",
    );
    expect(logged).toMatchObject({ seq: 1, author: "claude", kind: "progress" });
    expect(records.topic(store, topicId)).toMatchObject({
      state: "Done soon",
      status: "active",
      updatedBy: "claude",
    });
    const all = timeline.entries(store, topicId, { includeSystem: true });
    expect(all.items.map((e) => e.event?.kind ?? e.kind).sort()).toEqual(["created", "progress", "state", "status"]);
    expect(timeline.entries(store, topicId).total).toBe(1);
  });

  it("rolls everything back on an error", () => {
    const store = openStore();
    const projectId = records.createProject(store, { title: "Acta" }, "human");
    expect(() =>
      store.write(() => {
        records.createTopic(store, { projectId, title: "Lost" }, "human");
        records.createTopic(store, { projectId, title: "  " }, "human");
      }),
    ).toThrow("title must not be empty");
    expect(records.trees(store)[0]?.looseTopics).toEqual([]);
  });

  it("refuses to write once a newer Acta raised the minimum schema", () => {
    const dir = tempDir();
    const keys = new MemoryKeyStore();
    const store = openStore(dir, keys);
    const newer = openStore(dir, keys);
    newer.write(() => newer.run("UPDATE meta SET value = '999' WHERE key = 'min_compatible_version'"));
    expect(code(() => records.createProject(store, { title: "x" }, "human"))).toBe("read_only");
    expect(records.projects(store)).toEqual([]);
  });
});

describe("snapshots", () => {
  it("clear away what a quit cut short, not what is being taken", () => {
    const store = openStore();
    store.snapshot("manual");
    const folder = path.join(store.dir, "snapshots");
    const gone = spawnSync(process.execPath, ["-e", ""]).pid;
    const files = ["1-old", `${gone}-quit`, `${process.pid}-now`].map((name) => path.join(folder, `.tmp-${name}.db`));
    for (const file of files) fs.writeFileSync(file, "x");
    const before = Date.now() / 1000 - 7200;
    fs.utimesSync(files[0] as string, before, before);
    store.snapshot("manual");
    expect(files.map((file) => fs.existsSync(file))).toEqual([false, false, true]);
  });

  it("restores into the live database, seen by other connections", () => {
    const dir = tempDir();
    const keys = new MemoryKeyStore();
    const store = openStore(dir, keys);
    const other = openStore(dir, keys);
    const projectId = records.createProject(store, { title: "Before" }, "human");
    records.createTopic(store, { projectId, title: "Fermé à clé" }, "human");
    const daily = dailyMaintenance(store);
    expect(dailyMaintenance(store)).toBeNull();
    records.createProject(store, { title: "After" }, "human");
    const version = other.dataVersion();
    store.restoreSnapshot(daily?.snapshot.path as string);
    expect(other.dataVersion()).not.toBe(version);
    expect(records.projects(other).map((p) => p.title)).toEqual(["Before"]);
    expect(store.all("SELECT rowid FROM topics_fts WHERE topics_fts MATCH 'ferme'")).toHaveLength(1);
    expect(store.snapshots().map((s) => s.kind)).toEqual(["restore", "daily"]);
    records.createProject(store, { title: "Again" }, "human");
    expect(records.projects(other)).toHaveLength(2);
    expect(store.value("PRAGMA integrity_check")).toBe("ok");
  });
});

// The way back: the earlier version's own CLI reads what this app writes.
const oracle = process.env.ACTA_LEGACY_CLI;
it.skipIf(!oracle || process.platform !== "linux")("writes files the Rust app reads", () => {
  const home = tempDir();
  const dir = path.join(home, "acta", "data");
  const keys = new MemoryKeyStore();
  const store = openStore(tempDir(), keys, legacyFixture());
  const snapshot = store.snapshot("manual");
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(snapshot.path, path.join(dir, DB_FILE));
  new KeyFile(dir).save(keys.key as Key);
  fs.writeFileSync(path.join(dir, "keystore"), "file");
  const env = { ...process.env, XDG_DATA_HOME: home };
  const run = spawnSync(oracle as string, ["snapshot", "list"], { env, encoding: "utf8" });
  expect(run.stderr).toBe("");
  expect(run.status).toBe(0);
  const db = connect(path.join(dir, DB_FILE), keys.key as Key, { readonly: true });
  expect(userVersion(db)).toBe(SCHEMA_VERSION);
  db.close();
});

// The key of a real 0.7 install is in the Windows Credential Manager. CI only: it writes there.
it.skipIf(!oracle || process.platform !== "win32" || !process.env.CI)("imports from the Credential Manager", () => {
  const home = tempDir();
  const env = { ...process.env, LOCALAPPDATA: home };
  const run = spawnSync(oracle as string, ["snapshot", "list"], { env, encoding: "utf8" });
  expect(run.stderr).toBe("");
  const base = baseDirsFromEnv(env);
  const legacyDir = legacyDataDir("windows", base);
  expect(fs.existsSync(path.join(legacyDir, DB_FILE))).toBe(true);
  const dir = dataDir("windows", base);
  const open = () =>
    Store.open({
      dir,
      keys: osKeyStores("windows", dir),
      legacy: { dir: legacyDir, keys: osKeyStores("windows", legacyDir, LEGACY_KEYCHAIN_ACCOUNT) },
    });
  const first = open();
  expect(first.outcome).toBe("imported");
  first.close();
  const again = open();
  expect(again.outcome).toBe("existing");
  again.close();
});
