/**
 * Linux: an installed AppImage puts itself in the desktop's launcher, with its
 * icon (ADR 0004). Files are written only when missing or different.
 */
import fs from "node:fs";
import path from "node:path";

/** The `Exec` value that starts `file`; null for a path the format cannot hold. */
export function execValue(file: string): string | null {
  if (/[\r\n]/.test(file)) return null;
  const quoted = file
    // Escaped inside a quoted argument, then once more as a string of the file.
    .replaceAll("\\", "\\\\\\\\")
    .replace(/["`$]/g, (c) => `\\\\${c}`)
    // A single percent sign starts a field code.
    .replaceAll("%", "%%");
  return `"${quoted}"`;
}

export function desktopEntry(appImage: string): string | null {
  const exec = execValue(appImage);
  return (
    exec &&
    `[Desktop Entry]
Type=Application
Name=Acta
Comment=Project tracker and scoped memory for Claude Code
Exec=${exec}
Icon=acta
Terminal=false
Categories=Development;ProjectManagement;
StartupWMClass=acta
`
  );
}

export function writeDesktopEntry(appImage: string, icon: Buffer, dataHome: string): boolean {
  const entry = desktopEntry(appImage);
  if (!entry) return false;
  const written = [
    write(path.join(dataHome, "applications", "acta.desktop"), Buffer.from(entry)),
    write(path.join(dataHome, "icons/hicolor/512x512/apps/acta.png"), icon),
  ];
  return written.includes(true);
}

function write(file: string, content: Buffer): boolean {
  if (fs.existsSync(file) && fs.readFileSync(file).equals(content)) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return true;
}
