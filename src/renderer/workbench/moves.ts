/** Moving and hiding views, with what the person is told: the way back is always in reach. */
import { type Side, setAreaShown, type Tab, type Target, type ViewId, viewOf } from "../../shared/layout.ts";
import { VIEW_NAMES } from "../commands/registry.ts";
import { useApp } from "../context.ts";
import { useActiveProject } from "../places.ts";
import { undoThis } from "../undo.ts";
import { bench, change, hide, lastLayoutChange, move, moveViewTo, pageViewOf, resetLayout, targetOf } from "./bench.ts";
import { focusPage, focusView } from "./focus.ts";
import { hasRoom, moved } from "./zones.ts";

const bodySize = () => {
  const { clientWidth = 0, clientHeight = 0 } = document.querySelector(".a-body") ?? {};
  return { width: clientWidth, height: clientHeight };
};

export function useMoves() {
  const { t, toast } = useApp();
  const projectId = useActiveProject();
  /** Read once the change is made: the toast undoes that one. */
  const undo = () => {
    const change = lastLayoutChange();
    return { label: t("common.undo"), run: () => void (change && undoThis(change)) };
  };

  const landed = (view: ViewId | null, target: Target) => {
    if (!view) return;
    const place = "area" in target ? target.area : target.place;
    focusView(view);
    toast(t(`layout.moved.${place}`, { view: t(VIEW_NAMES[view]) }), undo());
  };
  /** By a drop, or by a menu for Inbox and Knowledge as pages. */
  const moveTabTo = (tab: Tab, target: Target) => {
    const page = tab.startsWith("tab:") ? pageViewOf(tab as `tab:${number}`) : null;
    const leaves = "area" in target || target.place !== "page";
    if (!move(tab, target, projectId)) return;
    // Moved among the pages, a tab is where one sees it.
    if (viewOf(tab) !== null || leaves) landed(viewOf(tab) ?? page, target);
  };
  const moveView = (view: ViewId, place: Side | "page") => {
    const target = targetOf(place);
    const { layout } = bench.get();
    const next = moved(layout, `view:${view}`, null, target);
    if (next && !hasRoom(next, target, bodySize())) {
      return toast(t("layout.no_room", { reason: t("layout.no_room.left") }), {
        label: t("layout.no_room.hide_right"),
        run() {
          const after = moved(setAreaShown(bench.get().layout, "right", false), `view:${view}`, null, target);
          if (change(after)) landed(view, target);
        },
      });
    }
    if (moveViewTo(view, place, projectId)) landed(view, target);
  };
  return {
    moveTabTo,
    moveView,
    hideView(view: ViewId) {
      if (!hide(view)) return;
      toast(t("layout.hidden", { view: t(VIEW_NAMES[view]) }), undo());
      setTimeout(focusPage);
    },
    hideArea(side: Side) {
      change(setAreaShown(bench.get().layout, side, false));
      setTimeout(focusPage);
    },
    reset() {
      if (resetLayout()) toast(t("layout.reset_done"), undo());
    },
  };
}
