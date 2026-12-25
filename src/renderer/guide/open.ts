/** Where the Guide opens. Small, since it loads with the app: the Guide itself loads when it is shown. */
import type { Chapter } from "../../shared/guide.ts";
import type { Route } from "../../shared/route.ts";
import { store } from "../store.ts";

/** The chapter read last, while Acta runs. */
let last: Chapter = "getting-started";
export const readingChapter = (chapter: Chapter): void => {
  last = chapter;
};

/** The heading a link leads to, until its chapter is drawn. */
export const wantedHeading = store<{ chapter: Chapter; anchor: string } | null>(null);

export function openGuide(go: (route: Route) => void): void {
  go({ page: "guide", chapter: last });
}
