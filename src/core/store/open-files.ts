/**
 * The files of linked folders open in tabs, for the next start. The
 * preferences only say which tab holds which: a path stays in the database.
 */
import { ActaError, invalid } from "../error.ts";
import { folder } from "./folders.ts";
import type { Store } from "./store.ts";

export interface OpenFile {
  folder: number;
  path: string;
  /** The page it was opened from. */
  from: string | null;
}
/** By the number the layout knows each by. */
export type OpenFiles = Record<string, OpenFile>;

const KEY = "open_files";
const MOST = 200;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function checked(value: unknown): OpenFiles | null {
  if (!isObject(value)) return null;
  const files: OpenFiles = {};
  for (const [n, file] of Object.entries(value)) {
    if (!/^\d{1,9}$/.test(n) || !isObject(file)) return null;
    const { folder, path, from } = file;
    if (!Number.isSafeInteger(folder) || typeof path !== "string") return null;
    if (from !== null && typeof from !== "string") return null;
    files[n] = { folder: folder as number, path, from };
  }
  return Object.keys(files).length <= MOST ? files : null;
}

/** Those of folders still linked. */
export function openFiles(store: Store): OpenFiles {
  let kept: OpenFiles | null = null;
  try {
    kept = checked(JSON.parse(store.localValue(KEY) ?? "{}"));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  return Object.fromEntries(Object.entries(kept ?? {}).filter(([, file]) => isLinked(store, file.folder)));
}

function isLinked(store: Store, id: number): boolean {
  try {
    return folder(store, id) !== undefined;
  } catch (error) {
    if (error instanceof ActaError) return false;
    throw error;
  }
}

/** Always false: nothing on screen reads them again. */
export function keepOpenFiles(store: Store, files: OpenFiles): false {
  const kept = checked(files);
  if (!kept) throw invalid("not the files of the tabs");
  store.setLocalValue(KEY, Object.keys(kept).length > 0 ? JSON.stringify(kept) : null);
  return false;
}
