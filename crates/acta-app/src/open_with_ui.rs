//! "Open in another app" in the window (ADR 0012, amendment 2026-11-25;
//! components-attachments.md 5): the first-use sentence, the copy handed
//! to the system's opener, the poll that saves changes back with the quiet
//! toast "Saved back to {note}.", the "Done?" bar when the human comes
//! back to Acta, the status bar's "{n} files being edited" and its menu,
//! and the last save back at quit and at the next start. The logic is in
//! `open_with`; the copies are only ever locked off the UI thread, the
//! window reads [`Editing::shown`].

use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::{Arc, Mutex};

use acta_core::model::Attachment;
use gpui_kit::{App, Context, Global};

use crate::attach_ui::{Files, FilesEvent};
use crate::i18n::{Arg, Key, tr};
use crate::open_with::{
    Copies, Event, Finish, NAME_BYTES, OpenError, POLL, holders, owner_label, root_of,
    safe_file_name,
};
use crate::settings;
use crate::workspace::{Toast, ToastAction, ToastKind, WorkspaceEvent};

/// Hands a copy to another app: the system's opener, or a stub in the
/// debug hooks (no app is started there).
#[derive(Clone)]
pub struct Opener(pub Rc<OpenFn>);

type OpenFn = dyn Fn(&Path, &mut App);

impl Global for Opener {}

fn opener(cx: &App) -> Rc<OpenFn> {
    cx.try_global::<Opener>()
        .map(|o| o.0.clone())
        .unwrap_or_else(|| Rc::new(|path: &Path, cx: &mut App| cx.open_with_system(path)))
}

type Shared = Arc<Mutex<Option<Copies>>>;

/// The copies a previous run kept (refused or locked), read at the start
/// with the store, for the window's list.
static RESUMED: Mutex<Option<Copies>> = Mutex::new(None);

/// A copy as the status bar's list shows it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Shown {
    pub key: u64,
    pub name: String,
    /// Its last save back was refused: "not saved back".
    pub refused: bool,
}

/// The copies of the window, and what the window shows of them.
#[derive(Default)]
pub struct Editing {
    /// Locked off the UI thread only, before the store when both are.
    copies: Shared,
    /// Each copy open, in the order they were opened.
    pub shown: Vec<Shown>,
    /// Copies saved back since the human was last in Acta.
    unseen: Vec<u64>,
    polling: bool,
}

fn lock(copies: &Shared) -> std::sync::MutexGuard<'_, Option<Copies>> {
    copies.lock().unwrap_or_else(|poison| poison.into_inner())
}

fn shown_of(copies: &Copies) -> Vec<Shown> {
    copies
        .list()
        .iter()
        .map(|c| Shown {
            key: c.key,
            name: c.name.clone(),
            refused: c.refused,
        })
        .collect()
}

/// Whether "Open in another app" is offered for a file: never for one
/// that would run as a program (components-repo.md 5.R.3).
pub fn openable(file: &Attachment) -> bool {
    !acta_core::repo::fs::name_runs_as_program(&safe_file_name(&file.name, NAME_BYTES))
}

impl Files {
    /// "Open in another app": the first use per installation asks first
    /// (the shell opens the dialog), then opens at once.
    pub fn open_with(&mut self, file: &Attachment, cx: &mut Context<Self>) {
        if !openable(file) {
            let locale = settings::locale(cx);
            let message = tr(
                locale,
                Key::AttachOpenProgram,
                &[("name", Arg::Text(&file.name))],
            );
            self.toast(message, ToastKind::Error, None, cx);
            return;
        }
        if settings::current(cx).open_notice_seen {
            self.open_copy(file.clone(), cx);
        } else {
            cx.emit(FilesEvent::ConfirmOpen(file.clone()));
        }
    }

    /// The first-use dialog's Open.
    pub fn open_confirmed(&mut self, file: Attachment, cx: &mut Context<Self>) {
        settings::change(cx, |prefs| prefs.open_notice_seen = true);
        self.open_copy(file, cx);
    }

    /// Writes the copy off the UI thread, then hands it to the opener.
    pub fn open_copy(&mut self, file: Attachment, cx: &mut Context<Self>) {
        self.open_copy_then(file, cx, |_, _, _| {});
    }

    fn open_copy_then(
        &mut self,
        file: Attachment,
        cx: &mut Context<Self>,
        then: impl FnOnce(&mut Files, PathBuf, &mut Context<Files>) + 'static,
    ) {
        let db = self.ws.read(cx).db.clone();
        let copies = self.editing.copies.clone();
        let id = file.id;
        let task = cx.background_executor().spawn(async move {
            let mut guard = lock(&copies);
            let mut store = db.lock();
            let list = guard.get_or_insert_with(|| Copies::new(root_of(store.data_dir())));
            let opened = list.open(&mut store, id, None);
            (opened, shown_of(list))
        });
        cx.spawn(async move |this, cx| {
            let (opened, shown) = task.await;
            let _ = this.update(cx, |files, cx| {
                files.editing.shown = shown;
                let locale = settings::locale(cx);
                let name = Arg::Text(&file.name);
                match opened {
                    Ok(path) => {
                        (opener(cx))(&path, cx);
                        files.start_poll(cx);
                        then(files, path, cx);
                    }
                    Err(OpenError::Program) => {
                        let message = tr(locale, Key::AttachOpenProgram, &[("name", name)]);
                        files.toast(message, ToastKind::Error, None, cx);
                    }
                    Err(err) => {
                        // The log says what kind of failure, never the name.
                        let reason = match err {
                            OpenError::Io(e) => {
                                crate::log::line(&format!(
                                    "files: open copy failed: {:?}",
                                    e.kind()
                                ));
                                e.to_string()
                            }
                            OpenError::Store(e) => {
                                crate::log::line("files: open copy failed: store");
                                e.to_string()
                            }
                            OpenError::Program => String::new(),
                        };
                        let message = tr(
                            locale,
                            Key::AttachOpenFailed,
                            &[("name", name), ("reason", Arg::Text(&reason))],
                        );
                        files.toast(message, ToastKind::Error, None, cx);
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn toast(
        &mut self,
        message: String,
        kind: ToastKind,
        action: Option<ToastAction>,
        cx: &mut Context<Self>,
    ) {
        self.ws.update(cx, |_, cx| {
            cx.emit(WorkspaceEvent::Toast(Toast {
                message,
                kind,
                action,
            }))
        });
    }

    /// Looks at the copies every second while there are any.
    fn start_poll(&mut self, cx: &mut Context<Self>) {
        if self.editing.polling {
            return;
        }
        self.editing.polling = true;
        let db = self.ws.read(cx).db.clone();
        let copies = self.editing.copies.clone();
        cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor().timer(POLL).await;
                let (db, copies) = (db.clone(), copies.clone());
                let polled = cx
                    .background_executor()
                    .spawn(async move {
                        let mut guard = lock(&copies);
                        let Some(list) = guard.as_mut() else {
                            return (Vec::new(), Vec::new());
                        };
                        let events: Vec<(Event, String)> = list
                            .poll(|| db.lock(), &holders)
                            .into_iter()
                            .map(|e| {
                                let label = match &e {
                                    Event::Saved { attachment, .. } => {
                                        owner_label(&db.lock(), *attachment)
                                    }
                                    _ => String::new(),
                                };
                                (e, label)
                            })
                            .collect();
                        (events, shown_of(list))
                    })
                    .await;
                let more = this
                    .update(cx, |files, cx| {
                        files.polled(polled.0, polled.1, cx);
                        if files.editing.shown.is_empty() {
                            files.editing.polling = false;
                        }
                        files.editing.polling
                    })
                    .unwrap_or(false);
                if !more {
                    break;
                }
            }
        })
        .detach();
    }

    fn polled(&mut self, events: Vec<(Event, String)>, shown: Vec<Shown>, cx: &mut Context<Self>) {
        let locale = settings::locale(cx);
        let mut saved = false;
        for (event, label) in events {
            match event {
                Event::Saved { key, .. } => {
                    saved = true;
                    self.editing.unseen.retain(|k| *k != key);
                    self.editing.unseen.push(key);
                    let message = tr(locale, Key::AttachSavedBack, &[("note", Arg::Text(&label))]);
                    self.toast(message, ToastKind::Done, None, cx);
                }
                Event::Failed { name, reason, .. } => {
                    let message = tr(
                        locale,
                        Key::AttachSyncFailed,
                        &[("name", Arg::Text(&name)), ("reason", Arg::Text(&reason))],
                    );
                    self.toast(message, ToastKind::Error, None, cx);
                }
                Event::Released { key } => self.editing.unseen.retain(|k| *k != key),
            }
        }
        self.editing.shown = shown;
        if saved {
            // The strips show the new size.
            self.ws.update(cx, |ws, cx| ws.reload(cx));
        }
        cx.notify();
    }

    /// The window is active again: after a save in the other app, the
    /// bar "{file} saved to the note. Done?" (a toast with Done and Keep
    /// editing), for the copy saved last.
    pub fn returned(&mut self, cx: &mut Context<Self>) {
        let Some(key) = self.editing.unseen.pop() else {
            return;
        };
        self.editing.unseen.clear();
        let Some(name) = self.name_of(key) else {
            return;
        };
        let locale = settings::locale(cx);
        let message = tr(locale, Key::AttachEditPrompt, &[("file", Arg::Text(&name))]);
        self.toast(
            message,
            ToastKind::EditDone,
            Some(ToastAction::EditDone(key)),
            cx,
        );
    }

    /// Done: a last save back, then the copy is deleted. A copy another
    /// app still holds stays, with a toast saying so.
    pub fn done_editing(&mut self, key: u64, cx: &mut Context<Self>) {
        let db = self.ws.read(cx).db.clone();
        let copies = self.editing.copies.clone();
        let name = self.name_of(key).unwrap_or_default();
        let task = cx.background_executor().spawn(async move {
            let mut guard = lock(&copies);
            match guard.as_mut() {
                Some(list) => (list.finish(key, || db.lock()), shown_of(list)),
                None => (Finish::Done { saved: false }, Vec::new()),
            }
        });
        cx.spawn(async move |this, cx| {
            let (finished, shown) = task.await;
            let _ = this.update(cx, |files, cx| {
                files.editing.shown = shown;
                files.editing.unseen.retain(|k| *k != key);
                let locale = settings::locale(cx);
                match finished {
                    Finish::Done { saved } => {
                        if saved {
                            files.ws.update(cx, |ws, cx| ws.reload(cx));
                        }
                    }
                    Finish::Busy => {
                        let message =
                            tr(locale, Key::AttachEditBusy, &[("file", Arg::Text(&name))]);
                        files.toast(message, ToastKind::Error, None, cx);
                    }
                    Finish::Failed { reason } => {
                        let message = tr(
                            locale,
                            Key::AttachSyncFailed,
                            &[("name", Arg::Text(&name)), ("reason", Arg::Text(&reason))],
                        );
                        files.toast(message, ToastKind::Error, None, cx);
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn name_of(&self, key: u64) -> Option<String> {
        self.editing
            .shown
            .iter()
            .find(|s| s.key == key)
            .map(|s| s.name.clone())
    }

    /// The status bar's list: each copy open.
    pub fn editing(&self) -> &[Shown] {
        &self.editing.shown
    }

    /// A copy not saved back: the file manager on its folder, the file
    /// selected (the human's way to keep the edits elsewhere).
    pub fn show_copy(&mut self, key: u64, cx: &mut Context<Self>) {
        let copies = self.editing.copies.clone();
        let task = cx
            .background_executor()
            .spawn(async move { lock(&copies).as_ref().and_then(|l| l.path_of(key)) });
        cx.spawn(async move |_, cx| {
            if let Some(path) = task.await {
                cx.update(|cx| cx.reveal_path(&path));
            }
        })
        .detach();
    }

    /// A copy not saved back, deleted as the human chose.
    pub fn discard_copy(&mut self, key: u64, cx: &mut Context<Self>) {
        let db = self.ws.read(cx).db.clone();
        let copies = self.editing.copies.clone();
        let task = cx.background_executor().spawn(async move {
            let mut guard = lock(&copies);
            match guard.as_mut() {
                Some(list) => {
                    let _ = list.discard(key, || db.lock());
                    shown_of(list)
                }
                None => Vec::new(),
            }
        });
        cx.spawn(async move |this, cx| {
            let shown = task.await;
            let _ = this.update(cx, |files, cx| {
                files.editing.shown = shown;
                cx.notify();
            });
        })
        .detach();
    }

    /// The window's first moments: the copies the last run kept are listed
    /// again, with a toast saying they were not saved back.
    pub fn resume_copies(&mut self, cx: &mut Context<Self>) {
        let resumed = RESUMED
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
            .take();
        let Some(list) = resumed.filter(|l| !l.list().is_empty()) else {
            return;
        };
        let shown = shown_of(&list);
        *lock(&self.editing.copies) = Some(list);
        let kept = shown.iter().filter(|s| s.refused).count();
        self.editing.shown = shown;
        if kept > 0 {
            let locale = settings::locale(cx);
            let message = tr(
                locale,
                Key::AttachRecoverKept,
                &[("n", Arg::Count(kept as u64))],
            );
            self.toast(message, ToastKind::Error, None, cx);
        }
        self.start_poll(cx);
        cx.notify();
    }

    /// Debug builds, `ACTA_DEV_OVERLAY=attach-open-*`: `file` opened with a
    /// stub opener (no app starts), then a save simulated by writing to
    /// the copy; `-saved` stops at the "Saved back" toast, the others come
    /// back to Acta for the "Done?" bar, `-menu` opens the status bar's
    /// list and `-done` chooses Done.
    #[cfg(debug_assertions)]
    pub fn dev_open_with(&mut self, which: &str, file: Attachment, cx: &mut Context<Self>) {
        cx.set_global(Opener(Rc::new(|_, _| {})));
        let which = which.to_owned();
        self.open_copy_then(file, cx, move |_, path, cx| {
            cx.spawn(async move |this, cx| {
                cx.background_executor()
                    .timer(std::time::Duration::from_millis(600))
                    .await;
                // The other app's save: the copy gets a line more.
                let _ = std::fs::OpenOptions::new()
                    .append(true)
                    .open(&path)
                    .and_then(|mut f| {
                        std::io::Write::write_all(&mut f, b"\nEdited by Alexandre.\n")
                    });
                if which == "attach-open-saved" {
                    return;
                }
                cx.background_executor()
                    .timer(std::time::Duration::from_millis(2500))
                    .await;
                let _ = this.update(cx, |files, cx| {
                    files.returned(cx);
                    if which == "attach-open-menu" {
                        cx.emit(FilesEvent::EditingMenu);
                    }
                    // Done from the bar: the copy goes, and the item.
                    if which == "attach-open-done"
                        && let Some(key) = files.editing.shown.last().map(|s| s.key)
                    {
                        files.done_editing(key, cx);
                    }
                });
            })
            .detach();
        });
    }
}

/// Quitting: every copy saved back if it changed, then deleted, on this
/// thread (the window is going away).
pub fn quit(cx: &mut App) {
    let Some(hub) = cx.try_global::<crate::attach_ui::FilesHub>() else {
        return;
    };
    let files = hub.0.read(cx);
    let copies = files.editing.copies.clone();
    let db = files.ws.read(cx).db.clone();
    let mut guard = lock(&copies);
    if let Some(list) = guard.as_mut() {
        let (saved, left) = list.finish_all(|| db.lock());
        crate::log::line(&format!(
            "files: copies at quit: {saved} saved back, {left} left for the next start"
        ));
    }
}

/// The next start: the copies the last run left (a crash, or kept at
/// quit) are saved back and deleted, before anything else reads the store;
/// those kept are listed again by [`Files::resume_copies`].
pub fn recover_at_start(store: &mut acta_core::Store) {
    let root = root_of(store.data_dir());
    if !root.exists() {
        return;
    }
    let r = crate::open_with::recover(&root, store);
    crate::log::line(&format!(
        "files: copies left by the last run: {} saved back, {} removed, {} kept",
        r.saved, r.removed, r.kept
    ));
    if r.kept > 0 {
        *RESUMED.lock().unwrap_or_else(|poison| poison.into_inner()) =
            Some(Copies::resume(root, store));
    }
}
