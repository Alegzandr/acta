/**
 * The workbench: the layout, the pages its tabs show with their histories, and
 * the undo of layout changes. One per window, outside React, so that a menu, a
 * key or a session changes it without a component in between.
 */

import type { OpenFile, OpenFiles } from "../../core/store/open-files.ts";
import {
  activate,
  addPage,
  closePage,
  type Direction,
  focusedPage,
  focusedTab,
  fromStored,
  type Group,
  hideView,
  isPageTab,
  isPageView,
  isVisible,
  joinGroups,
  type Layout,
  locate,
  moveActiveToGroup,
  moveTab,
  type PageTab,
  type PageView,
  type Place,
  pageTabs,
  pageToView,
  repair,
  reset,
  type Side,
  type StoredLayout,
  setAreaShown,
  setAreaSize,
  setShares,
  showView,
  splitActive,
  splitOff,
  type Tab,
  type Target,
  toStored,
  type ViewId,
  viewOf,
  viewTab,
  viewToPage,
} from "../../shared/layout.ts";
import { fileKey, isKept, parseFileKey, parseRoute, type Route, routeKey, sameRoute } from "../../shared/route.ts";
import { store } from "../store.ts";

const HISTORY_MAX = 50;
const CLOSED_MAX = 20;
const UNDO_MAX = 50;
/** Two steps of a resize by keys within this are one to undo. */
const COALESCE_MS = 1_000;
const SAVE_MS = 200;
const RECENT_MAX = 5;

/** Where a page tab has been. A new install's has been nowhere. */
export interface History {
  routes: Route[];
  at: number;
}

export interface Bench {
  layout: Layout;
  histories: Partial<Record<PageTab, History>>;
  /** The histories of closed tabs, the last closed at the end. */
  closed: History[];
  /** Topics seen last, first in the palette. */
  recent: number[];
}

const EMPTY: History = { routes: [], at: 0 };

/**
 * What the window makes of the layout, never saved: the sidebars it has no room
 * for, the one of them shown over the page, and the group that covers the rest.
 */
export interface Window {
  over: Side[];
  overlay: Side | null;
  maximized: { place: Place; group: number } | null;
  /** Only the focused page group is drawn. */
  folded: boolean;
}
export const windowed = store<Window>({ over: [], overlay: null, maximized: null, folded: false });
export function setWindowed(next: Partial<Window>): void {
  const now = windowed.get();
  if (Object.entries(next).some(([key, value]) => now[key as keyof Window] !== value)) {
    windowed.set({ ...now, ...next });
  }
}
/** Shown, neither left out for lack of room nor under the group that covers the rest. */
export function isAreaSeen(side: Side): boolean {
  const { over, overlay, maximized } = windowed.get();
  if (maximized) return maximized.place === side;
  return bench.get().layout[side].shown && (!over.includes(side) || overlay === side);
}
/** The page groups that are drawn. */
export function drawnGroups({ page, focused }: Layout, { maximized, folded }: Window): Group[] {
  const only = maximized ? (maximized.place === "page" ? maximized.group : -1) : folded ? focused : null;
  return only === null ? page.groups : page.groups.slice(only, only + 1).filter(() => only >= 0);
}
/** The group that covers the rest gives way to any other one. */
function uncover(place: Place, group: number): void {
  const { maximized } = windowed.get();
  if (maximized && (maximized.place !== place || maximized.group !== group)) setWindowed({ maximized: null });
}

/** Drawn by this version, on this platform. */
let has: (view: ViewId) => boolean = () => true;
let save: (stored: StoredLayout, files: OpenFiles) => void = () => {};
let saving = 0;
let tabs = 0;

export const bench = store<Bench>({
  layout: repair(fromStored(null, () => true).layout, ["tab:0"], () => true),
  histories: { "tab:0": EMPTY },
  closed: [],
  recent: [],
});

interface Step {
  before: Layout;
  after: Layout;
  key: string | undefined;
  at: number;
}
/** A step as the undo of the app holds it: from any page. */
export interface LayoutChange {
  projectId: null;
  undo(): void;
  redo(): void;
}
let done: { step: Step; change: LayoutChange }[] = [];
let onStep: (change: LayoutChange) => void = () => {};

/** At launch, from the preferences. */
export function openBench(
  stored: StoredLayout | null,
  options: {
    has: (view: ViewId) => boolean;
    save: (stored: StoredLayout, files: OpenFiles) => void;
    /** Those the layout names. */
    files?: OpenFiles;
    onStep?: (change: LayoutChange) => void;
  },
): void {
  has = options.has;
  save = options.save;
  onStep = options.onStep ?? (() => {});
  done = [];
  const { files = {} } = options;
  numbers.clear();
  for (const [n, file] of Object.entries(files)) numbers.set(nameOf(file), Number(n));
  const routeFor = (key: string): Route | null => {
    const file: OpenFile | undefined = files[parseFileKey(key) ?? ""];
    return file ? { page: "file", ...file } : parseRoute(key);
  };
  const { layout, pages } = fromStored(stored, has, (key) => routeFor(key) !== null);
  const histories: Bench["histories"] = {};
  for (const [tab, key] of pages) {
    const route = routeFor(key);
    histories[tab] = route ? { routes: [route], at: 0 } : EMPTY;
  }
  tabs = pages.size;
  const fresh = { closed: [], recent: [] };
  if (tabs === 0) {
    const tab = newTab();
    bench.set({ ...fresh, layout: repair(layout, [tab], has), histories: { [tab]: EMPTY } });
  } else bench.set({ ...fresh, layout, histories });
}

function newTab(): PageTab {
  tabs++;
  return `tab:${tabs}`;
}

/**
 * The number of each file, never given to another: the layout and the paths
 * are written apart, and a tab whose path was not written is dropped.
 */
const numbers = new Map<string, number>();
const nameOf = ({ folder, path, from }: OpenFile) => JSON.stringify([folder, path, from]);

/** Written a moment after the last change, and at once when the window closes. */
function saveSoon(): void {
  window.clearTimeout(saving);
  saving = window.setTimeout(saveNow, SAVE_MS);
}
export function saveNow(): void {
  window.clearTimeout(saving);
  const { layout, histories } = bench.get();
  const files: OpenFiles = {};
  const stored = toStored(layout, (tab) => {
    const history = histories[tab];
    const route = history?.routes.slice(0, history.at + 1).findLast((one) => isKept(one) || one.page === "file");
    if (route?.page !== "file") return route ? routeKey(route) : null;
    const { folder, path, from } = route;
    const file = { folder, path, from };
    const n = numbers.get(nameOf(file)) ?? Math.max(0, ...numbers.values()) + 1;
    numbers.set(nameOf(file), n);
    files[n] = file;
    return fileKey(n);
  });
  save(stored, files);
}

function set(change: Partial<Bench>): void {
  const next = { ...bench.get(), ...change };
  const route = routeIn(next, focusedPage(next.layout));
  if (route?.page === "topic" && next.recent[0] !== route.id) {
    next.recent = [route.id, ...next.recent.filter((id) => id !== route.id)].slice(0, RECENT_MAX);
  }
  const { maximized } = windowed.get();
  const before = bench.get().layout;
  bench.set(next);
  // Its place may be another group's now.
  if (maximized && next.layout[maximized.place].groups.length !== before[maximized.place].groups.length) {
    setWindowed({ maximized: null });
  }
  saveSoon();
}

// ---- reading ----

const routeIn = ({ histories }: Bench, tab: PageTab | undefined): Route | null => {
  const history = tab && histories[tab];
  return history?.routes[history.at] ?? null;
};
export const routeOf = (tab: PageTab): Route | null => routeIn(bench.get(), tab);
/** The page of the focused group: what the tools follow, and what the commands act on. */
export const currentRoute = (state: Bench = bench.get()): Route | null => routeIn(state, focusedPage(state.layout));
export const currentHistory = ({ layout, histories }: Bench = bench.get()): History =>
  histories[focusedPage(layout) ?? "tab:0"] ?? EMPTY;
const tabShowing = (route: Route): PageTab | undefined =>
  pageTabs(bench.get().layout).find((tab) => sameRoute(routeOf(tab), route));
/** On screen now. */
export function isShown(view: ViewId): boolean {
  const { layout } = bench.get();
  const { maximized } = windowed.get();
  const spot = locate(layout, viewTab(view));
  if (!spot || !isVisible(layout, view)) return false;
  if (maximized) return maximized.place === spot.place && maximized.group === spot.group;
  return spot.place === "page" || isAreaSeen(spot.place);
}

// ---- pages ----

/** In the active tab, or in one of its own. A page open in a tab already is shown there. */
export function go(route: Route, { newTab: inNew = false } = {}): void {
  setWindowed({ overlay: null });
  const open = tabShowing(route);
  if (open) return void show(open);
  if (inNew) return void openTab({ routes: [route], at: 0 });
  const { layout, histories } = bench.get();
  const tab = focusedPage(layout);
  if (!tab) return;
  uncover("page", layout.focused);
  const { routes, at } = histories[tab] ?? EMPTY;
  const kept = [...routes.slice(0, at + 1), route].slice(-HISTORY_MAX);
  set({ layout: front(layout, tab), histories: { ...histories, [tab]: { routes: kept, at: kept.length - 1 } } });
}

/** Two groups side by side keep this each. */
const GROUP_LEAST = 400;

/**
 * As `go`, for what a view opens. A view that is itself among the pages is not
 * covered by it: it opens in the next group, or in one split off for it. Where
 * there is no room for two, one tab beside the view shows what it opens.
 */
export function goFrom(view: ViewId, route: Route, { newTab: inNew = false } = {}): void {
  const spot = locate(bench.get().layout, viewTab(view));
  if (spot?.place !== "page" || tabShowing(route)) return void go(route, { newTab: inNew });
  const { groups } = bench.get().layout.page;
  if (groups.length > 1) {
    const next = (spot.group + 1) % groups.length;
    focusGroup(next);
    return void go(route, { newTab: inNew || !groups[next]?.tabs.some(isPageTab) });
  }
  const width = document.querySelector('[data-group="page-0"]')?.clientWidth ?? 0;
  const viewer = groups[0]?.tabs.find(
    (tab) => isPageTab(tab) && routeOf(tab) !== null && !isKept(routeOf(tab) as Route),
  );
  if (width < 2 * GROUP_LEAST && viewer && !inNew) {
    show(viewer);
    return void go(route);
  }
  go(route, { newTab: true });
  const { layout } = bench.get();
  const split = width >= 2 * GROUP_LEAST ? splitActive(layout, "row") : null;
  if (split) set({ layout: split });
}

/** A view tab in front of the page steps aside. */
function front(layout: Layout, tab: Tab): Layout {
  const spot = focusedTab(layout) === tab ? null : locate(layout, tab);
  return spot ? activate(layout, spot) : layout;
}

function openTab(history: History): void {
  const { layout, histories } = bench.get();
  const tab = newTab();
  uncover("page", layout.focused);
  set({ layout: addPage(layout, tab), histories: { ...histories, [tab]: history } });
}

/** Back and forward in the active tab. */
export function step(by: -1 | 1): void {
  const { layout, histories } = bench.get();
  const tab = focusedPage(layout);
  const history = tab && histories[tab];
  if (!tab || !history?.routes[history.at + by]) return;
  uncover("page", layout.focused);
  set({ layout: front(layout, tab), histories: { ...histories, [tab]: { ...history, at: history.at + by } } });
}

/** Makes a tab the active one of its group, and its group the focused one. */
export function show(tab: Tab): void {
  const spot = locate(bench.get().layout, tab);
  if (!spot) return;
  uncover(spot.place, spot.group);
  set({ layout: activate(bench.get().layout, spot) });
}

/** The group under the keyboard or the pointer. */
export function focusGroup(group: number): void {
  const { layout } = bench.get();
  if (layout.focused !== group && layout.page.groups[group]) set({ layout: { ...layout, focused: group } });
}

/** A page closes; a view is hidden and goes on running. */
export function closeTab(tab: Tab): void {
  if (!isPageTab(tab)) return void hide(viewOf(tab) as ViewId);
  const { layout, histories, closed } = bench.get();
  const next = closePage(layout, tab);
  if (!next) return;
  const { [tab]: whole = EMPTY, ...others } = histories;
  // A document that was not saved goes with its page: its file is still there.
  const history = without(whole, ({ page }) => page === "newDocument", null);
  const kept = history.routes.length > 0 ? [...closed, history].slice(-CLOSED_MAX) : closed;
  set({ layout: next, histories: others, closed: kept });
}

export function closeOthers(tab: Tab): void {
  const { layout } = bench.get();
  const keep = isPageTab(tab) ? tab : focusedPage(layout);
  for (const other of pageTabs(layout)) if (other !== keep) closeTab(other);
}

export function reopenTab(): void {
  const { closed } = bench.get();
  const history = closed.at(-1);
  if (!history) return;
  set({ closed: closed.slice(0, -1) });
  const route = history.routes[history.at];
  const open = route && tabShowing(route);
  if (open) show(open);
  else openTab(history);
}

/**
 * A page that is no more, as a new document once saved or given up: nothing
 * leads back to it. `to` takes its place in the tabs that show it, else they
 * go back to the page before. A tab with nothing else closes.
 */
export function retireRoute(route: Route, to: Route | null): void {
  const { histories, closed } = bench.get();
  const next: Bench["histories"] = {};
  const empty: PageTab[] = [];
  for (const [tab, history] of Object.entries(histories) as [PageTab, History][]) {
    next[tab] = without(history, (one) => sameRoute(one, route), to);
    if (history.routes.length > 0 && next[tab]?.routes.length === 0) empty.push(tab);
  }
  const left = closed.map((history) => without(history, (one) => sameRoute(one, route), null));
  set({ histories: next, closed: left.filter(({ routes }) => routes.length > 0) });
  // The last one stays, with no page.
  for (const tab of empty) closeTab(tab);
}
function without(history: History, gone: (route: Route) => boolean, to: Route | null): History {
  const routes: Route[] = [];
  let at = 0;
  history.routes.forEach((route, i) => {
    const kept = !gone(route) ? route : i === history.at ? to : null;
    // The pages on each side of it can be the same one.
    if (kept && !sameRoute(routes.at(-1) ?? null, kept)) routes.push(kept);
    if (i <= history.at) at = Math.max(0, routes.length - 1);
  });
  return { routes, at };
}

/** The next tab of the focused group, around. */
export function cycleTab(by: -1 | 1): void {
  const { layout } = bench.get();
  const group = layout.page.groups[layout.focused];
  if (!group || group.tabs.length < 2) return;
  const next = group.tabs[(group.active + by + group.tabs.length) % group.tabs.length];
  if (next) show(next);
}

// ---- layout changes, each one step to undo ----

/** Takes a new layout as one undo step. False when there was none to take, or nothing changes. */
export function change(next: Layout | null, key?: string): boolean {
  const before = bench.get().layout;
  if (!next || JSON.stringify(next) === JSON.stringify(before)) return false;
  const last = done.at(-1)?.step;
  const at = performance.now();
  if (key && last?.key === key && last.after === before && at - last.at < COALESCE_MS) {
    last.after = next;
    last.at = at;
  } else {
    const step: Step = { before, after: next, key, at };
    const made = { step, change: changeOf(step) };
    done = [...done, made].slice(-UNDO_MAX);
    onStep(made.change);
  }
  // Something else to see than the one group that covered it.
  if (windowed.get().maximized) setWindowed({ maximized: null });
  set({ layout: next });
  return true;
}

function changeOf(step: Step): LayoutChange {
  const made: LayoutChange = {
    projectId: null,
    undo() {
      done = done.filter((one) => one.step !== step);
      restore(step.before, step.after);
    },
    redo() {
      done = [...done, { step, change: made }].slice(-UNDO_MAX);
      restore(step.after, step.before);
    },
  };
  return made;
}

/**
 * From `from` to `to`. Pages opened, closed or gone elsewhere since stay as
 * they are now: only those the step itself took in or out of the page area go
 * and come back.
 */
function restore(to: Layout, from: Layout): void {
  const { layout, histories } = bench.get();
  const [wanted, left] = [pageTabs(to), pageTabs(from)];
  const now = pageTabs(layout);
  // The page a view became: the view comes back in its place.
  const goes = (tab: PageTab) => left.includes(tab) && !wanted.includes(tab) && pageViewOf(tab) !== null;
  const stay = now.filter((tab) => !goes(tab));
  const shown = (tab: PageTab) => stay.some((other) => sameRoute(routeOf(other), routeOf(tab)));
  // One closed since has no history left, one open again in another tab stays there.
  const back = wanted.filter((tab) => !left.includes(tab) && !now.includes(tab) && histories[tab] && !shown(tab));
  const live = [...stay, ...back];
  setWindowed({ maximized: null });
  set({ layout: repair(to, live.length > 0 ? live : now, has) });
}

/** The last change of the layout, for "Undo layout change" whatever else was done since. */
export const lastLayoutChange = (): LayoutChange | null => done.at(-1)?.change ?? null;

/** Without room for it, a sidebar comes over the page and leaves again: the layout does not change. */
export function toggleArea(side: Side): void {
  const { layout } = bench.get();
  const seen = isAreaSeen(side);
  setWindowed({ overlay: seen ? null : side, maximized: null });
  if (!seen && !layout[side].shown) change(setAreaShown(layout, side, true));
  else if (seen && !windowed.get().over.includes(side)) change(setAreaShown(layout, side, false));
}
export const hide = (view: ViewId) => change(hideView(bench.get().layout, view));
/**
 * Out of sight, as someone who is done with it asks. The terminal takes its
 * sidebar with it: what is beside it there, the chat, was not asked for.
 */
export function putAway(view: ViewId): void {
  const spot = locate(bench.get().layout, viewTab(view));
  if (view === "terminal" && spot && spot.place !== "page") toggleArea(spot.place);
  else hide(view);
}
export const splitOffView = (view: ViewId) => change(splitOff(bench.get().layout, view));
export const split = (direction: Direction) => change(splitActive(bench.get().layout, direction));
export const moveToGroup = (by: -1 | 1) => change(moveActiveToGroup(bench.get().layout, by));
export const join = () => change(joinGroups(bench.get().layout));
export const resetLayout = () => change(reset(bench.get().layout, has));

/** Where it was last, its area shown. False for Inbox and Knowledge while they are pages. */
export function bring(view: ViewId): boolean {
  const { layout } = bench.get();
  if (!isVisible(layout, view) && !change(showView(layout, view))) return false;
  const spot = locate(bench.get().layout, viewTab(view));
  if (!spot) return false;
  uncover(spot.place, spot.group);
  if (spot.place !== "page" && !isAreaSeen(spot.place)) setWindowed({ overlay: spot.place });
  return true;
}

/**
 * Moves a tab, by a drop or a command. Inbox and Knowledge change nature on the
 * way in or out of the page area: `projectId` is whose page they become.
 */
export function move(tab: Tab, target: Target, projectId: number | null): boolean {
  const { layout } = bench.get();
  const toPage = !("area" in target) && target.place === "page";
  const view = viewOf(tab);
  if (view && isPageView(view) && toPage) {
    if (projectId === null) return false;
    const page = newTab();
    const next = viewToPage(layout, view, page, target);
    if (!next) return false;
    const route = pageRoute(view, projectId);
    // A page is open once: the tab that shows it already goes.
    const open = tabShowing(route);
    set({ histories: { ...bench.get().histories, [page]: { routes: [route], at: 0 } } });
    return change((open && closePage(next, open)) ?? next);
  }
  if (isPageTab(tab) && !toPage) {
    const kind = pageViewOf(tab);
    return kind !== null && change(pageToView(layout, tab, kind, target));
  }
  return change(moveTab(layout, tab, target));
}

/** The view a page can become in a side area. */
export function pageViewOf(tab: PageTab): PageView | null {
  const route = routeOf(tab);
  if (route?.page === "knowledge") return route.owner.level === "project" ? "knowledge" : null;
  return route?.page === "inbox" ? "inbox" : null;
}
/** The page a view becomes, of that project. */
export const pageRoute = (view: PageView, id: number): Route =>
  view === "inbox" ? { page: view, id } : { page: view, owner: { level: "project", id } };

/** The end of an area, for a menu or the palette. */
export const targetOf = (place: Side | "page"): Target =>
  place === "page" ? { place, group: bench.get().layout.focused } : { area: place };

export function moveViewTo(view: ViewId, place: Side | "page", projectId: number | null): boolean {
  // Not placed: it is a page already.
  if (place === "page" && isPageView(view) && !locate(bench.get().layout, viewTab(view))) return false;
  return move(viewTab(view), targetOf(place), projectId);
}

// ---- resizing: live, one step for a whole drag ----

let drag: Layout | null = null;
export function resizing(next: Layout): void {
  drag ??= bench.get().layout;
  bench.set({ ...bench.get(), layout: next });
}
/** `key`: steps with the same one in a row are one to undo. */
export function resized(key?: string): void {
  const before = drag;
  drag = null;
  if (!before) return;
  const after = bench.get().layout;
  bench.set({ ...bench.get(), layout: before });
  change(after, key);
}
export const resizeArea = (side: Side, size: number) => resizing(setAreaSize(bench.get().layout, side, size));
export const resizeGroups = (place: Side | "page", shares: number[]) =>
  resizing(setShares(bench.get().layout, place, shares));
