//! The four states of a page (docs/design/components.md 5, Page states):
//! what a page shows while its load runs, once it has answered, and when it
//! failed. One helper for every page, so that none shows "empty" or
//! "deleted" for a read that failed, and none says "Opening..." before
//! 400 ms (interaction.md 6.3).

use std::time::{Duration, Instant};

use gpui::{
    App, Context, Div, ParentElement, StatefulInteractiveElement as _, Styled, Task, Window, div,
};

use crate::i18n::{Key, Locale, text};
use crate::theme::Tokens;
use crate::type_scale;
use crate::ui::{self, Variant};
use crate::zoom::px;

/// How long a load runs before its loading line shows (interaction.md 6.3).
pub const OPENING_DELAY: Duration = Duration::from_millis(400);

/// What the body of a page shows.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Body {
    /// The first load runs and is still under 400 ms: the head only.
    Blank,
    /// The first load runs past 400 ms: "Opening...".
    Opening,
    /// The last load failed: the load error, with Try again.
    Failed,
    /// The load answered with nothing to show.
    Empty,
    /// The load answered with something to show.
    Content,
}

/// The state of a page's load. A reload keeps what the last answer showed
/// until the new one arrives; Try again starts over, as a first load.
pub struct PageLoad {
    /// The last answer: `None` before the first one (or after Try again).
    last: Option<bool>,
    loading: bool,
    started: Instant,
    _wake: Task<()>,
}

impl Default for PageLoad {
    fn default() -> Self {
        Self::new()
    }
}

impl PageLoad {
    /// A page whose first load has not started.
    pub fn new() -> Self {
        Self {
            last: None,
            loading: true,
            started: Instant::now(),
            _wake: Task::ready(()),
        }
    }

    /// A load starts. Before the first answer, the page is drawn again
    /// after 400 ms so that "Opening..." can show.
    pub fn begin<V: 'static>(&mut self, cx: &mut Context<V>) {
        self.loading = true;
        if self.last.is_none() {
            self.started = Instant::now();
            self._wake = cx.spawn(async move |page, cx| {
                cx.background_executor().timer(OPENING_DELAY).await;
                let _ = page.update(cx, |_, cx| cx.notify());
            });
        }
    }

    /// Try again: the failure goes, and the page waits as on its first
    /// load.
    pub fn retry<V: 'static>(&mut self, cx: &mut Context<V>) {
        self.last = None;
        self.begin(cx);
    }

    /// The load answered. A failure is logged by kind (never a message
    /// that could carry user text) under `what`, the page's name.
    pub fn answer<T>(&mut self, what: &str, result: acta_core::Result<T>) -> Option<T> {
        self.loading = false;
        match result {
            Ok(value) => {
                self.last = Some(true);
                Some(value)
            }
            Err(err) => {
                crate::log::line(&format!(
                    "{what}: could not load: {}",
                    crate::workspace::err_kind(&err)
                ));
                self.last = Some(false);
                None
            }
        }
    }

    /// The last load failed.
    pub fn failed(&self) -> bool {
        self.last == Some(false)
    }

    /// A load has answered with data: an empty line may show.
    pub fn answered(&self) -> bool {
        self.last == Some(true)
    }

    /// What the body shows, `empty` saying whether the data has nothing
    /// to show.
    pub fn body(&self, empty: bool) -> Body {
        self.body_at(empty, Instant::now())
    }

    fn body_at(&self, empty: bool, now: Instant) -> Body {
        match self.last {
            None if self.loading && now.duration_since(self.started) >= OPENING_DELAY => {
                Body::Opening
            }
            None => Body::Blank,
            Some(false) => Body::Failed,
            Some(true) if empty => Body::Empty,
            Some(true) => Body::Content,
        }
    }
}

/// The loading line (components.md 5, Page states): one line of
/// `type.small` `text.tertiary`, at the top-left of the body. `key` is
/// `common.opening` or a view's own loading line.
pub fn loading_line(key: Key, locale: Locale, t: &Tokens) -> Div {
    type_scale::SMALL
        .el()
        .text_color(t.text_tertiary)
        .child(text(locale, key))
}

/// "Opening...", for a page with nothing yet to show.
pub fn opening(locale: Locale, t: &Tokens) -> Div {
    loading_line(Key::CommonOpening, locale, t)
}

/// The load error of a page or list (components.md 5, Page states): the
/// empty-state layout with "Could not open this page", what to do, then
/// Try again and the ghost Show the log. `id` names the page, for the buttons'
/// element ids.
pub fn load_failed(
    id: &str,
    locale: Locale,
    t: &Tokens,
    retry: impl Fn(&mut Window, &mut App) + 'static,
) -> Div {
    div()
        .flex()
        .flex_col()
        .child(
            type_scale::HEADING
                .el()
                .text_color(t.text_primary)
                .child(text(locale, Key::PageLoadFailed)),
        )
        .child(
            type_scale::READING
                .el()
                .mt(px(8.))
                .max_w(px(480.))
                .text_color(t.text_secondary)
                .child(text(locale, Key::PageLoadFailedBody)),
        )
        .child(
            div()
                .mt(px(16.))
                .flex()
                .flex_row()
                .gap(px(8.))
                .child(
                    ui::button(
                        gpui::SharedString::from(format!("{id}-retry")),
                        text(locale, Key::CommonTryAgain),
                        Variant::Secondary,
                        false,
                        t,
                    )
                    .on_click(move |_, window, cx| retry(window, cx)),
                )
                .children(crate::log::path().map(|log| {
                    ui::button(
                        gpui::SharedString::from(format!("{id}-log")),
                        text(locale, Key::OpenfailShowLog),
                        Variant::Ghost,
                        false,
                        t,
                    )
                    .on_click(move |_, _, cx| cx.reveal_path(log))
                })),
        )
}

/// What stands in for a page's content until its load has answered: the
/// load error, "Opening...", or nothing under 400 ms. `None` once it has
/// (its content, or its own empty state, shows). `retry` starts the load
/// again.
pub fn stand_in<V: 'static>(
    load: &PageLoad,
    id: &'static str,
    locale: Locale,
    t: &Tokens,
    cx: &Context<V>,
    retry: impl Fn(&mut V, &mut Context<V>) + 'static,
) -> Option<Div> {
    match load.body(false) {
        Body::Failed => {
            let page = cx.entity().downgrade();
            Some(load_failed(id, locale, t, move |_, cx| {
                let _ = page.update(cx, |page, cx| retry(page, cx));
            }))
        }
        Body::Opening => Some(opening(locale, t)),
        Body::Blank => Some(div()),
        Body::Empty | Body::Content => None,
    }
}

/// The shared check of each page's failure path: its own load, made to
/// fail through [`crate::db::Db::fail_loads`], shows the load error and
/// never "empty"; the same load, once it works again, answers.
#[cfg(test)]
pub mod test_support {
    use super::*;
    use crate::db::Db;

    /// A database in a temporary directory, for a page's load. Keep the
    /// directory alive while the database is used.
    pub fn temp_db() -> (Db, tempfile::TempDir) {
        let temp = crate::db::test_support::temp_store();
        (Db::new(temp.store), temp.dir)
    }

    /// An import by Claude Code into `project`, from its outline.
    pub fn import(
        store: &mut acta_core::Store,
        project: acta_core::model::ProjectId,
        outline: &str,
    ) -> acta_core::model::ImportId {
        use acta_core::agent::args::FillArgs;
        use acta_core::agent::{Agent, Session, fill::Desk};
        let mut session = Session::unbound(acta_core::model::Author::Claude);
        session.project = Some(project);
        let mut agent = Agent {
            store,
            session: &mut session,
        };
        let mut desk = Desk::at(None, None);
        let dry = FillArgs {
            outline: Some(outline.into()),
            ..FillArgs::default()
        };
        let dry = desk.call(&mut agent, dry, 0);
        let write = FillArgs {
            confirm: Some(dry.code.unwrap_or_else(|| panic!("{:?}", dry.reply))),
            ..FillArgs::default()
        };
        desk.call(&mut agent, write, 0).reply.unwrap();
        store.imports(None).unwrap()[0].id
    }

    /// Undoes it, as the person does.
    pub fn undo_import(store: &mut acta_core::Store, id: acta_core::model::ImportId) {
        let read = store.undo_import_preview(id).unwrap();
        let done = store.undo_import(id, &read, acta_core::model::Author::Human);
        assert!(matches!(
            done,
            Ok(acta_core::store::UndoOutcome::Undone { .. })
        ));
    }

    /// Run `query` (the page's own load, over `db`) failing, then working.
    pub async fn check_failing_load<R: Send + 'static>(
        cx: &mut gpui::TestAppContext,
        db: &Db,
        query: impl Fn(&App) -> Task<acta_core::Result<R>>,
    ) -> R {
        db.fail_loads(true);
        let mut load = PageLoad::new();
        let failed = cx.update(|cx| query(cx)).await;
        assert!(failed.is_err(), "the load goes through Db::load");
        assert!(load.answer("test", failed).is_none());
        assert_eq!(load.body(true), Body::Failed, "a failure is never empty");
        assert_eq!(load.body(false), Body::Failed);
        db.fail_loads(false);
        let mut load = PageLoad::new();
        let answered = load
            .answer("test", cx.update(|cx| query(cx)).await)
            .expect("the load works again");
        assert!(load.answered());
        answered
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use gpui::AppContext as _;

    fn at(load: &PageLoad, ms: u64) -> Instant {
        load.started + Duration::from_millis(ms)
    }

    #[test]
    fn a_first_load_is_blank_then_says_opening_after_400_ms() {
        let load = PageLoad::new();
        assert_eq!(load.body_at(true, at(&load, 0)), Body::Blank);
        assert_eq!(load.body_at(true, at(&load, 399)), Body::Blank);
        assert_eq!(load.body_at(true, at(&load, 400)), Body::Opening);
    }

    #[test]
    fn a_failed_load_is_neither_empty_nor_content() {
        let mut load = PageLoad::new();
        let none: Option<()> = load.answer("test", Err(acta_core::Error::ReadOnly));
        assert!(none.is_none());
        assert!(load.failed());
        assert!(!load.answered());
        assert_eq!(load.body_at(true, at(&load, 0)), Body::Failed);
        assert_eq!(load.body_at(false, at(&load, 5000)), Body::Failed);
    }

    #[test]
    fn empty_shows_only_once_the_load_has_answered() {
        let mut load = PageLoad::new();
        assert_ne!(load.body_at(true, at(&load, 0)), Body::Empty);
        assert_eq!(load.answer("test", Ok(3)), Some(3));
        assert_eq!(load.body_at(true, at(&load, 0)), Body::Empty);
        assert_eq!(load.body_at(false, at(&load, 0)), Body::Content);
    }

    #[gpui::test]
    fn a_reload_keeps_the_last_answer_and_try_again_starts_over(cx: &mut gpui::TestAppContext) {
        struct Page(PageLoad);
        let page = cx.new(|_| Page(PageLoad::new()));
        page.update(cx, |page, cx| {
            page.0.answer::<()>("test", Err(acta_core::Error::ReadOnly));
            // A live reload while the error shows: the error stays.
            page.0.begin(cx);
            assert_eq!(page.0.body(false), Body::Failed);
            page.0.answer("test", Ok(()));
            assert_eq!(page.0.body(false), Body::Content);
            // A reload after content keeps the content.
            page.0.begin(cx);
            assert_eq!(page.0.body(false), Body::Content);
            page.0.answer::<()>("test", Err(acta_core::Error::ReadOnly));
            // Try again: blank, as a first load.
            page.0.retry(cx);
            assert_eq!(page.0.body(false), Body::Blank);
        });
    }
}
