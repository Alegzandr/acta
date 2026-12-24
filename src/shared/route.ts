/** What the page area shows. Restored from the preferences, so ids only. */
export type Route =
  | { page: "project"; id: number }
  | { page: "epic"; id: number }
  | { page: "topic"; id: number }
  | { page: "inbox"; id: number }
  | { page: "settings" };

export const sameRoute = (a: Route | null, b: Route | null) => JSON.stringify(a) === JSON.stringify(b);
