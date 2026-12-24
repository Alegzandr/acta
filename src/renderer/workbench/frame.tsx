/** What every group of tabs has: its strip, and around a view its actions and its menu. */
import { Ellipsis } from "lucide-react";
import { createContext, type ReactNode, use, useEffect } from "react";
import {
  canSplitOff,
  type Group,
  isPageTab,
  isPageView,
  locate,
  type Place,
  pageTabs,
  SIDES,
  type Side,
  type Tab,
  type ViewId,
  viewOf,
  viewTab,
} from "../../shared/layout.ts";
import { VIEW_NAMES } from "../commands/registry.ts";
import { useApp } from "../context.ts";
import { IconButton, Sheet, type TabItem, TabStrip } from "../design/index.ts";
import { type MenuAction, useMenu } from "../vault/use-menu.tsx";
import { useWebMark } from "../web/store.ts";
import { bench, closeOthers, closeTab, pageViewOf, show, splitOffView } from "./bench.ts";
import { focusInside, takeFocus, useFocusAsked } from "./focus.ts";
import { useMoves } from "./moves.ts";
import { useRouteTitles } from "./route-titles.ts";
import { VIEW_ICONS } from "./views.ts";

export interface GroupPlace {
  place: Place;
  index: number;
  group: Group;
}
export const GroupContext = createContext<GroupPlace | null>(null);
function useGroup(): GroupPlace {
  const group = use(GroupContext);
  if (!group) throw new Error("outside a group");
  return group;
}

const MOVE = { left: "view.move_left", right: "view.move_right", bottom: "view.move_bottom" } as const;

/** Where a view can go, then hiding it, and its area with it. */
function useViewEntries(): (view: ViewId) => MenuAction[] {
  const { t } = useApp();
  const { hideView, moveView, hideArea } = useMoves();
  return (view) => {
    const { layout } = bench.get();
    const spot = locate(layout, viewTab(view));
    const at = spot?.place ?? (isPageView(view) ? "page" : null);
    const move = (place: Side | "page"): MenuAction => ({
      label: t(place === "page" ? "view.move_page" : MOVE[place]),
      ...(at === place && { checked: true }),
      disabled: at === place,
      run: () => moveView(view, place),
    });
    return [
      ...[...SIDES, "page" as const].map(move),
      { label: t("view.split_off"), disabled: !canSplitOff(layout, view), run: () => splitOffView(view) },
      "line",
      { label: t("view.hide"), run: () => hideView(view) },
      ...(spot && spot.place !== "page"
        ? [{ label: t(`area.hide.${spot.place}`), run: () => hideArea(spot.place as Side) }]
        : []),
    ];
  };
}

/** The tabs of a group: pages and views side by side in the page area, views alone elsewhere. */
export function GroupStrip({ children }: { children?: ReactNode }) {
  const { t } = useApp();
  const { place, group } = useGroup();
  const { histories, layout } = bench.use();
  const [menu, open] = useMenu();
  const viewEntries = useViewEntries();
  const { moveTabTo } = useMoves();
  const routes = group.tabs.map((tab) => {
    const history = isPageTab(tab) ? histories[tab] : undefined;
    return history?.routes[history.at] ?? null;
  });
  const titleOf = useRouteTitles(routes);
  const mark = useWebMark();
  const lastPage = pageTabs(layout).length === 1;
  const tabs = group.tabs.map((tab, i): TabItem => {
    const unread = i !== group.active && viewOf(tab) === "agent_browser" && mark;
    const view = viewOf(tab);
    if (view) return { id: tab, title: t(VIEW_NAMES[view]), icon: VIEW_ICONS[view], unread };
    return { id: tab, ...titleOf(routes[i] ?? null), closable: !lastPage };
  });
  const pageEntries = (tab: Tab): MenuAction[] => {
    const view = isPageTab(tab) ? pageViewOf(tab) : null;
    return [
      { label: t("tab.close"), disabled: lastPage, run: () => closeTab(tab) },
      { label: t("tab.close_others"), disabled: lastPage, run: () => closeOthers(tab) },
      ...(view ? (["line"] as const) : []),
      ...(view ? SIDES.map((side) => ({ label: t(MOVE[side]), run: () => moveTabTo(tab, { area: side }) })) : []),
    ];
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a right click on a tab opens its menu, which the keys open too
    <div
      className="w-strip"
      onContextMenu={(e) => {
        const tab = (e.target as Element).closest<HTMLElement>("[data-tab]")?.dataset.tab as Tab | undefined;
        if (!tab) return;
        e.preventDefault();
        const view = viewOf(tab);
        open({ x: e.clientX, y: e.clientY }, t("view.actions"), view ? viewEntries(view) : pageEntries(tab));
      }}
    >
      <TabStrip
        label={t(`area.${place}`)}
        tabs={tabs}
        active={group.tabs[group.active] ?? ""}
        onSelect={(tab) => show(tab as Tab)}
        onClose={place === "page" ? (tab) => closeTab(tab as Tab) : undefined}
      >
        {children}
      </TabStrip>
      {menu}
    </div>
  );
}

interface ViewFrameProps {
  view: ViewId;
  /** Its own buttons, before its menu. */
  actions?: ReactNode;
  /** Its own part of its menu. */
  items?: () => MenuAction[];
  /** Its code is on the way: what replaces it takes the focus. */
  loading?: boolean;
  children?: ReactNode;
}

export function useViewMenu(view: ViewId, items?: () => MenuAction[]): { menu: ReactNode; button: ReactNode } {
  const { t } = useApp();
  const viewEntries = useViewEntries();
  const [menu, open] = useMenu();
  const button = (
    <IconButton
      icon={Ellipsis}
      compact
      label={t("view.actions")}
      aria-haspopup="menu"
      onClick={(e) => {
        const own = items?.() ?? [];
        open(e.currentTarget, t("view.actions"), [
          ...own,
          ...(own.length > 0 ? ["line" as const] : []),
          ...viewEntries(view),
        ]);
      }}
    />
  );
  return { menu, button };
}

/** Takes the focus the view was asked to take, once what it holds had its chance. */
export function useViewFocus(view: ViewId, loading = false): void {
  const asked = useFocusAsked();
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs again each time the focus is asked for
  useEffect(() => {
    if (!loading && takeFocus(view)) focusInside(view);
  }, [asked, view, loading]);
}

/** A view as a tool window: the strip of its group, its actions, its menu, its content. */
export function ViewFrame({ view, actions, items, loading, children }: ViewFrameProps) {
  const { t } = useApp();
  const { menu, button } = useViewMenu(view, items);
  useViewFocus(view, loading);
  return (
    <div className="w-view" data-view={view}>
      <Sheet
        label={t(VIEW_NAMES[view])}
        strip={
          <GroupStrip>
            {actions}
            {button}
          </GroupStrip>
        }
      >
        {children}
        {menu}
      </Sheet>
    </div>
  );
}
