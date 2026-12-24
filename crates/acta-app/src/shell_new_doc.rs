//! The shell's side of "New document from file..." (docs/design/components-
//! knowledge.md 5): the system's dialog, the page of a document that does not
//! exist yet, and what follows its Save or its Cancel.

use super::*;
use crate::new_doc::{self, Refusal};

impl Shell {
    /// The record a new document belongs to: the open page's, else the
    /// active project.
    pub(super) fn new_doc_owner(&mut self, cx: &mut Context<Self>) -> Option<Owner> {
        let owner = self.origin(cx).map(|o| o.owner);
        owner.or_else(|| self.bench()?.active_project.map(Owner::Project))
    }

    pub(super) fn new_doc_from_file(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(owner) = self.new_doc_owner(cx) else {
            return;
        };
        let locale = settings::locale(cx);
        let chosen = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: false,
            prompt: Some(text(locale, Key::CmdKbFromFile).into()),
        });
        cx.spawn_in(window, async move |shell, cx| {
            let Ok(Ok(Some(mut paths))) = chosen.await else {
                return;
            };
            let Some(path) = paths.pop() else { return };
            let _ = shell.update_in(cx, |shell, window, cx| {
                shell.open_new_doc(owner, path, window, cx)
            });
        })
        .detach();
    }

    /// Read `path` off the UI thread, then open its editor in the active
    /// tab, or say why not.
    pub(super) fn open_new_doc(
        &mut self,
        owner: Owner,
        path: std::path::PathBuf,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let name = crate::paths_view::last_segment(&path.to_string_lossy()).to_owned();
        let read = cx.background_spawn(async move { new_doc::read(&path) });
        cx.spawn_in(window, async move |shell, cx| {
            let read = read.await;
            let _ = shell.update_in(cx, |shell, window, cx| {
                let Some(ws) = shell.bench().map(|b| b.ws.clone()) else {
                    return;
                };
                let locale = settings::locale(cx);
                let file = Arg::Text(&name);
                let refused = match read {
                    Ok(doc) => return shell.show_new_doc(owner, doc, window, cx),
                    Err(Refusal::NotText) => tr(locale, Key::KbFileNotText, &[("name", file)]),
                    Err(Refusal::TooLarge(size)) => {
                        let size = crate::attach::size_label(locale, size);
                        tr(
                            locale,
                            Key::KbFileTooLarge,
                            &[("name", file), ("size", Arg::Text(&size))],
                        )
                    }
                    Err(Refusal::Unreadable) => {
                        tr(locale, Key::AttachReadFailed, &[("name", file)])
                    }
                };
                ws.update(cx, |ws, cx| ws.toast(refused, ToastKind::Error, cx));
            });
        })
        .detach();
    }

    fn show_new_doc(
        &mut self,
        owner: Owner,
        doc: new_doc::FromFile,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(bench) = self.bench() else { return };
        let ws = bench.ws.clone();
        let Some(project) = ws.read(cx).project_of(owner) else {
            return;
        };
        let page = cx.new(|cx| DocPage::from_file(ws, owner, project, doc, cx));
        let Some(bench) = self.bench() else { return };
        bench.new_docs.0 += 1;
        let n = bench.new_docs.0;
        bench.new_docs.1.insert(n, page);
        self.navigate(Route::NewDoc(n), true, window, cx);
    }

    /// The document was saved as `saved`, or cancelled: its page becomes the
    /// saved document's, or gives its place back to the page before it.
    pub(super) fn end_new_doc(
        &mut self,
        saved: Option<KbId>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(bench) = self.bench() else { return };
        let Some(route @ Route::NewDoc(n)) = bench.history.current() else {
            return;
        };
        bench.new_docs.1.remove(&n);
        if let Some(id) = saved {
            bench.history.replace(Route::Kb(id));
        }
        bench.history.forget(route);
        let next = match (bench.history.current(), bench.active_project) {
            (Some(next), _) => next,
            (None, Some(project)) => Route::Project(project),
            (None, None) => Route::Settings,
        };
        bench.history.replace(next);
        self.show(next, window, cx);
    }

    /// The documents whose tab was closed or whose history left them: their
    /// text goes, as Cancel does (the file is still where it was).
    pub(super) fn drop_new_docs(&mut self) {
        let Some(bench) = self.bench() else { return };
        if bench.new_docs.1.is_empty() {
            return;
        }
        let kept: Vec<Route> = std::iter::once(&bench.history)
            .chain(bench.slots.values().map(|s| &s.history))
            .flat_map(|h| h.routes())
            .collect();
        let gone: Vec<u32> = bench
            .new_docs
            .1
            .keys()
            .copied()
            .filter(|n| !kept.contains(&Route::NewDoc(*n)))
            .collect();
        for n in gone {
            bench.new_docs.1.remove(&n);
            // Nor does "Reopen closed tab" lead back to it.
            for history in &mut bench.closed_tabs {
                history.forget(Route::NewDoc(n));
            }
        }
        bench.closed_tabs.retain(|h| h.current().is_some());
    }
}
