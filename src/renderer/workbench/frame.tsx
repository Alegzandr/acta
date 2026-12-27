/** What every group of tabs has: its strip, and around a view its actions and its menu. */
import { Ellipsis, KeyRound } from "lucide-react";
import { type ReactNode, use, useEffect } from "react";
import { named } from "../../shared/i18n/index.ts";
import {
  canSplitActive,
  canSplitOff,
  isPageTab,
  isPageView,
  locate,
  pageTabs,
  SIDES,
  type Side,
  type Tab,
  type ViewId,
  viewOf,
  viewTab,
} from "../../shared/layout.ts";
import { useKeys } from "../commands/hints.ts";
import { iconOf } from "../commands/icons.ts";
import { VIEW_NAMES } from "../commands/registry.ts";
import { useApp } from "../context.ts";
import { IconButton, Sheet, type TabItem, TabStrip } from "../design/index.ts";
import { isShownOn, vaultAsks } from "../vault/requests.ts";
import { type MenuAction, useMenu } from "../vault/use-menu.tsx";
import { useWebMark } from "../web/store.ts";
import { bench, closeOthers, closeTab, moveToGroup, pageViewOf, show, split, splitOffView } from "./bench.ts";
import { focusInside, takeFocus, useFocusAsked } from "./focus.ts";
import { GroupContext, type GroupPlace } from "./group.ts";
import { useMoves } from "./moves.ts";
import { useRouteTitles } from "./route-titles.ts";
import { VIEW_ICONS } from "./views.ts";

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
      icon: iconOf(place === "page" ? "focus.page" : `area.${place}`),
      ...(at === place && { checked: true }),
      disabled: at === place,
      run: () => moveView(view, place),
    });
    return [
      ...[...SIDES, "page" as const].map(move),
      {
        label: t("view.split_off"),
        icon: iconOf("layout.split_right"),
        disabled: !canSplitOff(layout, view),
        run: () => splitOffView(view),
      },
      "line",
      { label: t("view.hide"), icon: iconOf("tab.close"), run: () => hideView(view) },
      ...(spot && spot.place !== "page"
        ? [
            {
              label: t(`area.hide.${spot.place}`),
              icon: iconOf(`area.${spot.place}`),
              run: () => hideArea(spot.place as Side),
            },
          ]
        : []),
    ];
  };
}

/** The tabs of a group: pages and views side by side in the page area, views alone elsewhere. */
export function GroupStrip({ children }: { children?: ReactNode }) {
  const { t } = useApp();
  const { place, group } = useGroup();
  const keys = useKeys();
  const { histories, layout } = bench.use();
  const [menu, open] = useMenu();
  const viewEntries = useViewEntries();
  const { moveTabTo, hideView } = useMoves();
  const routes = group.tabs.map((tab) => {
    const history = isPageTab(tab) ? histories[tab] : undefined;
    return history?.routes[history.at] ?? null;
  });
  const titleOf = useRouteTitles(routes);
  const mark = useWebMark();
  const waiting = vaultAsks.use().asks.filter(({ late }) => !late);
  const lastPage = pageTabs(layout).length === 1;
  const tabs = group.tabs.map((tab, i): TabItem => {
    const unread = i !== group.active && viewOf(tab) === "agent_browser" && mark;
    const view = viewOf(tab);
    if (view) return { id: tab, title: t(VIEW_NAMES[view]), icon: VIEW_ICONS[view], unread, view: true };
    const ask = waiting.find((one) => isShownOn(one, routes[i] ?? null));
    const asked = ask && { icon: KeyRound, label: t("vault.status.asking", named(ask.agent)) };
    return { id: tab, ...titleOf(routes[i] ?? null), closable: !lastPage, asks: asked };
  });
  const pageEntries = (tab: Tab): MenuAction[] => {
    const view = isPageTab(tab) ? pageViewOf(tab) : null;
    // What the commands do to the tab in front: this one comes there first.
    const command = (id: string, label: string, disabled: boolean, run: () => void): MenuAction => ({
      ...{ label, icon: iconOf(id), keys: keys(id), disabled },
      run() {
        show(tab);
        run();
      },
    });
    const alone = layout.page.groups.length < 2;
    return [
      {
        label: t("tab.close"),
        icon: iconOf("tab.close"),
        keys: keys("tab.close"),
        disabled: lastPage,
        run: () => closeTab(tab),
      },
      {
        label: t("tab.close_others"),
        icon: iconOf("tab.close_others"),
        disabled: lastPage,
        run: () => closeOthers(tab),
      },
      "line",
      command("layout.split_right", t("cmd.split_right"), !canSplitActive(layout, "row"), () => void split("row")),
      command("layout.tab_next_group", t("cmd.tab_next_group"), alone, () => void moveToGroup(1)),
      command("layout.tab_prev_group", t("cmd.tab_prev_group"), alone, () => void moveToGroup(-1)),
      ...(view ? (["line"] as const) : []),
      ...(view
        ? SIDES.map((side) => ({
            label: t(MOVE[side]),
            icon: iconOf(`area.${side}`),
            run: () => moveTabTo(tab, { area: side }),
          }))
        : []),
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
        onClose={(tab) => {
          const view = viewOf(tab as Tab);
          if (view) hideView(view);
          else closeTab(tab as Tab);
        }}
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
