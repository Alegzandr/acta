//! Acta's vendored UI layer (ADR 0017): the parts of Longbridge's `gpui-base`
//! 0.10.0 and `gpui-component` 0.10.0 that Acta uses, ported to the official
//! GPUI. See `README.md` and `NOTICE`.
//!
//! `acta_ui::base` mirrors `gpui_base` and `acta_ui::component` mirrors
//! `gpui_component`, so a path under `gpui_kit::base` or `gpui_kit::component`
//! keeps its shape here.

// Vendored code: items the dropped modules used stay in place rather than
// being cut out of the kept ones (see README.md).
#![allow(dead_code)]

mod assets;
pub mod base;
pub mod component;

pub use assets::Assets;

// `rust_i18n::t!` resolves its translation function at the crate root.
rust_i18n::i18n!("locales", fallback = "en");

use std::{cell::RefCell, rc::Rc};

use gpui::{
    AnyWindowHandle, App, AppContext as _, Entity, Render, Result, Task, Window, WindowOptions,
};

/// Initializes the vendored layers: what `gpui_kit::init` did for them (the
/// theme global, the input key bindings, and the state the kept components
/// register). Call it once, before opening a window.
pub fn init(cx: &mut App) {
    component::init(cx);
}

/// Opens a window whose root is a [`base::Root`] around the view `build`
/// returns, as `gpui_kit::open_window` did (adapted from gpui-kit 0.10.0): the
/// root hosts the dialogs, popovers and input overlays of the components.
///
/// GPUI 0.3.0 opens windows asynchronously, so this returns a task that
/// resolves to the window and the application view once the window exists.
/// Dropping the task before then cancels the request. Call [`init`] first.
pub fn open_window<V: Render>(
    options: WindowOptions,
    cx: &mut App,
    build: impl FnOnce(&mut Window, &mut App) -> Entity<V> + 'static,
) -> Task<Result<(AnyWindowHandle, Entity<V>)>> {
    let built = Rc::new(RefCell::new(None));
    let opening = cx.open_window(options, {
        let built = built.clone();
        move |window, cx| {
            let view = build(window, cx);
            *built.borrow_mut() = Some(view.clone());
            cx.new(|cx| base::Root::new(view, window, cx))
        }
    });
    cx.spawn(async move |_| {
        let window = opening.await?;
        let view = built
            .borrow_mut()
            .take()
            .expect("open_window ran its build closure");
        Ok((window.into(), view))
    })
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use gpui::{
        AppContext as _, Context, IntoElement, ParentElement as _, Render, TestAppContext, Window,
        div,
    };

    use crate::base::text::{
        MarkdownExtensions,
        editor_host::{BlockNode, parse_markdown},
    };

    /// The parser acta-app's Markdown view and editor are built on: a heading
    /// and a paragraph with a bold run come back as the two blocks, with the
    /// emphasis as a mark over the right bytes.
    #[test]
    fn editor_host_parses_markdown_into_blocks() {
        let blocks = parse_markdown(
            "# Notes\n\nWritten by **Alexandre**.",
            Arc::new(MarkdownExtensions::default()),
        )
        .unwrap();
        let blocks: Vec<&BlockNode> = match blocks.as_slice() {
            [BlockNode::Root { children, .. }] => children.iter().collect(),
            other => other.iter().collect(),
        };
        let [
            BlockNode::Heading {
                level, children, ..
            },
            BlockNode::Paragraph(paragraph),
        ] = blocks.as_slice()
        else {
            panic!("expected a heading and a paragraph, got {blocks:?}");
        };
        assert_eq!(*level, 1);
        let heading: String = children.children().iter().map(|n| n.text()).collect();
        assert_eq!(heading, "Notes");

        let inline = paragraph.children();
        let text: String = inline.iter().map(|n| n.text()).collect();
        assert_eq!(text, "Written by Alexandre.");
        let bold: Vec<&str> = inline
            .iter()
            .flat_map(|n| {
                n.mark_runs()
                    .iter()
                    .filter(|(_, mark)| mark.bold)
                    .map(move |(range, _)| &n.text()[range.clone()])
            })
            .collect();
        assert_eq!(bold, ["Alexandre"]);
    }

    struct Hello;

    impl Render for Hello {
        fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
            div().child("Hello, Alexandre")
        }
    }

    /// The window opens with a `Root` around the view, and the task hands
    /// back the view the builder made.
    #[gpui::test]
    async fn open_window_wraps_the_view_in_a_root(cx: &mut TestAppContext) {
        let opening = cx.update(|cx| {
            crate::init(cx);
            crate::open_window(Default::default(), cx, |_, cx| cx.new(|_| Hello))
        });
        let (window, view) = opening.await.unwrap();
        let root = window
            .downcast::<crate::base::Root>()
            .expect("a Root window");
        cx.update(|cx| {
            root.update(cx, |root, _, _| {
                assert_eq!(root.view().entity_id(), view.entity_id());
            })
            .unwrap();
        });
    }
}
