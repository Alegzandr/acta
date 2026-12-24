//! A memory unfolded under its row (docs/design/components-knowledge.md 5,
//! "A document opens; a memory unfolds" and "Editing a memory"): read and
//! edited in place, on a stacked knowledge base page and in the Knowledge
//! section of a record page. It is the entry page itself ([`DocPage`]) in
//! another shape, so its save, its draft and its conflict are the same.

use super::*;
use crate::md_editor::MdEditor;

/// An unfolded memory's body clamps at this many lines, with Open.
const CLAMP_LINES: f32 = 12.;

/// The unfolded memory asks its list to fold it (`Left`, `Esc`).
pub(crate) struct Fold;

impl EventEmitter<Fold> for DocPage {}

/// The one memory a list has unfolded.
#[derive(Default)]
pub(crate) struct Unfolded {
    page: Option<Entity<DocPage>>,
    /// Its editor just opened: it scrolls into view once laid out.
    reveal: Rc<Cell<bool>>,
    _subs: Vec<Subscription>,
}

impl Unfolded {
    pub fn id(&self, cx: &App) -> Option<KbId> {
        self.page.as_ref()?.read(cx).id
    }

    pub fn page(&self) -> Option<&Entity<DocPage>> {
        self.page.as_ref()
    }

    /// The memory being edited in place: its row stays listed whatever
    /// happens to the entry (interaction.md 6.5).
    pub fn editing(&self, cx: &App) -> Option<KbId> {
        let page = self.page.as_ref()?.read(cx);
        page.editing().then_some(page.id).flatten()
    }

    /// The list was read again: `listed` is the kind of the unfolded entry
    /// in it. A memory that became a document, or left the list, folds;
    /// one being edited is returned when the list lacks it: its row stays,
    /// in its place, whatever happened to the entry (interaction.md 6.5).
    pub fn refresh(&mut self, listed: Option<KbKind>, cx: &App) -> Option<KbId> {
        let editing = self.editing(cx);
        if editing.is_none() && listed != Some(KbKind::Memory) {
            *self = Self::default();
        }
        editing.filter(|_| listed.is_none())
    }

    /// The unfolded memory under its row, brought into view in `scroll`
    /// when its editor opens.
    pub fn el(&self, scroll: Option<gpui::ScrollHandle>) -> Option<gpui::Div> {
        let page = self.page.clone()?;
        let reveal = Rc::clone(&self.reveal);
        Some(
            div()
                .relative()
                .children(scroll.map(|scroll| {
                    ui::measure(move |bounds, window| {
                        if reveal.take() {
                            ui::scroll_into_view(&scroll, bounds, ui::Reveal::Whole);
                            window.on_next_frame(|window, _| window.refresh());
                        }
                    })
                }))
                .child(page),
        )
    }
}

/// `old`'s row of `id`, put back in `new` at its place.
pub(crate) fn put_back(old: &[KbSummary], new: &mut Vec<KbSummary>, id: KbId) -> bool {
    let Some(at) = old.iter().position(|e| e.id == id) else {
        return false;
    };
    new.insert(at.min(new.len()), old[at].clone());
    true
}

/// A list whose memories unfold in place.
pub(crate) trait Unfolds: EventEmitter<PageEvent> + Sized + 'static {
    fn unfolded(&self) -> &Unfolded;
    fn unfolded_mut(&mut self) -> &mut Unfolded;
    fn workspace(&self) -> &Entity<Workspace>;
    /// The entry of a row drawn, when `id` has one here.
    fn listed(&self, id: KbId) -> Option<KbSummary>;
    /// The row of `id` takes the keyboard.
    fn focus_row(&mut self, id: KbId, window: &mut Window, cx: &mut Context<Self>);
    /// The list is read again (the entry under a closed editor may be gone).
    fn read_again(&mut self, cx: &mut Context<Self>);

    /// Unfold `entry`: the dot goes, one memory at a time.
    fn unfold(&mut self, entry: KbSummary, window: &mut Window, cx: &mut Context<Self>) {
        let ws = self.workspace().clone();
        ws.update(cx, |ws, cx| ws.mark_seen(Record::Kb(entry.id), cx));
        let id = entry.id;
        let page = cx.new(|cx| DocPage::unfolded(ws, entry, cx));
        let mut was_editing = false;
        let subs = vec![
            cx.observe(&page, move |list, page, cx| {
                let editing = page.read(cx).editing();
                let was = std::mem::replace(&mut was_editing, editing);
                if editing && !was {
                    list.unfolded().reveal.set(true);
                } else if was && !editing {
                    list.read_again(cx);
                }
                cx.notify();
            }),
            cx.subscribe_in(&page, window, |list, _, event: &PageEvent, window, cx| {
                match event {
                    // The list's project is the page's already.
                    PageEvent::Located(_) => {}
                    PageEvent::EditKb(id) if list.edit_here(*id, window, cx) => {}
                    event => cx.emit(event.clone()),
                }
            }),
            cx.subscribe_in(&page, window, move |list, _, _: &Fold, window, cx| {
                list.fold(window, cx);
                list.focus_row(id, window, cx);
            }),
        ];
        *self.unfolded_mut() = Unfolded {
            page: Some(page),
            reveal: Default::default(),
            _subs: subs,
        };
        cx.notify();
    }

    /// Fold what is unfolded. What was typed stays a draft, as on a page
    /// that is left; the keyboard, when it was in it, goes to its row.
    fn fold(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(page) = self.unfolded_mut().page.take() else {
            return;
        };
        let page = page.read(cx);
        let id = page.id.filter(|_| page.focus.contains_focused(window, cx));
        if let Some(id) = id {
            self.focus_row(id, window, cx);
        }
        cx.notify();
    }

    /// `Enter` or a click on a memory's row.
    fn toggle_unfolded(&mut self, id: KbId, window: &mut Window, cx: &mut Context<Self>) {
        if self.unfolded().id(cx) == Some(id) {
            self.fold(window, cx);
        } else if let Some(entry) = self.listed(id) {
            self.unfold(entry, window, cx);
        }
    }

    /// Edit the memory `id` in place, unfolded first; false when it has no
    /// row here, or is a document.
    fn edit_here(&mut self, id: KbId, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let Some(entry) = self.listed(id).filter(|e| e.kind == KbKind::Memory) else {
            return false;
        };
        self.edit_in_place(entry, window, cx);
        true
    }

    fn edit_in_place(&mut self, entry: KbSummary, window: &mut Window, cx: &mut Context<Self>) {
        if self.unfolded().id(cx) != Some(entry.id) {
            self.unfold(entry, window, cx);
        }
        if let Some(page) = self.unfolded().page.clone() {
            page.update(cx, |page, cx| page.edit_when_loaded(cx));
        }
    }

    /// `E` on a row: a memory is edited in place, a document on its page.
    fn edit_row(&mut self, id: KbId, window: &mut Window, cx: &mut Context<Self>) {
        if !self.edit_here(id, window, cx) {
            cx.emit(PageEvent::EditKb(id));
        }
    }

    /// The keys a row adds to its list's own: true when `event` was one.
    fn row_act_key(
        &mut self,
        id: KbId,
        event: &gpui::KeyDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        if event.keystroke.modifiers.modified() {
            return false;
        }
        let Some(entry) = self.listed(id) else {
            return false;
        };
        let live = entry.state == acta_core::model::KbState::Live;
        let memory = entry.kind == KbKind::Memory;
        match event.keystroke.key.as_str() {
            "e" if live => self.edit_row(id, window, cx),
            "h" => cx.emit(PageEvent::HistoryKb(id)),
            "m" if live => pick_level(self.workspace().clone(), &entry, cx),
            "right" if memory && self.unfolded().id(cx) != Some(id) => {
                self.unfold(entry, window, cx)
            }
            "left" | "escape" if self.unfolded().id(cx) == Some(id) => self.fold(window, cx),
            _ => return false,
        }
        true
    }
}

impl DocPage {
    /// A memory unfolded under its row.
    fn unfolded(ws: Entity<Workspace>, entry: KbSummary, cx: &mut Context<Self>) -> Self {
        let mut page = Self::reader(ws, entry, gpui::ScrollHandle::new(), cx);
        page.inline = true;
        page
    }

    /// The body's editor: borderless and as long as its text where the page
    /// is the editor, in a box of 3 to 16 lines in place.
    pub(super) fn body_editor(
        &self,
        body: String,
        window: &mut Window,
        cx: &mut Context<MdEditor>,
    ) -> MdEditor {
        let editor = MdEditor::new(window, cx);
        if self.inline {
            editor.auto_grow(3, 16).default_value(body)
        } else {
            editor
                .document(self.scroll.clone())
                .auto_grow(12, 400)
                .default_value(body)
        }
    }

    /// Under the row, aligned with its title (inset 32): the notice, the
    /// text, who wrote it, and what can be done with it; or its editor.
    pub(super) fn render_unfolded(
        &self,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> gpui::Div {
        let el = div().pl(px(32.)).pt(px(4.)).pb(px(8.)).flex().flex_col();
        if self.mode == Mode::Edit {
            return el.child(self.render_inline_editor(locale, t, cx));
        }
        if let Some(state) = self.stand_in(locale, t, cx) {
            return el.child(state);
        }
        let Some(entry) = &self.entry else {
            return el;
        };
        let notice = self.notice(entry, locale, t, cx);
        let clamped = self.clamped.clone();
        let most = CLAMP_LINES * type_scale::READING.line();
        let was = clamped.get();
        let body = ui::prose()
            .max_h(px(most))
            .overflow_hidden()
            .child(
                div()
                    .relative()
                    .flex_none()
                    .child(ui::measure(move |bounds, window| {
                        // Half a pixel off is the rounding of a line.
                        let over = crate::zoom::eff(bounds.size.height) > most + 0.5;
                        if clamped.replace(over) != over {
                            window.on_next_frame(|window, _| window.refresh());
                        }
                    }))
                    .child(markdown_view::short(
                        "memory-body",
                        entry.body.clone(),
                        t,
                    )),
            );
        el.gap(px(8.))
            .children(notice)
            .child(body)
            .child(
                type_scale::SMALL
                    .el()
                    .text_color(t.text_tertiary)
                    .child(written_line(entry, locale)),
            )
            .child(self.render_inline_actions(entry, was, locale, t, cx))
    }

    fn render_inline_actions(
        &self,
        entry: &KbEntry,
        clamped: bool,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> gpui::Div {
        let id = entry.id;
        let live = entry.state == acta_core::model::KbState::Live;
        let ghost = |name: &'static str, key| {
            ui::button(name, text(locale, key), Variant::Ghost, false, t)
        };
        div()
            .ml(px(-12.))
            .flex()
            .flex_row()
            .flex_wrap()
            .gap(px(4.))
            .children(clamped.then(|| {
                ghost("memory-open", Key::CommonOpen)
                    .on_click(cx.listener(move |_, _, _, cx| {
                        cx.emit(PageEvent::Open(Route::Kb(id)))
                    }))
            }))
            .children(live.then(|| {
                ghost("memory-edit", Key::CommonEdit)
                    .on_click(cx.listener(|page, _, window, cx| page.start_edit(window, cx)))
            }))
            .child(
                ghost("memory-history", Key::CommonHistory)
                    .on_click(cx.listener(move |_, _, _, cx| cx.emit(PageEvent::HistoryKb(id)))),
            )
            .children(live.then(|| {
                ghost("memory-move", Key::CommonMove)
                    .on_click(cx.listener(|page, _, _, cx| page.move_to(cx)))
            }))
            .child(
                ghost("memory-delete", Key::CommonDelete)
                    .on_click(cx.listener(|page, _, _, cx| page.delete(cx))),
            )
    }

    /// The editor in place: the title, the one line, the text, then Cancel
    /// and Save.
    fn render_inline_editor(
        &self,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> gpui::Div {
        let Some(((title, summary), body)) =
            self.title.as_ref().zip(self.summary.as_ref()).zip(self.body.as_ref())
        else {
            return div();
        };
        let can_save = self.can_save(cx);
        let macos = cfg!(target_os = "macos");
        let keys = format!(
            "{}+{}",
            KeyName::Mod.label(locale, macos),
            KeyName::Enter.label(locale, macos)
        );
        let editor = div()
            .relative()
            .rounded(px(crate::theme::RADIUS_LG))
            .bg(t.bg_raised)
            .border(px(1.))
            .border_color(t.border_strong)
            .child(ui::typing_ring(
                body.read(cx).focus_handle(cx),
                crate::theme::RADIUS_LG,
                false,
                t,
            ))
            // 1px of border and 1 more of padding: the ring's width.
            .px(px(17.))
            .py(px(13.))
            .child(type_scale::READING.el().child(body.clone()));
        div()
            .flex()
            .flex_col()
            .gap(px(8.))
            .children(self.gone_notice(locale, t, cx))
            .children(self.conflict_notice(locale, t, cx))
            .children(self.conflict_theirs(t).map(|el| el.mb(px(0.))))
            .child(ui::boxed_input(title, t, cx))
            .child(
                div()
                    .flex()
                    .flex_row()
                    .items_center()
                    .gap(px(8.))
                    .child(ui::boxed_input(summary, t, cx).flex_1().min_w_0())
                    .child(self.summary_count(summary, locale, t, cx)),
            )
            .child(editor)
            .child(
                div()
                    .flex()
                    .flex_row()
                    .flex_wrap()
                    .items_center()
                    .justify_end()
                    .gap(px(8.))
                    .children(crate::voice::ui::mic_for(body, cx))
                    .children(crate::voice::ui::line_in_bar_for(body, cx))
                    .children(self.save_blocked(cx).map(|why| {
                        type_scale::SMALL
                            .el()
                            .text_color(t.text_tertiary)
                            .child(text(locale, why))
                    }))
                    .child(
                        ui::button(
                            "memory-cancel",
                            text(locale, Key::CommonCancel),
                            Variant::Ghost,
                            false,
                            t,
                        )
                        .on_click(cx.listener(|page, _, window, cx| page.cancel(window, cx))),
                    )
                    .child(
                        ui::button(
                            "memory-save",
                            text(locale, Key::CommonSave),
                            Variant::Primary,
                            !can_save,
                            t,
                        )
                        .child(type_scale::SMALL.el().child(keys))
                        .on_click(cx.listener(|page, _, window, cx| page.save(window, cx))),
                    ),
            )
    }
}

/// "Written by Claude Code 2 h ago · edited by Alexandre 10 min ago"; the
/// second part once it was written again.
fn written_line(entry: &KbEntry, locale: Locale) -> String {
    let line = |key, author, at| {
        tr(
            locale,
            key,
            &[
                ("author", Arg::Text(&when::author(locale, author))),
                ("when", Arg::Text(&when::long(locale, at))),
            ],
        )
    };
    let (written, edited) = match entry.kind {
        KbKind::Document => (Key::KbWrittenDocument, Key::KbEditedDocument),
        KbKind::Memory => (Key::KbWrittenMemory, Key::KbEditedMemory),
    };
    let stamp = &entry.stamp;
    let mut out = line(written, entry.created_by, stamp.created_at);
    if stamp.updated_at > stamp.created_at {
        out.push_str(" \u{b7} ");
        out.push_str(&line(edited, stamp.updated_by, stamp.updated_at));
    }
    out
}
