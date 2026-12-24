//! The fitted page (docs/design/layout.md 4.2.2): a fixed head, then
//! regions in columns and rows, edge to edge, separated by 1px
//! `border.subtle`, each with a fixed header row over a scroll area of its
//! own.
//!
//! Region heights are explicit and set by **acts** only: the page opens,
//! its group is resized, the zoom or the Text size changes, a region is
//! folded, the page becomes its group's active tab, or the person's own
//! controls add or remove rows of a region ([`FitState::rows_changed`]).
//! At an act the area measures every region's content in the frame it is
//! drawn in, before laying it out, and [`page_grid::split_column`] splits
//! each column; the heights and the set of regions (a snapshot of the
//! plan) are kept in [`FitState`] until the next act. Between acts
//! nothing a write does moves a region: content scrolls inside its
//! region, a region that appears is not drawn yet, a region that goes
//! gives its height to its column's flexible region, and a notice bar
//! takes its height from the regions crossing its band at the bottom.
//!
//! API, for a page that fits itself:
//! - keep one `Rc<RefCell<FitState>>` with the page, in memory;
//! - read the page group's size with [`super::page_group`] and decide the
//!   grid with [`page_grid::decide`];
//! - build each region's header and body at its column's width (the
//!   page's `ColumnScope`, revealing into [`FitState::scroll`] of its key),
//!   as [`Region`]s in [`Column`]s and [`Item::Row`]s; a body that is a
//!   lazy list (`uniform_list`, `list`) takes [`Shape::lazy`], so it gets
//!   its region's height instead of being measured, and draws only the
//!   rows in view;
//! - call [`page`] with the head, the columns, the page's own act input
//!   (`extra`, e.g. the record shown) and a notice bar; `None` means the
//!   regions cannot keep their floors at this act: draw the page stacked;
//! - call [`FitState::rows_changed`] once a write the person made with a
//!   region's own controls (or its undo) is loaded, then redraw.

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, App, AvailableSpace, Bounds, Div, ElementId, GlobalElementId, Hsla,
    InspectorElementId, InteractiveElement as _, IntoElement, LayoutId, ParentElement as _, Pixels,
    StatefulInteractiveElement as _, Style, Styled as _, Window, div, point, size,
};

use super::page_grid::{self, Need};
use crate::theme::Tokens;
use crate::type_scale;
use crate::zoom::{self, eff, px};

/// A region's fixed key, as layout.md 4.7 lists them (`project.topics`,
/// `vault.list`, `vault.reader`, `vault_entry.properties`,
/// `vault_entry.secrets`, `vault_entry.access`, `vault_entry.activity`):
/// where its height and scroll are kept, and the id of its scroll area.
/// Never a record id. Each page names its own when it builds its
/// [`Column`]s; nothing validates them here yet (the per-region `pages`
/// state of 4.7 will).
pub type RegionKey = &'static str;

/// Padding of a region: 16 at the top, 24 at the sides, 24 at the
/// bottom, after the last content (inside the scroll, so the content
/// still scrolls to the edge and its end keeps the 24); 8 between header
/// and content.
pub const REGION_TOP: f32 = 16.;
pub const REGION_SIDE: f32 = 24.;
pub const REGION_BOTTOM: f32 = 24.;
pub const HEADER_GAP: f32 = 8.;
/// The head of a fitted page: 20 above the title, 16 under it, 24 a side.
pub const HEAD_TOP: f32 = 20.;
pub const HEAD_BOTTOM: f32 = 16.;
pub const HEAD_SIDE: f32 = 24.;
/// A row of a list, for the 3 rows a capped region keeps at least.
const LIST_ROW: f32 = 32.;
/// The line between regions, in the split (drawn at whole device px).
const LINE: f32 = 1.;

/// One region: a section's header row and its content.
pub struct Region {
    pub key: RegionKey,
    /// The header row (28), fixed at the region's top. `None` for a
    /// region without one (the properties).
    pub header: Option<AnyElement>,
    /// The content, scrolling under the header; `None` while folded.
    pub body: Option<AnyElement>,
    pub shape: Shape,
}

/// How a region takes its column's height.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Shape {
    /// `≤ n%` of the column, as a fraction; `None` never capped.
    pub cap: Option<f32>,
    /// The column's flexible region.
    pub flex: bool,
    /// Running prose: wraps at the measure, keeps 3 lines.
    pub prose: bool,
    /// A body that draws only what is in view (a `uniform_list` or a
    /// `list`, which scroll themselves): it is never measured, since at
    /// its content height a lazy list would draw every row. It fills its
    /// place, given a definite height (the region's less its header), so
    /// it should be its column's flexible region or capped. The list
    /// carries the region's bottom padding itself, inside its scroll:
    /// build the body with [`lazy_list`].
    pub lazy: bool,
    /// The height of its rows, three of which it keeps at least (of a
    /// list's 32 when its column cannot hold that many of its own).
    pub row: f32,
}

impl Shape {
    /// Fitted to its content, never capped (the properties).
    pub const CONTENT: Shape = Shape {
        cap: None,
        flex: false,
        prose: false,
        lazy: false,
        row: LIST_ROW,
    };
    pub const FLEX: Shape = Shape {
        flex: true,
        ..Shape::CONTENT
    };

    pub fn capped(share: f32) -> Shape {
        Shape {
            cap: Some(share),
            ..Shape::CONTENT
        }
    }

    pub fn prose(self) -> Shape {
        Shape {
            prose: true,
            ..self
        }
    }

    /// See [`Shape::lazy`].
    pub fn lazy(self) -> Shape {
        Shape { lazy: true, ..self }
    }

    /// Rows of `row` instead of a list's 32.
    pub fn rows(self, row: f32) -> Shape {
        Shape { row, ..self }
    }
}

/// What a column holds, top to bottom.
pub enum Item {
    Region(Region),
    /// Regions side by side, each cell its width and its regions; the row
    /// is as tall as its tallest cell, at most `cap` of the group's height
    /// (the epic's and the project's row above their topics). A cell is a
    /// small column: its flexible region, else its last, takes its height.
    Row {
        key: RegionKey,
        cap: f32,
        flex: bool,
        cells: Vec<(f32, Vec<Region>)>,
    },
}

pub struct Column {
    pub width: f32,
    pub items: Vec<Item>,
}

/// The shape of the page without its elements: what an act splits, and
/// the snapshot of the regions drawn until the next act.
#[derive(Clone, Debug, PartialEq)]
struct Plan {
    columns: Vec<Vec<PlanItem>>,
}

#[derive(Clone, Debug, PartialEq)]
enum PlanItem {
    Region(PlanRegion),
    Row {
        key: RegionKey,
        cap: f32,
        flex: bool,
        cells: Vec<Vec<PlanRegion>>,
    },
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct PlanRegion {
    key: RegionKey,
    shape: Shape,
    folded: bool,
    header: bool,
}

impl PlanRegion {
    fn of(region: &Region) -> Self {
        Self {
            key: region.key,
            shape: region.shape,
            folded: region.body.is_none(),
            header: region.header.is_some(),
        }
    }
}

impl Plan {
    fn holds(&self, key: RegionKey) -> bool {
        self.columns.iter().any(|c| column_holds(c, key))
    }

    /// The folded regions, in reading order (an act input).
    fn folds(&self) -> Vec<RegionKey> {
        let mut out = Vec::new();
        for item in self.columns.iter().flatten() {
            match item {
                PlanItem::Region(r) if r.folded => out.push(r.key),
                PlanItem::Region(_) => {}
                PlanItem::Row { cells, .. } => {
                    out.extend(cells.iter().flatten().filter(|r| r.folded).map(|r| r.key))
                }
            }
        }
        out
    }
}

/// A fitted page's layout state, kept with the page (in memory only).
#[derive(Default)]
pub struct FitState {
    /// The act the heights were computed at (see [`act_key`]).
    act: Option<String>,
    /// The regions could not keep their floors at this act: stacked
    /// until the next one.
    stacked: bool,
    /// What the last act chose from the page's content, and that act (see
    /// [`keep_choice`]).
    choice: Option<(String, bool)>,
    /// The regions as they were at the last act: only these are drawn.
    plan: Option<Plan>,
    /// Regions whose own rows the person changed: their columns are split
    /// again in the next frame, the others keep their heights.
    resplit: Vec<RegionKey>,
    heights: HashMap<RegionKey, f32>,
    /// Content heights, measured in the frame being drawn: the header
    /// part (top padding and header row) and the body part (gap and
    /// content).
    header_h: HashMap<RegionKey, f32>,
    body_h: HashMap<RegionKey, f32>,
    scrolls: HashMap<RegionKey, gpui::ScrollHandle>,
}

/// What a frame does with the plan: split it (an act, or the columns of
/// regions whose rows changed), or draw it at the kept heights.
#[derive(Debug, PartialEq)]
enum Frame {
    Act,
    Resplit(Vec<RegionKey>),
    Keep,
}

impl FitState {
    /// Whether the page falls back to stacked at the act `act` (its
    /// regions could not keep their floors).
    fn stacked_at(&self, act: &str) -> bool {
        self.stacked && self.act.as_deref() == Some(act)
    }

    /// The person added or removed rows of the region `key` with its own
    /// controls, or undid that in the page's group (4.2.2, Changes to a
    /// region's own rows): a layout act of its column only. Call it once
    /// the write is loaded and redraw: the region takes its new height in
    /// that frame and its column's flexible region gives or takes the
    /// difference; the other columns keep theirs. The same change from
    /// elsewhere (a remote write, another group) must not call this: it
    /// only updates content.
    pub fn rows_changed(&mut self, key: RegionKey) {
        if !self.resplit.contains(&key) {
            self.resplit.push(key);
        }
    }

    /// The page is drawn stacked: the next fitted frame chooses again (see
    /// [`keep_choice`]).
    pub fn forget_choice(&mut self) {
        self.choice = None;
    }

    /// The scroll handle of a region, the same across frames.
    pub fn scroll(&mut self, key: RegionKey) -> gpui::ScrollHandle {
        self.scrolls.entry(key).or_default().clone()
    }

    /// Let the region `key` scroll with `handle`, which the page also
    /// tracks (its stacked scroll, an editor's caret).
    pub fn share_scroll(&mut self, key: RegionKey, handle: &gpui::ScrollHandle) {
        self.scrolls.insert(key, handle.clone());
    }

    /// Back to the top of a region: a reader showing another item.
    pub fn scroll_to_top(&mut self, key: RegionKey) {
        self.scroll(key).set_offset(point(px(0.), px(0.)));
    }

    /// Start a frame at the act `act` with the regions `now`: a new act
    /// takes `now` as its snapshot; rows changed take the columns that
    /// hold them as they are now; otherwise the snapshot stays.
    fn begin(&mut self, act: &str, now: &Plan) -> Frame {
        let same_shape = self
            .plan
            .as_ref()
            .is_some_and(|p| p.columns.len() == now.columns.len());
        if self.act.as_deref() != Some(act) || !same_shape {
            self.act = Some(act.to_owned());
            self.stacked = false;
            self.resplit.clear();
            self.plan = Some(now.clone());
            return Frame::Act;
        }
        if self.resplit.is_empty() {
            return Frame::Keep;
        }
        let only = std::mem::take(&mut self.resplit);
        if let Some(plan) = &mut self.plan {
            for (kept, column) in plan.columns.iter_mut().zip(&now.columns) {
                if only.iter().any(|key| column_holds(column, key)) {
                    *kept = column.clone();
                }
            }
        }
        Frame::Resplit(only)
    }

    /// Whether the region `key` is drawn: it was there at the last act.
    fn drawn(&self, key: RegionKey) -> bool {
        self.plan.as_ref().is_some_and(|p| p.holds(key))
    }

    /// Split the columns of the snapshot `r` high (`group_h`: the page
    /// group's height, for a row's cap), from the measured content
    /// heights; with `only`, just the columns holding those regions.
    /// `false` when a column cannot keep its regions' floors: the page is
    /// stacked until the next act.
    fn decide(&mut self, r: f32, group_h: f32, only: &[RegionKey]) -> bool {
        let Some(plan) = self.plan.clone() else {
            return false;
        };
        let mut heights = if only.is_empty() {
            HashMap::new()
        } else {
            self.heights.clone()
        };
        for column in &plan.columns {
            if !only.is_empty() && !only.iter().any(|key| column_holds(column, key)) {
                continue;
            }
            let mut needs: Vec<Need> = column
                .iter()
                .map(|item| self.need(item, r, group_h))
                .collect();
            let room = r - lines(column.len());
            let split = page_grid::split_column(room, &needs).or_else(|| {
                // Three of its own taller rows are too much for every region:
                // three of a list's.
                for (item, need) in column.iter().zip(&mut needs) {
                    if let PlanItem::Region(region) = item
                        && !region.folded
                    {
                        need.floor -= 3. * (region.shape.row - LIST_ROW).max(0.);
                    }
                }
                page_grid::split_column(room, &needs)
            });
            let Some(split) = split else {
                self.stacked = true;
                return false;
            };
            for (item, h) in column.iter().zip(split) {
                match item {
                    PlanItem::Region(region) => {
                        heights.insert(region.key, h);
                    }
                    PlanItem::Row { key, cells, .. } => {
                        heights.insert(*key, h);
                        for cell in cells {
                            for (region, h) in cell.iter().zip(self.split_cell(cell, h)) {
                                heights.insert(region.key, h);
                            }
                        }
                    }
                }
            }
        }
        self.heights = heights;
        true
    }

    /// A row's cell `h` high, split as a column. When its regions cannot
    /// keep their floors there, each keeps its floor and the flexible one
    /// (else the last) takes what is left, so every region still has its
    /// header and a scroll area.
    fn split_cell(&self, cell: &[PlanRegion], h: f32) -> Vec<f32> {
        let needs: Vec<Need> = cell.iter().map(|reg| self.region_need(reg, h)).collect();
        let room = h - lines(cell.len());
        page_grid::split_column(room, &needs).unwrap_or_else(|| {
            let floors: Vec<f32> = needs.iter().map(|n| n.floor).collect();
            let at = needs.iter().position(|n| n.flex);
            fill(room, 0., &floors, at)
        })
    }

    fn need(&self, item: &PlanItem, r: f32, group_h: f32) -> Need {
        match item {
            PlanItem::Region(region) => self.region_need(region, r),
            PlanItem::Row {
                cap, flex, cells, ..
            } => {
                let mut content: f32 = 0.;
                let mut floor: f32 = 0.;
                for cell in cells {
                    let needs: Vec<Need> =
                        cell.iter().map(|reg| self.region_need(reg, r)).collect();
                    let between = lines(cell.len());
                    content = content.max(needs.iter().map(|n| n.content).sum::<f32>() + between);
                    floor = floor.max(needs.iter().map(|n| n.floor).sum::<f32>() + between);
                }
                Need {
                    content,
                    cap: Some(cap * group_h),
                    floor,
                    flex: *flex,
                    prose: false,
                }
            }
        }
    }

    fn region_need(&self, region: &PlanRegion, r: f32) -> Need {
        let header = self.header_h.get(region.key).copied().unwrap_or(REGION_TOP);
        let body = if region.folded {
            0.
        } else {
            self.body_h.get(region.key).copied().unwrap_or(0.)
        };
        let line = if region.shape.prose {
            type_scale::READING.line()
        } else {
            region.shape.row
        };
        let floor = if region.folded {
            header
        } else {
            header + if region.header { HEADER_GAP } else { 0. } + 3. * line
        };
        // A lazy body fills whatever place its column gives it.
        let body = if region.shape.lazy && !region.folded {
            r
        } else {
            body
        };
        Need {
            content: header + body,
            cap: region.shape.cap.map(|share| share * r),
            floor,
            flex: region.shape.flex && !region.folded,
            prose: region.shape.prose,
        }
    }
}

/// The lines between `n` items.
fn lines(n: usize) -> f32 {
    n.saturating_sub(1) as f32 * LINE
}

fn column_holds(column: &[PlanItem], key: RegionKey) -> bool {
    column.iter().any(|item| match item {
        PlanItem::Region(r) => r.key == key,
        PlanItem::Row {
            key: row, cells, ..
        } => *row == key || cells.iter().flatten().any(|r| r.key == key),
    })
}

/// The act key of a page: the human's layout inputs only (the group's
/// size, the zoom, the Text size, the folds, the group's tab changes, and
/// the page's own `extra`). What a write does to content, including a
/// region appearing or going, is not in it.
fn act_key(group: (f32, f32), tab_act: u64, plan: &Plan, extra: &str) -> String {
    format!("{}|{:?}", layout_key(group, tab_act, extra), plan.folds())
}

fn layout_key(group: (f32, f32), tab_act: u64, extra: &str) -> String {
    format!(
        "{:?}|{}|{:?}|{tab_act}|{extra}",
        (group.0.round(), group.1.round()),
        zoom::factor(),
        type_scale::text_size(),
    )
}

/// A choice of arrangement that depends on the page's content (three
/// columns or two): `now` at an act of the layout, what that act chose
/// until the next one, so content that comes or goes re-arranges nothing.
/// Ask only once the content is loaded, at every fitted frame, whatever its
/// width: an act not asked about would leave the choice of the one before.
/// [`FitState::forget_choice`] when the page is stacked. `extra` as for
/// [`page`].
pub fn keep_choice(state: &Rc<RefCell<FitState>>, extra: &str, now: bool) -> bool {
    let group = super::page_group();
    let act = layout_key(
        group.map_or((0., 0.), |g| (g.width, g.height)),
        group.map_or(0, |g| g.tab_act),
        extra,
    );
    let choice = &mut state.borrow_mut().choice;
    match choice {
        Some((at, kept)) if *at == act => *kept,
        _ => {
            *choice = Some((act, now));
            now
        }
    }
}

fn plan_of(columns: &[Column]) -> Plan {
    Plan {
        columns: columns
            .iter()
            .map(|c| {
                c.items
                    .iter()
                    .map(|item| match item {
                        Item::Region(r) => PlanItem::Region(PlanRegion::of(r)),
                        Item::Row {
                            key,
                            cap,
                            flex,
                            cells,
                        } => PlanItem::Row {
                            key,
                            cap: *cap,
                            flex: *flex,
                            cells: cells
                                .iter()
                                .map(|(_, rs)| rs.iter().map(PlanRegion::of).collect())
                                .collect(),
                        },
                    })
                    .collect()
            })
            .collect(),
    }
}

/// The columns `page` takes in the page group being drawn, at the Text size
/// in force; `None` when it is stacked there (or drawn in a side area).
pub fn columns(page: page_grid::GridPage) -> Option<Vec<f32>> {
    let group = super::page_group()?;
    let grid = page_grid::decide(page, group.width, group.height, type_scale::text_size());
    match grid.layout {
        page_grid::Layout::Fitted { columns } => Some(columns),
        page_grid::Layout::Stacked { .. } => None,
    }
}

/// The body of a lazy region ([`Shape::lazy`]): the rows `row` draws from
/// `state`, only those in view, with their scrollbar. The list hangs to the
/// region's edges, so a row's own hang is not cut and the bar sits where
/// every region's does, and the region's bottom padding is part of the last
/// row, inside the scroll (GPUI's scrollbar does not count a list's own
/// padding).
pub fn lazy_list(
    state: &gpui::ListState,
    mut row: impl FnMut(usize, &mut Window, &mut App) -> AnyElement + 'static,
) -> AnyElement {
    let count = state.item_count();
    // GPUI forgets the height of the rows out of view when the list's
    // width changes (its first frame included), and the scrollbar would
    // read their total as what is in view: they count as list rows until
    // they are drawn.
    let forgot = Rc::new(std::cell::Cell::new(false));
    let before = {
        let (state, forgot) = (state.clone(), Rc::clone(&forgot));
        move |bounds: Bounds<Pixels>, _: &mut Window, _: &mut App| {
            forgot.set(state.viewport_bounds().size.width != bounds.size.width)
        }
    };
    let after = {
        let state = state.clone();
        move |_: Bounds<Pixels>, _: &mut Window, _: &mut App| {
            if forgot.get() {
                let _ = state.with_uniform_item_height(px(LIST_ROW));
            }
        }
    };
    div()
        .relative()
        .flex_1()
        .min_h_0()
        .mx(px(-REGION_SIDE))
        .child(gpui::canvas(before, |_, (), _, _| ()).absolute().inset_0())
        .child(
            gpui::list(state.clone(), move |at, window, cx| {
                div()
                    .w_full()
                    .flex()
                    .flex_col()
                    .when(at + 1 == count, |last| last.pb(px(REGION_BOTTOM)))
                    .child(row(at, window, cx))
                    .into_any_element()
            })
            .size_full()
            .px(px(REGION_SIDE)),
        )
        .child(gpui::canvas(after, |_, (), _, _| ()).absolute().inset_0())
        .child(
            div()
                .absolute()
                .inset_0()
                .child(acta_ui::base::Scrollbar::vertical(state)),
        )
        .into_any_element()
}

/// Scroll a lazy list so that its row `at` shows: the first entry with the
/// headers above it (`first`), and before the list was ever drawn, which
/// leaves nothing to measure against, the row at its top.
pub fn reveal_row(state: &gpui::ListState, at: usize, first: bool) {
    let top = |item_ix| gpui::ListOffset {
        item_ix,
        offset_in_item: px(0.),
    };
    if first {
        state.scroll_to(top(0));
    } else if state.viewport_bounds().size.height == px(0.) {
        state.scroll_to(top(at));
    } else {
        state.scroll_to_reveal_item(at);
    }
}

/// The head of a fitted page: `title` on one line of `type.title`, `line`
/// under it (a list page's scope line), and the line across the group.
pub fn head(title: AnyElement, line: Option<AnyElement>, t: &Tokens) -> AnyElement {
    div()
        .flex_none()
        .pt(px(HEAD_TOP))
        .pb(px(HEAD_BOTTOM))
        .px(px(HEAD_SIDE))
        .border_b(px(1.))
        .border_color(t.border_subtle)
        .child(div().h(px(type_scale::TITLE.line)).child(title))
        .children(line.map(|line| div().pt(px(4.)).child(line)))
        .into_any_element()
}

/// The head of a list page: its title and its scope line.
pub fn list_head(title: String, scope: Option<String>, t: &Tokens) -> AnyElement {
    head(
        type_scale::TITLE
            .el()
            .text_color(t.text_primary)
            .child(title)
            .into_any_element(),
        scope.map(|scope| {
            type_scale::SMALL
                .el()
                .text_color(t.text_tertiary)
                .truncate()
                .child(scope)
                .into_any_element()
        }),
        t,
    )
}

/// A page with no regions to show (its load's state, or an empty state
/// alone): `head`, then `body` at the top-left of the whole width.
pub fn whole(head: AnyElement, body: impl IntoElement) -> AnyElement {
    div()
        .size_full()
        .flex()
        .flex_col()
        .child(head)
        .child(
            div()
                .flex_1()
                .min_h_0()
                .pt(px(REGION_TOP))
                .pb(px(REGION_BOTTOM))
                .px(px(REGION_SIDE))
                .child(body),
        )
        .into_any_element()
}

/// The fitted page: `head` (built by the page, its line included), then
/// the columns, then `bar` docked at the bottom (a page notice). `page` is
/// the view that draws it, redrawn when an act falls back to stacked.
/// `extra` is the page's own act input (the record it shows). `None` when
/// the regions cannot keep their floors at this act: the page is stacked.
pub fn page(
    state: &Rc<RefCell<FitState>>,
    page: gpui::EntityId,
    extra: &str,
    head: AnyElement,
    mut columns: Vec<Column>,
    bar: Option<AnyElement>,
    t: &Tokens,
) -> Option<AnyElement> {
    for column in &mut columns {
        move_flex(&mut column.items);
        for item in &mut column.items {
            if let Item::Row { cells, .. } = item {
                for (_, regions) in cells {
                    move_flex(regions);
                }
            }
        }
    }
    let group = super::page_group();
    let size = group.map_or((0., 0.), |g| (g.width, g.height));
    let act = act_key(
        size,
        group.map_or(0, |g| g.tab_act),
        &plan_of(&columns),
        extra,
    );
    if state.borrow().stacked_at(&act) {
        return None;
    }
    let bar = bar.map(|bar| {
        div()
            .border_t(px(1.))
            .border_color(t.border_subtle)
            .child(bar)
            .into_any_element()
    });
    Some(
        div()
            .size_full()
            .flex()
            .flex_col()
            .child(head)
            .child(div().flex_1().min_h_0().relative().child(FitArea {
                state: Rc::clone(state),
                page,
                act,
                group_h: size.1,
                columns,
                bar,
                border: t.border_subtle,
            }))
            .into_any_element(),
    )
}

/// Whole device pixels, in effective px (4.9: lines snap to the device).
#[derive(Clone, Copy)]
struct Snap {
    /// Device px per effective px.
    dev: f32,
}

impl Snap {
    fn round(self, v: f32) -> f32 {
        (v * self.dev).round() / self.dev
    }

    fn ceil(self, v: f32) -> f32 {
        (v * self.dev).ceil() / self.dev
    }

    /// The 1px line: one device pixel or more, never less.
    fn line(self) -> f32 {
        self.dev.round().max(1.) / self.dev
    }
}

/// The regions of a fitted page, laid out in the frame they are drawn in.
struct FitArea {
    state: Rc<RefCell<FitState>>,
    page: gpui::EntityId,
    act: String,
    group_h: f32,
    columns: Vec<Column>,
    bar: Option<AnyElement>,
    border: Hsla,
}

/// A region measured in this frame: its header and body laid out at the
/// region's width, ready to be placed.
struct Measured {
    key: RegionKey,
    flex: bool,
    header: Prelaid,
    body: Option<Body>,
}

enum Body {
    /// Laid out at its content height, scrolled by its region.
    Measured(Prelaid),
    /// Laid out once its region's height is known (see [`Shape::lazy`]).
    Lazy {
        el: AnyElement,
        inner: f32,
        gap: f32,
    },
}

enum Placed {
    Region(Measured),
    Row {
        key: RegionKey,
        flex: bool,
        cells: Vec<(f32, Vec<Measured>)>,
    },
}

impl gpui::Element for FitArea {
    type RequestLayoutState = ();
    type PrepaintState = Option<(AnyElement, Option<AnyElement>)>;

    fn id(&self) -> Option<ElementId> {
        Some("fitted-regions".into())
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, ()) {
        let mut style = Style {
            position: gpui::Position::Absolute,
            ..Style::default()
        };
        style.inset.top = gpui::px(0.).into();
        style.inset.right = gpui::px(0.).into();
        style.inset.bottom = gpui::px(0.).into();
        style.inset.left = gpui::px(0.).into();
        (window.request_layout(style, [], cx), ())
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) -> Self::PrepaintState {
        let snap = Snap {
            dev: zoom::factor() * window.scale_factor(),
        };
        let line = snap.line();
        // The regions start on a whole device pixel, so every line under
        // them lands on one.
        let (ox, oy) = (eff(bounds.origin.x), eff(bounds.origin.y));
        let (x0, y0) = (snap.ceil(ox), snap.ceil(oy));
        let width = eff(bounds.size.width) - (x0 - ox);
        let total = eff(bounds.size.height) - (y0 - oy);

        let columns = std::mem::take(&mut self.columns);
        let frame = self.state.borrow_mut().begin(&self.act, &plan_of(&columns));

        // Widths: each column (and cell) at whole device px, the last one
        // taking what is left; a column's line is inside its width.
        let wanted: Vec<f32> = columns.iter().map(|c| c.width).collect();
        let widths = split_widths(&wanted, width, snap);
        let count = columns.len();
        let mut placed: Vec<(f32, Vec<Placed>)> = Vec::new();
        for (i, (column, w)) in columns.into_iter().zip(&widths).enumerate() {
            let inner = w - if i + 1 < count { line } else { 0. };
            let mut items = Vec::new();
            for item in column.items {
                match item {
                    Item::Region(region) => {
                        if let Some(m) = self.measure(region, inner, window, cx) {
                            items.push(Placed::Region(m));
                        }
                    }
                    Item::Row {
                        key, flex, cells, ..
                    } => {
                        let wanted: Vec<f32> = cells.iter().map(|(w, _)| *w).collect();
                        let cell_widths = split_widths(&wanted, inner, snap);
                        let n = cells.len();
                        let mut out = Vec::new();
                        for (j, ((_, regions), cw)) in
                            cells.into_iter().zip(cell_widths).enumerate()
                        {
                            let cell_inner = cw - if j + 1 < n { line } else { 0. };
                            let ms: Vec<Measured> = regions
                                .into_iter()
                                .filter_map(|r| self.measure(r, cell_inner, window, cx))
                                .collect();
                            out.push((cw, ms));
                        }
                        if self.state.borrow().drawn(key) {
                            items.push(Placed::Row {
                                key,
                                flex,
                                cells: out,
                            });
                        }
                    }
                }
            }
            placed.push((*w, items));
        }

        let split = match &frame {
            Frame::Act => self.state.borrow_mut().decide(total, self.group_h, &[]),
            Frame::Resplit(only) => self.state.borrow_mut().decide(total, self.group_h, only),
            Frame::Keep => true,
        };
        if !split {
            // Stacked from this act on: the page draws again without the
            // regions; this frame shows none of them.
            let page = self.page;
            window.on_next_frame(move |_, cx| cx.notify(page));
            return None;
        }

        // The bar takes its height from the bottom of the area.
        let mut bar = self.bar.take().map(|bar| {
            let mut bar = div().w(px(width)).child(bar).into_any_element();
            let h = bar.layout_as_root(
                size(
                    AvailableSpace::Definite(px(width)),
                    AvailableSpace::MaxContent,
                ),
                window,
                cx,
            );
            (bar, snap.round(eff(h.height)))
        });
        let band = bar.as_ref().map_or(0., |(_, h)| *h);

        let state = self.state.borrow();
        let mut area = div()
            .w(px(width))
            .h(px(total))
            .flex()
            .flex_row()
            .overflow_hidden();
        for (i, (w, items)) in placed.into_iter().enumerate() {
            let el = div()
                .w(px(w))
                .h_full()
                .flex_none()
                .when(i + 1 < count, |this| {
                    this.border_r(px(line)).border_color(self.border)
                })
                .child(self.stack(&state, items, total, band, line, snap, window, cx));
            area = area.child(el);
        }
        drop(state);

        let mut tree = area.into_any_element();
        tree.layout_as_root(
            size(
                AvailableSpace::Definite(px(width)),
                AvailableSpace::Definite(px(total)),
            ),
            window,
            cx,
        );
        tree.prepaint_at(point(px(x0), px(y0)), window, cx);
        let bar = bar.take().map(|(mut bar, h)| {
            bar.prepaint_at(point(px(x0), px(y0 + total - h)), window, cx);
            bar
        });
        Some((tree, bar))
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        _: &mut (),
        drawn: &mut Self::PrepaintState,
        window: &mut Window,
        cx: &mut App,
    ) {
        if let Some((tree, bar)) = drawn {
            tree.paint(window, cx);
            if let Some(bar) = bar {
                bar.paint(window, cx);
            }
        }
    }
}

impl FitArea {
    /// Lay out a region's header and body at `width` (its column's or
    /// cell's), recording their heights; `None` for a region that was not
    /// there at the last act (it waits for the next one).
    fn measure(
        &self,
        region: Region,
        width: f32,
        window: &mut Window,
        cx: &mut App,
    ) -> Option<Measured> {
        let key = region.key;
        if !self.state.borrow().drawn(key) {
            return None;
        }
        let inner = width - 2. * REGION_SIDE;
        let has_header = region.header.is_some();
        let header = Prelaid::lay_out(
            div()
                .w(px(inner))
                .children(region.header)
                .into_any_element(),
            inner,
            window,
            cx,
        );
        let prose = region.shape.prose;
        // The body is laid out under its scroll area's id, the one it is
        // drawn in, so its elements keep their ids and state.
        let lazy = region.shape.lazy;
        let body = region.body.map(|body| {
            if lazy {
                return Body::Lazy {
                    el: super::NarrowPage::new(body, false)
                        .column(inner)
                        .side(REGION_SIDE)
                        .into_any_element(),
                    inner,
                    gap: if has_header { HEADER_GAP } else { 0. },
                };
            }
            let el = div()
                .w(px(inner))
                .flex()
                .flex_col()
                .when(has_header, |this| this.pt(px(HEADER_GAP)))
                .pb(px(REGION_BOTTOM))
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .when(prose, |this| this.max_w(px(super::prose_measure())))
                        .child(
                            super::NarrowPage::new(body, false)
                                .column(inner)
                                .side(REGION_SIDE),
                        ),
                )
                .into_any_element();
            Body::Measured(
                window
                    .with_element_namespace(key, |window| Prelaid::lay_out(el, inner, window, cx)),
            )
        });
        let mut s = self.state.borrow_mut();
        s.scroll(key);
        // A folded region (no body) ends 24 under its header, as an open
        // one ends 24 under its content.
        let bottom = if body.is_none() { REGION_BOTTOM } else { 0. };
        s.header_h
            .insert(key, REGION_TOP + eff(header.size.height) + bottom);
        let body_h = match &body {
            Some(Body::Measured(b)) => eff(b.size.height),
            _ => 0.,
        };
        s.body_h.insert(key, body_h);
        Some(Measured {
            key,
            flex: region.shape.flex,
            header,
            body,
        })
    }

    /// The items of a column (or of a row's cell) `room` high, top to
    /// bottom with a line between them, at their kept heights; the bar's
    /// `band` at the bottom shrinks the items that cross it.
    #[allow(clippy::too_many_arguments)]
    fn stack(
        &self,
        state: &FitState,
        items: Vec<Placed>,
        room: f32,
        band: f32,
        line: f32,
        snap: Snap,
        window: &mut Window,
        cx: &mut App,
    ) -> Div {
        let stored: Vec<f32> = items
            .iter()
            .map(|item| match item {
                Placed::Region(m) => snap.round(state.kept(m.key)),
                Placed::Row { key, .. } => snap.round(state.kept(key)),
            })
            .collect();
        let mins: Vec<f32> = items
            .iter()
            .map(|item| match item {
                Placed::Region(m) => snap.round(state.header(m.key)),
                Placed::Row { cells, .. } => cells
                    .iter()
                    .map(|(_, ms)| {
                        ms.iter()
                            .map(|m| snap.round(state.header(m.key)))
                            .sum::<f32>()
                            + ms.len().saturating_sub(1) as f32 * line
                    })
                    .fold(0., f32::max),
            })
            .collect();
        let flex = items.iter().position(|item| match item {
            Placed::Region(m) => m.flex,
            Placed::Row { flex, .. } => *flex,
        });
        let full = fill(room, line, &stored, flex);
        let heights = shrink_bottom(room, line, &full, &mins, flex, band);

        let mut col = div().size_full().flex().flex_col().overflow_hidden();
        let count = items.len();
        for (i, ((item, h), h_full)) in items.into_iter().zip(heights).zip(full).enumerate() {
            let el = match item {
                Placed::Region(m) => self.region_el(state, m, h, snap, window, cx),
                Placed::Row { cells, .. } => {
                    let n = cells.len();
                    let mut row = div()
                        .flex()
                        .flex_row()
                        .w_full()
                        .flex_none()
                        .h(px(h))
                        .overflow_hidden();
                    for (j, (cw, ms)) in cells.into_iter().enumerate() {
                        let cell = ms.into_iter().map(Placed::Region).collect();
                        row = row.child(
                            div()
                                .w(px(cw))
                                .h_full()
                                .flex_none()
                                .when(j + 1 < n, |this| {
                                    this.border_r(px(line)).border_color(self.border)
                                })
                                .child(self.stack(
                                    state,
                                    cell,
                                    h_full,
                                    h_full - h,
                                    line,
                                    snap,
                                    window,
                                    cx,
                                )),
                        );
                    }
                    row
                }
            };
            col = col.child(el);
            if i + 1 < count {
                col = col.child(div().flex_none().h(px(line)).bg(self.border));
            }
        }
        col
    }

    fn region_el(
        &self,
        state: &FitState,
        m: Measured,
        h: f32,
        snap: Snap,
        window: &mut Window,
        cx: &mut App,
    ) -> Div {
        let key = m.key;
        // Made when the region was measured.
        let scroll = state.scrolls.get(key).cloned().unwrap_or_default();
        let mut scrolled = false;
        let folded = m.body.is_none();
        let body = m.body.map(|body| match body {
            Body::Measured(body) => {
                scrolled = true;
                div()
                    .id(key)
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .track_scroll(&scroll)
                    .px(px(REGION_SIDE))
                    .child(body)
            }
            // The list scrolls itself, in the region's place less its
            // header.
            Body::Lazy { el, inner, gap } => {
                let height = (h - snap.round(state.header(key))).max(0.);
                let el = div()
                    .w(px(inner))
                    .h(px(height))
                    .flex()
                    .flex_col()
                    .pt(px(gap))
                    .child(div().flex_1().min_h_0().flex().flex_col().child(el))
                    .into_any_element();
                let body = window.with_element_namespace(key, |window| {
                    Prelaid::lay_out_in(el, inner, height, window, cx)
                });
                div()
                    .id(key)
                    .flex_1()
                    .min_h_0()
                    .px(px(REGION_SIDE))
                    .child(body)
            }
        });
        let bar = scrolled.then(|| {
            div().absolute().inset_0().child(
                acta_ui::base::Scrollbar::vertical(&scroll)
                    .id(ElementId::Name(format!("{key}-bar").into())),
            )
        });
        div()
            .relative()
            .flex()
            .flex_col()
            .w_full()
            .flex_none()
            .h(px(h))
            .overflow_hidden()
            .child(
                div()
                    .flex_none()
                    .pt(px(REGION_TOP))
                    .when(folded, |this| this.pb(px(REGION_BOTTOM)))
                    .px(px(REGION_SIDE))
                    .child(m.header),
            )
            .children(body)
            .children(bar)
    }
}

impl FitState {
    /// A region's (or row's) height from the last split, else its
    /// content height.
    fn kept(&self, key: RegionKey) -> f32 {
        self.heights.get(key).copied().unwrap_or_else(|| {
            self.header_h.get(key).copied().unwrap_or(0.)
                + self.body_h.get(key).copied().unwrap_or(0.)
        })
    }

    /// The height of a region's header part, the least it is drawn at.
    fn header(&self, key: RegionKey) -> f32 {
        self.header_h.get(key).copied().unwrap_or(REGION_TOP)
    }
}

/// An element laid out ahead of its parent (to measure it), then placed
/// as a leaf of that size.
struct Prelaid {
    el: AnyElement,
    size: gpui::Size<Pixels>,
}

impl Prelaid {
    fn lay_out(mut el: AnyElement, width: f32, window: &mut Window, cx: &mut App) -> Self {
        let size = el.layout_as_root(
            size(
                AvailableSpace::Definite(px(width)),
                AvailableSpace::MaxContent,
            ),
            window,
            cx,
        );
        Self { el, size }
    }

    /// Laid out in a box of a known height (a lazy body).
    fn lay_out_in(
        mut el: AnyElement,
        width: f32,
        height: f32,
        window: &mut Window,
        cx: &mut App,
    ) -> Self {
        let size = el.layout_as_root(
            size(
                AvailableSpace::Definite(px(width)),
                AvailableSpace::Definite(px(height)),
            ),
            window,
            cx,
        );
        Self { el, size }
    }
}

impl gpui::Element for Prelaid {
    type RequestLayoutState = ();
    type PrepaintState = ();

    fn id(&self) -> Option<ElementId> {
        None
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, ()) {
        let mut style = Style {
            flex_shrink: 0.,
            ..Style::default()
        };
        style.size.width = self.size.width.into();
        style.size.height = self.size.height.into();
        (window.request_layout(style, [], cx), ())
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) {
        self.el.prepaint_at(bounds.origin, window, cx);
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        _: &mut (),
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) {
        self.el.paint(window, cx);
    }
}

/// Widths of `wanted` columns in `total`, at whole device px; the last
/// takes what the others leave.
fn split_widths(wanted: &[f32], total: f32, snap: Snap) -> Vec<f32> {
    let mut out: Vec<f32> = wanted.iter().map(|w| snap.round(*w)).collect();
    if let Some(last) = out.len().checked_sub(1) {
        let others: f32 = out[..last].iter().sum();
        out[last] = (total - others).max(0.);
    }
    out
}

/// Heights of a column's items `room` high, `line` between them: each at
/// `heights`, the flexible one (else the last) taking what the others
/// leave. A region gone since the last act gives its height this way.
fn fill(room: f32, line: f32, heights: &[f32], flex: Option<usize>) -> Vec<f32> {
    let mut out = heights.to_vec();
    let Some(last) = out.len().checked_sub(1) else {
        return out;
    };
    let at = flex.unwrap_or(last);
    let others: f32 = out
        .iter()
        .enumerate()
        .filter(|(i, _)| *i != at)
        .map(|(_, h)| h)
        .sum();
    out[at] = (room - others - line * last as f32).max(0.);
    out
}

/// A bar `band` high docked at the bottom of a column `room` high: only
/// the items crossing its band shrink, the flexible one first, then the
/// others from the bottom up, none under its `mins` (its header). The
/// heights above the band do not move.
fn shrink_bottom(
    room: f32,
    line: f32,
    heights: &[f32],
    mins: &[f32],
    flex: Option<usize>,
    band: f32,
) -> Vec<f32> {
    let mut out = heights.to_vec();
    if band <= 0. {
        return out;
    }
    let edge = room - band;
    let mut top = 0.;
    let mut crossing = Vec::new();
    for (i, h) in heights.iter().enumerate() {
        if top + h > edge {
            crossing.push(i);
        }
        top += h + line;
    }
    let mut order: Vec<usize> = crossing.iter().rev().copied().collect();
    if let Some(f) = flex
        && let Some(at) = order.iter().position(|i| *i == f)
    {
        order.remove(at);
        order.insert(0, f);
    }
    let mut owed = band;
    for i in order {
        if owed <= 0. {
            break;
        }
        let give = (out[i] - mins[i]).max(0.).min(owed);
        out[i] -= give;
        owed -= give;
    }
    out
}

/// The flexible item of a column whose own is folded: the last unfolded
/// item above it, else the last (4.2.2, Folds). For a column's items and
/// for a row's cell alike.
fn move_flex<T: Flexible>(items: &mut [T]) {
    let Some(at) = items.iter().position(|item| item.flex()) else {
        return;
    };
    if !items[at].folded() {
        return;
    }
    let to = (0..at)
        .rev()
        .find(|i| !items[*i].folded())
        .unwrap_or(items.len() - 1);
    items[at].set_flex(false);
    items[to].set_flex(true);
}

trait Flexible {
    fn flex(&self) -> bool;
    fn folded(&self) -> bool;
    fn set_flex(&mut self, on: bool);
}

impl Flexible for Region {
    fn flex(&self) -> bool {
        self.shape.flex
    }

    fn folded(&self) -> bool {
        self.body.is_none()
    }

    fn set_flex(&mut self, on: bool) {
        self.shape.flex = on;
    }
}

impl Flexible for Item {
    fn flex(&self) -> bool {
        match self {
            Item::Region(r) => r.shape.flex,
            Item::Row { flex, .. } => *flex,
        }
    }

    fn folded(&self) -> bool {
        match self {
            Item::Region(r) => r.folded(),
            Item::Row { cells, .. } => cells.iter().all(|(_, rs)| rs.iter().all(|r| r.folded())),
        }
    }

    fn set_flex(&mut self, on: bool) {
        match self {
            Item::Region(r) => r.shape.flex = on,
            Item::Row { flex, .. } => *flex = on,
        }
    }
}

/// Drawing a whole page in a page group of a given size, for the test of
/// its arrangement: which regions it draws, in which columns.
#[cfg(test)]
pub mod test_support {
    use super::*;
    use gpui::{AppContext as _, Context, Entity, Render, TestAppContext, VisualTestContext};

    struct InGroup {
        page: gpui::AnyView,
        size: Rc<std::cell::Cell<(f32, f32)>>,
    }

    impl Render for InGroup {
        fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
            let (w, h) = self.size.get();
            let page = self.page.clone().into_any_element();
            div().w(px(w)).h(px(h)).flex().flex_col().child(
                super::super::NarrowPage::new(page, false)
                    .column(super::super::page_column_width(w, false))
                    .side(32.)
                    .group(w, h, 0),
            )
        }
    }

    /// A page drawn in a page group whose size a test sets.
    pub struct Drawn<'a, V> {
        pub page: Entity<V>,
        pub cx: &'a mut VisualTestContext,
        size: Rc<std::cell::Cell<(f32, f32)>>,
    }

    impl<V: Render> Drawn<'_, V> {
        /// Draw the page in a group `w` wide and `h` high.
        pub fn resize(&mut self, w: f32, h: f32) {
            self.size.set((w, h));
            self.cx.update(|window, _| window.refresh());
            self.cx.run_until_parked();
        }
    }

    /// Open `page` in a window, its page group `w` wide and `h` high.
    pub fn draw<'a, V: Render>(
        cx: &'a mut TestAppContext,
        (w, h): (f32, f32),
        page: impl FnOnce(&mut Window, &mut Context<V>) -> V,
    ) -> Drawn<'a, V> {
        cx.update(|cx| {
            acta_ui::init(cx);
            crate::settings::init_for_test(cx);
            crate::theme::apply(Default::default(), cx);
        });
        let size = Rc::new(std::cell::Cell::new((w, h)));
        let group = Rc::clone(&size);
        let mut made = None;
        let (_, cx) = cx.add_window_view(|window, cx| {
            let page = cx.new(|cx| page(window, cx));
            made = Some(page.clone());
            InGroup {
                page: page.into(),
                size: group,
            }
        });
        let mut drawn = Drawn {
            page: made.expect("the window built its page"),
            cx,
            size,
        };
        drawn.cx.run_until_parked();
        drawn.resize(w, h);
        drawn
    }

    impl FitState {
        /// A region's height, and its header's and its content's.
        pub fn heights_of(&self, key: RegionKey) -> (f32, f32, f32) {
            (self.kept(key), self.header(key), self.body_h[key])
        }

        /// The regions drawn, column by column (a row's cells in order);
        /// none when the page is stacked.
        pub fn shown(&self) -> Vec<Vec<RegionKey>> {
            if self.stacked {
                return Vec::new();
            }
            let Some(plan) = &self.plan else {
                return Vec::new();
            };
            plan.columns
                .iter()
                .map(|column| {
                    column
                        .iter()
                        .flat_map(|item| match item {
                            PlanItem::Region(r) => vec![r.key],
                            PlanItem::Row { cells, .. } => {
                                cells.iter().flatten().map(|r| r.key).collect()
                            }
                        })
                        .collect()
                })
                .collect()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn region(key: RegionKey, shape: Shape) -> PlanRegion {
        PlanRegion {
            key,
            shape,
            folded: false,
            header: true,
        }
    }

    fn one(items: Vec<PlanItem>) -> Plan {
        Plan {
            columns: vec![items],
        }
    }

    /// A state whose regions measured `(key, header, body)`.
    fn measured(regions: &[(RegionKey, f32, f32)]) -> FitState {
        let mut s = FitState::default();
        for (key, header, body) in regions {
            s.header_h.insert(*key, *header);
            s.body_h.insert(*key, *body);
        }
        s
    }

    fn h(s: &FitState, key: RegionKey) -> f32 {
        s.heights[key]
    }

    fn close(a: f32, b: f32) {
        assert!((a - b).abs() < 0.01, "{a} != {b}");
    }

    /// The project's columns B and C: Questions beside Knowledge in a row
    /// capped at 38% of the group, the topics across both below.
    fn project_bc(questions: Vec<PlanRegion>) -> Plan {
        one(vec![
            PlanItem::Row {
                key: "project.above",
                cap: 0.38,
                flex: false,
                cells: vec![questions, vec![region("project.knowledge", Shape::FLEX)]],
            },
            PlanItem::Region(region("project.topics", Shape::FLEX)),
        ])
    }

    #[test]
    fn a_row_is_capped_at_38_percent_of_the_group() {
        let mut s = measured(&[
            ("project.questions", 44., 600.),
            ("project.knowledge", 44., 100.),
            ("project.topics", 44., 900.),
        ]);
        s.plan = Some(project_bc(vec![region(
            "project.questions",
            Shape::CONTENT,
        )]));
        assert!(s.decide(800., 900., &[]));
        let row = 342.;
        close(h(&s, "project.above"), row);
        // Each cell is as tall as the row: Questions scrolls inside it,
        // Knowledge (shorter) takes the row's height.
        close(h(&s, "project.questions"), row);
        close(h(&s, "project.knowledge"), row);
        close(h(&s, "project.topics"), 800. - row - 1.);
        assert!(!s.stacked);
    }

    /// A column too short for its sections: each capped one keeps its header
    /// and three of its own rows, not three of a list's.
    #[test]
    fn a_shrunk_region_keeps_three_of_its_own_rows() {
        let shape = Shape::capped(1.).rows(44.);
        let mut s = measured(&[("a", 44., 500.), ("b", 44., 500.), ("c", 44., 500.)]);
        s.plan = Some(one(["a", "b", "c"]
            .map(|key| PlanItem::Region(region(key, shape)))
            .to_vec()));
        assert!(s.decide(600., 700., &[]));
        let floor = 44. + HEADER_GAP + 3. * 44.;
        for key in ["a", "b"] {
            assert!(h(&s, key) >= floor, "{key}: {}", h(&s, key));
        }
        close(h(&s, "b"), floor);
        close(h(&s, "a") + h(&s, "b") + h(&s, "c") + 2., 600.);
        // Not enough for that and 160: three of a list's, before stacking.
        assert!(s.decide(500., 700., &[]));
        let least = 44. + HEADER_GAP + 3. * LIST_ROW;
        for key in ["a", "b"] {
            assert!(h(&s, key) >= least, "{key}: {}", h(&s, key));
        }
        close(h(&s, "a") + h(&s, "b") + h(&s, "c") + 2., 500.);
        assert!(!s.decide(440., 700., &[]));
    }

    #[test]
    fn a_row_of_short_content_keeps_its_content_height() {
        let mut s = measured(&[
            ("project.questions", 44., 100.),
            ("project.knowledge", 44., 60.),
            ("project.topics", 44., 900.),
        ]);
        s.plan = Some(project_bc(vec![region(
            "project.questions",
            Shape::CONTENT,
        )]));
        assert!(s.decide(800., 900., &[]));
        assert_eq!(h(&s, "project.above"), 144.);
        assert_eq!(h(&s, "project.topics"), 800. - 144. - 1.);
    }

    #[test]
    fn a_cell_of_two_regions_is_split_as_a_column() {
        let mut s = measured(&[
            ("a", 44., 40.),
            ("b", 44., 500.),
            ("project.knowledge", 44., 60.),
            ("project.topics", 44., 900.),
        ]);
        s.plan = Some(project_bc(vec![
            region("a", Shape::CONTENT),
            region("b", Shape::FLEX),
        ]));
        assert!(s.decide(800., 1000., &[]));
        let row = 380.;
        close(h(&s, "project.above"), row);
        assert_eq!(h(&s, "a"), 84.);
        close(h(&s, "b"), row - 84. - 1.);
    }

    #[test]
    fn a_cell_that_cannot_keep_its_floors_keeps_every_header_and_scrolls() {
        // A row of 200 with two list regions whose floors are 44 + 8 + 96.
        let mut s = measured(&[
            ("a", 44., 400.),
            ("b", 44., 400.),
            ("project.knowledge", 44., 60.),
            ("project.topics", 44., 900.),
        ]);
        s.plan = Some(project_bc(vec![
            region("a", Shape::CONTENT),
            region("b", Shape::CONTENT),
        ]));
        assert!(s.decide(700., 200. / 0.38, &[]));
        close(h(&s, "project.above"), 200.);
        assert_eq!(h(&s, "a"), 148.);
        close(h(&s, "b"), 200. - 148. - 1.);
    }

    #[test]
    fn rows_changed_splits_only_its_own_column() {
        let mut s = measured(&[
            ("a.props", 16., 120.),
            ("a.flex", 44., 900.),
            ("b.list", 44., 100.),
            ("b.flex", 44., 900.),
        ]);
        let plan = Plan {
            columns: vec![
                vec![
                    PlanItem::Region(region("a.props", Shape::CONTENT)),
                    PlanItem::Region(region("a.flex", Shape::FLEX)),
                ],
                vec![
                    PlanItem::Region(region("b.list", Shape::capped(0.35))),
                    PlanItem::Region(region("b.flex", Shape::FLEX)),
                ],
            ],
        };
        assert_eq!(s.begin("act", &plan), Frame::Act);
        assert!(s.decide(800., 900., &[]));
        assert_eq!(h(&s, "b.list"), 144.);
        // Both columns' content grew; only the list's own rows were the
        // person's act.
        s.body_h.insert("a.props", 300.);
        s.body_h.insert("b.list", 200.);
        s.rows_changed("b.list");
        let Frame::Resplit(only) = s.begin("act", &plan) else {
            panic!("a resplit");
        };
        assert!(s.decide(800., 900., &only));
        assert_eq!(h(&s, "b.list"), 244.);
        assert_eq!(h(&s, "b.flex"), 800. - 244. - 1.);
        assert_eq!(h(&s, "a.props"), 136.);
        assert_eq!(h(&s, "a.flex"), 800. - 136. - 1.);
        assert_eq!(s.begin("act", &plan), Frame::Keep);
    }

    #[test]
    fn a_column_without_room_for_its_floors_falls_back_to_stacked() {
        let mut s = measured(&[("list", 44., 900.), ("flex", 44., 900.)]);
        let plan = one(vec![
            PlanItem::Region(region("list", Shape::CONTENT)),
            PlanItem::Region(region("flex", Shape::FLEX)),
        ]);
        assert_eq!(s.begin("small", &plan), Frame::Act);
        assert!(!s.decide(500., 600., &[]));
        assert!(s.stacked_at("small"));
        assert!(!s.stacked_at("larger"));
        // The next act starts fitted again.
        assert_eq!(s.begin("larger", &plan), Frame::Act);
        assert!(!s.stacked_at("larger"));
    }

    #[test]
    fn a_region_that_appears_or_goes_by_a_write_waits_for_the_next_act() {
        let props = PlanItem::Region(region("props", Shape::CONTENT));
        let topics = PlanItem::Region(region("topics", Shape::FLEX));
        let new = PlanItem::Region(region("transcripts", Shape::capped(0.3)));
        let mut s = measured(&[("props", 16., 100.), ("topics", 44., 900.)]);
        let before = one(vec![props.clone(), topics.clone()]);
        assert_eq!(s.begin("act", &before), Frame::Act);
        assert!(s.decide(800., 900., &[]));
        // A write adds a region: same act, so it is not drawn.
        let after = one(vec![props.clone(), new.clone(), topics.clone()]);
        assert_eq!(s.begin("act", &after), Frame::Keep);
        assert!(!s.drawn("transcripts"));
        assert!(s.drawn("props") && s.drawn("topics"));
        // A write takes one away: the flexible region gets its height.
        let gone = one(vec![topics.clone()]);
        assert_eq!(s.begin("act", &gone), Frame::Keep);
        assert_eq!(fill(800., 1., &[h(&s, "topics")], Some(0)), vec![800.]);
        // The next act draws what is there.
        assert_eq!(s.begin("resized", &after), Frame::Act);
        assert!(s.drawn("transcripts"));
    }

    #[test]
    fn the_act_key_reads_the_folds_and_not_the_regions_a_write_changes() {
        let props = PlanItem::Region(region("props", Shape::CONTENT));
        let topics = PlanItem::Region(region("topics", Shape::FLEX));
        let new = PlanItem::Region(region("transcripts", Shape::capped(0.3)));
        let base = one(vec![props.clone(), topics.clone()]);
        let key = act_key((1660., 980.), 1, &base, "p");
        let with_new = one(vec![props.clone(), new, topics.clone()]);
        assert_eq!(act_key((1660., 980.), 1, &with_new, "p"), key);
        let mut folded = region("topics", Shape::FLEX);
        folded.folded = true;
        let folds = one(vec![props, PlanItem::Region(folded)]);
        assert_ne!(act_key((1660., 980.), 1, &folds, "p"), key);
        assert_ne!(act_key((1661., 980.), 1, &base, "p"), key);
        assert_ne!(act_key((1660., 980.), 2, &base, "p"), key, "a tab change");
        assert_ne!(act_key((1660., 980.), 1, &base, "q"), key);
    }

    #[test]
    fn the_flexible_item_takes_the_rest_of_the_room() {
        assert_eq!(
            fill(500., 1., &[100., 0., 50.], Some(1)),
            vec![100., 348., 50.]
        );
        // No flexible item: the last one.
        assert_eq!(fill(500., 1., &[100., 50.], None), vec![100., 399.]);
        assert_eq!(fill(100., 1., &[100., 50.], Some(1)), vec![100., 0.]);
        assert!(fill(100., 1., &[], None).is_empty());
    }

    #[test]
    fn a_bar_shrinks_only_the_regions_crossing_its_band_flexible_first() {
        // 100 + 1 + 300 + 1 + 98 = 500; a bar of 40 covers 460..500.
        let heights = [100., 300., 98.];
        let mins = [44., 44., 44.];
        // Only the last crosses: it gives the 40.
        assert_eq!(
            shrink_bottom(500., 1., &heights, &mins, Some(1), 40.),
            vec![100., 300., 58.]
        );
        // A band of 120 crosses the last two: the flexible one first.
        assert_eq!(
            shrink_bottom(500., 1., &heights, &mins, Some(1), 120.),
            vec![100., 180., 98.]
        );
        // Not past their headers: the rest goes to the others, bottom up.
        assert_eq!(
            shrink_bottom(500., 1., &heights, &mins, Some(1), 300.),
            vec![100., 44., 98. - 44.]
        );
        assert_eq!(
            shrink_bottom(500., 1., &heights, &mins, None, 0.),
            heights.to_vec()
        );
    }

    #[test]
    fn widths_and_lines_snap_to_device_pixels() {
        let snap = Snap { dev: 1.25 };
        assert_eq!(snap.round(401.), 400.8);
        assert_eq!(snap.line(), 0.8);
        assert_eq!(Snap { dev: 1.5 }.line(), 4. / 3.);
        assert_eq!(Snap { dev: 1. }.line(), 1.);
        let widths = split_widths(&[401., 779.], 1180., snap);
        assert_eq!(widths[0], 400.8);
        assert!((widths[0] + widths[1] - 1180.).abs() < 0.001);
    }

    #[test]
    fn a_lazy_region_fills_its_place_instead_of_its_content() {
        let mut s = measured(&[("props", 16., 100.), ("list", 44., 0.)]);
        s.plan = Some(one(vec![
            PlanItem::Region(region("props", Shape::CONTENT)),
            PlanItem::Region(region("list", Shape::FLEX.lazy())),
        ]));
        assert!(s.decide(800., 900., &[]));
        assert_eq!(h(&s, "list"), 800. - 116. - 1.);
        // Capped: it takes its whole cap.
        let mut s = measured(&[("list", 44., 0.), ("flex", 44., 100.)]);
        s.plan = Some(one(vec![
            PlanItem::Region(region("list", Shape::capped(0.4).lazy())),
            PlanItem::Region(region("flex", Shape::FLEX)),
        ]));
        assert!(s.decide(800., 900., &[]));
        close(h(&s, "list"), 320.);
    }

    /// A page drawing one lazy region in an 800 x 600 area.
    struct LazyPage {
        state: Rc<RefCell<FitState>>,
        drawn: Rc<std::cell::Cell<usize>>,
        list: gpui::ListState,
    }

    impl gpui::Render for LazyPage {
        fn render(
            &mut self,
            _: &mut Window,
            cx: &mut gpui::Context<Self>,
        ) -> impl gpui::IntoElement {
            let drawn = Rc::clone(&self.drawn);
            let body = lazy_list(&self.list, move |_, _, _| {
                drawn.set(drawn.get() + 1);
                div().h(px(32.)).into_any_element()
            });
            div().w(px(800.)).h(px(600.)).relative().child(FitArea {
                state: Rc::clone(&self.state),
                page: cx.entity_id(),
                act: "act".into(),
                group_h: 600.,
                columns: vec![Column {
                    width: 800.,
                    items: vec![Item::Region(Region {
                        key: "vault.list",
                        header: None,
                        body: Some(body),
                        shape: Shape::FLEX.lazy(),
                    })],
                }],
                bar: None,
                border: Hsla::default(),
            })
        }
    }

    /// A lazy list in a region gets the region's place as its viewport and
    /// draws only the rows in view of its 10,000; the 24 of the region's
    /// bottom padding are inside its scroll, after the last row.
    #[gpui::test]
    fn a_lazy_body_draws_only_the_rows_in_view_and_ends_with_the_padding(
        cx: &mut gpui::TestAppContext,
    ) {
        cx.update(acta_ui::init);
        let drawn = Rc::new(std::cell::Cell::new(0usize));
        let state = Rc::new(RefCell::new(FitState::default()));
        let list = gpui::ListState::new(10_000, gpui::ListAlignment::Top, gpui::px(0.))
            .with_uniform_item_height(gpui::px(32.));
        let (_, cx) = cx.add_window_view(|_, _| LazyPage {
            state: Rc::clone(&state),
            drawn: Rc::clone(&drawn),
            list: list.clone(),
        });
        cx.update(|window, _| window.refresh());
        cx.run_until_parked();
        // 584 high: the region's 600 less its top padding (16) alone, and
        // its whole width, so a row's hang is not cut.
        let viewport = list.viewport_bounds().size;
        assert!(
            (f32::from(viewport.height) - 584.).abs() < 1.,
            "{viewport:?}"
        );
        assert!(
            (f32::from(viewport.width) - 800.).abs() < 1.,
            "{viewport:?}"
        );
        // About 20 rows a frame, never the 10,000.
        let n = drawn.get();
        assert!((19..200).contains(&n), "{n} rows drawn");
        let height = state.borrow().heights["vault.list"];
        assert!((height - 600.).abs() < 1., "{height}");
        // The rows out of view count as list rows, for the scrollbar.
        let end = f32::from(list.max_offset_for_scrollbar().y);
        assert!((end - (10_000. * 32. - 584.)).abs() < 1., "{end}");
        list.scroll_to_end();
        cx.update(|window, _| window.refresh());
        cx.run_until_parked();
        let last = list.bounds_for_item(9_999).expect("the last row is drawn");
        assert!((f32::from(last.size.height) - 56.).abs() < 1., "{last:?}");
        assert!((f32::from(last.bottom()) - 600.).abs() < 1., "{last:?}");
    }

    struct R {
        flex: bool,
        folded: bool,
    }

    impl Flexible for R {
        fn flex(&self) -> bool {
            self.flex
        }
        fn folded(&self) -> bool {
            self.folded
        }
        fn set_flex(&mut self, on: bool) {
            self.flex = on;
        }
    }

    fn rs(spec: &[(bool, bool)]) -> Vec<R> {
        spec.iter()
            .map(|(flex, folded)| R {
                flex: *flex,
                folded: *folded,
            })
            .collect()
    }

    fn flexes(items: &[R]) -> Vec<bool> {
        items.iter().map(|r| r.flex).collect()
    }

    #[test]
    fn a_folded_flexible_region_passes_it_to_the_last_unfolded_one_above() {
        // Unfolded: nothing moves.
        let mut items = rs(&[(false, false), (false, false), (true, false)]);
        move_flex(&mut items);
        assert_eq!(flexes(&items), [false, false, true]);
        // Folded: the one just above takes it.
        let mut items = rs(&[(false, false), (false, false), (true, true)]);
        move_flex(&mut items);
        assert_eq!(flexes(&items), [false, true, false]);
        // That one folded too: the last unfolded above it.
        let mut items = rs(&[(false, false), (false, true), (true, true)]);
        move_flex(&mut items);
        assert_eq!(flexes(&items), [true, false, false]);
        // A flexible region at the top, folded: none above, the last.
        let mut items = rs(&[(true, true), (false, false), (false, false)]);
        move_flex(&mut items);
        assert_eq!(flexes(&items), [false, false, true]);
        // No flexible region: nothing to move.
        let mut items = rs(&[(false, true), (false, false)]);
        move_flex(&mut items);
        assert_eq!(flexes(&items), [false, false]);
    }
}
