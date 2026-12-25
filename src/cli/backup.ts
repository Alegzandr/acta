/** `acta export` and `acta import` (ADR 0007), and the automatic snapshots. The user's only: a backup holds everything. */
import fs from "node:fs";
import path from "node:path";
import { syncAllFolders } from "../core/claude/settings.ts";
import { invalid } from "../core/error.ts";
import { BACKUP_EXTENSION, checkBackupFile, readBackup, recordExport, writeBackup } from "../core/exchange/backup.ts";
import { exportFile } from "../core/exchange/export.ts";
import { importFile, previewImport } from "../core/exchange/import.ts";
import type { ImportCounts, ImportReport } from "../core/exchange/place.ts";
import { parseShortId } from "../core/model.ts";
import { refreshLinkIndex } from "../core/store/folders.ts";
import { PASSPHRASE_MIN, strength } from "../core/strength.ts";
import { type Command, command, FILE_EXISTS, firstLine, onlyTheUser, writeError } from "./cli.ts";

// ---- the passphrase: from the terminal or stdin, never an argument or a variable ----

/** Asks on the terminal, without showing what is typed. */
function ask(question: string): Promise<string> {
  const { stdin, stderr } = process;
  stderr.write(question);
  stdin.setRawMode(true).setEncoding("utf8").resume();
  return new Promise((resolve, reject) => {
    let typed: string[] = [];
    const end = (action: () => void) => {
      stdin.off("data", read).setRawMode(false).pause();
      stderr.write("\n");
      action();
    };
    const read = (keys: string) => {
      // An arrow or another key that is not text.
      if (keys.startsWith("\x1b")) return;
      for (const key of keys) {
        if (key === "\r" || key === "\n") return end(() => resolve(typed.join("")));
        if (key === "\x03" || key === "\x04") return end(() => reject(invalid("cancelled; nothing was written")));
        if (key === "\x7f" || key === "\b") typed = typed.slice(0, -1);
        else if (key >= " ") typed.push(key);
      }
    };
    stdin.on("data", read);
  });
}

async function passphrase({ fromStdin, isNew }: { fromStdin: boolean; isNew: boolean }): Promise<string> {
  if (!fromStdin && !process.stdin.isTTY) {
    throw invalid("no terminal to ask the passphrase on; pass it on stdin with --passphrase-stdin");
  }
  const given = await (fromStdin ? firstLine() : ask("Passphrase: "));
  if (isNew && [...given].length < PASSPHRASE_MIN) {
    throw invalid(`a passphrase needs at least ${PASSPHRASE_MIN} characters`);
  }
  if (isNew && !fromStdin && (await ask("Repeat the passphrase: ")) !== given) {
    throw invalid("the two passphrases differ; nothing was written");
  }
  return given;
}

const PASSPHRASE = {
  "passphrase-stdin": {
    type: "flag",
    about: "Read the passphrase from the first line of stdin instead of asking on the terminal",
  },
} as const;

// ---- what an import did ----

const clause = (n: number, one: string, many: (n: number) => string) => (n === 0 ? [] : [n === 1 ? one : many(n)]);

function vaultClause({ vault }: ImportReport): string[] {
  switch (vault.kind) {
    case "none":
      return [];
    case "skipped":
      return ["the vault left out"];
    case "adopted":
      return ["vault adopted: it opens with its recovery key or master password"];
    case "same":
      return ["vault merged"];
    case "other":
      return clause(
        vault.waiting,
        "1 vault entry waits for that backup's passphrase or its vault's key, open Acta",
        (n) => `${n} vault entries wait for that backup's passphrase or its vault's key, open Acta`,
      );
  }
}

export function importText(report: ImportReport, { dryRun }: { dryRun: boolean }): string {
  const counts = Object.values(report).filter(
    (value): value is ImportCounts => typeof value === "object" && "created" in value,
  );
  const sum = (key: keyof ImportCounts) => counts.reduce((total, c) => total + c[key], 0);
  const done = `${sum("created")} created, ${sum("updated")} updated, ${sum("skipped")} skipped`;
  return [
    dryRun ? `would import: ${done} (nothing written)` : `ok imported: ${done} (a snapshot was taken first)`,
    ...clause(
      report.foldersRefused,
      "1 folder on a network path left out",
      (n) => `${n} folders on a network path left out`,
    ),
    ...clause(report.filesMissing.length, "1 file not in the backup", (n) => `${n} files not in the backup`),
    ...clause(
      report.revived,
      "1 record back from the trash: the file adds to it",
      (n) => `${n} records back from the trash: the file adds to them`,
    ),
    ...vaultClause(report),
    ...clause(
      report.vaultUnshared,
      "1 vault entry is not shared with agents: turn its access on in Acta",
      (n) => `${n} vault entries are not shared with agents: turn their access on in Acta`,
    ),
  ].join("; ");
}

export const BACKUP_COMMANDS: Record<string, Command> = {
  export: command({
    about: `Back up everything, or one project, to a .${BACKUP_EXTENSION} file encrypted with a passphrase`,
    args: "<path>",
    options: {
      project: { type: "text", value: "P-n", about: "This project only" },
      "no-files": { type: "flag", about: "Leave the content of attached files out (names and sizes stay)" },
      ...PASSPHRASE,
    },
    async run(cli, [given = ""], { project, "no-files": noFiles, "passphrase-stdin": fromStdin }) {
      onlyTheUser("Export is for you to run, not Claude Code.");
      const projectId = project === undefined ? null : parseShortId("project", project);
      if (project !== undefined && projectId === null) throw invalid("--project takes P-n");
      const target = given.endsWith(`.${BACKUP_EXTENSION}`) ? given : `${given}.${BACKUP_EXTENSION}`;
      // Before the passphrase is asked.
      if (fs.existsSync(target)) throw invalid(FILE_EXISTS);
      const secret = await passphrase({ fromStdin, isNew: true });
      const store = cli.store();
      const file = exportFile(store, projectId);
      try {
        await writeBackup(store, file, target, Buffer.from(secret), { files: !noFiles, replace: false });
      } catch (error) {
        throw writeError(error);
      }
      recordExport(store);
      const n = file.attachments.length;
      const parts = [
        `${file.projects.length} projects, ${file.topics.length} topics, ${file.entries.length} entries`,
        `${file.knowledge.length} knowledge entries`,
        ...(n > 0 ? [`${n} files${noFiles ? " (names only)" : ""}`] : []),
      ];
      const weak = strength(secret) === "weak" ? " The passphrase is weak: a longer one is safer." : "";
      cli.print(
        `ok backed up ${parts.join(", ")} to ${path.basename(target)}. Keep the passphrase: Acta cannot recover it.${weak}`,
      );
    },
  }),
  import: command({
    about: `Merge an .${BACKUP_EXTENSION} into the database`,
    args: "<path>",
    options: { "dry-run": { type: "flag", about: "Report what would change without writing" }, ...PASSPHRASE },
    async run(cli, [file = ""], { "dry-run": dryRun, "passphrase-stdin": fromStdin }) {
      // It can set what only the user sets: commit modes, active folders (ADR 0011).
      onlyTheUser("Import is for you to run, not Claude Code.");
      try {
        await checkBackupFile(file);
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        throw code === "ENOENT" || code === "EACCES" || code === "EISDIR"
          ? invalid(`cannot read the file: ${code}`)
          : error;
      }
      const backup = await readBackup(file, Buffer.from(await passphrase({ fromStdin, isNew: false })));
      const store = cli.store();
      const report = dryRun ? previewImport(store, backup).report : importFile(store, backup);
      // It may bring other commit modes for folders that are here.
      if (!dryRun) await syncAllFolders(store);
      cli.print(importText(report, { dryRun }));
    },
  }),
  "snapshot list": command({
    about: "The automatic snapshots, newest first",
    run(cli) {
      const all = cli.store().snapshots();
      cli.print(all.map((s) => `${path.basename(s.path)}  ${s.kind}`).join("\n") || "no snapshots yet");
    },
  }),
  "snapshot restore": command({
    about: 'Replace the database with a snapshot, by its name or "latest" (the current state is snapshotted first)',
    args: "<name>",
    run(cli, [wanted]) {
      onlyTheUser("Restoring a snapshot is for you to run, not Claude Code.");
      const store = cli.store();
      const all = store.snapshots();
      const picked = wanted === "latest" ? all[0] : all.find((s) => path.basename(s.path) === wanted);
      if (!picked) throw invalid("no such snapshot; see acta snapshot list");
      store.restoreSnapshot(picked.path);
      refreshLinkIndex(store);
      cli.print(`ok restored ${path.basename(picked.path)}; the state before it was snapshotted first`);
    },
  }),
};
