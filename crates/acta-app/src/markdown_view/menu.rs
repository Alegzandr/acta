//! The context menu of rendered text (docs/design/components-editor.md 5,
//! Links and Copying from rendered text): a link's address, and the
//! selection as Markdown or as it reads. What it copies is taken when it
//! opens.

use acta_ui::base::TextSelection;
use gpui::{
    AnyElement, App, ClipboardItem, Entity, FocusHandle, InteractiveElement as _, IntoElement as _,
    KeyDownEvent, ParentElement as _, Pixels, Point, SharedString, StatefulInteractiveElement as _,
    WeakEntity, Window, anchored, deferred,
};

use super::policy::{self, LinkTarget};
use super::{Links, ViewState, open_link};
use crate::i18n::{Key, text};
use crate::settings;
use crate::theme::Tokens;
use crate::zoom::px;

pub(super) struct TextMenu {
    at: Point<Pixels>,
    items: Vec<Item>,
    highlighted: Option<usize>,
    focus: FocusHandle,
    /// Where the focus was.
    back: Option<FocusHandle>,
    links: Links,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum Item {
    Open(SharedString),
    /// Puts the string on the clipboard.
    Copy(Key, String),
}

impl Item {
    fn label(&self) -> Key {
        match self {
            Item::Open(_) => Key::MdOpenLink,
            Item::Copy(key, _) => *key,
        }
    }
}

/// The items over `link`, if any, with a selection reading `source` in
/// Markdown and `plain` as shown.
pub(super) fn items(link: Option<&SharedString>, source: String, plain: String) -> Vec<Item> {
    let mut items = Vec::new();
    if let Some(url) = link {
        if policy::classify_link(url) != LinkTarget::Blocked {
            items.push(Item::Open(url.clone()));
        }
        items.push(Item::Copy(Key::MdCopyLink, url.to_string()));
    }
    if !source.is_empty() {
        items.push(Item::Copy(Key::MdCopy, source));
        items.push(Item::Copy(Key::MdCopyPlain, plain));
    }
    items
}

/// Opens the menu at `at`, over `link` when the pointer is on one.
pub(super) fn open_menu(
    links: &Links,
    link: Option<SharedString>,
    at: Point<Pixels>,
    window: &mut Window,
    cx: &mut App,
) {
    let (source, plain) = if TextSelection::has_selection(window, cx) {
        (
            TextSelection::selected_text(window, cx),
            TextSelection::selected_plain_text(window, cx),
        )
    } else {
        Default::default()
    };
    let items = items(link.as_ref(), source, plain);
    if items.is_empty() {
        return;
    }
    let back = window.focused(cx);
    let focus = cx.focus_handle();
    window.focus(&focus, cx);
    let links = links.clone();
    let _ = links.state.clone().update(cx, |s, cx| {
        s.menu = Some(TextMenu {
            at,
            items,
            highlighted: None,
            focus,
            back,
            links,
        });
        cx.notify();
    });
}

/// Closes the menu; the focus goes back where it was unless a press moved
/// it (`refocus` false).
fn close(state: &WeakEntity<ViewState>, refocus: bool, window: &mut Window, cx: &mut App) {
    let menu = state
        .update(cx, |s, cx| {
            cx.notify();
            s.menu.take()
        })
        .ok()
        .flatten();
    if let Some(back) = menu.and_then(|m| m.back)
        && refocus
    {
        window.focus(&back, cx);
    }
}

fn choose(state: &WeakEntity<ViewState>, index: usize, window: &mut Window, cx: &mut App) {
    let chosen = state.upgrade().and_then(|state| {
        let menu = state.read(cx).menu.as_ref()?;
        Some((menu.items.get(index)?.clone(), menu.at, menu.links.clone()))
    });
    close(state, true, window, cx);
    match chosen {
        Some((Item::Open(url), at, links)) => open_link(&links, &url, true, at, window, cx),
        Some((Item::Copy(_, copied), ..)) => {
            cx.write_to_clipboard(ClipboardItem::new_string(copied));
        }
        None => {}
    }
}

/// The highlighted row after `key`, of `count`.
pub(super) fn step(key: &str, at: Option<usize>, count: usize) -> Option<usize> {
    let last = count.checked_sub(1)?;
    match key {
        "down" => Some(at.map_or(0, |i| if i >= last { 0 } else { i + 1 })),
        "up" => Some(at.map_or(last, |i| if i == 0 { last } else { i - 1 })),
        "home" => Some(0),
        "end" => Some(last),
        _ => None,
    }
}

/// The open menu.
pub(super) fn text_menu(state: &Entity<ViewState>, t: &Tokens, cx: &App) -> Option<AnyElement> {
    let menu = state.read(cx).menu.as_ref()?;
    let locale = settings::locale(cx);
    let (out, keys) = (state.downgrade(), state.downgrade());
    let count = menu.items.len();
    let panel = crate::menu::panel("md-text-menu", t)
        .track_focus(&menu.focus)
        .on_mouse_down_out(move |_, window, cx| close(&out, false, window, cx))
        .on_key_down(move |event: &KeyDownEvent, window, cx| {
            cx.stop_propagation();
            let at = keys
                .upgrade()
                .and_then(|s| s.read(cx).menu.as_ref()?.highlighted);
            match event.keystroke.key.as_str() {
                "escape" | "tab" => close(&keys, true, window, cx),
                "enter" | "space" => {
                    if let Some(i) = at {
                        choose(&keys, i, window, cx);
                    }
                }
                key => {
                    if let Some(to) = step(key, at, count) {
                        let _ = keys.update(cx, |s, cx| {
                            if let Some(menu) = &mut s.menu {
                                menu.highlighted = Some(to);
                            }
                            cx.notify();
                        });
                    }
                }
            }
        })
        .children(menu.items.iter().enumerate().map(|(i, item)| {
            let pick = state.downgrade();
            crate::menu::item(
                ("md-text-menu-item", i),
                None,
                text(locale, item.label()),
                None,
                menu.highlighted == Some(i),
                t,
            )
            .on_click(move |_, window, cx| {
                cx.stop_propagation();
                choose(&pick, i, window, cx)
            })
        }));
    Some(
        deferred(
            anchored()
                .position(menu.at)
                .snap_to_window_with_margin(px(8.))
                .child(crate::fade::fade_in("md-text-menu-fade", panel)),
        )
        .with_priority(1)
        .into_any_element(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_items_follow_what_is_under_the_pointer() {
        let web = SharedString::from("https://example.com");
        let labels = |items: Vec<Item>| items.iter().map(Item::label).collect::<Vec<_>>();
        assert_eq!(
            labels(items(Some(&web), String::new(), String::new())),
            [Key::MdOpenLink, Key::MdCopyLink]
        );
        assert_eq!(
            labels(items(None, "**a**".into(), "a".into())),
            [Key::MdCopy, Key::MdCopyPlain]
        );
        // A link that does not open can still be copied.
        let blocked = SharedString::from("file:///C:/Windows");
        assert_eq!(
            labels(items(Some(&blocked), "a".into(), "a".into())),
            [Key::MdCopyLink, Key::MdCopy, Key::MdCopyPlain]
        );
        assert!(items(None, String::new(), String::new()).is_empty());
    }

    #[test]
    fn arrows_wrap() {
        assert_eq!(step("down", None, 3), Some(0));
        assert_eq!(step("down", Some(2), 3), Some(0));
        assert_eq!(step("up", None, 3), Some(2));
        assert_eq!(step("up", Some(0), 3), Some(2));
        assert_eq!(step("end", Some(0), 3), Some(2));
        assert_eq!(step("a", Some(0), 3), None);
    }
}
