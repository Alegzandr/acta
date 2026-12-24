/**
 * The system's own root certificates, for Claude Code in the terminal
 * (ADR 0019, 4): those Mozilla's list lacks, a company's among them, in a file
 * that `NODE_EXTRA_CA_CERTS` names. Public certificates only.
 */
import { X509Certificate } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createPrivateDir } from "../fsutil.ts";

const FILE = path.join("certs", "system-roots.pem");

/** Whoever signed it: one root may have several certificates. */
function nameAndKey(pem: string): string | null {
  try {
    const { subject, publicKey } = new X509Certificate(pem);
    return `${subject}\n${publicKey.export({ type: "spki", format: "der" }).toString("base64")}`;
  } catch {
    // Not one, or a key that this build does not read.
    return null;
  }
}

/** The file, or null when the system trusts nothing more than Mozilla's list. */
export function exportRoots(dataDir: string, system: readonly string[], mozilla: readonly string[]): string | null {
  const known = new Set(mozilla.map(nameAndKey));
  const extra = [...new Set(system)].filter((pem) => {
    const id = nameAndKey(pem);
    return id !== null && !known.has(id);
  });
  const file = path.join(dataDir, FILE);
  if (extra.length === 0) {
    // One left by an earlier start names roots since removed.
    fs.rmSync(file, { force: true });
    return null;
  }
  const text = extra.map((pem) => `${pem.trim()}\n`).join("");
  if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text) {
    createPrivateDir(path.dirname(file));
    // A session that starts meanwhile never reads half of it.
    const next = `${file}.${process.pid}`;
    fs.writeFileSync(next, text, { mode: 0o600 });
    fs.renameSync(next, file);
  }
  return file;
}
