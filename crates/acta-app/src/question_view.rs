//! The question row (docs/design/components-questions.md 5, Question row),
//! drawn the same on a record page's Questions section, the Questions page
//! and the contact page: the state glyph, the text that wraps, the answer,
//! the meta line, then the author mark and the unread dot. Each host adds
//! its own listeners, keys and hover buttons.

use crate::zoom::px;
use acta_core::date::{Date, due_state};
use acta_core::model::{ContactId, Question, QuestionStatus};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, App, ClickEvent, Div, InteractiveElement, IntoElement, ParentElement, Stateful,
    StatefulInteractiveElement, Styled, Window, div,
};

use crate::due;
use crate::i18n::{Arg, Key, Locale, tr};
use crate::icons::{Icon, icon};
use crate::markdown_view;
use crate::theme::{RADIUS_SM, Tokens};
use crate::type_scale;
use crate::ui;
use crate::when;

/// How a row is drawn on its host.
pub struct RowLook {
    pub index: usize,
    pub unread: bool,
    /// "in Topic Embed the terminal": the owner, on lists that mix owners.
    pub owner: Option<String>,
    /// The contact page names no contact: it is the page's.
    pub show_asked: bool,
    /// The fields in columns: the Questions page's one region.
    pub columns: bool,
    pub today: Date,
    /// What a click on a task of the answer does.
    pub on_task: Option<markdown_view::OnTask>,
}

/// [`RowLook::on_task`] for `q`.
pub fn question_task(
    ws: &gpui::Entity<crate::workspace::Workspace>,
    q: &Question,
) -> markdown_view::OnTask {
    let answer = crate::md_actions::TaskText::Answer(q.id);
    crate::md_actions::on_task(ws, Some(q.project), answer, 0)
}

/// The leading glyph: Open `circle-question-mark` secondary, Answered
/// `circle-check` and Dropped `circle-slash` tertiary. Shape carries state.
pub fn glyph(status: QuestionStatus, t: &Tokens) -> gpui::Svg {
    match status {
        QuestionStatus::Open => icon(Icon::CircleQuestionMark, 14., t.text_secondary),
        QuestionStatus::Answered => icon(Icon::CircleCheck, 14., t.text_tertiary),
        QuestionStatus::Dropped => icon(Icon::CircleSlash, 14., t.text_tertiary),
    }
}

/// A sentence of the catalogue cut where `{name}` goes, so the name can be
/// its own link in any language.
pub fn around_name(locale: Locale, key: Key, name: &str) -> (String, String) {
    const MARK: &str = "\u{1}";
    let line = tr(locale, key, &[("name", Arg::Text(MARK))]);
    match line.split_once(MARK) {
        Some((a, b)) => (a.to_owned(), b.to_owned()),
        None => (line.replace(MARK, name), String::new()),
    }
}

/// A contact's name in a meta line: a link to the contact page, plain with
/// the tooltip "In the trash" when the contact is in the trash.
pub fn name_link(
    id: impl Into<gpui::ElementId>,
    name: &str,
    in_trash: bool,
    locale: Locale,
    t: &Tokens,
) -> Stateful<Div> {
    let el = div().id(id.into()).child(name.to_owned());
    if in_trash {
        el.tooltip(ui::tip(crate::i18n::text(locale, Key::ContactInTrash)))
    } else {
        el.text_color(t.accent)
            .cursor_pointer()
            .hover(|s| s.underline())
    }
}

/// The row: leading glyph, text, answer, meta; `actions` (the hover
/// buttons) and the author mark at the right. `on_contact` opens the
/// contact page from the Asked link; `on_logged` the decision entry.
#[allow(clippy::too_many_arguments)]
pub fn row(
    q: &Question,
    look: &RowLook,
    actions: Option<AnyElement>,
    on_contact: impl Fn(ContactId, &mut Window, &mut App) + 'static,
    on_logged: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
    locale: Locale,
    t: &Tokens,
) -> Stateful<Div> {
    let open = q.is_open();
    let i = look.index;
    let text = type_scale::UI
        .el()
        .text_color(if open {
            t.text_primary
        } else {
            t.text_secondary
        })
        .max_w(px(crate::ui::ui_measure()))
        .child(q.text.clone());
    let answer = q
        .answer
        .as_ref()
        .filter(|_| q.status == QuestionStatus::Answered)
        .map(|a| {
            div()
                .mt(px(4.))
                .max_h(px(26. * 6.))
                .overflow_hidden()
                .child(
                    crate::ui::prose().child(
                        markdown_view::short(("q-answer", i), a.clone(), t)
                            .project(q.project)
                            .tasks(look.on_task.clone()),
                    ),
                )
        });
    // What the row says under its text, or in columns of its own.
    let owner = look.owner.as_ref().map(|o| div().child(o.clone()));
    let asked = q.asked_to.as_ref().filter(|_| look.show_asked).map(|c| {
        let (before, after) = around_name(locale, Key::QuestionAsked, &c.name);
        let id = c.id;
        let mut link = name_link(("q-asked", i), &c.name, c.in_trash, locale, t);
        if !c.in_trash {
            link = link.on_click(move |_, window, cx| on_contact(id, window, cx));
        }
        div()
            .flex()
            .flex_row()
            .min_w_0()
            .child(div().flex_none().child(before))
            .child(link.min_w_0().truncate())
            .child(div().flex_none().child(after))
    });
    let logged = (q.decision_entry.is_some() && q.status == QuestionStatus::Answered).then(|| {
        div()
            .id(("q-logged", i))
            .text_color(t.accent)
            .cursor_pointer()
            .hover(|s| s.underline())
            .on_click(on_logged)
            .child(crate::i18n::text(locale, Key::QuestionLogged))
    });
    let when = match q.status {
        QuestionStatus::Open => q.expected_on.map(|day| {
            let date = due::date(locale, day);
            let state = due_state(Some(day), look.today, true);
            let phrase = due::phrase(locale, state)
                .map(|(words, tone)| due::phrase_line(words, tone, 12., t));
            div()
                .flex()
                .flex_row()
                .flex_wrap()
                .gap_x(px(8.))
                .child(tr(locale, Key::QuestionBy, &[("date", Arg::Text(&date))]))
                .children(phrase)
        }),
        status => {
            let at = q.resolved_at.unwrap_or(q.stamp.updated_at);
            let date = when::date(locale, at);
            let author = when::author(locale, q.resolved_by.unwrap_or(q.stamp.updated_by));
            let key = if status == QuestionStatus::Answered {
                Key::QuestionAnsweredBy
            } else {
                Key::QuestionDroppedBy
            };
            Some(div().child(tr(
                locale,
                key,
                &[("date", Arg::Text(&date)), ("author", Arg::Text(&author))],
            )))
        }
    };
    let small = || type_scale::SMALL.el().text_color(t.text_tertiary);
    let under = px(if answer.is_some() { 4. } else { 2. });
    // The Questions page's columns (layout.md 4.2.2): Asked 200, Answer by
    // 240, on the text's first line; the owner stays under the text.
    let (meta, cells) = if look.columns {
        let cell = |width: f32| {
            small()
                .w(px(width))
                .flex_none()
                .pr(px(16.))
                .line_height(px(type_scale::UI.line()))
        };
        let cells = [
            cell(200.).child(asked.map_or_else(
                || ui::empty_cell(t).into_any_element(),
                IntoElement::into_any_element,
            )),
            cell(240.)
                .flex()
                .flex_row()
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .child(when.unwrap_or_else(|| div().child(ui::empty_cell(t))))
                        .children(logged),
                )
                .when(look.unread, |this| {
                    this.pr(px(8.)).child(
                        div()
                            .h(px(type_scale::UI.line()))
                            .flex()
                            .items_center()
                            .child(ui::unread_dot(t)),
                    )
                }),
        ];
        (owner.map(|o| small().mt(under).child(o)), Some(cells))
    } else {
        let parts = [
            owner.map(IntoElement::into_any_element),
            asked.map(IntoElement::into_any_element),
            when.map(IntoElement::into_any_element),
            logged.map(IntoElement::into_any_element),
        ];
        let mut meta: Vec<AnyElement> = Vec::new();
        for part in parts.into_iter().flatten() {
            if !meta.is_empty() {
                meta.push(div().flex_shrink_0().child(" \u{b7} ").into_any_element());
            }
            meta.push(part);
        }
        let meta = (!meta.is_empty()).then(|| {
            small()
                .mt(under)
                .flex()
                .flex_row()
                .flex_wrap()
                .children(meta)
        });
        (meta, None)
    };
    let human = when::initial(&when::human_name(locale));
    let group: gpui::SharedString = format!("q-row-{i}").into();
    let (hover, pressed) = (t.fill_hover, t.fill_pressed);
    ui::focusable(div().id(("q-row", i)), t, false)
        .group(group.clone())
        .flex()
        .flex_row()
        .items_start()
        .gap(px(8.))
        .min_h(px(32.))
        .px(px(8.))
        .py(px(6.))
        .mx(px(-8.))
        .rounded(px(RADIUS_SM))
        .hover(move |s| s.bg(hover))
        .active(move |s| s.bg(pressed))
        .child(
            div()
                .w(px(16.))
                .h(px(20.))
                .flex_shrink_0()
                .flex()
                .items_center()
                .justify_center()
                .child(glyph(q.status, t)),
        )
        .child(
            div()
                .flex_1()
                .min_w_0()
                .when(look.columns, |this| this.pr(px(8.)))
                .flex()
                .flex_col()
                .child(text)
                .children(answer)
                .children(meta),
        )
        .children(cells.into_iter().flatten())
        .child(
            div()
                .flex_shrink_0()
                .flex()
                .flex_row()
                .items_center()
                .gap(px(4.))
                .children(actions.map(|a| {
                    div()
                        .invisible()
                        .group_hover(group.clone(), |s| s.visible())
                        .child(a)
                }))
                .when(look.unread && !look.columns, |this| {
                    this.child(ui::unread_dot(t))
                })
                .child(ui::author_mark(q.created_by, &human, t)),
        )
}
