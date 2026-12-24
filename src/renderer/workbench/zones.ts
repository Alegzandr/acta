/**
 * Where a dragged tab may land, and what the window will look like once it has:
 * the preview is the place itself (docs/design/workbench.md 4.8.7). Pure, on
 * rectangles measured as the drag starts, since nothing moves until the drop.
 */
import {
  type Edge,
  fitLayout,
  GUTTER,
  isPageTab,
  isPageView,
  type Layout,
  locate,
  MINIMUM,
  maySplit,
  moveTab,
  type PageView,
  type Place,
  pageToView,
  SIDES,
  type Side,
  type Tab,
  type Target,
  viewOf,
  viewToPage,
} from "../../shared/layout.ts";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface GroupBox {
  place: Place;
  group: number;
  rect: Rect;
  /** Its strip and the tabs in it, when it shows one. */
  strip: Rect | null;
  tabs: Rect[];
}
export interface Scene {
  layout: Layout;
  /** What is dragged, and the view it becomes out of the page area. */
  tab: Tab;
  as: PageView | null;
  /** Between the titlebar and the status bar, and the page area in it. */
  body: Rect;
  page: Rect;
  groups: GroupBox[];
}
export interface Zone {
  target: Target;
  /** The rectangle the tab will fill, or the line between two tabs. */
  preview: Rect;
  line?: true;
}

const EDGE_SHARE = 0.25;
const HIDDEN_DEPTH = 24;
const LINE = { width: 2, height: 20 };
const PAGE_MINIMUM = [400, 200] as const;

const holds = ({ x, y, width, height }: Rect, at: { x: number; y: number }) =>
  at.x >= x && at.x < x + width && at.y >= y && at.y < y + height;

/** The layout after the move, whatever becomes of the tab on the way. Null when a rule refuses it. */
export function moved(layout: Layout, tab: Tab, as: PageView | null, target: Target): Layout | null {
  const toPage = !("area" in target) && target.place === "page";
  const view = viewOf(tab);
  if (view && isPageView(view) && toPage) return viewToPage(layout, view, "tab:0", target);
  if (isPageTab(tab) && !toPage) return as && pageToView(layout, tab, as, target);
  return moveTab(layout, tab, target);
}

/** A sidebar that the window has no room for would take what lands in it out of sight. */
export function hasRoom(next: Layout, target: Target, body: { width: number; height: number }): boolean {
  const place = "area" in target ? target.area : target.place;
  return place === "page" || place === "bottom" || !fitLayout(next, body)[place]?.over;
}

function half({ x, y, width, height }: Rect, edge: Edge): Rect {
  const across = (width - GUTTER) / 2;
  const down = (height - GUTTER) / 2;
  if (edge === "left") return { x, y, width: across, height };
  if (edge === "right") return { x: x + width - across, y, width: across, height };
  if (edge === "top") return { x, y, width, height: down };
  return { x, y: y + height - down, width, height: down };
}

/** The edge of a group's content under the pointer: the nearer one in a corner. */
function edgeAt({ x, y, width, height }: Rect, at: { x: number; y: number }): Edge | null {
  const distances: [Edge, number][] = [
    ["left", (at.x - x) / width],
    ["right", (x + width - at.x) / width],
    ["top", (at.y - y) / height],
    ["bottom", (y + height - at.y) / height],
  ];
  const [edge, distance] = distances.reduce((a, b) => (b[1] < a[1] ? b : a));
  return distance < EDGE_SHARE ? edge : null;
}

/** A side that is not on screen shows as a strip along the edge it would come from. */
function hiddenSide({ layout, body, page, groups }: Scene, at: { x: number; y: number }): Zone | null {
  const beside: Record<Side, (size: number) => Rect> = {
    left: (width) => ({ ...body, width }),
    right: (width) => ({ ...body, x: body.x + body.width - width, width }),
    bottom: (height) => ({ ...page, y: page.y + page.height - height, height }),
  };
  for (const side of SIDES) {
    if (groups.some(({ place }) => place === side)) continue;
    if (holds(beside[side](HIDDEN_DEPTH), at))
      return { target: { area: side }, preview: beside[side](layout[side].size) };
  }
  return null;
}

function inGroup(scene: Scene, { place, group, rect, strip, tabs }: GroupBox, at: { x: number; y: number }): Zone {
  if (strip && holds(strip, at)) {
    const before = tabs.findIndex((tab) => at.x < tab.x + tab.width / 2);
    const index = before < 0 ? tabs.length : before;
    const beside = tabs[Math.min(index, tabs.length - 1)] ?? strip;
    const x = index < tabs.length ? beside.x : beside.x + beside.width;
    const y = strip.y + (strip.height - LINE.height) / 2;
    return { target: { place, group, index }, preview: { x: x - LINE.width / 2, y, ...LINE }, line: true };
  }
  const top = strip ? strip.y + strip.height - rect.y : 0;
  const content = { ...rect, y: rect.y + top, height: rect.height - top };
  const edge = edgeAt(content, at);
  const from = locate(scene.layout, scene.tab);
  if (edge && maySplit(scene.layout, place, group, edge, from)) {
    const preview = half(rect, edge);
    const view = viewOf(scene.tab) ?? (place === "page" ? null : scene.as);
    const [width, height] = view ? MINIMUM[view] : PAGE_MINIMUM;
    if (preview.width >= width && preview.height >= height) return { target: { place, group, edge }, preview };
  }
  return { target: { place, group }, preview: rect };
}

export function zoneAt(scene: Scene, at: { x: number; y: number }): Zone | null {
  if (!holds(scene.body, at)) return null;
  const box = scene.groups.find(({ rect }) => holds(rect, at));
  // The edge of the window also belongs to the group under it, for what no side takes.
  return allowed(scene, hiddenSide(scene, at)) ?? allowed(scene, box ? inGroup(scene, box, at) : null);
}

/** Its own place is no zone, and neither is one where a rule or the window refuses it. */
function allowed(scene: Scene, zone: Zone | null): Zone | null {
  if (!zone) return null;
  const next = moved(scene.layout, scene.tab, scene.as, zone.target);
  if (!next || !hasRoom(next, zone.target, scene.body)) return null;
  const from = locate(scene.layout, scene.tab);
  const { target } = zone;
  const still = !("area" in target) && !("edge" in target) && target.index === undefined;
  return still && from?.place === target.place && from.group === target.group ? null : zone;
}
