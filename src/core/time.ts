import { randomBytes } from "node:crypto";

export const MS_PER_DAY = 86_400_000;

/** A UUIDv7: 48 bits of Unix milliseconds, then random bits. */
export function newUuid(now = Date.now()): string {
  const bytes = randomBytes(16);
  bytes.writeUIntBE(now, 0, 6);
  bytes[6] = 0x70 | ((bytes[6] as number) & 0x0f);
  bytes[8] = 0x80 | ((bytes[8] as number) & 0x3f);
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** `20261121T101502123Z`, in UTC: the stamp in a snapshot's file name. */
export function fileStamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:.]/g, "");
}

export function parseFileStamp(text: string): number | null {
  const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(\d{3})Z$/.exec(text);
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7]}Z`;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) || fileStamp(ms) !== text ? null : ms;
}

/** Days since 1970-01-01, UTC. */
export const dayNumber = (ms: number) => Math.floor(ms / MS_PER_DAY);

/** Whole weeks since Monday 1969-12-29, UTC. */
export const weekNumber = (ms: number) => Math.floor((dayNumber(ms) + 3) / 7);
