//! The fitted page (docs/design/layout.md 4.2.2): a fixed head, then
//! regions in columns and rows, edge to edge, separated by 1px
//! `border.subtle`, each with a fixed header row over a scroll area of its
//! own.
//!
//! Region heights are explicit. At a layout act (the page opens, its
//! group is resized, the zoom or the Text size changes, a region is folded
//! or appears) the page draws once with each region at its content height
//! and measures it; [`page_grid::split_column`] then splits each column
//! and the result is kept in [`FitState`] until the next act. Content that
//! changes between acts scrolls inside its region and never moves another.

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, Div, InteractiveElement as _, IntoElement as _, ParentElement as _,
    StatefulInteractiveElement as _, Styled as _, div,
};

use super::page_grid::{self, Need};
use crate::theme::Tokens;
use crate::type_scale;
use crate::zoom::{self, px};

/// A region's fixed key, as layout.md 4.7 lists them (`project.topics`,
/// `vault.list`, `vault.reader`, `vault_entry.properties`,
/// `vault_entry.secrets`, `vault_entry.access`, `vault_entry.activity`):
/// where its height and scroll are kept. Never a record id. Each page
/// names its own when it builds its [`Column`]s; nothing validates them
/// here yet (the per-region `pages` state of 4.7 will).
pub type RegionKey = &'static str;

/// Padding of a region: 16 at the top, 24 at the sides, none at the
/// bottom (content scrolls to the edge); 8 between header and content.
pub const REGION_TOP: f32 = 16.;
pub const REGION_SIDE: f32 = 24.;
pub const HEADER_GAP: f32 = 8.;
/// The head of a fitted page: 20 above the title, 16 under it, 24 a side.
pub const HEAD_TOP: f32 = 20.;
pub const HEAD_BOTTOM: f32 = 16.;
pub const HEAD_SIDE: f32 = 24.;
/// A row of a list, for the 3 rows a capped region keeps at least.
const LIST_ROW: f32 = 32.;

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
}

impl Shape {
    /// Fitted to its content, never capped (the properties).
    pub const CONTENT: Shape = Shape {
        cap: None,
        flex: false,
        prose: false,
    };
    pub const FLEX: Shape = Shape {
        cap: None,
        flex: true,
        prose: false,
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
}

/// What a column holds, top to bottom.
pub enum Item {
    Region(Region),
    /// Regions side by side, each cell its width and its regions; the row
    /// is as tall as its tallest cell, at most `cap` of the group's height
    /// (the epic's and the project's row above their topics).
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

/// The shape of the page without its elements: what the measure pass
/// splits, and what tells one layout act from another.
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

/// A fitted page's layout state, kept with the page (in memory only).
#[derive(Default)]
pub struct FitState {
    /// The page group's size in the last frame (effective px).
    size: Option<(f32, f32)>,
    /// What the heights were computed for.
    act: Option<String>,
    /// A layout act happened: measure in this frame, split after it.
    pending: bool,
    /// The regions could not keep their floors at this act: stacked
    /// until the next one.
    stacked: bool,
    plan: Option<Plan>,
    /// A region whose own rows changed by the person's act: only its
    /// column is split again at the next measure pass.
    resplit: Option<RegionKey>,
    heights: HashMap<RegionKey, f32>,
    /// Content heights from the measure pass: the header part (top
    /// padding and header row) and the body part (gap and content).
    header_h: HashMap<RegionKey, f32>,
    body_h: HashMap<RegionKey, f32>,
    scrolls: HashMap<RegionKey, gpui::ScrollHandle>,
}

impl FitState {
    /// The page group's size, once a frame has measured it.
    pub fn size(&self) -> Option<(f32, f32)> {
        self.size
    }

    /// Whether the page falls back to stacked at the act `act` (its
    /// regions could not keep their floors).
    pub fn stacked_at(&self, act: &str) -> bool {
        self.stacked && self.act.as_deref() == Some(act)
    }

    /// The person added or removed rows of the region `key` with its own
    /// controls, or undid that (4.2.2, Changes to a region's own rows): a
    /// layout act of its column only. The region takes its new height in
    /// the next frame and its column's flexible region gives or takes the
    /// difference; the other columns keep theirs. The caller redraws the
    /// page (`cx.notify()`). The same change from elsewhere (a remote
    /// write, another view) must not call this: it only updates content.
    pub fn rows_changed(&mut self, key: RegionKey) {
        if !self.heights.is_empty() && !self.pending {
            self.resplit = Some(key);
        }
        self.pending = true;
    }

    /// The scroll handle of a region, the same across frames.
    pub fn scroll(&mut self, key: RegionKey) -> gpui::ScrollHandle {
        self.scrolls.entry(key).or_default().clone()
    }
}

/// An element over the page that records its group's size and redraws
/// when it changes (a resize, a docked view, a split, a zoom step).
/// `page` is the view that draws it, redrawn then.
pub fn size_probe(state: &Rc<RefCell<FitState>>, page: gpui::EntityId) -> AnyElement {
    let state = Rc::clone(state);
    probe(page, move |bounds| {
        let size = (
            zoom::eff(bounds.size.width).round(),
            zoom::eff(bounds.size.height).round(),
        );
        let mut s = state.borrow_mut();
        if s.size != Some(size) {
            s.size = Some(size);
            return true;
        }
        false
    })
}

/// An element over its parent that hands its bounds to `record` once laid
/// out; when `record` says they changed something, the view `page` is
/// drawn again in the next frame. (A window refresh asked for while the
/// frame is being drawn is dropped, so it would wait for the next input.)
fn probe(
    page: gpui::EntityId,
    record: impl FnOnce(gpui::Bounds<gpui::Pixels>) -> bool + 'static,
) -> AnyElement {
    gpui::canvas(
        move |bounds, window, _| {
            if record(bounds) {
                window.on_next_frame(move |_, cx| cx.notify(page));
            }
        },
        |_, _, _, _| {},
    )
    .absolute()
    .top_0()
    .left_0()
    .size_full()
    .into_any_element()
}

/// The act key of a page: everything that, when it changes, is a layout
/// act. `extra` is the page's own (its data loaded, a bar shown).
pub fn act_key(size: (f32, f32), columns: &[Column], extra: &str) -> String {
    let plan = plan_of(columns);
    format!(
        "{size:?}|{:?}|{}|{plan:?}|{extra}",
        type_scale::text_size(),
        zoom::factor(),
        plan = plan.columns
    )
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

/// The fitted page: `head` (built by the page, its line included), then
/// the columns, then `bar` docked at the bottom (a page notice).
pub fn page(
    state: &Rc<RefCell<FitState>>,
    page: gpui::EntityId,
    act: String,
    head: AnyElement,
    columns: Vec<Column>,
    bar: Option<AnyElement>,
    t: &Tokens,
) -> Div {
    let plan = plan_of(&columns);
    {
        let mut s = state.borrow_mut();
        if s.act.as_deref() != Some(act.as_str()) {
            s.act = Some(act);
            s.pending = true;
            s.stacked = false;
        }
        s.plan = Some(plan);
    }
    // Before the first split there is nothing to draw with: this one
    // frame measures, unseen.
    let unseen = state.borrow().heights.is_empty();
    let count = columns.len();
    let mut area = div()
        .flex_1()
        .min_h_0()
        .flex()
        .flex_row()
        .relative()
        .overflow_hidden()
        .when(unseen, |this| this.opacity(0.));
    for (i, column) in columns.into_iter().enumerate() {
        area = area.child(
            div()
                .w(px(column.width))
                .flex_none()
                .h_full()
                .when(i + 1 < count, |this| {
                    this.border_r(px(1.)).border_color(t.border_subtle)
                })
                .child(stack(state, column.width, column.items, t)),
        );
    }
    let split = Rc::clone(state);
    area = area.child(probe(page, move |bounds| {
        let mut s = split.borrow_mut();
        s.pending && s.decide(zoom::eff(bounds.size.height))
    }));
    div()
        .size_full()
        .flex()
        .flex_col()
        .child(head)
        .child(area)
        .children(bar.map(|bar| {
            div()
                .flex_none()
                .border_t(px(1.))
                .border_color(t.border_subtle)
                .child(bar)
        }))
}

/// The items of a column (or of a row's cell), top to bottom, with a line
/// between them.
fn stack(state: &Rc<RefCell<FitState>>, width: f32, items: Vec<Item>, t: &Tokens) -> Div {
    let mut col = div().size_full().flex().flex_col().overflow_hidden();
    let count = items.len();
    for (i, item) in items.into_iter().enumerate() {
        let el = match item {
            Item::Region(region) => region_el(state, width, region),
            Item::Row {
                key, flex, cells, ..
            } => {
                let height = state.borrow().heights.get(key).copied();
                let n = cells.len();
                let mut row = div()
                    .flex()
                    .flex_row()
                    .w_full()
                    .overflow_hidden()
                    .map(|this| sized(this, height, flex));
                for (j, (cell_width, regions)) in cells.into_iter().enumerate() {
                    let items = regions.into_iter().map(Item::Region).collect();
                    row = row.child(
                        div()
                            .w(px(cell_width))
                            .flex_none()
                            .when(height.is_some() || flex, |this| this.h_full())
                            .when(j + 1 < n, |this| {
                                this.border_r(px(1.)).border_color(t.border_subtle)
                            })
                            .child(stack(state, cell_width, items, t)),
                    );
                }
                row
            }
        };
        col = col.child(el);
        if i + 1 < count {
            col = col.child(div().flex_none().h(px(1.)).bg(t.border_subtle));
        }
    }
    col
}

/// An item at its stored height; the flexible one takes what the others
/// leave. Before its first split an item has its content height.
fn sized(el: Div, height: Option<f32>, flex: bool) -> Div {
    if flex {
        el.flex_1().min_h_0()
    } else if let Some(h) = height {
        el.flex_none().h(px(h))
    } else {
        el.flex_none()
    }
}

fn region_el(state: &Rc<RefCell<FitState>>, width: f32, region: Region) -> Div {
    let key = region.key;
    let (height, scroll) = {
        let mut s = state.borrow_mut();
        (s.heights.get(key).copied(), s.scroll(key))
    };
    let has_header = region.header.is_some();
    let measure_header = {
        let state = Rc::clone(state);
        super::measure(move |b, _| {
            state
                .borrow_mut()
                .header_h
                .insert(key, zoom::eff(b.size.height));
        })
    };
    let measure_body = {
        let state = Rc::clone(state);
        super::measure(move |b, _| {
            state
                .borrow_mut()
                .body_h
                .insert(key, zoom::eff(b.size.height));
        })
    };
    let inner = width - 2. * REGION_SIDE;
    let prose = region.shape.prose;
    let body = region.body.map(|body| {
        div()
            .id(key)
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .track_scroll(&scroll)
            .px(px(REGION_SIDE))
            .child(
                div()
                    .relative()
                    .flex_none()
                    .flex()
                    .flex_col()
                    .when(has_header, |this| this.pt(px(HEADER_GAP)))
                    .when(prose, |this| this.max_w(px(super::prose_measure())))
                    .child(
                        super::NarrowPage::new(body, false)
                            .column(inner)
                            .side(REGION_SIDE),
                    )
                    .child(measure_body),
            )
    });
    let bar = body.is_some().then(|| {
        div().absolute().inset_0().child(
            acta_ui::base::Scrollbar::vertical(&scroll)
                .id(gpui::ElementId::Name(format!("{key}-bar").into())),
        )
    });
    div()
        .relative()
        .flex()
        .flex_col()
        .w_full()
        .overflow_hidden()
        .map(|this| sized(this, height, region.shape.flex))
        .child(
            div()
                .relative()
                .flex_none()
                .pt(px(REGION_TOP))
                .px(px(REGION_SIDE))
                .children(region.header)
                .child(measure_header),
        )
        .children(body)
        .children(bar)
}

impl FitState {
    /// The split of every column `r` high, from this frame's measures.
    /// Whether it was made (every region measured).
    fn decide(&mut self, r: f32) -> bool {
        let Some(plan) = self.plan.clone() else {
            return false;
        };
        let group_h = self.size.map_or(r, |s| s.1);
        let only = self.resplit.take();
        let mut heights = if only.is_some() {
            self.heights.clone()
        } else {
            HashMap::new()
        };
        for column in &plan.columns {
            if let Some(key) = only
                && !column_holds(column, key)
            {
                continue;
            }
            let Some(needs) = column
                .iter()
                .map(|item| self.need(item, r, group_h))
                .collect::<Option<Vec<Need>>>()
            else {
                self.resplit = only;
                return false;
            };
            let room = r - (column.len().saturating_sub(1)) as f32;
            let Some(split) = page_grid::split_column(room, &needs) else {
                self.fall_back();
                return true;
            };
            for (item, h) in column.iter().zip(split) {
                match item {
                    PlanItem::Region(region) => {
                        heights.insert(region.key, h);
                    }
                    PlanItem::Row { key, cells, .. } => {
                        heights.insert(*key, h);
                        for cell in cells {
                            let needs: Vec<Need> = cell
                                .iter()
                                .filter_map(|reg| self.region_need(reg, h))
                                .collect();
                            let room = h - (cell.len().saturating_sub(1)) as f32;
                            // A cell keeps its regions' content heights
                            // when they cannot share the row: it scrolls.
                            let split = page_grid::split_column(room, &needs)
                                .unwrap_or_else(|| needs.iter().map(|n| n.content).collect());
                            for (reg, h) in cell.iter().zip(split) {
                                heights.insert(reg.key, h);
                            }
                        }
                    }
                }
            }
        }
        self.heights = heights;
        self.pending = false;
        true
    }

    fn fall_back(&mut self) {
        self.resplit = None;
        self.stacked = true;
        self.pending = false;
    }

    fn need(&self, item: &PlanItem, r: f32, group_h: f32) -> Option<Need> {
        match item {
            PlanItem::Region(region) => self.region_need(region, r),
            PlanItem::Row {
                cap, flex, cells, ..
            } => {
                let mut content: f32 = 0.;
                let mut floor: f32 = 0.;
                for cell in cells {
                    let needs = cell
                        .iter()
                        .map(|reg| self.region_need(reg, r))
                        .collect::<Option<Vec<Need>>>()?;
                    let lines = cell.len().saturating_sub(1) as f32;
                    content = content.max(needs.iter().map(|n| n.content).sum::<f32>() + lines);
                    floor = floor.max(needs.iter().map(|n| n.floor).sum::<f32>() + lines);
                }
                Some(Need {
                    content,
                    cap: Some(cap * group_h),
                    floor,
                    flex: *flex,
                    prose: false,
                })
            }
        }
    }

    fn region_need(&self, region: &PlanRegion, r: f32) -> Option<Need> {
        let header = *self.header_h.get(region.key)?;
        let body = if region.folded {
            0.
        } else {
            *self.body_h.get(region.key)?
        };
        let line = if region.shape.prose {
            type_scale::READING.line()
        } else {
            LIST_ROW
        };
        let floor = if region.folded {
            header
        } else {
            header + if region.header { HEADER_GAP } else { 0. } + 3. * line
        };
        Some(Need {
            content: header + body,
            cap: region.shape.cap.map(|share| share * r),
            floor,
            flex: region.shape.flex && !region.folded,
            prose: region.shape.prose,
        })
    }
}

fn column_holds(column: &[PlanItem], key: RegionKey) -> bool {
    column.iter().any(|item| match item {
        PlanItem::Region(r) => r.key == key,
        PlanItem::Row {
            key: row, cells, ..
        } => *row == key || cells.iter().flatten().any(|r| r.key == key),
    })
}

/// The flexible region of a column whose own is folded: the last unfolded
/// region above it, else the last region (4.2.2, Folds).
pub fn move_flex(items: &mut [Item]) {
    let folded = |item: &Item| match item {
        Item::Region(r) => r.body.is_none(),
        Item::Row { cells, .. } => cells
            .iter()
            .all(|(_, rs)| rs.iter().all(|r| r.body.is_none())),
    };
    let is_flex = |item: &Item| match item {
        Item::Region(r) => r.shape.flex,
        Item::Row { flex, .. } => *flex,
    };
    let Some(at) = items.iter().position(is_flex) else {
        return;
    };
    if !folded(&items[at]) {
        return;
    }
    let to = (0..at)
        .rev()
        .find(|i| !folded(&items[*i]))
        .unwrap_or(items.len() - 1);
    set_flex(&mut items[at], false);
    set_flex(&mut items[to], true);
}

fn set_flex(item: &mut Item, on: bool) {
    match item {
        Item::Region(r) => r.shape.flex = on,
        Item::Row { flex, .. } => *flex = on,
    }
}
