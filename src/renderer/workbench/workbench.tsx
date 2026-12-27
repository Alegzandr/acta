/**
 * The areas of the window and the groups in them (docs/design/workbench.md
 * 4.8). It draws the layout as the window has room for it: a sidebar without
 * room comes over the page, page groups without room show one at a time.
 */
import { Fragment, type ReactNode, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  type Area,
  activeTab,
  fitLayout,
  isPageTab,
  type Layout,
  MINIMUM,
  type PageTab,
  type Place,
  SIZES,
  type Side,
  setAreaShown,
  viewOf,
} from "../../shared/layout.ts";
import { TabContext } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { Gutter, Sheet } from "../design/index.ts";
import { Page } from "../pages/page.tsx";
import { PageRequest } from "../vault/approval.tsx";
import { bench, focusGroup, resizeArea, resized, resizeGroups, resizing, setWindowed, windowed } from "./bench.ts";
import { groupKey, TabDrag } from "./drag.tsx";
import { focusPage, rememberFocus } from "./focus.ts";
import { GroupStrip, ViewFrame } from "./frame.tsx";
import { GroupContext } from "./group.ts";
import { useKeptPlace } from "./kept-place.ts";
import { useMoves } from "./moves.ts";
import { roomElements } from "./room.ts";
import { VIEW_CONTENT } from "./views.ts";
import "./workbench.css";

/** Measured once the shell is drawn. */
function useRoom(): { width: number; height: number } {
  const [size, setSize] = useState({ width: window.innerWidth, height: window.innerHeight });
  useLayoutEffect(() => {
    const at = roomElements();
    if (!at) return;
    const measure = () => setSize({ width: at.shell.clientWidth, height: at.body.clientHeight });
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(at.shell);
    seen.observe(at.body);
    return () => seen.disconnect();
  }, []);
  return size;
}

export interface Areas {
  left: ReactNode;
  /** The page area, the bottom panel under it, the right sidebar, and what floats. */
  desk: ReactNode;
}

export function useWorkbench(): Areas {
  const { layout } = bench.use();
  const { overlay, maximized } = windowed.use();
  const body = useRoom();
  const { moveTabTo } = useMoves();
  const { t } = useApp();
  useEffect(rememberFocus, []);

  const fitted = fitLayout(layout, body);
  const over = (["left", "right"] as const).filter((side) => fitted[side]?.over);
  const names = over.join(" ");
  // biome-ignore lint/correctness/useExhaustiveDependencies: `names` is what `over` holds
  useLayoutEffect(() => setWindowed({ over }), [names]);
  useLayoutEffect(() => setWindowed({ folded: fitted.folded }), [fitted.folded]);
  // A window made narrower puts nothing over the page by itself.
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the window changes, not the overlay
  useEffect(() => setWindowed({ overlay: null }), [body.width]);
  useDismiss(overlay !== null && over.includes(overlay as "left") ? overlay : null);

  if (maximized) {
    const area = layout[maximized.place];
    const only = <GroupView layout={layout} place={maximized.place} index={maximized.group} />;
    if (area.groups[maximized.group]) {
      return { left: null, desk: <div className="w-only">{only}</div> };
    }
  }

  const gutter = (at: Side, shown: number) => (
    <Gutter
      orientation={at === "bottom" ? "horizontal" : "vertical"}
      label={t(`area.${at}`)}
      onDrag={(delta) => pull(at, at === "left" ? delta : -delta, shown)}
      onEnd={letGo}
      onReset={() => reset(at)}
    />
  );
  /** The gutter stays while it is held, though what it resizes has gone. */
  const isHeld = (at: Side) => pulled?.side === at;
  const side = (at: "left" | "right") => {
    const fit = fitted[at];
    if (fit?.over) {
      return (
        overlay === at && (
          <div className="w-side w-over a-overlay" data-side={at} style={{ width: fit.width }}>
            <AreaView layout={layout} place={at} />
          </div>
        )
      );
    }
    if (!fit && !isHeld(at)) return null;
    return (
      <>
        {at === "right" && gutter(at, fit?.width ?? 0)}
        {fit && (
          <div className="w-side" data-side={at} style={{ width: fit.width }}>
            <AreaView layout={layout} place={at} />
          </div>
        )}
        {at === "left" && gutter(at, fit?.width ?? 0)}
      </>
    );
  };

  return {
    left: fitted.left?.over ? null : side("left"),
    desk: (
      <>
        <div className="a-desk-column">
          <div className="w-page" data-page-area>
            <AreaView layout={layout} place="page" folded={fitted.folded} />
          </div>
          {(fitted.bottom !== null || isHeld("bottom")) && gutter("bottom", fitted.bottom ?? 0)}
          {fitted.bottom !== null && (
            <div className="w-side" data-side="bottom" style={{ height: fitted.bottom }}>
              <AreaView layout={layout} place="bottom" />
            </div>
          )}
        </div>
        {side("right")}
        {fitted.left?.over && side("left")}
        <TabDrag onDrop={(tab, { target }) => moveTabTo(tab, target)} />
      </>
    ),
  };
}

function reset(side: Side): void {
  resizeArea(side, SIZES[side]);
  resized();
}

/** Under half of what its view needs, the area hides while the drag lasts, and comes back past it. */
let pulled: { side: Side; size: number; before: number } | null = null;
function pull(side: Side, delta: number, shown: number): void {
  const { layout } = bench.get();
  if (pulled?.side !== side) pulled = { side, size: shown, before: layout[side].size };
  pulled.size += delta;
  const axis = side === "bottom" ? 1 : 0;
  const views = layout[side].groups.map((group) => viewOf(activeTab(group) ?? "tab:0"));
  const least = Math.max(120, ...views.map((view) => (view ? MINIMUM[view][axis] : 0)));
  const hides = pulled.size < least / 2;
  // Released while hidden, it keeps the size it had.
  const size = hides ? pulled.before : Math.max(least, pulled.size);
  resizing(setAreaShown({ ...layout, [side]: { ...layout[side], size } }, side, !hides));
}

function letGo({ byKey }: { byKey: boolean }): void {
  const key = byKey ? `gutter ${pulled?.side}` : undefined;
  pulled = null;
  resized(key);
}

/** What a sidebar over the page leaves on: Esc, or a press outside. */
function useDismiss(overlay: Side | null): void {
  useEffect(() => {
    if (!overlay) return;
    const close = () => setWindowed({ overlay: null });
    const onDown = (e: PointerEvent) => {
      const at = e.target instanceof Element ? e.target : null;
      if (at?.closest(".a-body") && !at.closest(".w-over, .a-menu, dialog")) close();
    };
    const onKey = (e: KeyboardEvent) => {
      const at = e.target instanceof Element ? e.target : null;
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (!at?.closest("input, textarea, [contenteditable=true], .t-view, .a-menu, dialog")) {
        close();
        setTimeout(focusPage);
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [overlay]);
}

interface AreaProps {
  layout: Layout;
  place: Place;
  /** Only the focused group is drawn. */
  folded?: boolean;
}

function AreaView({ layout, place, folded }: AreaProps) {
  const { t } = useApp();
  const area = layout[place];
  if (area.groups.length === 0) {
    return (
      <Sheet label={t(`area.${place}`)}>
        <p className="a-quiet w-empty">{t("area.empty")}</p>
      </Sheet>
    );
  }
  if (folded) return <GroupView layout={layout} place={place} index={layout.focused} />;
  return (
    <div className="w-groups" data-direction={area.direction}>
      {area.groups.map((_, index) => (
        // By its place: closing or moving one of its tabs leaves the page in front as it is.
        // biome-ignore lint/suspicious/noArrayIndexKey: a group has nothing else of its own
        <Fragment key={index}>
          {index > 0 && <GroupGutter area={area} place={place} before={index - 1} />}
          <div className="w-share" style={{ flexGrow: area.shares[index] }}>
            <GroupView layout={layout} place={place} index={index} />
          </div>
        </Fragment>
      ))}
    </div>
  );
}

/** Between two groups of an area. */
function GroupGutter({ area, place, before }: { area: Area; place: Place; before: number }) {
  const { t } = useApp();
  const across = area.direction === "row";
  return (
    <Gutter
      orientation={across ? "vertical" : "horizontal"}
      label={t("layout.group", { n: before + 1 })}
      onDrag={(delta) => {
        const box = document.querySelector(`[data-group="${groupKey(place, before)}"]`)?.closest(".w-groups");
        const extent = (across ? box?.clientWidth : box?.clientHeight) ?? 0;
        if (extent > 0) shareOut(area, place, before, delta / extent, extent);
      }}
      onEnd={({ byKey }) => resized(byKey ? `group ${place} ${before}` : undefined)}
      onReset={() => {
        resizeGroups(
          place,
          area.groups.map(() => 1 / area.groups.length),
        );
        resized();
      }}
    />
  );
}

/** What one group gains, the next one loses, each keeping what its view needs. */
export function shareOut({ groups, direction }: Area, place: Place, at: number, by: number, extent: number): void {
  const shares = [...bench.get().layout[place].shares];
  const axis = direction === "row" ? 0 : 1;
  const least = (index: number) => {
    const view = viewOf(activeTab(groups[index]) ?? "tab:0");
    return (view ? MINIMUM[view][axis] : ([400, 200][axis] ?? 0)) / extent;
  };
  const [one = 0, two = 0] = [shares[at], shares[at + 1]];
  const next = Math.min(Math.max(one + by, least(at)), one + two - least(at + 1));
  // Two groups that have less than they need stay as they are.
  if (next < least(at)) return;
  shares[at] = next;
  shares[at + 1] = one + two - next;
  resizeGroups(place, shares);
}

function GroupView({ layout, place, index }: { layout: Layout; place: Place; index: number }) {
  const group = layout[place].groups[index];
  const tab = activeTab(group);
  const { t } = useApp();
  if (!group || !tab) return null;
  const view = viewOf(tab);
  const Content = view && VIEW_CONTENT[view];
  return (
    <GroupContext value={{ place, index, group }}>
      <div
        className="w-group"
        data-group={groupKey(place, index)}
        data-behind={(place === "page" && layout.page.groups.length > 1 && index !== layout.focused) || undefined}
        onPointerDownCapture={() => place === "page" && focusGroup(index)}
        onFocusCapture={() => place === "page" && focusGroup(index)}
      >
        {view && Content && (
          <Suspense fallback={<ViewFrame view={view} loading />}>
            <Content />
          </Suspense>
        )}
        {isPageTab(tab) && (
          <Sheet label={t("area.page")} strip={hasStrip(layout) && <GroupStrip />}>
            <TabContext value={tab}>
              <TabPage key={tab} tab={tab} />
              <TabRequest tab={tab} />
            </TabContext>
          </Sheet>
        )}
      </div>
    </GroupContext>
  );
}

/** A lone page in a lone group needs no tab. */
const hasStrip = ({ page }: Layout) => page.groups.length > 1 || (page.groups[0]?.tabs.length ?? 0) > 1;

/** What an agent asks for, under the page it works on. */
function TabRequest({ tab }: { tab: PageTab }) {
  const history = bench.use().histories[tab];
  return <PageRequest route={history?.routes[history.at] ?? null} />;
}

function TabPage({ tab }: { tab: PageTab }) {
  const { histories } = bench.use();
  const history = histories[tab];
  const route = history?.routes[history.at] ?? null;
  const box = useRef<HTMLDivElement>(null);
  useKeptPlace(box, route);
  return (
    <div className="w-kept" ref={box}>
      <Page route={route} />
    </div>
  );
}
