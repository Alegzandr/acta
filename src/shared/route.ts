import type { Owner } from "../core/model.ts";

/** What the page area shows. Restored from the preferences, so ids only. */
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
  | { page: "settings" };

export const sameRoute = (a: Route | null, b: Route | null) => JSON.stringify(a) === JSON.stringify(b);
