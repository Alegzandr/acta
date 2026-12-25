/** Files that leave Acta, where the user says. */
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/** Beside it first, then in its place: a failure leaves what was there. `mode`: who may read a file that is new. */
export async function writeReplacing(file: string, chunks: Iterable<Uint8Array | string>, mode = 0o666): Promise<void> {
  const partial = path.join(path.dirname(file), `.acta-${randomBytes(6).toString("hex")}.part`);
  // Who may read it is as any file the user saves: that of the one it replaces, or the system's usual.
  const before = await fs.stat(file).catch(() => null);
  try {
    const out = await fs.open(partial, "wx", before ? before.mode & 0o777 : mode);
    try {
      // Refused on a drive whose files belong to no one here: the save matters more.
      if (before) await out.chmod(before.mode & 0o777).catch(() => {});
      for (const chunk of chunks) await out.writeFile(chunk);
      await out.sync();
    } finally {
      await out.close();
    }
    await fs.rename(partial, file);
  } catch (error) {
    await fs.rm(partial, { force: true });
    throw error;
  }
}

/** The name proposed for a document or a memory. */
export function documentFileName(title: string): string {
  const name = [...title.replace(/[<>:"/\\|?*\p{Cc}]/gu, "-")].slice(0, 80).join("").trim();
  return `${name.replace(/^\.+|\.+$/g, "").trim() || "document"}.md`;
}

/** The body under its title, unless it starts with one. */
export function documentFileText(title: string, body: string): string {
  const text = body.trimEnd();
  return text.trimStart().startsWith("# ") ? `${text}\n` : `# ${title}\n\n${text}\n`;
}
