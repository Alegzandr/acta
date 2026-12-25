/** Projects, epics and topics by id, from the tree already loaded: their names, order and pages. */
import { use, useEffect } from "react";
import { type ContactLevel, type Owner, ownerId, type Place, type ProjectTree } from "../core/model.ts";
import type { Translate } from "../shared/i18n/index.ts";
import type { Route } from "../shared/route.ts";
import { useApp } from "./context.ts";
import { useQuery } from "./data.ts";
import { store } from "./store.ts";
import { bench } from "./workbench/bench.ts";
import { GroupContext } from "./workbench/group.ts";

interface Found {
  title: string;
  place: Place;
  /** Widest first, in the tree's order. */
  order: number;
}

const NONE: ProjectTree[] = [];

export class Places {
  readonly trees: ProjectTree[];
  /** The projects were read: none is none. */
  readonly known: boolean;
  readonly #owners = new Map<string, Found>();

  constructor(trees: ProjectTree[] | undefined) {
    this.known = trees !== undefined;
    this.trees = trees ?? NONE;
    for (const { project, epics, looseTopics } of this.trees) {
      const add = (owner: Owner, title: string, epicId: number | null) =>
        this.#owners.set(ownerId(owner), {
          ...{ title, place: { projectId: project.id, epicId } },
          order: this.#owners.size,
        });
      add({ level: "project", id: project.id }, project.title, null);
      for (const { epic } of epics) add({ level: "epic", id: epic.id }, epic.title, epic.id);
      for (const topic of [...looseTopics, ...epics.flatMap(({ topics }) => topics)]) {
        add({ level: "topic", id: topic.id }, topic.title, topic.epicId);
      }
    }
  }

  get(owner: Owner): Found | undefined {
    return this.#owners.get(ownerId(owner));
  }
  title(owner: Owner): string {
    return this.get(owner)?.title ?? ownerId(owner);
  }
  tree(projectId: number | null): ProjectTree | undefined {
    return this.trees.find(({ project }) => project.id === projectId);
  }

  /** "Acta / Terminal / Embed the terminal", from the project down. */
  path(owner: Owner): string {
    const { projectId, epicId } = this.get(owner)?.place ?? {};
    const above: Owner[] = [];
    if (projectId !== undefined && owner.level !== "project") above.push({ level: "project", id: projectId });
    if (epicId != null && owner.level === "topic") above.push({ level: "epic", id: epicId });
    return [...above, owner].map((one) => this.title(one)).join(" / ");
  }

  /** "Topic Embed the terminal". */
  label(t: Translate, owner: Owner): string {
    return t(`level.${owner.level}`, { name: this.title(owner) });
  }
  levelLabel(t: Translate, { projectId, epicId }: ContactLevel): string {
    if (projectId === null) return t("contact.level.all");
    return this.label(t, epicId === null ? { level: "project", id: projectId } : { level: "epic", id: epicId });
  }
}

/** One for the page: every component asks for it, and it goes through all the records. */
let places = new Places(undefined);
let placesOf: ProjectTree[] | undefined;

export function usePlaces(): Places {
  const trees = useQuery("records.trees", null).data;
  if (trees !== placesOf) [places, placesOf] = [new Places(trees), trees];
  return places;
}

/** The project of the page, or null for one that belongs to none. */
export function projectOf(route: Route | null, places: Places): number | null {
  switch (route?.page) {
    case "project":
    case "inbox":
    case "vault":
      return route.id;
    case "epic":
    case "topic":
      return places.get({ level: route.page, id: route.id })?.place.projectId ?? null;
    case "questions":
    case "knowledge":
    case "newDocument":
      return places.get(route.owner)?.place.projectId ?? null;
    default:
      return null;
  }
}

const last = store<number | null>(null);
/** A page whose route does not say its project tells it, once its record is there; null when it has none. */
export function usePageProject(projectId: number | null): void {
  const places = usePlaces();
  const group = use(GroupContext);
  const { focused } = bench.use().layout;
  // Of two pages side by side, the one in use says it, each time it is in use again.
  const front = group?.place !== "page" || group.index === focused;
  // One in the trash would leave the choice to the first of the list.
  const known = places.tree(projectId) !== undefined;
  useEffect(() => {
    if (front && known) last.set(projectId);
  }, [projectId, front, known]);
}

/** The page's project, else that of the last page that had one, else the only one there is. */
export function useProjectWorkedOn(): number | null {
  const { route } = useApp();
  const places = usePlaces();
  const own = projectOf(route, places);
  const kept = last.use();
  useEffect(() => {
    if (own !== null) last.set(own);
  }, [own]);
  const active = own ?? kept;
  if (places.tree(active)) return active;
  return places.trees.length === 1 ? (places.trees[0]?.project.id ?? null) : null;
}

/** The project worked on, or the first when none was opened yet. */
export function useActiveProject(): number | null {
  const places = usePlaces();
  return useProjectWorkedOn() ?? places.trees[0]?.project.id ?? null;
}

export const ownerRoute = ({ level, id }: Owner): Route => ({ page: level, id });
