import type { ChangedFile } from "../core/git/repo.ts";
import type { Owner } from "../core/model.ts";
import { type Chapter, isChapter } from "./guide.ts";

/** What the page area shows. */
export type Route =
  | { page: "project"; id: number }
  | { page: "epic"; id: number }
  | { page: "topic"; id: number }
  | { page: "inbox"; id: number }
  /** The questions of a record and of all it holds. */
  | { page: "questions"; owner: Owner }
  /** What is late, due or awaited in every project. */
  | { page: "week" }
  | { page: "contacts" }
  | { page: "contact"; id: number }
  /** A project's vault, or with null the whole one. */
  | { page: "vault"; id: number | null }
  | { page: "vaultEntry"; id: number }
  /** What a project, an epic or a topic knows. */
  | { page: "knowledge"; owner: Owner }
  | { page: "kb"; id: number }
  /** A document made from a file and not saved yet (renderer/knowledge/new-documents.ts), and whose it will be. */
  | { page: "newDocument"; id: number; owner: Owner }
  | { page: "transcript"; id: number }
  | { page: "trash" }
  /** What Claude Code filled projects with. */
  | { page: "imports" }
  | { page: "settings" }
  | { page: "shortcuts" }
  | { page: "guide"; chapter: Chapter }
  | FileRoute
  | DiffRoute;

/** A file of a linked folder. `from`: the page it was opened from, which the tool windows go on following. */
export type FileRoute = { page: "file"; folder: number; path: string; from: string | null };
/** What a commit, or the work not committed (null), did to a file. Its path starts at the repository's root. */
export type DiffRoute = { page: "diff"; folder: number; commit: string | null; file: ChangedFile; from: string | null };

/** The others name a path, which never goes to the preferences, or what is nowhere but in the window. */
export const isKept = ({ page }: Route) => page !== "file" && page !== "diff" && page !== "newDocument";

const ALONE = ["settings", "shortcuts", "week", "contacts", "trash", "imports"] as const;
const WITH_ID = ["project", "epic", "topic", "inbox", "vault", "vaultEntry", "contact", "kb", "transcript"] as const;
const LEVELS = ["project", "epic", "topic"] as const;
const among = <T extends string>(names: readonly T[], name: string | undefined): name is T => names.includes(name as T);

/** `topic:42`, `vault:all`, `questions:epic:3`, `guide:notes`, `settings`: what the preferences hold. Null for what is not kept. */
export function routeKey(route: Route): string | null {
  if (!isKept(route)) return null;
  if (route.page === "guide") return `guide:${route.chapter}`;
  if ("owner" in route) return `${route.page}:${route.owner.level}:${route.owner.id}`;
  return "id" in route ? `${route.page}:${route.id ?? "all"}` : route.page;
}

export function parseRoute(key: string): Route | null {
  const [page, ...rest] = key.split(":");
  if (among(ALONE, page)) return rest.length === 0 ? { page } : null;
  if (page === "guide") {
    // The name of the chapter up to 0.8.1, in the tabs kept from then.
    const chapter = rest[0] === "claude-code" ? "agent" : rest[0];
    return rest.length === 1 && isChapter(chapter) ? { page, chapter } : null;
  }
  if (key === "vault:all") return { page: "vault", id: null };
  const number = /^[1-9]\d{0,14}$/.test(rest.at(-1) ?? "") ? Number(rest.at(-1)) : null;
  if (number === null) return null;
  if ((page === "questions" || page === "knowledge") && rest.length === 2 && among(LEVELS, rest[0])) {
    return { page, owner: { level: rest[0], id: number } };
  }
  return rest.length === 1 && among(WITH_ID, page) ? { page, id: number } : null;
}

/** A tab that shows a file, whose path is in the database (core/store/open-files.ts): `file:3`. */
export const fileKey = (n: number | string) => `file:${n}`;
export const parseFileKey = (key: string): string | null => /^file:(\d{1,9})$/.exec(key)?.[1] ?? null;

export const sameRoute = (a: Route | null, b: Route | null) => JSON.stringify(a) === JSON.stringify(b);
