/** The chapters of the Guide, by what one comes for and in the order they are read: the files of `docs/guide`. */
export const GUIDE_GROUPS = {
  start: ["getting-started", "records", "notes", "agent"],
  daily: ["people", "transcripts-and-voice", "knowledge", "files-and-commits", "workbench"],
  further: ["clients", "browser", "command-line"],
  data: ["vault", "data", "privacy", "network"],
  help: ["help"],
} as const;
export type GuideGroup = keyof typeof GUIDE_GROUPS;
export type Chapter = (typeof GUIDE_GROUPS)[GuideGroup][number];
export const CHAPTERS: readonly Chapter[] = Object.values(GUIDE_GROUPS).flat();
export const isChapter = (value: unknown): value is Chapter => CHAPTERS.includes(value as Chapter);
