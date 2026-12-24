/**
 * Calendar days (due dates, docs/design/data.md request 16). A due date is a
 * day, not a moment: stored and exchanged as `YYYY-MM-DD`, years 2000 to 2099.
 */
export type IsoDate = string & { readonly __isoDate: unique symbol };

export function parseIsoDate(text: string): IsoDate | null {
  if (!/^20\d\d-\d\d-\d\d$/.test(text)) return null;
  const ms = Date.parse(`${text}T00:00:00Z`);
  // "2026-02-30" is either refused or rolled over, depending on the engine.
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== text) return null;
  return text as IsoDate;
}

/** Calendar days from `from` to `to`, negative when `to` is earlier. */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The local calendar day an instant falls on, as a number: a difference is in days. */
export function localDay(ms: number): number {
  const at = new Date(ms);
  return Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) / 86_400_000;
}
