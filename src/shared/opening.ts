/**
 * What a page asks before it can draw, for the pages open at the launch: the
 * main process has it answered while the window loads its code. The pages take
 * their arguments from here, so that both ask the same.
 */
import type { ApiName } from "../core/api.ts";
import type { EntryKind } from "../core/model.ts";
import type { StoredLayout } from "./layout.ts";
import { parseRoute, type Route } from "./route.ts";

export interface Asked {
  name: ApiName;
  args: unknown;
  /** The first page of a list that grows. */
  paged?: true;
}

export const timelineArgs = (id: number, kinds: EntryKind[]) => ({ id, filter: { kinds, includeSystem: true } });

function openingOf(route: Route): Asked[] {
  switch (route.page) {
    case "project":
      return [{ name: "records.project", args: { id: route.id } }];
    case "epic":
      return [{ name: "records.epic", args: { id: route.id } }];
    case "topic":
      return [
        { name: "records.topic", args: { id: route.id } },
        { name: "timeline.entries", args: timelineArgs(route.id, []), paged: true },
      ];
    default:
      return [];
  }
}

/** For the tab in front of each group of pages. */
export function opening(layout: StoredLayout | null): Asked[] {
  const fronts = (layout?.page.groups ?? []).map(({ tabs, active }) => tabs[active ?? 0]);
  const routes = [...new Set(fronts)].map((tab) => (tab === undefined ? null : parseRoute(tab)));
  return routes.flatMap((route) => (route ? openingOf(route) : []));
}
