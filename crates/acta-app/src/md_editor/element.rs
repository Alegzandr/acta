//! The editor's element: lays out only the blocks in view (and a screen
//! either side), each from `blocks.rs`; keeps the line with the caret where
//! it was when blocks above it change height (a block stops or starts
//! showing its source); paints the caret and hands the platform's input
//! methods the editor (components-editor.md 5, Moving between blocks;
//! Caret and composition; Large texts).

use std::collections::HashMap;
use std::ops::Range;

use acta_editor::outline::BlockKind;
use acta_ui::base::text::editor_host::{
    BlockNode, Caret, FlowPosition, RenderContext, collect_leaf_geometry,
};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, App, AvailableSpace, Bounds, CursorStyle, DispatchPhase, Element, ElementId,
    ElementInputHandler, Entity, GlobalElementId, Hitbox, HitboxBehavior, InspectorElementId,
    IntoElement, LayoutId, MouseButton, MouseDownEvent, MouseMoveEvent, MouseUpEvent,
    ParentElement as _, Pixels, Point, StatefulInteractiveElement as _, Style, Styled as _, Window,
    div, fill, point, relative, size,
};

use super::MdEditor;
use super::blocks::{self, Colors, FrameBlock, FrameLeaf, LeafMap, ViewBlock};
use crate::markdown_view::{self, Kit};
use crate::theme::{FONT_MONO, RADIUS_MD, Tokens};
use crate::type_scale;
use crate::zoom::px;
/// A length GPUI measured (logical px, the zoom already in it).
use gpui::px as lpx;

/// A caret move.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Dir {
    Left,
    Right,
    Up,
    Down,
    WordLeft,
    WordRight,
    LineStart,
    LineEnd,
    TextStart,
    TextEnd,
    PageUp,
    PageDown,
}

/// The element of an [`MdEditor`].
pub struct MdEditorElement {
    editor: Entity<MdEditor>,
}

impl MdEditorElement {
    pub fn new(editor: Entity<MdEditor>) -> Self {
        Self { editor }
    }
}

pub struct Prepainted {
    items: Vec<AnyElement>,
    hitbox: Hitbox,
    caret: Option<Bounds<Pixels>>,
}

/// Lengths of the text, at the window's zoom.
struct Metrics {
    document: bool,
    body: f32,
    line: Pixels,
    gap: Pixels,
    tight: Pixels,
    indent: Pixels,
}

fn metrics(kit: &Kit, document: bool) -> Metrics {
    let role = kit.role();
    let body = role.size();
    let (gap, tight, _) = markdown_view::block_gaps(document);
    Metrics {
        body,
        line: px(role.line()),
        document,
        gap: px(gap),
        tight: px(tight),
        indent: metrics_indent(document),
    }
}

/// The space above block `i`, the space reading gives it (typography.md
/// 3.3): a heading's own above it, less than a paragraph's gap under it.
fn gap_above(list: &[ViewBlock], i: usize, m: &Metrics) -> Pixels {
    let heading = |b: &ViewBlock| match b.kind {
        BlockKind::Heading(level) if !b.plain => Some(level),
        _ => None,
    };
    let b = &list[i];
    // In a quote or a list item, the ends are flush with it.
    let above = heading(b)
        .filter(|_| !b.place.flush_above)
        .map(|level| markdown_view::heading_gap_at(i == 0, m.document, level));
    let Some(before) = i.checked_sub(1).map(|p| &list[p]) else {
        return px(above.unwrap_or(0.));
    };
    let below = heading(before)
        .filter(|_| !before.place.flush_below)
        .map(|level| markdown_view::heading_gaps(m.document, level).1);
    let gap = match (above, below) {
        (Some(above), _) => px(above),
        (None, Some(below)) => px(below),
        (None, None) if b.place.tight => m.tight,
        (None, None) => m.gap,
    };
    let rule = |b: &ViewBlock| b.kind == BlockKind::ThematicBreak && !b.plain;
    if (rule(b) && !b.place.flush_above) || (rule(before) && !before.place.flush_below) {
        gap.max(px(markdown_view::RULE_GAP))
    } else {
        gap
    }
}

/// Kinds whose source is always shown (they render as nothing, or as
/// what they define).
fn always_source(kind: BlockKind) -> bool {
    matches!(kind, BlockKind::Definition | BlockKind::FootnoteDefinition)
}

/// Kinds shown in `type.code` when active (components-editor.md 5: a
/// table shows its source in `type.code` so its pipes line up; a code
/// block keeps its look).
fn mono(kind: BlockKind) -> bool {
    matches!(
        kind,
        BlockKind::Table
            | BlockKind::Code
            | BlockKind::Math
            | BlockKind::Html
            | BlockKind::FrontMatter
    )
}

/// A height for a block never laid out at this width: its lines, wrapped
/// at about half an em a character.
fn estimate(b: &ViewBlock, width: f32, m: &Metrics) -> f32 {
    let per_line = (width / (m.body * 0.5)).max(8.);
    let len = (b.range.end - b.range.start) as f32;
    let lines = (b.lines as f32).max((len / per_line).ceil());
    let line = f32::from(m.line);
    let pad = if matches!(b.kind, BlockKind::Code | BlockKind::Table) {
        16.
    } else {
        0.
    };
    lines * line + pad
}

impl MdEditor {
    /// The editor's kit and the key of what its renders depend on.
    fn kit(&self, cx: &App) -> (Kit, u64, Tokens) {
        let t = cx.global::<Tokens>().clone();
        let kit = Kit::new(&t, self.document, self.project, &self.link_host);
        let key = {
            use std::hash::{Hash, Hasher};
            let mut h = std::collections::hash_map::DefaultHasher::new();
            format!("{:?}{:?}", t.text_primary, t.bg_base).hash(&mut h);
            (type_scale::text_size() as u8).hash(&mut h);
            self.document.hash(&mut h);
            self.project.map(|p| p.0).hash(&mut h);
            crate::zoom::eff(px(100.)).to_bits().hash(&mut h);
            h.finish()
        };
        (kit, key, t)
    }

    /// The blocks for the draft as it is, and which are active.
    fn prepare(&mut self, cx: &App) -> Range<usize> {
        let generation = self.draft.generation();
        self.draft.chunks();
        let source = Self::source_view(cx);
        let text = self.draft.text();
        let Some(chunks) = self.draft.chunks_now() else {
            return 0..0;
        };
        let mut view = self.view.borrow_mut();
        view.sync(text, chunks, generation);
        let sel = self.draft.selection().range();
        let active = view.active(text, sel);
        if source { 0..view.list.len() } else { active }
    }

    /// The height of all blocks at `width`: measured where laid out,
    /// estimated elsewhere.
    fn content_height(&mut self, width: Pixels, cx: &App) -> Pixels {
        let active = self.prepare(cx);
        let (kit, _, _) = self.kit(cx);
        let m = metrics(&kit, self.document);
        let w = f32::from(width);
        let wk = w.round() as u32;
        let view = self.view.borrow();
        let mut total = 0f32;
        for (i, b) in view.list.iter().enumerate() {
            total += f32::from(gap_above(&view.list, i, &m));
            let h = if active.contains(&i) {
                view.active_height(b, wk)
            } else {
                b.height.get().filter(|(at, _)| *at == wk).map(|(_, h)| h)
            };
            total += h.unwrap_or_else(|| estimate(b, w, &m));
        }
        let min = f32::from(m.line) * self.min_lines as f32;
        lpx(total.max(min).max(f32::from(m.line)))
    }
}

impl Element for MdEditorElement {
    type RequestLayoutState = ();
    type PrepaintState = Prepainted;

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
        _: &mut App,
    ) -> (LayoutId, ()) {
        let mut style = Style::default();
        style.size.width = relative(1.).into();
        let editor = self.editor.clone();
        let id = window.request_measured_layout(style, move |known, available, _, cx| {
            let width = known.width.unwrap_or(match available.width {
                AvailableSpace::Definite(w) => w,
                _ => px(600.),
            });
            let height = editor.update(cx, |e, cx| e.content_height(width, cx));
            size(width, height)
        });
        (id, ())
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) -> Prepainted {
        let (items, caret) = self
            .editor
            .update(cx, |e, cx| layout_frame(e, bounds, window, cx));
        let hitbox = window.insert_hitbox(bounds, HitboxBehavior::Normal);
        Prepainted {
            items,
            hitbox,
            caret,
        }
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        prepainted: &mut Prepainted,
        window: &mut Window,
        cx: &mut App,
    ) {
        let (focus, caret_on, accent) = {
            let e = self.editor.read(cx);
            (e.focus.clone(), e.caret_on, cx.global::<Tokens>().accent)
        };
        window.set_cursor_style(CursorStyle::IBeam, &prepainted.hitbox);
        for item in &mut prepainted.items {
            item.paint(window, cx);
        }
        if focus.is_focused(window)
            && caret_on
            && let Some(caret) = prepainted.caret
        {
            window.paint_quad(fill(caret, accent));
        }
        window.handle_input(
            &focus,
            ElementInputHandler::new(bounds, self.editor.clone()),
            cx,
        );
        if focus.is_focused(window) {
            window.invalidate_character_coordinates();
        }
        let hitbox = prepainted.hitbox.clone();
        let editor = self.editor.clone();
        window.on_mouse_event(move |ev: &MouseDownEvent, phase, window, cx| {
            if phase == DispatchPhase::Bubble
                && ev.button == MouseButton::Left
                && hitbox.is_hovered(window)
            {
                editor.update(cx, |e, cx| e.mouse_down(ev, window, cx));
            }
        });
        let editor = self.editor.clone();
        window.on_mouse_event(move |ev: &MouseMoveEvent, phase, window, cx| {
            if phase == DispatchPhase::Bubble && ev.pressed_button == Some(MouseButton::Left) {
                editor.update(cx, |e, cx| e.mouse_drag(ev.position, window, cx));
            }
        });
        let editor = self.editor.clone();
        window.on_mouse_event(move |ev: &MouseUpEvent, phase, _, cx| {
            if phase == DispatchPhase::Bubble && ev.button == MouseButton::Left {
                editor.update(cx, |e, cx| e.mouse_up(cx));
            }
        });
    }
}

/// How far `c` moves to stand inside `view`, `margin` past the edge it was
/// beyond.
fn into_view(c: Bounds<Pixels>, view: Bounds<Pixels>, margin: Pixels) -> Pixels {
    if c.top() < view.top() {
        view.top() - c.top() + margin
    } else if c.bottom() > view.bottom() {
        view.bottom() - c.bottom() - margin
    } else {
        Pixels::ZERO
    }
}

/// Lays out the blocks in view at `bounds` and returns their elements,
/// prepainted, and the caret's bounds.
fn layout_frame(
    e: &mut MdEditor,
    bounds: Bounds<Pixels>,
    window: &mut Window,
    cx: &mut gpui::Context<MdEditor>,
) -> (Vec<AnyElement>, Option<Bounds<Pixels>>) {
    let started = super::timing().then(std::time::Instant::now);
    let active = e.prepare(cx);
    e.parse_if_stale(cx);
    let (kit, style_key, t) = e.kit(cx);
    let m = metrics(&kit, e.document);
    let generation = e.draft.generation();
    let focused = e.focus.is_focused(window);
    let width = bounds.size.width;
    let w = f32::from(width);
    let wk = w.round() as u32;
    let colors = Colors {
        syntax: t.text_tertiary,
        link: t.accent,
        quote: t.text_secondary,
    };
    let base_rcx = kit.context(&Default::default());
    let sel = e.draft.selection().range();
    let mask = window.content_mask().bounds;
    let over = mask.size.height;
    let (vis_top, vis_bottom) = (mask.top() - over, mask.bottom() + over);

    // What to keep in place: the caret's block if it was on screen, else
    // the first block that was (content coordinates, last frame).
    let anchor = {
        let view = e.view.borrow();
        let f = &view.frame;
        (f.generation == generation && f.width == w)
            .then(|| {
                let top = f.bounds.top();
                let in_view = |fb: &&FrameBlock| {
                    fb.bounds.bottom() > mask.top() && fb.bounds.top() < mask.bottom()
                };
                f.blocks
                    .iter()
                    .filter(in_view)
                    .find(|fb| fb.range.start <= sel.start && sel.start <= fb.range.end)
                    .or_else(|| f.blocks.iter().find(in_view))
                    .map(|fb| (fb.range.start, f32::from(fb.bounds.top() - top)))
            })
            .flatten()
    };

    let text = e.draft.text();
    let Some(chunks) = e.draft.chunks_now() else {
        return (Vec::new(), None);
    };
    let mut view = e.view.borrow_mut();
    type Item = (
        AnyElement,
        Point<Pixels>,
        Bounds<Pixels>,
        ViewBlock,
        Vec<(u64, LeafMap)>,
        bool,
    );
    let mut items: Vec<Item> = Vec::new();
    let mut decorations: HashMap<u64, Vec<(Range<usize>, gpui::Hsla)>> = HashMap::new();
    let mut next_key = 1u64;
    let mut y = 0f32;
    let head = e.draft.selection().head;
    let mut caret_estimate: Option<(Pixels, Pixels)> = None;
    for i in 0..view.list.len() {
        let is_active = active.contains(&i);
        let guess = {
            let b = &view.list[i];
            y += f32::from(gap_above(&view.list, i, &m));
            let cached = if is_active {
                view.active_height(b, wk)
            } else {
                b.height.get().filter(|(at, _)| *at == wk).map(|(_, h)| h)
            };
            cached.unwrap_or_else(|| estimate(b, w, &m))
        };
        let top = bounds.top() + lpx(y);
        if top + lpx(guess) < vis_top || top > vis_bottom {
            // The caret's block, not laid out: where it should be.
            let b = &view.list[i];
            if b.range.start <= head && head <= b.range.end {
                caret_estimate = Some((top, top + lpx(guess)));
            }
            y += guess;
            continue;
        }
        let b = view.list[i].clone();
        let b = &b;
        let indent = m.indent * f32::from(b.depth);
        let mut leaves = Vec::new();
        let el = if is_active || b.plain || always_source(b.kind) {
            let comp = e
                .ime
                .as_ref()
                .filter(|c| is_active && b.range.start <= c.at && c.at <= b.range.end)
                .map(|c| (c.at, c.text.as_str()));
            let leaf = blocks::source_leaf(text, chunks, b, comp, &colors);
            let key = next_key;
            next_key += 1;
            let map = LeafMap::Shown(leaf.shown.clone(), leaf.composition);
            // The selection, painted behind the text.
            if sel.end > sel.start && sel.start <= b.range.end && sel.end >= b.range.start {
                let a = map.to_leaf(sel.start.max(b.range.start));
                let z = map.to_leaf(sel.end.min(b.range.end));
                if a < z {
                    decorations.insert(key, vec![(a..z, t.selection)]);
                }
            }
            leaves.push((key, map));
            let para = leaf.paragraph.with_leaf_key(key);
            let node = match b.kind {
                BlockKind::Heading(level) if !b.plain => BlockNode::Heading {
                    level,
                    children: para,
                    span: None,
                },
                _ => BlockNode::Paragraph(para),
            };
            let rcx: RenderContext = base_rcx
                .clone()
                .with_foreground_ranges(key, leaf.foreground);
            let flow = FlowPosition::at(&[&node], 0, true);
            let el = node.render(0, flow, &rcx, window, cx);
            let el = div().w_full().pl(indent).child(el);
            if mono(b.kind) && !b.plain {
                // Lines as written, so a table's pipes line up as Claude
                // Code padded them: a wide one scrolls inside its block.
                gpui::InteractiveElement::id(
                    div(),
                    ElementId::NamedInteger("md-source".into(), b.range.start as u64),
                )
                .w_full()
                .overflow_x_scroll()
                .child(
                    el.font_family(FONT_MONO)
                        .text_size(px(type_scale::CODE.size))
                        .line_height(px(type_scale::CODE.line))
                        .whitespace_nowrap()
                        .when(b.kind != BlockKind::Table, |d| {
                            d.bg(t.bg_sunken)
                                .rounded(px(RADIUS_MD))
                                .px(px(12.))
                                .py(px(8.))
                        }),
                )
                .into_any_element()
            } else {
                el.into_any_element()
            }
        } else {
            let r = view.rendered(text, b, style_key, |src| kit.parse(src));
            match &r.nodes {
                Some((nodes, facts)) => {
                    let rcx = kit.context(facts);
                    let refs: Vec<&BlockNode> = nodes.iter().collect();
                    let mut leaf_ix = 0;
                    let mut children = Vec::new();
                    for (k, node) in nodes.iter().enumerate() {
                        let keyed = blocks::keyed(node, &mut || {
                            let key = next_key;
                            next_key += 1;
                            if let Some(points) = r.leaves.get(leaf_ix) {
                                leaves
                                    .push((key, LeafMap::Rendered(points.clone(), b.range.start)));
                            }
                            leaf_ix += 1;
                            key
                        });
                        let flow = FlowPosition::at(&refs, k, k + 1 == nodes.len()).first(k == 0);
                        children.push(keyed.render(k, flow, &rcx, window, cx));
                    }
                    // An id of its own: blocks parsed one by one keep the
                    // scroll and focus of their tables, code and boxes
                    // under the same keys.
                    gpui::InteractiveElement::id(div(), ("md-block", b.range.start))
                        .w_full()
                        .pl(indent)
                        .children(children)
                        .into_any_element()
                }
                None => {
                    let leaf = blocks::source_leaf(text, chunks, b, None, &colors);
                    let key = next_key;
                    next_key += 1;
                    leaves.push((key, LeafMap::Shown(leaf.shown.clone(), None)));
                    let node = BlockNode::Paragraph(leaf.paragraph.with_leaf_key(key));
                    let flow = FlowPosition::at(&[&node], 0, true);
                    div()
                        .w_full()
                        .child(node.render(0, flow, &base_rcx, window, cx))
                        .into_any_element()
                }
            }
        };
        let mut el = el;
        let measured = el.layout_as_root(
            size(AvailableSpace::Definite(width), AvailableSpace::MinContent),
            window,
            cx,
        );
        let h = f32::from(measured.height);
        if is_active {
            view.set_active_height(b, wk, h);
        } else {
            b.height.set(Some((wk, h)));
        }
        let origin = point(bounds.left(), bounds.top() + lpx(y));
        let block_bounds = Bounds::new(origin, size(width, measured.height));
        items.push((el, origin, block_bounds, b.clone(), leaves, is_active));
        y += h;
    }

    // Keep the anchored block where it was.
    let mut shift = 0f32;
    if let Some((start, old_top)) = anchor
        && let Some((_, _, bb, _, _, _)) = items.iter().find(|it| it.3.range.start == start)
    {
        let delta = f32::from(bb.top() - bounds.top()) - old_top;
        if delta.abs() > 0.5 {
            let mut offset = e.scroll.offset();
            let wanted = f32::from(offset.y) - delta;
            let applied = wanted.min(0.) - f32::from(offset.y);
            offset.y = lpx(wanted.min(0.));
            e.scroll.set_offset(offset);
            shift = -applied;
            window.refresh();
        }
    }
    let shift = lpx(-shift);

    let mut placed: Vec<(AnyElement, Point<Pixels>)> = Vec::with_capacity(items.len());
    let mut frame_blocks = Vec::with_capacity(items.len());
    let mut leaf_maps: HashMap<u64, LeafMap> = HashMap::new();
    for (el, origin, bb, b, leaves, is_active) in items {
        let origin = point(origin.x, origin.y + shift);
        frame_blocks.push(FrameBlock {
            range: b.range.clone(),
            bounds: Bounds::new(origin, bb.size),
            leaves: leaves.iter().map(|(k, _)| *k).collect(),
            active: is_active,
            task: b.task,
            indent: m.indent * f32::from(b.depth),
        });
        for (k, map) in leaves {
            leaf_maps.insert(k, map);
        }
        placed.push((el, origin));
    }
    // An empty note editor shows its placeholder.
    if text.is_empty()
        && let Some(placeholder) = e.placeholder.clone()
    {
        let mut el = div()
            .text_color(t.text_tertiary)
            .child(placeholder)
            .into_any_element();
        el.layout_as_root(
            size(AvailableSpace::Definite(width), AvailableSpace::MinContent),
            window,
            cx,
        );
        placed.push((el, bounds.origin));
    }
    let (_, geometry) = collect_leaf_geometry(decorations, || {
        for (el, origin) in &mut placed {
            el.prepaint_at(*origin, window, cx);
        }
    });
    let mut frame = blocks::Frame {
        blocks: frame_blocks,
        leaves: HashMap::new(),
        caret: None,
        generation,
        bounds: Bounds::new(point(bounds.left(), bounds.top() + shift), bounds.size),
        width: w,
    };
    for (k, map) in leaf_maps {
        if let Some(g) = geometry.get(&k) {
            frame.leaves.insert(
                k,
                FrameLeaf {
                    geometry: g.clone(),
                    map,
                },
            );
        }
    }
    // The caret: in the active block that holds it, after a composition's
    // selection when one is being typed.
    let head = e.draft.selection().head;
    let caret_at = e
        .ime
        .as_ref()
        .map(|c| (c.at, c.selected.as_ref().map_or(c.text.len(), |s| s.end)));
    let caret = frame
        .blocks
        .iter()
        .filter(|fb| fb.active && fb.range.start <= head && head <= fb.range.end)
        .find_map(|fb| {
            let k = fb.leaves.first()?;
            let leaf = frame.leaves.get(k)?;
            let idx = match (&leaf.map, caret_at) {
                (LeafMap::Shown(_, Some((c, _))), Some((_, within))) => c + within,
                _ => leaf.map.to_leaf(head),
            };
            let p = leaf.geometry.position_for_caret(Caret::new(idx));
            Some((p, leaf.geometry.line_height()))
        });
    frame.caret = caret;
    let caret_bounds = caret.map(|(p, h)| Bounds::new(p, size(px(2.), h)));
    // Bring the caret into view after a key; a caret far off screen is
    // brought to where its block should be, then placed once laid out.
    let target = caret_bounds.or_else(|| {
        caret_estimate
            .map(|(top, bottom)| Bounds::new(point(bounds.left(), top), size(width, bottom - top)))
    });
    if e.reveal && focused {
        e.reveal = caret_bounds.is_none() && target.is_some();
        if let Some(c) = target {
            // In a region of the page the field's own scroll brings the
            // caret into the field, and the region's the field's part
            // that holds it: a field can be taller than its region.
            let outer = e.outer_scroll.clone().filter(|_| e.own_scroll);
            let field = match &outer {
                Some(_) => e.scroll.bounds(),
                None => mask,
            };
            let mut offset = e.scroll.offset();
            let wanted = into_view(c, field, m.line);
            let mut moved = wanted;
            if outer.is_some() {
                // What it can scroll, so that the region knows where the
                // caret lands: the last line has no margin below it.
                let least = -e.scroll.max_offset().y;
                moved = (offset.y + wanted).max(least).min(lpx(0.)) - offset.y;
            }
            if moved != Pixels::ZERO {
                offset.y = (offset.y + moved).min(lpx(0.));
                e.scroll.set_offset(offset);
                window.refresh();
            }
            if let Some(outer) = outer {
                let c = c + point(Pixels::ZERO, moved);
                let mut o = outer.offset();
                let y = (o.y + into_view(c, outer.bounds(), Pixels::ZERO))
                    .max(-outer.max_offset().y)
                    .min(lpx(0.));
                let scrolled = y != o.y;
                if scrolled {
                    o.y = y;
                    outer.set_offset(o);
                    window.refresh();
                }
                // Measured again where it landed: the lengths of a text
                // just set are known a frame later.
                if (scrolled || wanted != Pixels::ZERO) && e.reveal_again > 0 {
                    e.reveal_again -= 1;
                    e.reveal = true;
                }
            }
        }
        if !e.reveal {
            e.reveal_again = super::REVEAL_AGAIN;
        }
    }
    drop(view);
    if let Some(t) = started {
        let view = e.view.borrow();
        super::timing_line(format_args!(
            "md-editor: frame {:.3} ms ({} of {} blocks laid out, {} chunks{})",
            t.elapsed().as_secs_f64() * 1000.,
            frame.blocks.len(),
            view.list.len(),
            chunks.list.len(),
            if chunks.is_fresh() {
                ""
            } else {
                ", some stale"
            },
        ));
    }
    e.view.borrow_mut().frame = frame;
    e.render_off_thread(&kit, cx);
    let elements = placed.into_iter().map(|(el, _)| el).collect();
    (elements, caret_bounds)
}

// ---- hit testing and caret moves, on the last frame ----

impl MdEditor {
    /// The source offset under `at` (window coordinates), from the last
    /// frame: the nearest leaf's character, else a line of the block.
    pub(crate) fn offset_at(&self, at: Point<Pixels>) -> Option<usize> {
        if !self.frame_current() {
            return None;
        }
        let view = self.view.borrow();
        let f = &view.frame;
        let fb = f.blocks.iter().min_by(|a, b| {
            dist_y(at, a.bounds)
                .partial_cmp(&dist_y(at, b.bounds))
                .unwrap_or(std::cmp::Ordering::Equal)
        })?;
        offset_in(f, fb, at, self.draft.text())
    }

    fn mouse_down(
        &mut self,
        ev: &MouseDownEvent,
        window: &mut Window,
        cx: &mut gpui::Context<Self>,
    ) {
        // A link opens with `Mod` held: the caret stays.
        if ev.modifiers.secondary(cx) {
            return;
        }
        self.focus(window, cx);
        self.menu = None;
        self.popover = None;
        // A task box of a rendered item toggles (one byte, one undo step).
        let task = if self.frame_current() {
            let view = self.view.borrow();
            view.frame.blocks.iter().find_map(|fb| {
                let in_box = !fb.active
                    && fb.bounds.contains(&ev.position)
                    && ev.position.x < fb.bounds.left() + fb.indent + metrics_indent(self.document);
                in_box.then_some(fb.task).flatten()
            })
        } else {
            None
        };
        if let Some(at) = task {
            self.command(acta_editor::Command::ToggleTask(at), cx);
            return;
        }
        let Some(at) = self.offset_at(ev.position) else {
            return;
        };
        let text = self.draft.text();
        let (range, unit) = match ev.click_count {
            2 => (acta_editor::view::word_at(text, at), 2),
            n if n >= 3 => {
                let ls = acta_editor::text::line_start(text, at);
                (ls..acta_editor::text::line_end(text, at), 3)
            }
            _ => (at..at, 1),
        };
        let sel = self.draft.selection();
        let selection = if ev.modifiers.shift && unit == 1 {
            acta_editor::Selection::new(sel.anchor, at)
        } else {
            acta_editor::Selection::new(range.start, range.end)
        };
        self.drag = Some(super::Drag {
            anchor: range,
            unit,
        });
        self.select(selection, false, cx);
        self.bubble = false;
    }

    fn mouse_drag(&mut self, at: Point<Pixels>, _: &mut Window, cx: &mut gpui::Context<Self>) {
        let Some(drag) = self.drag.clone() else {
            return;
        };
        let Some(off) = self.offset_at(at) else {
            return;
        };
        let text = self.draft.text();
        let (lo, hi) = match drag.unit {
            2 => {
                let w = acta_editor::view::word_at(text, off);
                (w.start, w.end)
            }
            3 => (
                acta_editor::text::line_start(text, off),
                acta_editor::text::line_end(text, off),
            ),
            _ => (off, off),
        };
        let selection = if off < drag.anchor.start {
            acta_editor::Selection::new(drag.anchor.end, lo)
        } else {
            acta_editor::Selection::new(drag.anchor.start, hi.max(drag.anchor.end))
        };
        if selection != self.draft.selection() {
            self.draft.set_selection(selection);
            self.reveal = true;
            cx.notify();
        }
    }

    fn mouse_up(&mut self, cx: &mut gpui::Context<Self>) {
        if self.drag.take().is_some() {
            // The bubble follows a pointer selection (components-editor.md 5,
            // Selection bubble).
            self.bubble = !self.draft.selection().is_empty();
            cx.notify();
        }
    }
}

fn metrics_indent(document: bool) -> Pixels {
    px(markdown_view::block_gaps(document).2)
}

fn dist_y(at: Point<Pixels>, b: Bounds<Pixels>) -> f32 {
    if at.y < b.top() {
        f32::from(b.top() - at.y)
    } else if at.y > b.bottom() {
        f32::from(at.y - b.bottom())
    } else {
        0.
    }
}

fn dist_x(at: Point<Pixels>, b: Bounds<Pixels>) -> f32 {
    if at.x < b.left() {
        f32::from(b.left() - at.x)
    } else if at.x > b.right() {
        f32::from(at.x - b.right())
    } else {
        0.
    }
}

/// The offset under `at` in frame block `fb`.
fn offset_in(f: &blocks::Frame, fb: &FrameBlock, at: Point<Pixels>, text: &str) -> Option<usize> {
    let leaf = fb
        .leaves
        .iter()
        .filter_map(|k| f.leaves.get(k))
        .min_by(|a, b| {
            let ka = (
                dist_y(at, a.geometry.bounds()),
                dist_x(at, a.geometry.bounds()),
            );
            let kb = (
                dist_y(at, b.geometry.bounds()),
                dist_x(at, b.geometry.bounds()),
            );
            ka.partial_cmp(&kb).unwrap_or(std::cmp::Ordering::Equal)
        });
    if let Some(leaf) = leaf {
        let idx = leaf.geometry.index_for_position(at);
        let off = leaf.map.to_source(idx).min(text.len());
        return Some(acta_editor::text::floor_boundary(text, off));
    }
    // No text leaf (code, a table, an image): the line at that height.
    let src = text.get(fb.range.clone())?;
    let lines = src.lines().count().max(1);
    let frac = f32::from(at.y - fb.bounds.top()) / f32::from(fb.bounds.size.height).max(1.);
    let line = ((frac.clamp(0., 0.999)) * lines as f32) as usize;
    let mut off = fb.range.start;
    for _ in 0..line {
        match acta_editor::text::next_line_start(text, off) {
            Some(n) if n <= fb.range.end => off = n,
            _ => break,
        }
    }
    Some(off)
}

/// The caret's point in the last frame (window coordinates), or the
/// editor's corner.
pub(crate) fn caret_point(e: &MdEditor, _: &Window) -> Point<Pixels> {
    let view = e.view.borrow();
    match view.frame.caret {
        Some((p, h)) => point(p.x, p.y + h),
        None => view.frame.bounds.origin,
    }
}

/// The offset of a vertical move from the caret, and the goal column it
/// keeps (components-editor.md 5: vertical movement keeps the caret's
/// horizontal position across blocks of different layout).
pub(crate) fn vertical(e: &MdEditor, dir: Dir, window: &Window) -> (usize, Pixels) {
    let view = e.view.borrow();
    let f = &view.frame;
    let text = e.draft.text();
    let head = e.draft.selection().head;
    let laid_out = f.caret.filter(|_| f.generation == e.draft.generation());
    let Some((p, h)) = laid_out else {
        // Not laid out (or laid out for the text before an edit): by
        // source lines.
        let target = match dir {
            Dir::Up | Dir::PageUp => {
                let ls = acta_editor::text::line_start(text, head);
                if ls == 0 {
                    0
                } else {
                    acta_editor::text::line_start(text, ls - 1)
                }
            }
            _ => acta_editor::text::next_line_start(text, head).unwrap_or(text.len()),
        };
        return (target, lpx(0.));
    };
    let x = e.goal_x.unwrap_or(p.x);
    let page = window.content_mask().bounds.size.height.max(h * 4.);
    let y = match dir {
        Dir::Up => p.y - h * 0.5,
        Dir::Down => p.y + h * 1.5,
        Dir::PageUp => p.y - page,
        _ => p.y + h + page,
    };
    let up = matches!(dir, Dir::Up | Dir::PageUp);
    let target = point(x, y);
    // The nearest block on that side of the caret.
    let fb = f
        .blocks
        .iter()
        .filter(|fb| {
            if up {
                fb.bounds.top() < p.y
            } else {
                fb.bounds.bottom() > p.y + h
            }
        })
        .min_by(|a, b| {
            dist_y(target, a.bounds)
                .partial_cmp(&dist_y(target, b.bounds))
                .unwrap_or(std::cmp::Ordering::Equal)
        });
    let at = match fb {
        Some(fb) => {
            let inside = point(
                x,
                y.clamp(fb.bounds.top() + px(1.), fb.bounds.bottom() - px(1.)),
            );
            offset_in(f, fb, inside, text).unwrap_or(head)
        }
        None if up => 0,
        None => text.len(),
    };
    // Nothing on that side within the frame: the text's edge.
    let at = if at == head {
        if up { 0 } else { text.len() }
    } else {
        at
    };
    (at, x)
}

/// The start or end of the caret's visual line.
pub(crate) fn line_edge(e: &MdEditor, dir: Dir, _: &Window) -> usize {
    let view = e.view.borrow();
    let f = &view.frame;
    let text = e.draft.text();
    let head = e.draft.selection().head;
    let logical = || match dir {
        Dir::LineStart => acta_editor::text::line_start(text, head),
        _ => acta_editor::text::line_end(text, head),
    };
    let laid_out = f.caret.filter(|_| f.generation == e.draft.generation());
    let Some((p, h)) = laid_out else {
        return logical();
    };
    let fb = f
        .blocks
        .iter()
        .find(|fb| fb.active && fb.range.start <= head && head <= fb.range.end);
    let Some(fb) = fb else {
        return logical();
    };
    let x = match dir {
        Dir::LineStart => fb.bounds.left() - px(1000.),
        _ => fb.bounds.right() + px(1000.),
    };
    offset_in(f, fb, point(x, p.y + h * 0.5), text).unwrap_or_else(logical)
}

#[cfg(test)]
mod tests {
    use super::*;
    use acta_editor::chunks::Chunks;

    /// The gap above each block of `text`, in pixels.
    fn gaps(text: &str, document: bool) -> Vec<f32> {
        let mut view = super::super::blocks::View::default();
        view.sync(text, &Chunks::build(text), 0);
        let (gap, tight, indent) = markdown_view::block_gaps(document);
        let m = Metrics {
            document,
            body: 15.,
            line: px(24.),
            gap: px(gap),
            tight: px(tight),
            indent: px(indent),
        };
        (0..view.list.len())
            .map(|i| f32::from(gap_above(&view.list, i, &m)))
            .collect()
    }

    /// The gaps reading gives (typography.md 3.3): the text does not move
    /// when it opens for editing.
    #[test]
    fn the_gaps_are_those_of_reading() {
        for (text, short, document) in [
            ("a\n\nb\n", [0., 12.].as_slice(), [0., 16.].as_slice()),
            // A tight list, its nested one, and what follows.
            (
                "a\n\n- b\n- c\n  - d\n  - e\n- f\n\ng\n",
                &[0., 12., 4., 4., 4., 4., 12.],
                &[0., 16., 6., 6., 6., 6., 16.],
            ),
            // One blank line makes the whole list loose, not its nested one.
            (
                "- b\n- c\n  - d\n  - e\n\n- f\n",
                &[0., 12., 12., 4., 12.],
                &[0., 16., 16., 6., 16.],
            ),
            // A rule keeps 16, also under a heading.
            ("a\n\n---\n\nb\n", &[0., 16., 16.], &[0., 16., 16.]),
            ("a\n\n### h\n\n---\n", &[0., 24., 16.], &[0., 24., 16.]),
            // The ends of a quote and what is in an item are flush.
            (
                "a\n\n> ## h\n> t\n>\n> ## h\n\nb\n",
                &[0., 12., 8., 24., 12.],
                &[0., 16., 12., 32., 16.],
            ),
            ("> ## h\n", &[0.], &[0.]),
            ("- a\n  - b\n\n  ## h\n", &[0., 12., 12.], &[0., 16., 16.]),
            // The paragraphs of a quote in a tight item.
            (
                "- a\n  - b\n  > q\n  >\n  > r\n",
                &[0., 4., 4., 12.],
                &[0., 6., 6., 16.],
            ),
        ] {
            assert_eq!(gaps(text, false), short, "{text:?}");
            assert_eq!(gaps(text, true), document, "{text:?} in a document");
        }
    }
}
