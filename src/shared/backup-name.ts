/** The names proposed for the files that Acta writes. */
const EXTENSION = "acta-backup";
const TITLE_MAX = 40;

const day = (at: Date) =>
  [at.getFullYear(), at.getMonth() + 1, at.getDate()].map((n) => String(n).padStart(2, "0")).join("-");

export const backupName = (at: Date) => `acta-${day(at)}.${EXTENSION}`;

/** `acta-handover-alexandre-s-renovation-2026-12-16.acta-backup`. */
export function handoverName(project: string, at: Date): string {
  const words = project.toLowerCase().split(/[^\p{Alphabetic}\p{N}]+/u);
  const slug = [...words.filter(Boolean).join("-")].slice(0, TITLE_MAX).join("").replace(/-$/, "");
  return `acta-handover-${slug || "project"}-${day(at)}.${EXTENSION}`;
}
