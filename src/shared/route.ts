import type { ChangedFile } from "../core/git/repo.ts";
import type { Owner } from "../core/model.ts";

/** What the page area shows. */
export type Route =
  | { page: "project"; id: number }
  | { page: "epic"; id: number }
  | { page: "topic"; id: number }
  | { page: "inbox"; id: number }
  /** The questions of a record and of all it holds. */
  | { page: "questions"; owner: Owner }
  | { page: "contacts" }
  | { page: "contact"; id: number }
  /** A project's vault, or with null the whole one. */
  | { page: "vault"; id: number | null }
  | { page: "vaultEntry"; id: number }
  /** What a project, an epic or a topic knows. */
  | { page: "knowledge"; owner: Owner }
  | { page: "kb"; id: number }
  | { page: "transcript"; id: number }
  | { page: "trash" }
  | { page: "settings" }
  | FileRoute
  | DiffRoute;

/** A file of a linked folder. `from`: the page it was opened from, which the tool windows go on following. */
export type FileRoute = { page: "file"; folder: number; path: string; from: string | null };
/** What a commit, or the work not committed (null), did to a file. Its path starts at the repository's root. */
export type DiffRoute = { page: "diff"; folder: number; commit: string | null; file: ChangedFile; from: string | null };

/** The others name a path, which never goes to the preferences. */
export const isKept = (route: Route) => route.page !== "file" && route.page !== "diff";

export const sameRoute = (a: Route | null, b: Route | null) => JSON.stringify(a) === JSON.stringify(b);
