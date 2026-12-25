/** Backups, handovers, imports, snapshots, reset, and a database that does not open: what the page asks for and is told. */
import type { WireError } from "../core/error.ts";
import type { Handover } from "../core/exchange/handover.ts";
import type { ImportInto, ImportPlaces, ImportReport } from "../core/exchange/place.ts";
import type { TrashRef } from "../core/model.ts";
import type { ResetOptions } from "../core/reset.ts";
import type { Erased } from "../core/store/maintenance.ts";
import type { ClientDoc, DocFormat } from "./client-doc.ts";
import type { Result } from "./ipc.ts";

export interface SavedFile {
  /** Its name, without the folder. */
  name: string;
  projects: number;
  epics: number;
  topics: number;
}

export interface Preview {
  report: ImportReport;
  /** `ImportChanges`, in JSON: thousands of rows cross to the page as one text. */
  changes: string;
}

export interface OpenedBackup extends Preview {
  exportedAt: number;
  version: number;
  projects: number;
  /** For a file of one project, when there are projects here. */
  places: ImportPlaces | null;
  /** The file's vault: what opens it. */
  vault: { opened: boolean; recovery: boolean; password: boolean };
}

export interface Imported {
  report: ImportReport;
  /** Working folders that are not on this computer. */
  missing: number;
  /** A recovered folder committed automatically: it is Manual now. */
  hadAutomatic: boolean;
}

/** What Acta says once, as the page opens. */
export type Notice =
  | { kind: "restored"; at: number }
  | { kind: "reset_failed" }
  | { kind: "recovered"; imported: Imported }
  /** Empty, and the unreadable database is kept under this name. */
  | { kind: "recovery_failed"; keptAs: string };

/** The database does not open. Nothing was changed. */
export interface Lost {
  file: string;
  /** The name it keeps when one starts without it. */
  keptAs: string;
  /** When the newest snapshot that can still be read was taken. */
  snapshot: number | null;
}

export interface ExchangeBridge {
  /** Asks where, then writes the backup. Null when the user gave up. */
  backup(what: { projectId: number | null; files: boolean; passphrase: string }): Promise<Result<SavedFile | null>>;
  handover(what: Handover & { passphrase: string }): Promise<Result<SavedFile | null>>;
  /** Asks where, then writes the client's document, readable by anyone. `name`: the one proposed, without its extension. */
  clientDoc(what: { doc: ClientDoc; format: DocFormat; name: string }): Promise<Result<{ name: string } | null>>;
  /** The file written last, in the system's file manager. */
  showSaved(): Promise<void>;
  /** Asks for a file. Null when the user gave up; `refused` when an import could not read it. */
  chooseImport(): Promise<{ name: string; refused: WireError | null } | null>;
  openImport(passphrase: string): Promise<Result<OpenedBackup>>;
  previewInto(into: ImportInto): Promise<Result<Preview>>;
  /** Without a database, the page opens again on what was imported. */
  import(into: ImportInto | null): Promise<Result<Imported | null>>;
  /** Forgets the file, its passphrase's key and what was read of it. */
  closeImport(): Promise<void>;
  /** Deletes `records` from the trash for good, then every snapshot made until now, once a new one is read whole. */
  eraseSnapshots(records: TrashRef[]): Promise<Result<Erased>>;
  /** Acta starts again. */
  restore(snapshot: string): Promise<Result<null>>;
  /** Folders that could not be reached: nothing was asked for. 0: Acta starts again, empty. */
  reset(options: ResetOptions, anyway: boolean): Promise<Result<number>>;
  /** What a reset may also take, the unreadable databases kept aside, and the data of Acta 0.7 that stays where it is. */
  resetScope(): Promise<{ models: boolean; aside: string[]; earlier: string | null }>;
  /** The folders get Acta's settings back. */
  cancelReset(): Promise<void>;
  /** Without a database: opens it again, or its last snapshot or an empty one beside it. The page opens again. */
  retry(): Promise<void>;
  startFromSnapshot(): Promise<Result<null>>;
  startEmpty(): Promise<Result<null>>;
}
