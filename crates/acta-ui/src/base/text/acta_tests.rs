// Added for Acta (ADR 0017).
//! What Acta adds to the text view: the looks of links, code that opens
//! something, code in headings, heading places, the rows in view of a long
//! table, the task box and copying as plain text.
use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};

use gpui::{
    AppContext as _, Context, Entity, InteractiveElement as _, IntoElement, Modifiers,
    ParentElement as _, Pixels, Point, Render, ScrollHandle, StatefulInteractiveElement as _,
    Styled as _, TestAppContext, VisualTestContext, Window, div, hsla, point, px,
};

use super::{
    BlockRhythm, HeadingBounds, LinkLook, MarkdownExtensions, SelectionFormat, TaskBoxStyle,
    TextView, TextViewState, TextViewStyle,
    format::markdown,
    node::{BlockNode, NodeContext},
};
use crate::base::{TextSelection, TextSelectionLayer};

fn code_paths() -> MarkdownExtensions {
    MarkdownExtensions::default()
        .parser_revision(1)
        .code_link(|code| code.contains('/').then(|| code.to_string().into()))
}

fn parsed(source: &str) -> Vec<BlockNode> {
    let mut cx = NodeContext {
        markdown_extensions: Arc::new(code_paths()),
        ..NodeContext::default()
    };
    let document = markdown::parse(source, &mut cx).unwrap();
    document.blocks.as_ref().clone()
}

/// The links of the first paragraph of `source`: their text, address, look.
fn links(source: &str) -> Vec<(String, String, LinkLook)> {
    let blocks = parsed(source);
    let BlockNode::Paragraph(p) = &blocks[0] else {
        panic!("not a paragraph: {source}");
    };
    p.children
        .iter()
        .flat_map(|run| {
            run.marks.iter().filter_map(|(range, mark)| {
                let link = mark.link.as_ref()?;
                Some((
                    run.text[range.clone()].to_string(),
                    link.url.to_string(),
                    link.look,
                ))
            })
        })
        .collect()
}

#[test]
fn code_that_opens_something_is_a_quiet_link_outside_links() {
    assert_eq!(
        links("see `src/main.rs` and `code`"),
        [("src/main.rs".into(), "src/main.rs".into(), LinkLook::Quiet)]
    );
    // Inside a link, it is that link's text.
    assert_eq!(
        links("[**`src/main.rs`**](https://a.test)"),
        [(
            "src/main.rs".into(),
            "https://a.test".into(),
            LinkLook::Link
        )]
    );
}

#[test]
fn a_quiet_link_writes_only_its_code() {
    assert_eq!(parsed("`src/main.rs`")[0].to_markdown(), "`src/main.rs`");
}

#[test]
fn a_line_ending_in_code_is_a_space() {
    let text = |source: &str| match &parsed(source)[0] {
        BlockNode::Paragraph(p) => p.text(),
        _ => panic!(),
    };
    assert_eq!(text("`a\nb`"), "a b");
    assert_eq!(text("`a\r\nb`"), "a b");
    assert_eq!(text("`` a\n``"), "a");
}

struct Page {
    view: Entity<TextViewState>,
    scroll: ScrollHandle,
    headings: HeadingBounds,
    style: TextViewStyle,
    hook: Arc<AtomicUsize>,
    clicked: Arc<AtomicUsize>,
    toggled: Arc<AtomicUsize>,
    width: Pixels,
}

impl Render for Page {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        let (hook, clicked, toggled) = (
            self.hook.clone(),
            self.clicked.clone(),
            self.toggled.clone(),
        );
        let text = div()
            .id("page")
            .w(self.width)
            .h(px(400.))
            .text_size(px(16.))
            .line_height(px(20.))
            .overflow_y_scroll()
            .track_scroll(&self.scroll)
            .child(
                TextView::new(&self.view)
                    .selectable(true)
                    .selection_format(SelectionFormat::Source)
                    .style(self.style.clone())
                    .markdown_extensions(code_paths())
                    .heading_bounds(self.headings.clone())
                    .link(move |link, _| {
                        hook.fetch_add(1, Ordering::Relaxed);
                        let inert = link.url.starts_with("file:");
                        Some(if inert {
                            link.clone().look(LinkLook::Inert)
                        } else {
                            link.clone()
                        })
                    })
                    .on_link_click(move |_, _, _, _| {
                        clicked.fetch_add(1, Ordering::Relaxed);
                    })
                    .on_task_toggle(move |event, _, _| {
                        toggled.fetch_add(event.marker_range().start, Ordering::Relaxed);
                    }),
            );
        div().child(TextSelectionLayer).child(text)
    }
}

fn rhythm() -> BlockRhythm {
    BlockRhythm {
        heading_above: [px(24.); 6],
        heading_below: [px(8.); 6],
        first_heading: px(8.),
        list_indent: px(24.),
        item_gap: px(4.),
        rule_gap: px(16.),
        quote_rule: (hsla(0., 0., 0.5, 1.), px(2.)),
        column_max: px(344.),
        measure: None,
        heading_code: Some((px(3.), px(5.))),
        table_rules: true,
    }
}

fn task_look() -> TaskBoxStyle {
    let color = hsla(0., 0., 0.5, 1.);
    TaskBoxStyle {
        size: px(16.),
        radius: px(3.),
        border: color,
        checked: color,
        check_path: "icons/check.svg".into(),
        check_size: px(12.),
        check: color,
        hover: color,
        pressed: color,
        focus_ring: Vec::new(),
        done_text: color,
    }
}

fn draw(cx: &mut VisualTestContext) {
    cx.run_until_parked();
    cx.update(|window, cx| window.draw(cx).clear(cx));
}

fn page<'a>(source: &str, cx: &'a mut TestAppContext) -> (Entity<Page>, &'a mut VisualTestContext) {
    cx.update(crate::base::init);
    let (page, cx) = cx.add_window_view(|_, cx| Page {
        view: cx.new(|cx| TextViewState::markdown(source, cx)),
        scroll: ScrollHandle::new(),
        headings: HeadingBounds::default(),
        style: TextViewStyle::default()
            .with_rhythm(rhythm())
            .with_task_box(task_look()),
        hook: Default::default(),
        clicked: Default::default(),
        toggled: Default::default(),
        width: px(500.),
    });
    let cx: &mut VisualTestContext = cx;
    draw(cx);
    draw(cx);
    (page, cx)
}

fn click(at: Point<Pixels>, cx: &mut VisualTestContext) {
    cx.simulate_click(at, Modifiers::default());
}

fn long_table(rows: usize) -> String {
    let mut source = String::from("| Name | Link |\n| --- | --- |\n");
    for i in 0..rows {
        source.push_str(&format!("| row {i} | [link](https://a.test/{i}) |\n"));
    }
    source
}

/// How many links one frame draws.
fn drawn(page: &Entity<Page>, cx: &mut VisualTestContext) -> usize {
    let hook = page.read_with(cx, |page, _| page.hook.clone());
    page.update(cx, |_, cx| cx.notify());
    cx.run_until_parked();
    hook.store(0, Ordering::Relaxed);
    page.update(cx, |page, cx| {
        page.view.update(cx, |_, cx| cx.notify());
        cx.notify();
    });
    draw(cx);
    hook.load(Ordering::Relaxed)
}

#[gpui::test]
fn a_long_table_lays_out_the_rows_in_view(cx: &mut TestAppContext) {
    let (page, cx) = page(&format!("{}\nafter\n\n# End", long_table(300)), cx);
    let (view, scroll, headings) = page.read_with(cx, |page, _| {
        (
            page.view.clone(),
            page.scroll.clone(),
            page.headings.clone(),
        )
    });
    let height = view.read_with(cx, |state, _| state.bounds().size.height);
    assert!(height > px(300. * 20.), "{height:?}");
    let in_view = drawn(&page, cx);
    assert!((10..80).contains(&in_view), "{in_view}");
    assert_eq!(
        view.read_with(cx, |state, _| state.bounds().size.height),
        height
    );

    // Scrolled to the end, the last rows and what follows are in place.
    scroll.set_offset(point(px(0.), -(height - px(400.))));
    let in_view = drawn(&page, cx);
    assert!((10..80).contains(&in_view), "{in_view}");
    let start = view.read_with(cx, |state, _| state.source().find("# End").unwrap());
    let end = headings.get(start).unwrap();
    assert!(end.top() > px(300.) && end.bottom() <= px(401.), "{end:?}");

    // Another width measures again: here the rows wrap.
    page.update(cx, |page, cx| {
        page.width = px(90.);
        cx.notify();
    });
    for _ in 0..3 {
        draw(cx);
    }
    let narrow = view.read_with(cx, |state, _| state.bounds().size.height);
    assert!(narrow > height, "{narrow:?}");
    assert!(drawn(&page, cx) < 80);
}

#[gpui::test]
fn a_selection_lays_out_every_row_and_copies_both_ways(cx: &mut TestAppContext) {
    let source = format!("before\n\n{}\nafter", long_table(100));
    let (page, cx) = page(&source, cx);
    assert!(drawn(&page, cx) < 80);
    let (from, to) = (point(px(2.), px(10.)), point(px(490.), px(390.)));
    cx.simulate_mouse_down(from, gpui::MouseButton::Left, Modifiers::default());
    cx.simulate_mouse_move(to, gpui::MouseButton::Left, Modifiers::default());
    draw(cx);
    cx.simulate_mouse_up(to, gpui::MouseButton::Left, Modifiers::default());
    // A copy reads each row it goes over from its layout.
    assert!(drawn(&page, cx) >= 100);
    let (plain, copied) = cx.update(|window, cx| {
        (
            TextSelection::selected_plain_text(window, cx),
            TextSelection::selected_text(window, cx),
        )
    });
    assert!(
        plain.starts_with("before") && plain.contains("row 5 link"),
        "{plain}"
    );
    assert!(copied.contains("[link](https://a.test/5)"), "{copied}");
}

#[gpui::test]
fn an_inert_link_takes_no_click(cx: &mut TestAppContext) {
    let (page, cx) = page("[a](file:///etc)\n\n[b](https://b.test)\n\n`src/c`", cx);
    let clicked = page.read_with(cx, |page, _| page.clicked.clone());
    click(point(px(3.), px(10.)), cx);
    assert_eq!(clicked.load(Ordering::Relaxed), 0);
    click(point(px(3.), px(42.)), cx);
    assert_eq!(clicked.load(Ordering::Relaxed), 1);
    click(point(px(12.), px(74.)), cx);
    assert_eq!(clicked.load(Ordering::Relaxed), 2);
}

#[gpui::test]
fn a_task_box_reports_its_marker(cx: &mut TestAppContext) {
    let (page, cx) = page("- [ ] one\n- [x] two", cx);
    let toggled = page.read_with(cx, |page, _| page.toggled.clone());
    // The second box: at the left edge, on the second line.
    click(point(px(8.), px(34.)), cx);
    assert_eq!(toggled.load(Ordering::Relaxed), "- [ ] one\n- ".len());
}

#[test]
fn code_in_a_heading_follows_the_heading() {
    let blocks = parsed("# A `b`\n\n# A");
    let node_cx = NodeContext {
        style: Arc::new(TextViewStyle::default().with_rhythm(rhythm())),
        ..NodeContext::default()
    };
    let code = |block: &BlockNode| match block {
        BlockNode::Heading { children, .. } => {
            super::node::heading_code_context(children, px(20.), &node_cx)
        }
        _ => panic!(),
    };
    let own = code(&blocks[0]).unwrap();
    let style = own.style.inline_code_style();
    assert_eq!(style.text.font_size, Some(px(17.).into()));
    assert_eq!(style.size.height, Some(px(22.).into()));
    assert!(code(&blocks[1]).is_none());
}
