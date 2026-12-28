/** The chapters of the Guide, in their order: the files of `docs/guide`. */
export const CHAPTERS = [
  "getting-started",
  "records",
  "notes",
  "agent",
  "people",
  "transcripts-and-voice",
  "knowledge",
  "files-and-commits",
  "workbench",
  "clients",
  "browser",
  "command-line",
  "vault",
  "data",
  "privacy",
  "network",
  "help",
] as const;
export type Chapter = (typeof CHAPTERS)[number];
export const isChapter = (value: unknown): value is Chapter => CHAPTERS.includes(value as Chapter);
