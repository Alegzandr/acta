//! The viewer's strip (docs/design/components-repo.md 5.R.4 and 5.R.7):
//! the folder and the path, the facts (or find in their place), and what
//! can be done with the file or the diff, with its menu.

use acta_core::repo::{ChangeKind, Mark};
use acta_ui::component::input::Input;
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, Context, Div, InteractiveElement, IntoElement, KeyDownEvent, ParentElement,
    StatefulInteractiveElement, Styled, Window, div,
};

use super::{Body, FileViewer, Load, Showing, ViewerEvent};
use crate::file_menu::{Act, FileMenu, Mention, Place, Pressed, run_here};
use crate::files_view::FileRef;
use crate::i18n::{Arg, Key, KeyName, Locale, text, tr};
use crate::icons::Icon;
use crate::menu::Align;
use crate::paths_view;
use crate::repo_ui;
use crate::settings;
use crate::theme::Tokens;
use crate::type_scale;
use crate::ui;
use crate::zoom::{eff, px};

/// Under this group width the facts drop.
const NARROW: f32 = 520.;
/// The path keeps at least this, else the folder's name drops too.
const PATH_MIN: f32 = 120.;
const GAP: f32 = 8.;
const FIND_WIDTH: f32 = 180.;
/// The find field where the strip is short of room.
const FIND_LEAST: f32 = 100.;

fn button_width(label: &str, cx: &gpui::App) -> f32 {
    ui::text_width(type_scale::UI, label, cx) + 26.
}

fn fact(label: String, t: &Tokens) -> Div {
    type_scale::SMALL
        .el()
        .flex_none()
        .whitespace_nowrap()
        .font_features(type_scale::tabular())
        .text_color(t.text_tertiary)
        .child(label)
}

/// The path's characters that fit, and whether the folder's name does:
/// `free` is what the strip has left for both.
pub(super) fn path_room(free: f32, folder: f32) -> (usize, bool) {
    let advance = type_scale::CODE_SMALL.size * 0.6;
    let with = free - folder - GAP;
    let (room, named) = if with >= PATH_MIN {
        (with, true)
    } else {
        (free, false)
    };
    ((room.max(0.) / advance) as usize, named)
}

/// What stays between the path and the buttons, from this index on: the
/// facts go together, then "Show changes" (the menu has it), rather than
/// leave the path under its least width in `room`.
fn first_kept(room: f32, middle: &[f32], facts: usize) -> usize {
    [0, facts, middle.len()]
        .into_iter()
        .find(|from| room - middle[*from..].iter().sum::<f32>() >= PATH_MIN)
        .unwrap_or(middle.len())
}

/// What the group leaves for the path and the middle, `buttons` being the
/// width of those at the right with their gaps: less the padding, and the
/// gap of the spacer before them.
fn strip_room(group: f32, buttons: f32) -> f32 {
    group - 16. - GAP - buttons
}

/// What the strip shows beside find.
#[derive(Clone, Copy, Debug, PartialEq)]
struct BesideFind {
    /// "Show changes" and "Open current version", which the menu has too.
    changes: bool,
    current: bool,
    counter: bool,
    field: f32,
}

/// What gives way to the path while find is open, from the widths of each
/// with its gap (0 when absent): the buttons the menu repeats, then part of
/// the field. The counter goes only when the strip would overflow.
fn beside_find(room: f32, changes: f32, current: f32, counter: f32) -> BesideFind {
    let mut fit = BesideFind {
        changes: true,
        current: true,
        counter: true,
        field: FIND_WIDTH,
    };
    let mut free = room - FIND_WIDTH - GAP - changes - current - counter;
    if free < PATH_MIN {
        fit.changes = false;
        free += changes;
    }
    if free < PATH_MIN {
        fit.current = false;
        free += current;
    }
    if free < PATH_MIN {
        fit.field = FIND_LEAST;
        free += FIND_WIDTH - FIND_LEAST;
    }
    fit.counter = free >= 0.;
    fit
}

impl FileViewer {
    /// The width of the group, in effective pixels; wide until measured.
    pub(super) fn group_width(&self) -> f32 {
        match self.view.get().0 {
            w if w < 1. => 2. * NARROW,
            w => eff(gpui::px(w)),
        }
    }

    pub(super) fn strip(&self, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        let base = div()
            .flex_none()
            .h(px(28.))
            .px(px(8.))
            .flex()
            .flex_row()
            .items_center()
            .gap(px(GAP))
            .bg(t.bg_sunken)
            .border_b_1()
            .border_color(t.border_subtle);
        let locale = settings::locale(cx);
        let narrow = self.group_width() < NARROW;
        let (folder, rel) = match &self.showing {
            Showing::Nothing => return base.into_any_element(),
            Showing::File(f) => (f.file.folder_name.clone(), f.file.rel.clone()),
            Showing::Diff(d) => (d.r.folder_name.clone(), d.r.file.path.clone()),
        };
        // What stands beside the path, each with the width it takes, so the
        // path is cut by whole segments rather than overlapped.
        let mut middle: Vec<(f32, AnyElement)> = Vec::new();
        let mut right: Vec<(f32, AnyElement)> = Vec::new();
        let mut current = None;
        if !self.find.open && !narrow {
            for label in self.facts(locale) {
                let width = ui::text_width(type_scale::SMALL, &label, cx);
                middle.push((width, fact(label, t).into_any_element()));
            }
        }
        let facts = middle.len();
        match &self.showing {
            Showing::Nothing => {}
            Showing::File(_) => self.file_controls(&mut middle, &mut right, t, locale, cx),
            Showing::Diff(_) => current = self.diff_controls(&mut right, narrow, t, locale, cx),
        }
        let menu = (24., self.menu_button(t, cx));
        let widths = |of: &[(f32, AnyElement)]| of.iter().map(|(w, _)| w + GAP).collect::<Vec<_>>();
        let sum = |of: &[(f32, AnyElement)]| widths(of).iter().sum::<f32>();
        let mut room = strip_room(self.group_width(), sum(&right) + menu.0 + GAP);
        let currents = current.as_ref().map_or(0., |(w, _)| w + GAP);
        if self.find.open {
            let counter = self.find_counter(t, locale, cx);
            // Its room is kept while a search runs, so the field does not
            // change width at each key.
            let none = text(locale, Key::ViewerFindNone);
            let least = ui::text_width(type_scale::SMALL, &none, cx);
            let counted = counter.as_ref().map_or(least, |(w, _)| w.max(least)) + GAP;
            let fit = beside_find(room, sum(&middle), currents, counted);
            if !fit.changes {
                middle.clear();
            }
            if !fit.current {
                current = None;
            }
            let field = (fit.field, self.find_field(fit.field, t, cx));
            let counter = counter.filter(|_| fit.counter);
            middle.splice(0..0, std::iter::once(field).chain(counter));
        } else {
            let kept = first_kept(room - currents, &widths(&middle), facts);
            middle.drain(..kept);
        }
        if let Some(button) = current {
            room -= button.0 + GAP;
            right.push(button);
        }
        right.push(menu);
        let free = room - sum(&middle);
        let name = ui::text_width(type_scale::SMALL, &folder, cx);
        let (chars, named) = path_room(free, name);
        let code = type_scale::CODE_SMALL;
        let shown = paths_view::fit(&rel, chars.max(8));
        base.when(named, |this| {
            this.child(
                type_scale::SMALL
                    .el()
                    .flex_none()
                    .whitespace_nowrap()
                    .text_color(t.text_secondary)
                    .child(folder),
            )
        })
        .child(
            div()
                .id("viewer-path")
                .min_w_0()
                .truncate()
                .font_family(code.family())
                .text_size(px(code.size))
                .line_height(px(code.line))
                .text_color(t.text_tertiary)
                .when(shown != rel, |this| this.tooltip(ui::tip(rel.clone())))
                .child(shown),
        )
        .children(middle.into_iter().map(|(_, el)| el))
        .child(div().flex_1())
        .children(right.into_iter().map(|(_, el)| el))
        .into_any_element()
    }

    /// The facts of a file ("214 lines · 7.9 KB") or a diff ("Modified",
    /// "+12 −3").
    fn facts(&self, locale: Locale) -> Vec<String> {
        match &self.showing {
            Showing::Nothing => Vec::new(),
            Showing::File(f) => {
                let size = crate::attach::size_label(locale, f.size);
                let fact = match &f.body {
                    Load::Ready(Body::Text(doc)) => {
                        let (lines, done, _) = doc.progress();
                        if done {
                            let lines =
                                tr(locale, Key::ViewerLines, &[("n", Arg::Count(lines as u64))]);
                            format!("{lines} \u{b7} {size}")
                        } else {
                            size
                        }
                    }
                    Load::Ready(Body::Markdown(_)) => size,
                    Load::Ready(Body::Gif { width, height, .. }) => {
                        format!("{width} x {height} \u{b7} {size}")
                    }
                    Load::Ready(Body::Picture(p)) => {
                        format!("{} x {} \u{b7} {size}", p.picture.width, p.picture.height)
                    }
                    _ => return Vec::new(),
                };
                // A rename's word names the old path, which the status does
                // not keep here: the diff shows it.
                let mark = f.file.mark.filter(|m| *m != Mark::Renamed);
                std::iter::once(fact)
                    .chain(mark.map(|m| text(locale, repo_ui::mark_key(m))))
                    .collect()
            }
            Showing::Diff(d) => {
                let kind = match d.r.file.kind {
                    ChangeKind::Modified => text(locale, Key::FilesStatusModified),
                    ChangeKind::Added => text(locale, Key::FilesStatusAdded),
                    ChangeKind::Deleted => text(locale, Key::FilesStatusDeleted),
                    ChangeKind::Renamed => tr(
                        locale,
                        Key::FilesStatusRenamed,
                        &[(
                            "path",
                            Arg::Text(d.r.file.from.as_deref().unwrap_or_default()),
                        )],
                    ),
                };
                let counts = match &d.diff {
                    Load::Ready((diff, _)) if !diff.binary => {
                        Some(format!("+{} \u{2212}{}", diff.added, diff.removed))
                    }
                    _ => None,
                };
                std::iter::once(kind).chain(counts).collect()
            }
        }
    }

    /// Find, in the place of the facts (5.R.4, Find).
    fn find_field(&self, width: f32, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        self.field(&self.find.input, width, t)
            .on_key_down(cx.listener(|v, e: &KeyDownEvent, window, cx| {
                if e.keystroke.key == "escape" {
                    v.close_find(window, cx);
                    cx.stop_propagation();
                }
            }))
            .into_any_element()
    }

    /// "3 of 12" beside the field.
    fn find_counter(
        &self,
        t: &Tokens,
        locale: Locale,
        cx: &mut Context<Self>,
    ) -> Option<(f32, AnyElement)> {
        let label = match self.find.position()? {
            Ok((i, n)) => tr(
                locale,
                Key::AttachPosition,
                &[("i", Arg::Count(i)), ("n", Arg::Count(n))],
            ),
            Err(()) => text(locale, Key::ViewerFindNone),
        };
        let width = ui::text_width(type_scale::SMALL, &label, cx);
        Some((width, fact(label, t).into_any_element()))
    }

    fn field(
        &self,
        input: &gpui::Entity<acta_ui::component::input::InputState>,
        width: f32,
        t: &Tokens,
    ) -> Div {
        div()
            .flex_none()
            .w(px(width))
            .h(px(24.))
            .px(px(6.))
            .flex()
            .items_center()
            .rounded(px(crate::theme::RADIUS_XS))
            .border_1()
            .border_color(t.focus_ring)
            .bg(t.bg_base)
            .child(Input::new(input).appearance(false))
    }

    fn file_controls(
        &self,
        middle: &mut Vec<(f32, AnyElement)>,
        right: &mut Vec<(f32, AnyElement)>,
        t: &Tokens,
        locale: Locale,
        cx: &mut Context<Self>,
    ) {
        let Showing::File(f) = &self.showing else {
            return;
        };
        if f.file.mark.is_some() {
            let label = text(locale, Key::FilesShowChanges);
            let file = f.file.clone();
            middle.push((
                button_width(&label, cx),
                ui::button("viewer-changes", label, ui::Variant::Ghost, false, t)
                    .flex_none()
                    .h(px(24.))
                    .on_click(cx.listener(move |_, _, _, cx| {
                        cx.emit(ViewerEvent::ShowChanges(file.clone()))
                    }))
                    .into_any_element(),
            ));
        }
        if self.go_to_open && self.doc().is_some() {
            right.push((120., self.field(&self.go_to, 120., t).into_any_element()));
        }
        let two = |a: (Key, bool), b: (Key, bool), ids: [&'static str; 2], cx: &gpui::App| {
            let (la, lb) = (text(locale, a.0), text(locale, b.0));
            let width = button_width(&la, cx) + button_width(&lb, cx);
            (
                width,
                ui::segment(ids[0], la, a.1, t),
                ui::segment(ids[1], lb, b.1, t),
            )
        };
        if let Load::Ready(Body::Picture(p)) = &f.body {
            let (width, fit, actual) = two(
                (Key::AttachFit, !p.actual),
                (Key::AttachActual, p.actual),
                ["viewer-fit", "viewer-actual"],
                cx,
            );
            right.push((
                width,
                ui::segmented(t)
                    .flex_none()
                    .child(fit.on_click(cx.listener(|v, _, _, cx| v.set_actual(false, cx))))
                    .child(actual.on_click(cx.listener(|v, _, _, cx| v.set_actual(true, cx))))
                    .into_any_element(),
            ));
        }
        if let Some(source) = self.source() {
            let (width, rendered, as_source) = two(
                (Key::ViewerRendered, !source),
                (Key::ViewerSource, source),
                ["viewer-rendered", "viewer-source"],
                cx,
            );
            right.push((
                width,
                ui::segmented(t)
                    .flex_none()
                    .child(rendered.on_click(cx.listener(|v, _, _, cx| v.set_source(false, cx))))
                    .child(as_source.on_click(cx.listener(|v, _, _, cx| v.set_source(true, cx))))
                    .into_any_element(),
            ));
        }
        if self.in_repo(&f.file.folder) {
            let file = f.file.clone();
            right.push((
                24.,
                ui::ghost_icon_button("viewer-history", Icon::History, 24., false, false, true, t)
                    .tooltip(ui::tip(text(locale, Key::FilesHistory)))
                    .on_click(cx.listener(move |_, _, _, cx| {
                        cx.emit(ViewerEvent::History {
                            folder: file.folder.clone(),
                            rel: file.rel.clone(),
                        })
                    }))
                    .into_any_element(),
            ));
        }
    }

    /// The diff's icon buttons go in `right`; "Open current version", which
    /// may give way to the path, is returned.
    fn diff_controls(
        &self,
        right: &mut Vec<(f32, AnyElement)>,
        narrow: bool,
        t: &Tokens,
        locale: Locale,
        cx: &mut Context<Self>,
    ) -> Option<(f32, AnyElement)> {
        let Showing::Diff(d) = &self.showing else {
            return None;
        };
        let macos = cfg!(target_os = "macos");
        let alt = KeyName::Alt.label(locale, macos);
        let shift = KeyName::Shift.label(locale, macos);
        let hunks = matches!(&d.diff, Load::Ready((_, rows)) if !rows.is_empty());
        let mut icon = |id: &'static str,
                        glyph: Icon,
                        key: Key,
                        keys: Vec<&'static str>,
                        enabled: bool,
                        act: fn(&mut Self, &mut Context<Self>)| {
            right.push((
                24.,
                ui::ghost_icon_button(id, glyph, 24., false, !enabled, true, t)
                    .tooltip(ui::tip_keys(text(locale, key), keys))
                    .when(enabled, |b| {
                        b.on_click(cx.listener(move |v, _, _, cx| act(v, cx)))
                    })
                    .into_any_element(),
            ));
        };
        icon(
            "viewer-prev-change",
            Icon::ChevronUp,
            Key::DiffPrevChange,
            vec![shift, "F7"],
            hunks && self.change_at(false).is_some(),
            |v, cx| v.step_change(false, cx),
        );
        icon(
            "viewer-next-change",
            Icon::ChevronDown,
            Key::DiffNextChange,
            vec!["F7"],
            hunks && self.change_at(true).is_some(),
            |v, cx| v.step_change(true, cx),
        );
        icon(
            "viewer-prev-file",
            Icon::ArrowUp,
            Key::AttachPrev,
            vec![alt, "\u{2191}"],
            self.next_file(false).is_some(),
            |v, cx| v.step_file(false, cx),
        );
        icon(
            "viewer-next-file",
            Icon::ArrowDown,
            Key::AttachNext,
            vec![alt, "\u{2193}"],
            self.next_file(true).is_some(),
            |v, cx| v.step_file(true, cx),
        );
        // In a narrow group it is in the menu alone.
        if !d.exists || narrow {
            return None;
        }
        let label = text(locale, Key::DiffOpenCurrent);
        Some((
            button_width(&label, cx),
            ui::button("viewer-current", label, ui::Variant::Ghost, false, t)
                .flex_none()
                .h(px(24.))
                .on_click(cx.listener(|v, _, _, cx| v.open_current(cx)))
                .into_any_element(),
        ))
    }

    // ---- the menu ----

    fn menu_button(&self, t: &Tokens, cx: &mut Context<Self>) -> AnyElement {
        let open = self.menu.is_some();
        div()
            .relative()
            .flex_none()
            .child(self.menu_anchor.measure())
            .child(
                ui::ghost_icon_button("viewer-menu", Icon::Ellipsis, 24., open, false, true, t)
                    .when(!open, |b| {
                        b.tooltip(ui::more_tip(cx))
                            .on_click(cx.listener(|v, _, _, cx| v.open_menu(cx)))
                    }),
            )
            .into_any_element()
    }

    /// The file the menu, the palette and "Mention" act on: the one shown,
    /// or the one a diff is of, with whether it is on disk.
    pub fn target(&self) -> Option<(FileRef, bool)> {
        match &self.showing {
            Showing::Nothing => None,
            Showing::File(f) => Some((f.file.clone(), !f.gone)),
            Showing::Diff(d) => Some((d.target.clone()?, d.exists)),
        }
    }

    /// The strip's `ellipsis` (`Shift+F10`).
    pub(super) fn open_menu(&mut self, cx: &mut Context<Self>) {
        let Some((file, exists)) = self.target() else {
            return;
        };
        let (place, repo) = match &self.showing {
            Showing::File(f) => (Place::Viewer, self.in_repo(&f.file.folder)),
            _ => (Place::Diff, true),
        };
        let asked = file.clone();
        self.menu = Some(FileMenu::new(file, place, false, exists, repo));
        let task = cx.background_executor().spawn(async move {
            let opening = acta_core::repo::fs::opening(&asked.folder, &asked.rel);
            (asked, opening)
        });
        cx.spawn(async move |this, cx| {
            let (asked, opening) = task.await;
            let _ = this.update(cx, |v, cx| {
                if let Some(menu) = &mut v.menu {
                    menu.opens(&asked, opening);
                    cx.notify();
                }
            });
        })
        .detach();
        cx.notify();
    }

    /// A key while the menu is open; true when the menu took it.
    pub(super) fn menu_key(&mut self, key: &str, cx: &mut Context<Self>) -> bool {
        let Some(menu) = &mut self.menu else {
            return false;
        };
        match menu.key(key) {
            Some(Pressed::Run(act)) => self.run_menu(act, cx),
            Some(Pressed::Close) => self.menu = None,
            Some(Pressed::Moved) | None => {}
        }
        cx.notify();
        true
    }

    fn run_menu(&mut self, act: Act, cx: &mut Context<Self>) {
        let Some(menu) = self.menu.take() else { return };
        let file = menu.file;
        if run_here(act, &file, cx) {
            return;
        }
        match act {
            Act::Open => self.open_current(cx),
            Act::Reveal => cx.emit(ViewerEvent::Reveal(file)),
            Act::Mention => cx.emit(ViewerEvent::Mention(Mention::Path(file.path()))),
            Act::Changes => cx.emit(ViewerEvent::ShowChanges(file)),
            Act::History => cx.emit(ViewerEvent::History {
                folder: file.folder,
                rel: file.rel,
            }),
            Act::OpenDefault | Act::Show | Act::CopyPath | Act::CopyRelative => {}
        }
    }

    pub(super) fn menu_layer(&self, t: &Tokens, cx: &mut Context<Self>) -> Option<AnyElement> {
        let panel = self
            .menu
            .as_ref()?
            .panel(
                "viewer-file-menu",
                t,
                cx,
                |v: &mut Self, act, _: &mut Window, cx| v.run_menu(act, cx),
            )
            .on_mouse_down_out(cx.listener(|v, _, _, cx| {
                v.menu = None;
                cx.notify();
            }));
        self.menu_anchor.below(panel, Align::End)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_facts_go_first_then_the_button_the_menu_repeats() {
        // Two facts and "Show changes".
        let middle = [100., 60., 130.];
        assert_eq!(first_kept(410., &middle, 2), 0);
        assert_eq!(first_kept(400., &middle, 2), 2);
        assert_eq!(first_kept(240., &middle, 2), 3);
        assert_eq!(first_kept(50., &[], 0), 0);
    }

    /// Beside find, nothing runs past the group from its least width up, and
    /// the path has its room as long as something can give way.
    #[test]
    fn what_the_menu_repeats_gives_way_to_the_path_beside_find() {
        // The other buttons, "Show changes", "Open current version" and the
        // counter, each with its gap, of French at its widest.
        let states = [
            ("text", 64., 170., 0., 100.),
            ("markdown", 215., 170., 0., 100.),
            ("diff", 160., 0., 205., 100.),
        ];
        for (name, others, changes, current, counter) in states {
            for group in (400..1200).step_by(10) {
                let current = if (group as f32) < NARROW { 0. } else { current };
                let room = strip_room(group as f32, others);
                let fit = beside_find(room, changes, current, counter);
                let used = fit.field
                    + GAP
                    + if fit.changes { changes } else { 0. }
                    + if fit.current { current } else { 0. }
                    + if fit.counter { counter } else { 0. };
                assert!(used <= room, "{name} at {group}: {fit:?}");
                if fit.changes || fit.current && current > 0. || fit.field == FIND_WIDTH {
                    assert!(room - used >= PATH_MIN, "{name} at {group}: {fit:?}");
                }
            }
        }
        let all = beside_find(900., 170., 0., 100.);
        assert!(all.changes && all.counter && all.field == FIND_WIDTH);
    }

    /// The narrow strip: the folder's name goes once the path would have
    /// under 120, and the path takes its room.
    #[test]
    fn the_folder_name_drops_before_the_path() {
        let (wide, named) = path_room(400., 80.);
        assert!(named);
        assert_eq!(wide, (312. / 7.2) as usize);
        let (narrow, named) = path_room(200., 80.);
        assert!(!named);
        assert_eq!(narrow, (200. / 7.2) as usize);
        assert_eq!(path_room(-10., 80.), (0, false));
        let path = "crates/acta-app/src/file_viewer/strip.rs";
        let cut = paths_view::fit(path, narrow);
        assert!(
            cut.ends_with("strip.rs") && cut.chars().count() <= narrow,
            "{cut}"
        );
    }
}
