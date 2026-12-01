//! Debug builds, `ACTA_DEV_OVERLAY=focus-walk`: the test hook of "Who
//! writes what" (docs/design/components-records.md 5). Once the workspace
//! has loaded it opens every page of the active project (the project, each
//! epic and topic, the inbox, the knowledge base, the Questions page) and
//! the app's own pages, and on each:
//!
//! - presses `Enter` on every block a record page steps through (and on
//!   the first question inside the Questions section), then `Esc`;
//! - walks the page's focus order with `Tab` (`focus_next`) until it comes
//!   back to where it started.
//!
//! After every step no correction editor may be blank (a multi-line editor
//! with no text outside the note editors, `editors::blank_corrections`).
//! On a topic whose current state is empty, `Enter` on the panel must open
//! nothing and keep the keyboard on it. Fold toggles are skipped (pressing
//! them would change the stored folds). Nothing is typed and nothing is
//! written. Each finding and a last summary line go to stderr, then the
//! app quits.

use std::time::Duration;

use gpui_kit::{AsyncWindowContext, Context, Keystroke, WeakEntity, Window};

use super::{PageView, Shell};
use crate::editors::{self, Class};
use crate::record::Block;
use crate::route::Route;

/// The longest `Tab` walk on one page.
const MAX_STOPS: usize = 400;

#[derive(Default)]
struct Walk {
    pages: usize,
    stops: usize,
    enters: usize,
    /// Editors reached, by class: shows the walk sees them.
    notes: usize,
    corrections: usize,
    defects: Vec<String>,
    empty_states: usize,
}

impl Shell {
    pub(super) fn dev_focus_walk(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        cx.spawn_in(window, async move |shell, cx| {
            wait(cx, 2500).await;
            let routes = shell
                .update(cx, |shell, cx| shell.walk_routes(cx))
                .unwrap_or_default();
            let mut walk = Walk::default();
            for route in routes {
                if visit(&shell, route, &mut walk, cx).await.is_err() {
                    break;
                }
            }
            eprintln!(
                "focus-walk: done pages={} stops={} enters={} reached notes={} corrections={} empty-states={} defects={}",
                walk.pages,
                walk.stops,
                walk.enters,
                walk.notes,
                walk.corrections,
                walk.empty_states,
                walk.defects.len()
            );
            for d in &walk.defects {
                eprintln!("focus-walk: DEFECT {d}");
            }
            let _ = shell.update(cx, |_, cx| cx.quit());
        })
        .detach();
    }

    /// Every page of the active project, then the app's own pages.
    fn walk_routes(&mut self, cx: &mut Context<Self>) -> Vec<Route> {
        let Some(bench) = self.bench() else {
            return Vec::new();
        };
        let Some(project) = bench.active_project else {
            return Vec::new();
        };
        let ws = bench.ws.read(cx);
        let Some(tree) = ws.projects.iter().find(|t| t.project.id == project) else {
            return Vec::new();
        };
        let mut out = vec![Route::Project(project)];
        for (epic, topics) in &tree.epics {
            out.push(Route::Epic(epic.id));
            out.extend(topics.iter().map(|t| Route::Topic(t.id)));
        }
        out.extend(tree.loose_topics.iter().map(|t| Route::Topic(t.id)));
        out.extend([
            Route::Inbox(project),
            Route::Knowledge(project),
            Route::Questions(acta_core::model::Owner::Project(project)),
            Route::Contacts,
            Route::Settings,
            Route::Shortcuts,
            Route::Trash,
        ]);
        out
    }

    /// The record page shown, if any.
    fn walk_record(&mut self) -> Option<gpui_kit::Entity<crate::record_page::RecordPage>> {
        match &self.bench()?.page {
            PageView::Record(page) => Some(page.clone()),
            _ => None,
        }
    }
}

async fn wait(cx: &mut AsyncWindowContext, ms: u64) {
    cx.background_executor()
        .timer(Duration::from_millis(ms))
        .await;
}

fn key(name: &'static str) -> Keystroke {
    Keystroke::parse(name).expect("a key")
}

/// After a step: a blank correction editor anywhere is a defect; the
/// editor with the keyboard is counted by class.
fn check(walk: &mut Walk, route: Route, step: &str, window: &Window, cx: &gpui_kit::App) {
    let blank = editors::blank_corrections(cx);
    if blank > 0 {
        walk.defects.push(format!(
            "{} {step}: {blank} blank correction editor(s)",
            route.key()
        ));
    }
    match editors::focused(window, cx) {
        Some((Class::Note, _)) => walk.notes += 1,
        Some((Class::Correction, _)) => walk.corrections += 1,
        _ => {}
    }
}

fn press(cx: &mut AsyncWindowContext, name: &'static str) -> gpui_kit::Result<()> {
    cx.update(|window, cx| {
        window.dispatch_keystroke(key(name), cx);
    })
}

async fn visit(
    shell: &WeakEntity<Shell>,
    route: Route,
    walk: &mut Walk,
    cx: &mut AsyncWindowContext,
) -> gpui_kit::Result<()> {
    shell.update_in(cx, |shell, window, cx| {
        shell.navigate(route, true, window, cx)
    })?;
    wait(cx, 900).await;
    walk.pages += 1;
    let blocks = shell.update(cx, |shell, cx| {
        shell
            .walk_record()
            .map(|p| p.read(cx).dev_blocks())
            .unwrap_or_default()
    })?;
    for block in blocks {
        if matches!(block, Block::Fold(_)) {
            continue;
        }
        let state_before = shell.update_in(cx, |shell, window, cx| {
            let page = shell.walk_record()?;
            let focused = page.update(cx, |p, cx| p.dev_focus_block(block, window, cx));
            Some((focused, page.read(cx).dev_state()))
        })?;
        // Keys go through the window, outside any update of the shell.
        press(cx, "enter")?;
        walk.enters += 1;
        wait(cx, 120).await;
        // `Enter` on the Questions header goes to the first row; `Enter`
        // there edits it.
        if block == Block::Questions {
            press(cx, "enter")?;
            wait(cx, 120).await;
        }
        shell.update_in(cx, |shell, window, cx| {
            check(walk, route, &format!("{block:?} Enter"), window, cx);
            // The empty current state: nothing opens, the keyboard stays.
            if block == Block::State
                && let Some((true, (true, _))) = state_before
                && let Some(page) = shell.walk_record()
            {
                walk.empty_states += 1;
                let (_, open) = page.read(cx).dev_state();
                let kept = page.read(cx).dev_has_focus(block, window);
                if open || !kept {
                    walk.defects.push(format!(
                        "{} Enter on the empty current state: editor open {open}, focus kept {kept}",
                        route.key()
                    ));
                }
            }
        })?;
        press(cx, "escape")?;
        if block == Block::Questions {
            press(cx, "escape")?;
        }
        wait(cx, 60).await;
    }
    // The page's focus order, from its first stop around to it again.
    shell.update_in(cx, |_, window, cx| {
        window.focus_next(cx);
        let first = window.focused(cx);
        for i in 0..MAX_STOPS {
            walk.stops += 1;
            check(walk, route, &format!("Tab {i}"), window, cx);
            window.focus_next(cx);
            if window.focused(cx) == first {
                break;
            }
        }
    })?;
    Ok(())
}
