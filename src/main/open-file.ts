/** Hands a file of a linked folder to the system. Acta never runs a program: such a file is only shown. */
import fs from "node:fs/promises";
import path from "node:path";
import { shell } from "electron";
import { isProgram, resolveInside } from "../core/files/tree.ts";
import { folder } from "../core/store/folders.ts";
import type { Store } from "../core/store/store.ts";

export async function openFile(store: Store, id: unknown, file: unknown): Promise<boolean> {
  try {
    // Links resolved: what is checked is what is opened.
    const real = await resolveInside(folder(store, id as number).path, file as string);
    if (!(await fs.stat(real)).isFile() || (await isProgram(real))) return false;
    return (await shell.openPath(real)) === "";
  } catch {
    return false;
  }
}

/** A link is shown where it is, not where it leads; the folder it is in must be inside. */
export async function showFile(store: Store, id: unknown, file: unknown): Promise<void> {
  const parts = typeof file === "string" ? file.split("/").filter(Boolean) : [];
  const name = parts.pop();
  if (name === undefined || name === "..") return;
  try {
    const parent = await resolveInside(folder(store, id as number).path, parts.join("/"));
    shell.showItemInFolder(path.join(parent, name));
  } catch {
    // Gone, or out of the folder: nothing to show.
  }
}
