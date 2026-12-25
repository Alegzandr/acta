import { createContext } from "react";
import type { Group, Place } from "../../shared/layout.ts";

export interface GroupPlace {
  place: Place;
  index: number;
  group: Group;
}
/** The group of tabs that a page or a view is drawn in. */
export const GroupContext = createContext<GroupPlace | null>(null);
