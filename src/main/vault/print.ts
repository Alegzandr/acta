/**
 * "Print…" of a recovery key: the system's print dialog, over one page made in
 * memory. Acta writes nothing to a file, and what the printer does with the
 * page is the person's. Not on Linux, where Chromium goes through a file.
 */
import { BrowserWindow, session } from "electron";

export const PRINTS = process.platform !== "linux";

export type Printed = "printed" | "cancelled" | "failed";

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escaped = (text: string) => text.replace(/[&<>"]/g, (char) => ESCAPES[char] as string);

/** The words in three columns, as the dialog shows them. */
export function recoveryPage(words: string[], { heading, date, hint }: Record<"heading" | "date" | "hint", string>) {
  const items = words.map((word) => `<li>${escaped(word)}</li>`).join("");
  return `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escaped(heading)}</title>
<style>
  @page { margin: 20mm; }
  body { margin: 0; color: #000; font: 11pt/1.5 system-ui, sans-serif; }
  h1 { margin: 0; font-size: 18pt; font-weight: 600; }
  ol { max-width: 150mm; margin: 10mm 0; padding: 0 0 0 9mm; columns: 3; }
  li { break-inside: avoid; padding: 1.2mm 0 1.2mm 1mm; font: 13pt/1.3 ui-monospace, Consolas, monospace; }
</style>
<h1>${escaped(heading)}</h1><div>${escaped(date)}</div><ol>${items}</ol><p>${escaped(hint)}</p>`;
}

export async function printPage(html: string): Promise<Printed> {
  // Kept in memory, apart from the app's own. Without the empty list Chromium fetches a dictionary from Google.
  const apart = session.fromPartition("vault-print");
  apart.setSpellCheckerLanguages([]);
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      ...{ sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, spellcheck: false },
      session: apart,
    },
  });
  try {
    await window.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html).toString("base64")}`);
    return await new Promise((done) => {
      window.webContents.print({ silent: false, printBackground: false }, (printed, reason) =>
        done(printed ? "printed" : /cancel/i.test(reason) ? "cancelled" : "failed"),
      );
    });
  } catch {
    return "failed";
  } finally {
    window.destroy();
  }
}
