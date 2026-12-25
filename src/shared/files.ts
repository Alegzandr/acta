/** Attached files in the hands of another app, and files saved out of Acta. */
import type { WireError } from "../core/error.ts";
import type { FromFile } from "../core/files/document.ts";
import type { Result } from "./ipc.ts";

/** An attached file open in another app. `refused`: its last save could not come back. */
export interface OpenCopyState {
  key: number;
  name: string;
  refused: boolean;
  /** Acta may not have what it holds. */
  unsaved: boolean;
}

export type CopyEvent =
  /** What the other app saved is in Acta. `to`: where the file is, for people. */
  | { kind: "saved"; key: number; to: string }
  | { kind: "failed"; key: number; name: string; reason: WireError }
  /** The other app let go of it. */
  | { kind: "released"; key: number };

/** What the page may ask to save as a file. */
export type Savable = { kind: "attachment" | "knowledge"; id: number };

/** `target` names the file chosen, for what comes after. */
export type SaveOutcome =
  | { saved: true; target: number; name: string; folder: string }
  | { saved: false; target: number; name: string; reason: string };

export interface FilesBridge {
  copies(): Promise<OpenCopyState[]>;
  onCopies(listener: (copies: OpenCopyState[]) => void): () => void;
  onCopyEvent(listener: (event: CopyEvent) => void): () => void;
  /** Opens an attached file, or a version it had, in the system's app for it, as a copy. False when no app took it. */
  open(id: number, versionId: number | null): Promise<Result<boolean>>;
  /** The last save comes back and the copy goes. "busy": the other app still has it. */
  done(key: number): Promise<"done" | "busy" | WireError>;
  discard(key: number): Promise<void>;
  showCopy(key: number): Promise<void>;
  /** Asks where, then writes. Null when the user gave up. */
  saveAs(what: Savable): Promise<SaveOutcome | null>;
  /** The same file at the same place, after a failure. */
  saveAgain(target: number): Promise<SaveOutcome | null>;
  showSaved(target: number): Promise<void>;
  /** Asks for a Markdown or text file, and gives the document it makes. Null when the user gave up. */
  readDocument(): Promise<FromFile | null>;
}
