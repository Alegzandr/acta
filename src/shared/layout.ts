/**
 * The layout of the window as data (docs/design/workbench.md 4.8): three side
 * areas and the page area, each holding groups of tabs. A view is in one place
 * at a time, or hidden with its last place remembered. Every change takes a
 * layout and gives a new one, or null when a rule refuses it.
 */
import { parseFileKey, parseRoute } from "./route.ts";

export const VIEWS = [
  ...["projects", "inbox", "knowledge", "terminal", "chat", "agent_browser"],
  ...["free_claude", "sessions", "files", "commits"],
] as readonly ViewId[];
export type ViewId =
  | "projects"
  | "inbox"
  | "knowledge"
  | "terminal"
  | "chat"
  | "agent_browser"
  | "free_claude"
  | "sessions"
  | "files"
  | "commits";
/** Pages of the active project until they are moved out of the page area. */
export type PageView = "inbox" | "knowledge";
export const isPageView = (view: ViewId): view is PageView => view === "inbox" || view === "knowledge";
/** Their content belongs to another part of the app, or to one platform: they are drawn only where it exists. */
export type Has = (view: ViewId) => boolean;

export const SIDES = ["left", "right", "bottom"] as const;
export type Side = (typeof SIDES)[number];
export type Place = Side | "page";
/** In reading order. */
export const PLACES: readonly Place[] = ["left", "page", "bottom", "right"];

/** `view:terminal`, or `tab:3`: a page tab, whose history the workbench holds. */
export type PageTab = `tab:${number}`;
export type Tab = `view:${ViewId}` | PageTab;
export const viewTab = (view: ViewId): Tab => `view:${view}`;
export const viewOf = (tab: Tab): ViewId | null => (tab.startsWith("view:") ? (tab.slice(5) as ViewId) : null);
export const isPageTab = (tab: Tab): tab is PageTab => tab.startsWith("tab:");

export interface Group {
  tabs: Tab[];
  active: number;
}
/** Groups side by side, or one above the other. */
export type Direction = "row" | "column";
export interface Area {
  shown: boolean;
  /** The width of a sidebar, the height of the bottom panel. The page area has none. */
  size: number;
  direction: Direction;
  groups: Group[];
  /** What each group takes of the area: they add up to 1. */
  shares: number[];
}
export interface Spot {
  place: Place;
  group: number;
  index: number;
}
export interface Layout extends Record<Place, Area> {
  /** The focused page group. */
  focused: number;
  /** The last place of each hidden view. */
  last: Partial<Record<ViewId, Spot>>;
}

export type Edge = "left" | "right" | "top" | "bottom";
export type Target =
  /** Among the tabs of a group: at `index`, or at the end. */
  | { place: Place; group: number; index?: number }
  /** A new group on that edge of a group. */
  | { place: Place; group: number; edge: Edge }
  /** A side area as a whole, hidden or not: the end of its last group. */
  | { area: Side };

const DIRECTION: Record<Side, Direction> = { left: "column", right: "column", bottom: "row" };
export const SIZES: Record<Side, number> = { left: 264, right: 592, bottom: 320 };
const SIZE = { min: 120, max: 4000 };
export const maxGroups = (place: Place) => (place === "page" ? 3 : 2);

/** What each view needs, width and height. */
export const MINIMUM: Record<ViewId, readonly [number, number]> = {
  projects: [200, 160],
  inbox: [280, 200],
  knowledge: [280, 200],
  terminal: [400, 160],
  chat: [400, 240],
  agent_browser: [400, 240],
  free_claude: [400, 160],
  sessions: [280, 120],
  files: [200, 160],
  commits: [400, 160],
};

/** Where a view goes when it was never placed. Inbox and Knowledge are pages. */
const HOME: Partial<Record<ViewId, Spot>> = {
  projects: { place: "left", group: 0, index: 0 },
  files: { place: "left", group: 0, index: 1 },
  terminal: { place: "right", group: 0, index: 0 },
  chat: { place: "right", group: 0, index: 1 },
  agent_browser: { place: "right", group: 0, index: 2 },
  free_claude: { place: "bottom", group: 0, index: 0 },
  sessions: { place: "bottom", group: 0, index: 1 },
  commits: { place: "bottom", group: 0, index: 2 },
};

const area = (place: Place, shown: boolean, ...tabs: Tab[]): Area => ({
  shown,
  size: place === "page" ? 0 : SIZES[place],
  direction: place === "page" ? "row" : DIRECTION[place],
  groups: tabs.length > 0 ? [{ tabs, active: 0 }] : [],
  shares: tabs.length > 0 ? [1] : [],
});

export function defaults(pages: PageTab[], has: Has): Layout {
  const right = (["terminal", "chat", "agent_browser"] as const).filter(has).map(viewTab);
  return {
    left: area("left", true, "view:projects"),
    right: area("right", false, ...right),
    bottom: area("bottom", false),
    page: area("page", true, ...pages),
    focused: 0,
    last: {},
  };
}

// ---- reading ----

export function locate(layout: Layout, tab: Tab): Spot | null {
  for (const place of PLACES) {
    for (const [group, { tabs }] of layout[place].groups.entries()) {
      const index = tabs.indexOf(tab);
      if (index !== -1) return { place, group, index };
    }
  }
  return null;
}

export const activeTab = (group: Group | undefined): Tab | undefined => group?.tabs[group.active];
export const pageTabs = (layout: Layout): PageTab[] =>
  layout.page.groups.flatMap(({ tabs }) => tabs.filter((tab) => isPageTab(tab)));
export const focusedTab = (layout: Layout): Tab | undefined => activeTab(layout.page.groups[layout.focused]);

/** The page of the focused group: under a view tab, a page beside it. */
export function focusedPage(layout: Layout): PageTab | undefined {
  const tab = focusedTab(layout);
  if (tab && isPageTab(tab)) return tab;
  return layout.page.groups[layout.focused]?.tabs.find(isPageTab) ?? pageTabs(layout)[0];
}

/** In a shown area, the active tab of its group. */
export function isVisible(layout: Layout, view: ViewId): boolean {
  const spot = locate(layout, viewTab(view));
  if (!spot) return false;
  return layout[spot.place].shown && layout[spot.place].groups[spot.group]?.active === spot.index;
}

/** The rules of a split that do not depend on pixels. `leaving`: where the tab that moves comes from. */
export function maySplit(layout: Layout, place: Place, group: number, edge: Edge, leaving: Spot | null): boolean {
  const { groups, direction } = layout[place];
  const target = groups[group];
  if (!target) return false;
  const from = leaving?.place === place ? leaving : null;
  const alone = from !== null && groups[from.group]?.tabs.length === 1;
  // A group is not split by its only tab.
  if (alone && from.group === group) return false;
  const count = groups.length - (alone ? 1 : 0);
  if (count >= maxGroups(place)) return false;
  const along = edge === "left" || edge === "right" ? "row" : "column";
  return along === (place === "page" && count <= 1 ? along : direction);
}

const afterEdge = (direction: Direction): Edge => (direction === "row" ? "right" : "bottom");

function splitOffEdge(layout: Layout, place: Place): Edge {
  const { groups, direction } = layout[place];
  return place === "page" && groups.length < 2 ? "right" : afterEdge(direction);
}

export function canSplitOff(layout: Layout, view: ViewId): boolean {
  const spot = locate(layout, viewTab(view));
  if (!spot || (layout[spot.place].groups[spot.group]?.tabs.length ?? 0) < 2) return false;
  return maySplit(layout, spot.place, spot.group, splitOffEdge(layout, spot.place), spot);
}

export function canSplitActive(layout: Layout, direction: Direction): boolean {
  const tab = focusedTab(layout);
  if (!tab || (layout.page.groups[layout.focused]?.tabs.length ?? 0) < 2) return false;
  return maySplit(layout, "page", layout.focused, afterEdge(direction), locate(layout, tab));
}

// ---- the edits everything is made of, on a copy ----

const copy = (layout: Layout): Layout => structuredClone(layout);

function normalize(shares: number[]): number[] {
  const sum = shares.reduce((a, b) => a + b, 0);
  return sum > 0 ? shares.map((share) => share / sum) : shares;
}

/** A group left empty goes, its share to the others; a side area left with none hides. */
function take(layout: Layout, { place, group: at, index }: Spot): void {
  const from = layout[place];
  const group = from.groups[at];
  if (!group) return;
  group.tabs.splice(index, 1);
  if (group.active > index || group.active >= group.tabs.length) group.active = Math.max(0, group.active - 1);
  if (group.tabs.length > 0 || (place === "page" && from.groups.length === 1)) return;
  from.groups.splice(at, 1);
  from.shares.splice(at, 1);
  from.shares = normalize(from.shares);
  if (place !== "page") {
    if (from.groups.length === 0) from.shown = false;
  } else {
    if (layout.focused > at) layout.focused--;
    layout.focused = Math.min(layout.focused, from.groups.length - 1);
  }
}

/** Among the tabs of a group, which is made when the area has none. */
function put(layout: Layout, place: Place, at: number, index: number | undefined, tab: Tab): Spot {
  const into = layout[place];
  if (into.groups.length === 0) {
    into.groups.push({ tabs: [], active: 0 });
    into.shares = [1];
  }
  const group = Math.max(0, Math.min(at, into.groups.length - 1));
  const { tabs } = into.groups[group] as Group;
  const to = Math.min(index ?? tabs.length, tabs.length);
  tabs.splice(to, 0, tab);
  (into.groups[group] as Group).active = to;
  into.shown = true;
  if (place === "page") layout.focused = group;
  return { place, group, index: to };
}

function splitWith(layout: Layout, place: Place, group: number, edge: Edge, tab: Tab): void {
  const into = layout[place];
  if (into.groups.length === 1) into.direction = edge === "left" || edge === "right" ? "row" : "column";
  const at = edge === "right" || edge === "bottom" ? group + 1 : group;
  const half = (into.shares[group] ?? 1) / 2;
  into.shares[group] = half;
  into.shares.splice(at, 0, half);
  into.groups.splice(at, 0, { tabs: [tab], active: 0 });
  into.shown = true;
  if (place === "page") layout.focused = at;
}

function land(layout: Layout, target: Target, tab: Tab): void {
  if ("area" in target) put(layout, target.area, layout[target.area].groups.length - 1, undefined, tab);
  else if ("edge" in target) splitWith(layout, target.place, target.group, target.edge, tab);
  else put(layout, target.place, target.group, target.index, tab);
}

const placeOf = (target: Target): Place => ("area" in target ? target.area : target.place);

/** False when the target does not exist, breaks a rule, or is where the tab already is. */
function allowed(layout: Layout, target: Target, from: Spot | null): boolean {
  if ("area" in target) {
    const { groups } = layout[target.area];
    const last = groups.length - 1;
    const already = from?.place === target.area && from.group === last;
    return !already || from.index + 1 !== groups[last]?.tabs.length;
  }
  if ("edge" in target) return maySplit(layout, target.place, target.group, target.edge, from);
  const group = layout[target.place].groups[target.group];
  if (!group) return false;
  if (from?.place !== target.place || from.group !== target.group) return true;
  const to = Math.min(target.index ?? group.tabs.length, group.tabs.length);
  return to !== from.index && to !== from.index + 1;
}

/** A target named before the tab left its place, as it reads after. */
function adjust(target: Target, from: Spot | null, before: Layout, after: Layout): Target {
  if (!from || "area" in target || target.place !== from.place) return target;
  const closed = after[from.place].groups.length < before[from.place].groups.length;
  const group = closed && target.group > from.group ? target.group - 1 : target.group;
  if ("edge" in target) return { ...target, group };
  const shift = target.group === from.group && target.index !== undefined && target.index > from.index;
  return { place: target.place, group, ...(target.index !== undefined && { index: target.index - (shift ? 1 : 0) }) };
}

// ---- moves ----

/** Views go anywhere, pages stay in the page area. The tab is active where it lands. */
export function moveTab(layout: Layout, tab: Tab, target: Target): Layout | null {
  const view = viewOf(tab);
  const inPage = placeOf(target) === "page";
  if (view === null ? !inPage : inPage && isPageView(view)) return null;
  const from = locate(layout, tab);
  if (!allowed(layout, target, from)) return null;
  const next = copy(layout);
  if (from) take(next, from);
  land(next, adjust(target, from, layout, next), tab);
  if (view) delete next.last[view];
  return next;
}

/** Inbox or Knowledge moved back into the page area: it becomes the page `tab`. */
export function viewToPage(layout: Layout, view: PageView, tab: PageTab, target: Target): Layout | null {
  if (placeOf(target) !== "page" || !allowed(layout, target, null)) return null;
  const next = copy(layout);
  const from = locate(next, viewTab(view));
  if (from) take(next, from);
  land(next, target, tab);
  delete next.last[view];
  return next;
}

/** Its page moved out of the page area: the page closes, unless it is the last one, and the view lands. */
export function pageToView(layout: Layout, tab: PageTab, view: PageView, target: Target): Layout | null {
  const page = locate(layout, tab);
  const from = locate(layout, viewTab(view));
  if (!page || placeOf(target) === "page" || !allowed(layout, target, from)) return null;
  const next = copy(layout);
  if (pageTabs(layout).length > 1) take(next, page);
  if (from) take(next, from);
  land(next, adjust(target, from, layout, next), viewTab(view));
  delete next.last[view];
  return next;
}

/** A new page, after the active tab of the focused group. */
export function addPage(layout: Layout, tab: PageTab, active = true): Layout {
  const next = copy(layout);
  const group = next.page.groups[next.focused];
  const was = group?.active ?? 0;
  put(next, "page", next.focused, was + 1, tab);
  if (!active && group) group.active = was;
  return next;
}

/** The last page of the window stays. */
export function closePage(layout: Layout, tab: PageTab): Layout | null {
  const spot = locate(layout, tab);
  if (!spot || pageTabs(layout).length < 2) return null;
  const next = copy(layout);
  take(next, spot);
  return next;
}

export function activate(layout: Layout, { place, group, index }: Spot): Layout {
  const next = copy(layout);
  const target = next[place].groups[group];
  if (target && index < target.tabs.length) {
    target.active = index;
    if (place === "page") next.focused = group;
  }
  return next;
}

export function hideView(layout: Layout, view: ViewId): Layout | null {
  const spot = locate(layout, viewTab(view));
  if (!spot) return null;
  const next = copy(layout);
  take(next, spot);
  next.last[view] = spot;
  return next;
}

/** Where it was last, or as near as the layout allows. Null for Inbox and Knowledge while they are pages. */
export function showView(layout: Layout, view: ViewId): Layout | null {
  const here = locate(layout, viewTab(view));
  if (here) {
    const next = activate(layout, here);
    next[here.place].shown = true;
    return next;
  }
  const last = layout.last[view] ?? HOME[view];
  if (!last) return null;
  const next = copy(layout);
  put(next, last.place, last.group, last.index, viewTab(view));
  delete next.last[view];
  return next;
}

export const setAreaShown = (layout: Layout, side: Side, shown: boolean): Layout => ({
  ...layout,
  [side]: { ...layout[side], shown },
});
export const setAreaSize = (layout: Layout, side: Side, size: number): Layout => ({
  ...layout,
  [side]: { ...layout[side], size: Math.min(SIZE.max, Math.max(SIZE.min, size)) },
});
export const setShares = (layout: Layout, place: Place, shares: number[]): Layout => ({
  ...layout,
  [place]: { ...layout[place], shares: normalize(shares) },
});

/** The view leaves its group for a new one beside it. */
export function splitOff(layout: Layout, view: ViewId): Layout | null {
  const spot = locate(layout, viewTab(view));
  if (!spot || !canSplitOff(layout, view)) return null;
  return moveTab(layout, viewTab(view), { ...spot, edge: splitOffEdge(layout, spot.place) });
}

/** "Split right", "Split down": the active tab goes into a new group. */
export function splitActive(layout: Layout, direction: Direction): Layout | null {
  const tab = focusedTab(layout);
  if (!tab || !canSplitActive(layout, direction)) return null;
  return moveTab(layout, tab, { place: "page", group: layout.focused, edge: afterEdge(direction) });
}

export function moveActiveToGroup(layout: Layout, step: -1 | 1): Layout | null {
  const tab = focusedTab(layout);
  return tab ? moveTab(layout, tab, { place: "page", group: layout.focused + step }) : null;
}

/** Every tab in one group, the focused one still active. */
export function joinGroups(layout: Layout): Layout | null {
  if (layout.page.groups.length < 2) return null;
  const next = copy(layout);
  const tabs = layout.page.groups.flatMap((group) => group.tabs);
  next.page.groups = [{ tabs, active: Math.max(0, tabs.indexOf(focusedTab(layout) as Tab)) }];
  next.page.shares = [1];
  next.focused = 0;
  return next;
}

/** Back to a new install, the open pages kept in one group. */
export function reset(layout: Layout, has: Has): Layout {
  const pages = pageTabs(layout);
  const next = defaults(pages, has);
  const group = next.page.groups[0];
  if (group) group.active = Math.max(0, pages.indexOf(focusedPage(layout) as PageTab));
  return next;
}

/** The place among those kept of the tab that was active, else of the one before it. */
const activeAmong = (kept: boolean[], active: number): number =>
  Math.max(0, kept.slice(0, active + 1).filter(Boolean).length - 1);

/**
 * Makes a layout whole: each view once and only if it exists here, no empty
 * group, everything in range, and each page of `pages` somewhere.
 */
export function repair(broken: Layout, pages: PageTab[], has: Has): Layout {
  const next = copy(broken);
  const seen = new Set<Tab>();
  for (const view of VIEWS) {
    const spot = has(view) ? null : locate(next, viewTab(view));
    // Not removed: its place is kept for where it exists.
    if (spot) next.last[view] = spot;
  }
  for (const place of PLACES) {
    const at = next[place];
    for (const group of at.groups) {
      const fits = group.tabs.map((tab) => {
        const view = viewOf(tab);
        const isPlaced =
          view === null
            ? place === "page" && pages.includes(tab as PageTab)
            : has(view) && !(place === "page" && isPageView(view));
        if (!isPlaced || seen.has(tab)) return false;
        seen.add(tab);
        return true;
      });
      group.active = activeAmong(fits, group.active);
      group.tabs = group.tabs.filter((_, i) => fits[i]);
    }
    if (place === "page") {
      next.focused -= at.groups.slice(0, Math.max(0, next.focused)).filter(({ tabs }) => tabs.length === 0).length;
    }
    const whole = at.shares.length === at.groups.length && at.shares.every((share) => share > 0);
    at.shares = at.shares.filter((_, i) => (at.groups[i]?.tabs.length ?? 0) > 0);
    at.groups = at.groups.filter(({ tabs }) => tabs.length > 0);
    const extra = at.groups.splice(maxGroups(place));
    at.groups.at(-1)?.tabs.push(...extra.flatMap(({ tabs }) => tabs));
    for (const group of at.groups) group.active = Math.min(Math.max(0, group.active), group.tabs.length - 1);
    if (!whole || at.shares.length !== at.groups.length) at.shares = at.groups.map(() => 1);
    at.shares = normalize(at.shares);
    if (place !== "page") {
      at.direction = DIRECTION[place];
      at.size = at.size > 0 ? Math.min(SIZE.max, Math.max(SIZE.min, at.size)) : SIZES[place];
      if (at.groups.length === 0) at.shown = false;
    }
  }
  const { page } = next;
  page.shown = true;
  if (page.groups.length < 2) page.direction = "row";
  if (page.groups.length === 0) {
    page.groups = [{ tabs: [], active: 0 }];
    page.shares = [1];
  }
  next.focused = Math.min(Math.max(0, next.focused), page.groups.length - 1);
  page.groups[next.focused]?.tabs.push(...pages.filter((tab) => !seen.has(tab)));
  for (const view of VIEWS) if (seen.has(viewTab(view))) delete next.last[view];
  return next;
}

// ---- preferences.json: fixed keys, numbers and route keys, never a title ----

interface StoredGroup {
  tabs: string[];
  active: number;
}
interface StoredArea {
  shown: boolean;
  size: number;
  shares: number[];
  groups: StoredGroup[];
}
export interface StoredLayout {
  v: 2;
  areas: Record<Side, StoredArea>;
  page: { direction: Direction; shares: number[]; focused: number; groups: StoredGroup[] };
  last: Partial<Record<ViewId, Spot>>;
}

/** `keyOf` gives the route key of a page tab, or null for one that is not kept. */
export function toStored(layout: Layout, keyOf: (tab: PageTab) => string | null): StoredLayout {
  const groups = (place: Place): StoredGroup[] =>
    layout[place].groups.map(({ tabs, active }) => {
      const kept = tabs.map((tab) => (isPageTab(tab) ? keyOf(tab) : tab));
      const isKept = kept.map((key) => key !== null);
      return { tabs: kept.filter((key) => key !== null), active: activeAmong(isKept, active) };
    });
  const side = (place: Side): StoredArea => {
    const { shown, size, shares } = layout[place];
    return { shown, size, shares, groups: groups(place) };
  };
  return {
    v: 2,
    areas: { left: side("left"), right: side("right"), bottom: side("bottom") },
    page: {
      direction: layout.page.direction,
      shares: layout.page.shares,
      focused: layout.focused,
      groups: groups("page"),
    },
    last: layout.last,
  };
}

export interface Loaded {
  layout: Layout;
  /** The route key of each page tab. */
  pages: Map<PageTab, string>;
}

type Json = Record<string, unknown>;
const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const count = (value: unknown): number | null =>
  Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : null;
const isView = (value: unknown): value is ViewId => VIEWS.includes(value as ViewId);

const isPageKey = (key: string) => parseRoute(key) !== null || parseFileKey(key) !== null;

/** Whatever was written, a whole layout: what cannot be read takes its default. `isPage`: the keys there is a page for. */
export function fromStored(value: unknown, has: Has, isPage = isPageKey): Loaded {
  const stored = object(value);
  const pages = new Map<PageTab, string>();
  const next = defaults([], () => true);
  if (stored.v !== 1 && stored.v !== 2) return { layout: repair(next, [], has), pages };
  const tabOf = (key: unknown): Tab | null => {
    if (typeof key !== "string") return null;
    if (key.startsWith("view:")) return isView(key.slice(5)) ? (key as Tab) : null;
    if (!isPage(key) || [...pages.values()].includes(key)) return null;
    const tab: PageTab = `tab:${pages.size + 1}`;
    pages.set(tab, key);
    return tab;
  };
  const groups = (raw: unknown): Group[] =>
    list(raw).map((group) => {
      const { tabs, active } = object(group);
      const read = list(tabs).map(tabOf);
      const isKept = read.map((tab) => tab !== null);
      return { tabs: read.filter((tab) => tab !== null), active: activeAmong(isKept, count(active) ?? 0) };
    });
  const shares = (raw: unknown) => list(raw).filter((share) => Number.isFinite(share)) as number[];
  for (const side of SIDES) {
    const raw = object(object(stored.areas)[side]);
    if (Object.keys(raw).length === 0) continue;
    const at = next[side];
    if (typeof raw.shown === "boolean") at.shown = raw.shown;
    if (Number.isFinite(raw.size)) at.size = raw.size as number;
    // The width of 0.8.0, whose text was smaller, never changed by hand.
    if (stored.v === 1 && side === "left" && at.size === 220) at.size = SIZES.left;
    at.groups = groups(raw.groups);
    at.shares = shares(raw.shares);
  }
  const page = object(stored.page);
  next.page.direction = page.direction === "column" ? "column" : "row";
  next.page.groups = groups(page.groups);
  next.page.shares = shares(page.shares);
  next.focused = count(page.focused) ?? 0;
  for (const [view, raw] of Object.entries(object(stored.last))) {
    const { place, group, index } = object(raw);
    const [g, i] = [count(group), count(index)];
    if (isView(view) && PLACES.includes(place as Place) && g !== null && i !== null) {
      next.last[view] = { place: place as Place, group: g, index: i };
    }
  }
  return { layout: repair(next, [...pages.keys()], has), pages };
}

/** The same, for a file: as it would be written back. */
export function tidyStored(value: unknown): StoredLayout {
  const { layout, pages } = fromStored(value, () => true);
  return toStored(layout, (tab) => pages.get(tab) ?? null);
}

/** The panes without their pages: after a reset, record ids are used again and the first run shows. */
export const withoutPages = (value: StoredLayout): StoredLayout =>
  toStored(fromStored(value, () => true).layout, () => null);

// ---- what fits in the window ----

const PAGE = { width: 420, group: 400, height: 200 };
/** Between two cards: `--gutter`. */
export const GUTTER = 8;
const OVERLAY_EDGE = 48;
/** Around the areas: the handle of the left sidebar, and the room at both ends of the desk. */
const CHROME = 3 * GUTTER;

export interface Fitted {
  /** Docked, or over the page when the window has no room for it. */
  left: { width: number; over: boolean } | null;
  right: { width: number; over: boolean } | null;
  bottom: number | null;
  /** The page groups do not fit side by side: only the focused one is drawn. */
  folded: boolean;
}

/** The least an area may measure: that of the views in sight. */
export function minimumOf(at: Area, side: Side): number {
  const axis = side === "bottom" ? 1 : 0;
  const views = at.groups.flatMap((group) => viewOf(activeTab(group) ?? "tab:0") ?? []);
  return Math.max(axis === 0 ? 200 : 120, ...views.map((view) => MINIMUM[view][axis]));
}

/**
 * `body` is the window between the titlebar and the status bar. Nothing of
 * this is saved: the layout is what the user chose, not what the window allows.
 */
export function fitLayout(layout: Layout, body: { width: number; height: number }): Fitted {
  const wanted = (side: Side, limit: number) =>
    layout[side].shown ? Math.max(minimumOf(layout[side], side), Math.min(layout[side].size, limit)) : null;
  const over = (side: Side) => Math.min(layout[side].size, body.width - OVERLAY_EDGE);
  const share = body.width * 0.6;
  let left = wanted("left", share);
  let right = wanted("right", share);
  let leftOver = false;
  let rightOver = false;
  const wide = body.width - CHROME;
  const rightLeast = right === null ? 0 : minimumOf(layout.right, "right") + GUTTER;
  if (left !== null && left + rightLeast + PAGE.width > wide) {
    // The sidebar gives way down to its least before it leaves.
    const least = wide - rightLeast - PAGE.width;
    if (least >= minimumOf(layout.left, "left")) left = least;
    else {
      leftOver = true;
      left = over("left");
    }
  }
  const beside = wide - (left !== null && !leftOver ? left : 0);
  if (right !== null) {
    const room = beside - PAGE.width - GUTTER;
    if (room >= minimumOf(layout.right, "right")) right = Math.min(right, room);
    else {
      rightOver = true;
      right = over("right");
    }
  }
  const tall = wanted("bottom", body.height * 0.7);
  const page = beside - (right !== null && !rightOver ? right + GUTTER : 0);
  const { groups, direction } = layout.page;
  const height = body.height - (tall === null ? 0 : tall + GUTTER);
  const folded =
    groups.length > 1 &&
    (direction === "row" ? page < groups.length * PAGE.group : height < groups.length * PAGE.height);
  return {
    left: left === null ? null : { width: left, over: leftOver },
    right: right === null ? null : { width: right, over: rightOver },
    bottom: tall === null ? null : Math.max(120, Math.min(tall, body.height - PAGE.height - GUTTER)),
    folded,
  };
}
