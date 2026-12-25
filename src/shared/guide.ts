/** The chapters of the Guide, in their order: the files of `docs/guide`. */
export const CHAPTERS = [
  "getting-started",
  "records",
  "notes",
  "claude-code",
  "knowledge",
  "people",
  "transcripts-and-voice",
  "files-and-commits",
  "workbench",
  "vault",
  "data",
  "network",
  "privacy",
] as const;
export type Chapter = (typeof CHAPTERS)[number];
export const isChapter = (value: unknown): value is Chapter => CHAPTERS.includes(value as Chapter);
