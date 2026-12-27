import { describe, expect, test } from "vitest";
import {
  activate,
  addPage,
  canSplitActive,
  canSplitOff,
  closePage,
  defaults,
  fitLayout,
  focusedPage,
  focusedTab,
  fromStored,
  hideView,
  isPageTab,
  isPageView,
  isVisible,
  joinGroups,
  type Layout,
  locate,
  maxGroups,
  maySplit,
  moveActiveToGroup,
  moveTab,
  type PageTab,
  PLACES,
  pageTabs,
  pageToView,
  repair,
  reset,
  setAreaShown,
  showView,
  splitActive,
  splitOff,
  toStored,
  VIEWS,
  type ViewId,
  viewOf,
  viewToPage,
  withoutPages,
} from "../src/shared/layout.ts";
import { DEFAULTS, forgetRecords } from "../src/shared/preferences.ts";

const all = () => true;
const P = (n: number): PageTab => `tab:${n}`;
const base = () => defaults([P(1), P(2), P(3)], all);
const at = (place: "left" | "right" | "bottom" | "page", group: number, index?: number) =>
  index === undefined ? { place, group } : { place, group, index };

/** For what must be allowed. */
function done(layout: Layout | null): Layout {
  if (!layout) throw new Error("refused");
  whole(layout);
  return layout;
}

/** What holds after any change. */
function whole(layout: Layout): void {
  const views: ViewId[] = [];
  for (const place of PLACES) {
    const { groups, shares } = layout[place];
    expect(groups.length).toBeLessThanOrEqual(maxGroups(place));
    expect(shares.length).toBe(groups.length);
    if (groups.length > 0) expect(shares.reduce((a, b) => a + b)).toBeCloseTo(1);
    for (const { tabs, active } of groups) {
      expect(active).toBeLessThan(tabs.length);
      for (const tab of tabs) {
        const view = viewOf(tab);
        if (view === null) expect(place).toBe("page");
        else {
          expect(views).not.toContain(view);
          expect(place === "page" && isPageView(view)).toBe(false);
          views.push(view);
        }
      }
    }
  }
  for (const view of Object.keys(layout.last)) expect(views).not.toContain(view);
  expect(pageTabs(layout).length).toBeGreaterThan(0);
  expect(layout.focused).toBeLessThan(layout.page.groups.length);
}

describe("views", () => {
  test("a new install has the projects at the left and the terminal hidden at the right", () => {
    const layout = done(base());
    expect([layout.left.shown, layout.right.shown, layout.bottom.shown]).toEqual([true, false, false]);
    expect(layout.right.groups[0]?.tabs).toEqual(["view:terminal", "view:chat", "view:agent_browser"]);
    expect(isVisible(layout, "projects")).toBe(true);
    expect(isVisible(layout, "terminal")).toBe(false);
    expect(defaults([P(1)], (view) => view !== "chat" && view !== "agent_browser").right.groups[0]?.tabs).toEqual([
      "view:terminal",
    ]);
  });

  test("a hidden view comes back where it was", () => {
    let layout = done(showView(base(), "chat"));
    expect(layout.right.shown && isVisible(layout, "chat")).toBe(true);
    layout = done(hideView(layout, "chat"));
    expect(layout.last.chat).toEqual({ place: "right", group: 0, index: 1 });
    expect(layout.right.shown).toBe(true);
    layout = done(hideView(done(hideView(layout, "terminal")), "agent_browser"));
    expect([layout.right.shown, layout.right.groups]).toEqual([false, []]);
    layout = done(showView(layout, "chat"));
    expect(layout.right.shown).toBe(true);
    layout = done(showView(layout, "terminal"));
    expect(layout.right.groups[0]?.tabs).toEqual(["view:terminal", "view:chat"]);
  });

  test("its group gone, a view comes back in the nearest one", () => {
    let layout = done(moveTab(base(), "view:chat", { place: "right", group: 0, edge: "bottom" }));
    expect(layout.right.groups.length).toBe(2);
    layout = done(hideView(layout, "chat"));
    expect([layout.last.chat?.group, layout.right.groups.length]).toEqual([1, 1]);
    layout = done(showView(layout, "chat"));
    expect(locate(layout, "view:chat")).toMatchObject({ place: "right", group: 0 });
  });

  test("hiding an area keeps its views, showing one shows its area", () => {
    let layout = setAreaShown(done(showView(base(), "terminal")), "right", false);
    expect(isVisible(layout, "terminal")).toBe(false);
    expect(locate(layout, "view:terminal")).not.toBeNull();
    layout = done(showView(layout, "chat"));
    expect([isVisible(layout, "chat"), isVisible(layout, "terminal")]).toEqual([true, false]);
  });

  test("inbox and knowledge are pages until they are moved", () => {
    let layout = base();
    expect(showView(layout, "inbox")).toBeNull();
    expect(moveTab(layout, "view:inbox", at("page", 0))).toBeNull();
    layout = done(pageToView(layout, P(2), "inbox", at("left", 0)));
    expect(locate(layout, "view:inbox")).toMatchObject({ place: "left", index: 1 });
    expect(pageTabs(layout)).toEqual([P(1), P(3)]);
    layout = done(showView(done(hideView(layout, "inbox")), "inbox"));
    expect(locate(layout, "view:inbox")?.place).toBe("left");
    layout = done(viewToPage(layout, "inbox", P(4), at("page", 0, 1)));
    expect(pageTabs(layout)).toEqual([P(1), P(4), P(3)]);
    expect(locate(layout, "view:inbox") ?? layout.last.inbox).toBeUndefined();
  });

  test("whatever is hidden and shown, no view is lost", () => {
    const orders = [VIEWS, [...VIEWS].reverse(), [...VIEWS.slice(5), ...VIEWS.slice(0, 5)]];
    for (const order of orders) {
      let layout = done(pageToView(base(), P(2), "inbox", { area: "bottom" }));
      layout = done(moveTab(layout, "view:terminal", at("page", 0)));
      for (const view of order) layout = hideView(layout, view) ?? layout;
      whole(layout);
      for (const view of order) layout = showView(layout, view) ?? layout;
      whole(layout);
      for (const view of ["projects", "terminal", "chat", "inbox", "files", "commits"] as const) {
        expect(locate(layout, `view:${view}`)).not.toBeNull();
      }
      expect(locate(layout, "view:terminal")?.place).toBe("page");
      expect(locate(layout, "view:inbox")?.place).toBe("bottom");
    }
  });
});

describe("moves", () => {
  test("a tab lands where asked, and its own place changes nothing", () => {
    let layout = base();
    expect(moveTab(layout, "view:terminal", at("right", 0, 0))).toBeNull();
    expect(moveTab(layout, "view:terminal", at("right", 0, 1))).toBeNull();
    expect(moveTab(layout, "view:projects", { area: "left" })).toBeNull();
    layout = done(moveTab(layout, "view:chat", at("right", 0, 0)));
    expect(layout.right.groups[0]?.tabs).toEqual(["view:chat", "view:terminal", "view:agent_browser"]);
    layout = done(moveTab(layout, "view:terminal", { area: "bottom" }));
    expect(layout.bottom.shown && isVisible(layout, "terminal")).toBe(true);
    layout = done(moveTab(layout, "view:projects", at("page", 0)));
    expect(layout.left.shown).toBe(false);
    expect([focusedTab(layout), focusedPage(layout)]).toEqual(["view:projects", P(1)]);
  });

  test("a tab moved along its own group is counted out first", () => {
    let layout = done(moveTab(base(), P(1), at("page", 0, 3)));
    expect(pageTabs(layout)).toEqual([P(2), P(3), P(1)]);
    layout = done(moveTab(layout, P(1), at("page", 0, 1)));
    expect(pageTabs(layout)).toEqual([P(2), P(1), P(3)]);
    expect(focusedTab(layout)).toBe(P(1));
  });

  test("page groups split, move and join", () => {
    let layout = activate(base(), { place: "page", group: 0, index: 2 });
    layout = done(splitActive(layout, "row"));
    expect([layout.focused, layout.page.groups[1]?.tabs, layout.page.shares]).toEqual([1, [P(3)], [0.5, 0.5]]);
    expect(canSplitActive(layout, "row")).toBe(false);
    layout = { ...layout, focused: 0 };
    expect([canSplitActive(layout, "column"), canSplitActive(layout, "row")]).toEqual([false, true]);
    layout = addPage(layout, P(4));
    layout = done(splitActive(layout, "row"));
    expect([layout.page.groups.length, layout.focused]).toEqual([3, 1]);
    layout = { ...layout, focused: 0 };
    expect(canSplitActive(layout, "row")).toBe(false);
    layout = done(moveActiveToGroup({ ...layout, focused: 1 }, 1));
    expect([layout.page.groups.length, layout.focused]).toEqual([2, 1]);
    expect(moveActiveToGroup(layout, 1)).toBeNull();
    layout = done(joinGroups(layout));
    expect([layout.page.shares, focusedTab(layout)]).toEqual([[1], P(4)]);
    expect(joinGroups(layout)).toBeNull();
  });

  test("a sidebar splits along its height, once", () => {
    let layout = base();
    const terminal = locate(layout, "view:terminal");
    expect(maySplit(layout, "right", 0, "bottom", null)).toBe(true);
    expect(maySplit(layout, "right", 0, "right", null)).toBe(false);
    expect(maySplit(layout, "right", 0, "top", terminal)).toBe(true);
    expect(maySplit(layout, "left", 0, "bottom", locate(layout, "view:projects"))).toBe(false);
    layout = done(splitOff(layout, "chat"));
    expect(layout.right.groups.length).toBe(2);
    expect([canSplitOff(layout, "terminal"), canSplitOff(layout, "projects")]).toEqual([false, false]);
    layout = done(moveTab(layout, "view:terminal", { area: "bottom" }));
    expect([maySplit(layout, "bottom", 0, "right", null), maySplit(layout, "bottom", 0, "bottom", null)]).toEqual([
      true,
      false,
    ]);
  });

  test("the last page never leaves nor closes", () => {
    const one = defaults([P(1)], all);
    const layout = done(pageToView(one, P(1), "inbox", { area: "bottom" }));
    expect([pageTabs(layout), isVisible(layout, "inbox")]).toEqual([[P(1)], true]);
    expect(closePage(layout, P(1))).toBeNull();
    expect(moveTab(layout, P(1), { area: "left" })).toBeNull();
  });

  test("closing the last tab of a group closes the group", () => {
    const layout = done(closePage(done(splitActive(base(), "row")), P(1)));
    expect([layout.page.groups.length, layout.focused]).toEqual([1, 0]);
  });

  test("a reset keeps the open pages and nothing else", () => {
    let layout = done(moveTab(base(), "view:terminal", { area: "bottom" }));
    layout = done(splitActive(activate(layout, { place: "page", group: 0, index: 1 }), "row"));
    layout = done(hideView(layout, "projects"));
    // In the order of their groups.
    const fresh = activate(defaults([P(1), P(3), P(2)], all), { place: "page", group: 0, index: 2 });
    expect(reset(layout, all)).toEqual(fresh);
  });
});

describe("the stored form", () => {
  test("comes back as it was, without the pages that are not kept", () => {
    let layout = done(moveTab(base(), "view:chat", { area: "bottom" }));
    layout = done(splitActive(activate(layout, { place: "page", group: 0, index: 1 }), "row"));
    layout = done(hideView(done(moveTab(layout, "view:terminal", at("page", 1))), "projects"));
    layout.page.shares = [0.25, 0.75];
    const keys = new Map([
      [P(1), "topic:42"],
      [P(2), "questions:epic:3"],
    ]);
    const stored = toStored(layout, (tab) => keys.get(tab) ?? null);
    const back = fromStored(JSON.parse(JSON.stringify(stored)), all);
    whole(back.layout);
    expect(pageTabs(back.layout).map((tab) => back.pages.get(tab))).toEqual(["topic:42", "questions:epic:3"]);
    expect(back.layout.page.groups[1]?.tabs[1]).toBe("view:terminal");
    expect(back.layout.page.shares).toEqual([0.25, 0.75]);
    expect([back.layout.left, back.layout.bottom, back.layout.last]).toEqual([layout.left, layout.bottom, layout.last]);
  });

  test("whatever a file holds, the layout is whole", () => {
    const { layout, pages } = fromStored(
      {
        v: 1,
        areas: {
          left: {
            shown: true,
            size: 12,
            groups: [{ tabs: ["view:projects", "view:maps", "view:projects"], active: 9 }],
          },
          right: { shown: "yes", size: 648, groups: [{ tabs: ["view:terminal", "view:chat"], active: 1 }] },
          bottom: { shown: true, size: 320, groups: [{ tabs: ["nonsense"] }] },
        },
        page: {
          direction: "diagonal",
          shares: [2],
          focused: 4,
          groups: [
            { tabs: ["topic:1", "My secret title", "view:inbox", "view:projects", "topic:1"], active: 3 },
            { tabs: [] },
          ],
        },
        last: { chat: { place: "right", group: 0, index: 1 }, browser: { place: "left" } },
      },
      all,
    );
    whole(layout);
    expect([...pages.values()]).toEqual(["topic:1"]);
    expect(layout.left).toMatchObject({ size: 120, groups: [{ tabs: ["view:projects"], active: 0 }] });
    expect([layout.right.shown, layout.right.groups[0]?.active]).toEqual([false, 1]);
    expect([layout.bottom.groups, layout.bottom.shown]).toEqual([[], false]);
    expect([layout.page.groups.length, layout.page.direction, layout.last.chat]).toEqual([1, "row", undefined]);
    for (const nonsense of [3, null, { v: 2 }, []]) {
      const { layout: fresh } = fromStored(nonsense, all);
      expect(fresh.left.groups[0]?.tabs).toEqual(["view:projects"]);
    }
  });

  test("a view this computer does not have keeps its place", () => {
    const layout = repair(base(), [P(1), P(2), P(3)], (view) => view !== "chat");
    whole(layout);
    expect(locate(layout, "view:chat")).toBeNull();
    expect(layout.last.chat).toEqual({ place: "right", group: 0, index: 1 });
  });

  test("a tab dropped before the active one leaves that one active", () => {
    const layout = base();
    const [group] = layout.page.groups;
    if (group) group.active = 1;
    expect(focusedPage(repair(layout, [P(2), P(3)], all))).toBe(P(2));
    if (group) group.active = 2;
    // Dropped itself, the one before it is.
    expect(focusedPage(repair(layout, [P(1), P(2)], all))).toBe(P(2));

    const stored = toStored(base(), (tab) => `t:${tab.slice(4)}`);
    const [kept] = stored.page.groups;
    if (kept) Object.assign(kept, { tabs: ["t:1", "gone", "t:2", "t:3"], active: 2 });
    const { layout: read, pages } = fromStored(stored, all, (key) => key.startsWith("t:"));
    expect(pages.get(focusedPage(read) as PageTab)).toBe("t:2");
  });

  test("a group dropped before the focused one leaves that one focused", () => {
    const layout = base();
    layout.page.groups = [[], [P(1)], [P(2)], [P(3)]].map((tabs) => ({ tabs, active: 0 }));
    layout.page.shares = [1, 1, 1, 1];
    layout.focused = 2;
    const repaired = repair(layout, [P(1), P(2), P(3)], all);
    whole(repaired);
    expect(focusedPage(repaired)).toBe(P(2));
    // Dropped itself, the next one is.
    layout.focused = 0;
    expect(focusedPage(repair(layout, [P(1), P(2), P(3)], all))).toBe(P(1));
  });

  test("every open page is somewhere", () => {
    const layout = repair(base(), [P(2), P(4)], all);
    expect(pageTabs(layout)).toEqual([P(2), P(4)]);
    expect(pageTabs(layout).every(isPageTab)).toBe(true);
  });
});

test("a sidebar left at the width of 0.8.0 takes today's, one resized keeps its own", () => {
  const read = (width: number, version: number) => {
    const layout = base();
    layout.left.size = width;
    const stored = { ...toStored(layout, (tab) => tab), v: version };
    return fromStored(JSON.parse(JSON.stringify(stored)), all).layout.left.size;
  };
  expect(read(220, 1)).toBe(264);
  expect(read(240, 1)).toBe(240);
  expect(read(220, 2)).toBe(220);
});

describe("what fits", () => {
  const body = { width: 1440, height: 834 };
  const shown = (...views: ViewId[]) => views.reduce((layout, view) => done(showView(layout, view)), base());

  test("each area has the size chosen while there is room", () => {
    expect(fitLayout(shown("terminal", "sessions"), body)).toEqual({
      left: { width: 264, over: false },
      right: { width: 592, over: false },
      bottom: 320,
      folded: false,
    });
    expect(fitLayout(base(), body)).toMatchObject({ right: null, bottom: null });
  });

  test("the right sidebar narrows, then the left one leaves the page its place", () => {
    const layout = shown("terminal");
    layout.right.size = 640;
    expect(fitLayout(layout, { ...body, width: 1200 }).right).toEqual({ width: 1200 - 24 - 264 - 428, over: false });
    const narrow = fitLayout(layout, { ...body, width: 880 });
    expect(narrow.left).toEqual({ width: 264, over: true });
    expect(narrow.right).toEqual({ width: 428, over: false });
    expect(fitLayout(layout, { ...body, width: 760 }).right).toEqual({ width: 640, over: true });
  });

  test("page groups fold when they cannot have 400 each", () => {
    const layout = done(splitActive(base(), "row"));
    expect(fitLayout(layout, body).folded).toBe(false);
    expect(fitLayout(layout, { ...body, width: 1000 }).folded).toBe(true);
  });

  test("the bottom panel leaves the page 200", () => {
    const layout = shown("sessions");
    layout.bottom.size = 900;
    expect(fitLayout(layout, { ...body, height: 500 }).bottom).toBe(292);
  });
});

test("a reset keeps the panes and none of the pages", () => {
  const page = { direction: "row", shares: [1], focused: 0, groups: [{ tabs: ["T-4", "settings", "N-2"], active: 2 }] };
  const stored = {
    ...toStored(
      defaults([], () => true),
      () => null,
    ),
    page,
  } as Parameters<typeof withoutPages>[0];
  stored.areas.left.size = 333;
  const kept = withoutPages(stored);
  expect(kept.page.groups).toEqual([{ tabs: [], active: 0 }]);
  expect(kept.areas.left.size).toBe(333);
  const forgotten = forgetRecords({
    ...DEFAULTS,
    ...{ folded: ["P-1"], places: { "T-4": 3 } as never, resuming: true, layout: stored },
  });
  expect(forgotten).toMatchObject({ folded: [], unfolded: [], places: {}, sessions: [], resuming: false });
  expect(JSON.stringify(forgotten)).not.toMatch(/T-4|N-2|P-1/);
});
