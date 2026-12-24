/** Hands a file of a linked folder to the system. Acta never runs a program: such a file is only shown. */
import fs from "node:fs/promises";
import { shell } from "electron";
import { isProgram, join, resolveInside } from "../core/files/tree.ts";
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

export function showFile(store: Store, id: unknown, file: unknown): void {
  shell.showItemInFolder(join(folder(store, id as number).path, file as string));
}
