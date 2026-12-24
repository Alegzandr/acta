// Added for Acta (ADR 0017): long tables lay out only the rows in view.
//! The rows of a long table. Laying out every row costs 14 to 25 ms a frame
//! at 64 KB, so the whole table is laid out once for a width and a look, its
//! row heights kept on the [`Table`], and a frame after that only lays out
//! the rows near the view, each at the place the heights give it.
//!
//! A selection reads the text of every row it goes over from that row's
//! layout, so while the window has one, every row is laid out.

use std::{
    ops::Range,
    rc::Rc,
    sync::{Arc, Mutex},
};

use gpui::{
    AnyElement, App, AvailableSpace, Bounds, Element, ElementId, GlobalElementId,
    InspectorElementId, IntoElement as _, LayoutId, ParentElement as _, Pixels, Size, Style,
    Styled as _, TextStyle, Window, div, point, px, relative, size,
};

use super::{BlockNode, NodeContext, Table, TableColumn};
use crate::base::TextSelection;
use crate::base::text::TextViewStyle;

/// The rows a table has before only those in view are laid out.
pub(super) const LONG_TABLE: usize = 40;

/// How far outside the view rows are still laid out.
const OVERSCAN: Pixels = px(200.);

/// What the heights of a table's rows depend on, besides the table.
#[derive(Clone, PartialEq)]
struct Look {
    style: Arc<TextViewStyle>,
    columns: Vec<TableColumn>,
    text: TextStyle,
    rem_size: Pixels,
    /// A window being resized lays the table out in full each frame, so what
    /// follows the table never waits a frame for its new height.
    viewport: Size<Pixels>,
}

struct RowHeights {
    look: Look,
    width: Pixels,
    heights: Vec<Pixels>,
}

impl RowHeights {
    fn total(&self) -> Pixels {
        self.heights.iter().fold(Pixels::ZERO, |sum, h| sum + *h)
    }
}

/// The heights measured last. A clone or another parse measures again.
#[derive(Default)]
pub(in crate::base::text) struct RowHeightsCache(Mutex<Option<RowHeights>>);

impl Clone for RowHeightsCache {
    fn clone(&self) -> Self {
        Self::default()
    }
}

impl PartialEq for RowHeightsCache {
    fn eq(&self, _: &Self) -> bool {
        true
    }
}

impl std::fmt::Debug for RowHeightsCache {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("RowHeightsCache")
    }
}

pub(super) struct TableRows {
    table: Arc<Table>,
    columns: Rc<[TableColumn]>,
    node_cx: NodeContext,
    look: Look,
}

pub(super) enum Layout {
    /// Every row, in one column.
    All(AnyElement),
    /// The rows in view, built once the view is known.
    InView,
}

/// The rows of `heights` that `top..bottom` touches, with where the first
/// one starts.
fn rows_between(heights: &[Pixels], top: Pixels, bottom: Pixels) -> (Range<usize>, Pixels) {
    let mut y = Pixels::ZERO;
    let mut first = None;
    for (ix, height) in heights.iter().enumerate() {
        if y >= bottom {
            return match first {
                Some((start, at)) => (start..ix, at),
                None => (ix..ix, y),
            };
        }
        if first.is_none() && y + *height > top {
            first = Some((ix, y));
        }
        y += *height;
    }
    match first {
        Some((start, at)) => (start..heights.len(), at),
        None => (heights.len()..heights.len(), y),
    }
}

impl TableRows {
    pub(super) fn new(
        table: Arc<Table>,
        columns: Rc<[TableColumn]>,
        node_cx: NodeContext,
        window: &Window,
    ) -> Self {
        Self {
            look: Look {
                style: node_cx.style.clone(),
                columns: columns.to_vec(),
                text: window.text_style(),
                rem_size: window.rem_size(),
                viewport: window.viewport_size(),
            },
            table,
            columns,
            node_cx,
        }
    }

    fn rows(&self, range: Range<usize>, window: &mut Window, cx: &mut App) -> Vec<AnyElement> {
        let mut ordinal = self.table.children[..range.start]
            .iter()
            .map(|row| row.children.len())
            .sum();
        range
            .map(|row_ix| {
                BlockNode::render_table_row(
                    &self.table,
                    row_ix,
                    &mut ordinal,
                    &self.columns,
                    &self.node_cx,
                    window,
                    cx,
                )
            })
            .collect()
    }

    /// The height of all rows, when they were measured for this look.
    fn known_height(&self) -> Option<Pixels> {
        let cache = self.table.row_heights.0.lock().ok()?;
        cache
            .as_ref()
            .filter(|known| known.look == self.look)
            .map(RowHeights::total)
    }

    fn keep(&self, width: Pixels, heights: Vec<Pixels>) {
        if let Ok(mut cache) = self.table.row_heights.0.lock() {
            *cache = Some(RowHeights {
                look: self.look.clone(),
                width,
                heights,
            });
        }
    }

    /// Lays out `rows` one under the other from `top`, at `width`, and
    /// returns their heights.
    fn measure(
        rows: &mut [AnyElement],
        width: Pixels,
        window: &mut Window,
        cx: &mut App,
    ) -> Vec<Pixels> {
        let available = size(AvailableSpace::Definite(width), AvailableSpace::MinContent);
        rows.iter_mut()
            .map(|row| row.layout_as_root(available, window, cx).height)
            .collect()
    }
}

impl Element for TableRows {
    type RequestLayoutState = Layout;
    type PrepaintState = Vec<AnyElement>;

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
    ) -> (LayoutId, Layout) {
        let known = self
            .known_height()
            .filter(|_| !TextSelection::has_selection(window, cx));
        if let Some(height) = known {
            let mut style = Style::default();
            style.size.width = relative(1.).into();
            style.size.height = height.into();
            style.flex_shrink = 0.;
            return (window.request_layout(style, [], cx), Layout::InView);
        }
        let rows = self.rows(0..self.table.children.len(), window, cx);
        let table = self.table.clone();
        let look = self.look.clone();
        let mut all = div()
            .w_full()
            .children(rows)
            .on_children_prepainted(move |bounds, _, _| {
                let Some(width) = bounds.first().map(|row| row.size.width) else {
                    return;
                };
                if let Ok(mut cache) = table.row_heights.0.lock() {
                    *cache = Some(RowHeights {
                        look: look.clone(),
                        width,
                        heights: bounds.iter().map(|row| row.size.height).collect(),
                    });
                }
            })
            .into_any_element();
        (all.request_layout(window, cx), Layout::All(all))
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        layout: &mut Layout,
        window: &mut Window,
        cx: &mut App,
    ) -> Vec<AnyElement> {
        if let Layout::All(all) = layout {
            all.prepaint(window, cx);
            return Vec::new();
        }
        let width = bounds.size.width;
        let known = self.table.row_heights.0.lock().ok().and_then(|cache| {
            cache
                .as_ref()
                .filter(|known| (known.width - width).abs() < px(0.5))
                .map(|known| known.heights.clone())
        });
        // The width changed with no change of the window (a pane dragged):
        // measured again here, and what follows the table moves next frame.
        let heights = known.unwrap_or_else(|| {
            let mut rows = self.rows(0..self.table.children.len(), window, cx);
            let heights = Self::measure(&mut rows, width, window, cx);
            self.keep(width, heights.clone());
            window.on_next_frame(|window, _| window.refresh());
            heights
        });
        let mask = window.content_mask().bounds;
        let (range, start) = rows_between(
            &heights,
            mask.top() - OVERSCAN - bounds.top(),
            mask.bottom() + OVERSCAN - bounds.top(),
        );
        let mut rows = self.rows(range.clone(), window, cx);
        let laid = Self::measure(&mut rows, width, window, cx);
        // An image that loaded, for one, changes its row's height.
        if laid
            .iter()
            .zip(&heights[range.clone()])
            .any(|(now, before)| (*now - *before).abs() > px(0.5))
        {
            let mut heights = heights;
            heights[range].copy_from_slice(&laid);
            self.keep(width, heights);
            window.on_next_frame(|window, _| window.refresh());
        }
        let mut y = bounds.top() + start;
        for (row, height) in rows.iter_mut().zip(laid) {
            row.prepaint_at(point(bounds.left(), y), window, cx);
            y += height;
        }
        rows
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        layout: &mut Layout,
        rows: &mut Vec<AnyElement>,
        window: &mut Window,
        cx: &mut App,
    ) {
        if let Layout::All(all) = layout {
            all.paint(window, cx);
        }
        for row in rows {
            row.paint(window, cx);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rows_between_takes_the_rows_the_view_touches() {
        let heights = [px(10.), px(20.), px(30.), px(10.)];
        let between = |a: f32, b: f32| rows_between(&heights, px(a), px(b));
        assert_eq!(between(-50., 200.), (0..4, px(0.)));
        assert_eq!(between(10., 30.), (1..2, px(10.)));
        assert_eq!(between(9., 31.), (0..3, px(0.)));
        assert_eq!(between(65., 500.), (3..4, px(60.)));
        assert_eq!(between(-100., -10.), (0..0, px(0.)));
        assert_eq!(between(80., 100.), (4..4, px(70.)));
    }
}
