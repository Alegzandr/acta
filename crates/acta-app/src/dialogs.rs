//! Dialogs (docs/design/components.md 5, Dialog; components-app.md 5): the
//! export dialog, the import preview, snapshot restore, and the terminal
//! restart confirmation. Centred, over the scrim, focus trapped, `Esc`
//! cancels and focus starts on the safe button.

use std::path::PathBuf;
use std::sync::Arc;

use crate::zoom::px;
use acta_core::model::ProjectId;
use acta_core::snapshots::{Snapshot, SnapshotKind};
use acta_core::store::{
    ExportFile, FileTotals, ImportChanges, ImportInto, ImportPlaces, ImportReport, Passphrase,
    Strength, VaultImport,
};
use acta_core::vault::BackupKey;
use acta_ui::component::input::{Input, InputEvent, InputState};
use gpui::AppContext as _;
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, App, Context, Entity, EventEmitter, FocusHandle, Focusable, InteractiveElement,
    IntoElement, ParentElement, Render, StatefulInteractiveElement, Styled, Subscription, Window,
    div,
};

use crate::i18n::{Arg, Key, Locale, number, text, tr};
use crate::icons::Icon;
use crate::settings;
use crate::theme::{RADIUS_SM, RADIUS_XL, Tokens};
use crate::type_scale;
use crate::ui::{self, Variant};
use crate::when;
use crate::workspace::{ToastKind, Workspace};

gpui::actions!(acta_dialog, [CancelDialog]);

/// A confirmation asked by a page (interaction.md 6.4): the title names
/// the object, the body the consequence, the button repeats the verb.
#[derive(Clone, Debug, PartialEq)]
pub struct Confirm {
    pub title: String,
    pub body: String,
    pub confirm: String,
    /// Run once confirmed (the index is unused).
    pub on_confirm: crate::palette::OnPick,
}

// One dialog lives at a time: the import report's size does not matter.
#[allow(clippy::large_enum_variant)]
pub enum Kind {
    Export {
        project: Option<(ProjectId, String)>,
        this_project: bool,
        /// (W) "Unlock..." under the vault's lines: Windows Hello failed.
        hello_failed: bool,
        /// "Include attached files", on by default (ADR 0012, 9).
        include_files: bool,
        /// The attached files of everything and of the project, once read.
        files: Option<(FileTotals, Option<FileTotals>)>,
    },
    /// "Hand over topics..." (ADR 0006, amendment 2026-12-16): the
    /// project's epics and topics to tick, then a passphrase as for a
    /// backup.
    Handover {
        project: (ProjectId, String),
        pick: crate::handover::Pick,
        /// The row the keyboard is on.
        cursor: usize,
    },
    /// "Import": the backup's passphrase, asked before the preview.
    ImportPassphrase {
        path: PathBuf,
        file_name: String,
        /// "Wrong passphrase.", under the field.
        error: Option<String>,
        /// Decrypting (about a second): the button waits.
        opening: bool,
    },
    Import {
        file_name: String,
        file: Arc<ExportFile>,
        report: ImportReport,
        /// "Show what changes": computed with the report.
        changes: Arc<ImportChanges>,
        /// "Into", for a file of one project: what it offers and what is
        /// chosen. The report and the changes are those of the choice once
        /// `counting` is over.
        into: Option<(ImportPlaces, ImportInto)>,
        /// From the key-loss screen: confirming sets the unreadable
        /// database aside and imports into a new one.
        recovery: bool,
        /// The key of the backup's vault, opened by the passphrase just
        /// typed; wiped with the dialog, or once the import used it.
        key: Option<BackupKey>,
    },
    /// The file could not be imported: one notice and Close.
    ImportRefused {
        file_name: String,
        message: String,
    },
    Snapshots {
        list: Vec<Snapshot>,
        /// Each snapshot's file size in bytes, in list order.
        sizes: Vec<u64>,
        selected: Option<usize>,
    },
    RestartTerminal,
    /// "Reset Acta?" (Settings, Data): confirmed by typing a word.
    Reset {
        /// "Also sign out of the chat and browser", off by default.
        sign_out: bool,
        /// "Also delete the voice models", off by default.
        voice_models: bool,
        /// Voice models are on this computer (the checkbox shows).
        has_models: bool,
        /// What is erased, once counted.
        counts: Option<acta_core::reset::ResetCounts>,
        /// Folders that could not be reached keep Acta's settings for
        /// Claude Code: asked before resetting anyway.
        unreachable: Option<usize>,
    },
    /// A page's own confirmation (a git action where a session works).
    Confirm(Confirm),
    /// "Remove Acta from Claude Code?" (Settings, Claude Code).
    RemoveSetup,
    /// "Install Git?" (Ready for Claude Code, ADR 0013): where it comes
    /// from, the scope, who updates it, and the exact command with Copy.
    ReadyInstall {
        tool: acta_core::prereqs::Tool,
        plan: acta_core::prereqs::Plan,
        update: bool,
        platform: acta_core::prereqs::Platform,
    },
    /// "Quit Acta?" while an install runs (it has no cancel).
    QuitInstalling {
        tool: acta_core::prereqs::Tool,
    },
    /// "Set up Claude Code?" (Settings, Claude Code): the open project
    /// and how many of its folders setup touches.
    Setup {
        project: Option<(acta_core::model::ProjectId, String)>,
        folders: usize,
    },
    /// "Dictate with your voice" (components-voice.md 5, First use).
    VoiceSetup,
    #[cfg(windows)]
    /// "Sign out and clear chat data?" (components-app.md 5, Chat panel).
    ChatSignOut,
    #[cfg(windows)]
    /// "Clear the browser's data?" (components-app.md 5, Agent browser).
    BrowserClear,
}

pub enum DialogEvent {
    Close,
    /// Key-loss import confirmed: start a new database from this file.
    Recover(Arc<ExportFile>),
    /// The terminal restart was confirmed.
    RestartTerminal,
    /// "Back up first..." from the reset confirmation.
    BackUpFirst,
    /// "Reset Acta" confirmed on the key-loss screen: erase in this
    /// process, before any database is opened (`acta_core::reset`).
    ResetHere(acta_core::reset::ResetOptions),
    /// A page's confirmation was confirmed: run its action.
    Confirmed(crate::palette::OnPick),
    /// Removing Acta from Claude Code was confirmed.
    RemoveSetup,
    /// Setup was confirmed, linking that project's folders.
    Setup(Option<acta_core::model::ProjectId>),
    /// An install of the Ready block was confirmed.
    ReadyRun {
        tool: acta_core::prereqs::Tool,
        plan: acta_core::prereqs::Plan,
        update: bool,
    },
    /// Quitting while an install runs was confirmed.
    Quit,
    #[cfg(windows)]
    /// Deleting the chat panel's profile was confirmed.
    ChatSignOut,
    #[cfg(windows)]
    /// Deleting the agent browser's profile was confirmed.
    BrowserClear,
}

pub struct Dialog {
    /// `None` on the key-loss screen, where no database is open.
    ws: Option<Entity<Workspace>>,
    pub kind: Kind,
    focus: FocusHandle,
    /// Cancel (or Close): the safe button, focused when the dialog opens.
    safe: FocusHandle,
    /// The install confirmation's "Details" are unfolded.
    details_open: bool,
    /// The passphrase fields of "Back up" (passphrase, repeat) and of
    /// "Import" (one), masked. Dropped as soon as the dialog moves on.
    fields: Vec<Entity<InputState>>,
    /// The handover's tree of checkboxes: arrows move, Space ticks.
    list: FocusHandle,
    list_scroll: gpui::ScrollHandle,
    /// The tree has focus: its cursor row shows.
    list_focused: bool,
    /// The import preview: the "Into" menu's highlighted item while it is
    /// open, "Show what changes" unfolded, and the preview being computed
    /// again for another project.
    into_menu: Option<usize>,
    into_focus: FocusHandle,
    _into_blur: Subscription,
    into_anchor: crate::menu::AnchorBounds,
    into_scroll: gpui::ScrollHandle,
    changes_open: bool,
    /// The import preview's body, which scrolls in a small window.
    body_scroll: gpui::ScrollHandle,
    changes_list: gpui::ListState,
    counting: Option<gpui::Task<()>>,
    /// Which field has focus, read at render for its ring.
    focused_field: Option<usize>,
    /// What the fields hold, read once per change, never per frame: the
    /// passphrase hint and readiness, or whether the reset word is typed.
    typed: Typed,
    /// The first of `_subs` that are not the fields': kept when they go.
    follows: usize,
    _subs: Vec<Subscription>,
}

impl EventEmitter<DialogEvent> for Dialog {}

#[cfg(debug_assertions)]
impl Dialog {
    /// The import preview with "Show what changes" unfolded, or the "Into"
    /// menu open, for a capture.
    pub fn dev_import(&mut self, menu: bool) {
        if let Kind::Import { changes, .. } = &self.kind {
            self.changes_list
                .reset(crate::import_preview::row_count(changes));
            self.changes_open = !menu;
            self.into_menu = menu.then_some(0);
        }
    }
}

impl Focusable for Dialog {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

/// A file size in megabytes with one decimal, in the language's number
/// form: "12.4 MB", "12,4 Mo" (copy.md 10.2).
pub fn size_mb(locale: Locale, bytes: u64) -> String {
    let tenths = (bytes as f64 / 104_857.6).round() as u64;
    let whole = number(locale, tenths / 10);
    let sep = if locale == Locale::Fr { ',' } else { '.' };
    let size = format!("{whole}{sep}{}", tenths % 10);
    tr(locale, Key::SnapshotSize, &[("size", Arg::Text(&size))])
}

/// `acta-2026-11-21.acta-backup`, the backup's default name.
pub fn export_name(now_ms: i64) -> String {
    let day = acta_core::time::day_number(now_ms);
    let (y, m, d) = acta_core::time::civil_from_days(day);
    format!(
        "acta-{y:04}-{m:02}-{d:02}.{}",
        acta_core::store::BACKUP_EXTENSION
    )
}

/// Why a backup cannot be imported, as the dialog says it.
pub fn import_refusal(locale: Locale, err: acta_core::Error) -> String {
    match err {
        acta_core::Error::FormatTooNew { found, .. } => tr(
            locale,
            Key::ImportNewer,
            &[("n", Arg::Text(&found.to_string()))],
        ),
        acta_core::Error::FileTooLarge { size, limit } => import_too_large(locale, size, limit),
        acta_core::Error::WrongPassphrase => text(locale, Key::ImportWrongPassphrase),
        acta_core::Error::BackupDamaged => text(locale, Key::ImportDamaged),
        _ => text(locale, Key::ImportNotActa),
    }
}

/// The line under the passphrase fields of "Back up": how strong the
/// passphrase is, or that the two differ. `None` before anything is typed.
pub fn passphrase_hint(first: &str, repeat: &str) -> Option<(Key, bool)> {
    if first.is_empty() {
        return None;
    }
    // The repeat is judged once it is as long as the first.
    if !repeat.is_empty() && repeat != first && repeat.chars().count() >= first.chars().count() {
        return Some((Key::ExportPassphraseMismatch, true));
    }
    Some(match acta_core::store::strength(first) {
        Strength::TooShort => (Key::ExportPassphraseShort, false),
        Strength::Weak => (Key::ExportPassphraseWeak, true),
        Strength::Fair => (Key::ExportPassphraseFair, false),
        Strength::Strong => (Key::ExportPassphraseStrong, false),
    })
}

/// "4 projects · 120 topics · 2 files": what a reset erases, kinds with
/// none left out.
pub fn reset_counts_line(locale: Locale, c: &acta_core::reset::ResetCounts) -> String {
    [
        (Key::CountProjects, c.projects),
        (Key::CountTopics, c.topics),
        (Key::CountNotes, c.notes),
        (Key::CountDocuments, c.documents),
        (Key::CountMemories, c.memories),
        (Key::CountFiles, c.files),
        (Key::CountContacts, c.contacts),
    ]
    .into_iter()
    .filter(|(_, n)| *n > 0)
    .map(|(key, n)| tr(locale, key, &[("n", Arg::Count(n))]))
    .collect::<Vec<_>>()
    .join(" \u{b7} ")
}

/// What the dialog's fields hold, read once per change.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Typed {
    /// The line under "Back up"'s fields, and whether it is a warning.
    hint: Option<(Key, bool)>,
    /// The confirming button may be used.
    ready: bool,
}

/// The reset's confirmation word, typed in either case, spaces around it
/// ignored.
pub fn reset_word_matches(locale: Locale, typed: &str) -> bool {
    typed.trim().to_lowercase() == text(locale, Key::ResetWord)
}

/// A new backup may be saved: long enough, and repeated exactly.
pub fn passphrase_ready(first: &str, repeat: &str) -> bool {
    first.chars().count() >= acta_core::store::MIN_PASSPHRASE_CHARS && first == repeat
}

/// The result line of an import (components-app.md 5, Import).
pub fn import_done(locale: Locale, report: &ImportReport, missing_folders: u64) -> String {
    let total = report.total();
    let created = tr(
        locale,
        Key::ImportCountCreated,
        &[("n", Arg::Count(total.created.max(0) as u64))],
    );
    let updated = tr(
        locale,
        Key::ImportCountUpdated,
        &[("n", Arg::Count(total.updated.max(0) as u64))],
    );
    let mut message = tr(
        locale,
        Key::ImportDone,
        &[
            ("created", Arg::Text(&created)),
            ("updated", Arg::Text(&updated)),
        ],
    );
    if missing_folders > 0 {
        message.push(' ');
        message.push_str(&tr(
            locale,
            Key::ImportFolders,
            &[("n", Arg::Count(missing_folders))],
        ));
    }
    if report.folders_refused > 0 {
        message.push(' ');
        message.push_str(&tr(
            locale,
            Key::ImportNetworkFolders,
            &[("n", Arg::Count(report.folders_refused as u64))],
        ));
    }
    // Files exported without their content (ADR 0012, 9).
    if !report.files_not_in_export.is_empty() {
        message.push(' ');
        message.push_str(&tr(
            locale,
            Key::ImportFilesMissing,
            &[("n", Arg::Count(report.files_not_in_export.len() as u64))],
        ));
    }
    message
}

/// The export refused because, with its files, an import could not read
/// it back: `key` (`export.too_large`, `handover.too_large`) with the sizes.
fn too_large(locale: Locale, key: Key, size: u64, limit: u64) -> String {
    tr(
        locale,
        key,
        &[
            ("size", Arg::Text(&crate::attach::size_label(locale, size))),
            (
                "limit",
                Arg::Text(&crate::attach::size_label(locale, limit)),
            ),
        ],
    )
}

/// The result line of a key-loss recovery: [`import_done`], and, when the
/// file had folders that committed automatically, that they are Manual
/// now (commit modes never come from a file, ADR 0011).
pub fn recovery_done(
    locale: Locale,
    report: &ImportReport,
    missing_folders: u64,
    had_auto: bool,
) -> String {
    let mut message = import_done(locale, report, missing_folders);
    if had_auto {
        message.push(' ');
        message.push_str(&text(locale, Key::ImportRecoveredManual));
    }
    message
}

/// The refusal of a file too large to import, with its size.
pub fn import_too_large(locale: Locale, size: u64, limit: u64) -> String {
    let limit = tr(
        locale,
        Key::SnapshotSize,
        &[("size", Arg::Text(&number(locale, limit / (1024 * 1024))))],
    );
    tr(
        locale,
        Key::ImportTooLarge,
        &[
            ("size", Arg::Text(&size_mb(locale, size))),
            ("limit", Arg::Text(&limit)),
        ],
    )
}

/// The folder paths of an imported file that may be checked for
/// existence: those the import kept (never one that could name another
/// computer).
pub fn probe_safe_paths(file: &ExportFile) -> Vec<String> {
    file.folders
        .iter()
        .map(|f| f.path.clone())
        .filter(|p| acta_core::folder_path::is_probe_safe(p))
        .collect()
}

/// What importing `file` into an empty database does: every record is
/// created (the key-loss preview, before any database exists).
pub fn report_into_empty(file: &ExportFile) -> ImportReport {
    let created = |n: usize| acta_core::store::ImportCounts {
        created: n as i64,
        updated: 0,
        skipped: 0,
    };
    ImportReport {
        projects: created(file.projects.len()),
        epics: created(file.epics.len()),
        topics: created(file.topics.len()),
        entries: created(file.entries.len()),
        notes: created(file.notes.len()),
        knowledge: created(file.knowledge.len()),
        revisions: created(file.knowledge.iter().map(|k| k.revisions.len()).sum()),
        folders: created(probe_safe_paths(file).len()),
        folders_refused: (file.folders.len() - probe_safe_paths(file).len()) as i64,
        questions: created(file.questions.len()),
        contacts: created(file.contacts.len()),
        lifted: 0,
        revived: 0,
        attachments: created(file.attachments.len()),
        transcripts: created(file.transcripts.len()),
        vault_entries: created(file.vault.as_ref().map_or(0, |v| v.entries.len())),
        // With no database there is no vault: the file's is adopted.
        vault: if file.vault.is_some() {
            acta_core::store::VaultImport::Adopted
        } else {
            acta_core::store::VaultImport::None
        },
        files_not_in_export: Vec::new(),
    }
}

/// Which of the two keys a locked vault's backup is said to open with:
/// the platform's own when the vault has it.
fn opened_by(
    recovery: bool,
    password: bool,
    windows: bool,
    by_recovery: Key,
    by_master: Key,
) -> Key {
    if (windows && recovery) || !password {
        by_recovery
    } else {
        by_master
    }
}

/// The line of the import preview that says what happens to the backup's
/// vault, and the count it takes (components-vault.md 5, Backups). `opened`:
/// the backup's passphrase opens it; `unlocked`: the vault here is.
fn import_vault_line(
    file: &ExportFile,
    vault: VaultImport,
    opened: bool,
    unlocked: bool,
    windows: bool,
) -> Option<(Key, Option<u64>)> {
    let has = |kind: &str| {
        file.vault
            .as_ref()
            .is_some_and(|v| v.keys.iter().any(|k| k.key_id == v.uuid && k.kind == kind))
    };
    match vault {
        VaultImport::None | VaultImport::Skipped => None,
        VaultImport::Adopted if !opened => Some((
            opened_by(
                has("recovery"),
                has("password"),
                windows,
                Key::ImportVaultNewRecovery,
                Key::ImportVaultNewLockedMaster,
            ),
            None,
        )),
        VaultImport::Adopted if windows => Some((Key::ImportVaultNew, None)),
        VaultImport::Adopted if has("password") => Some((Key::ImportVaultNewMaster, None)),
        VaultImport::Adopted => Some((Key::ImportVaultNewChoose, None)),
        VaultImport::Same => Some((Key::ImportVaultSame, None)),
        VaultImport::Other { waiting } if waiting <= 0 => None,
        VaultImport::Other { waiting } => {
            let key = match (opened, unlocked) {
                (true, true) => Key::ImportVaultOther,
                (true, false) => Key::ImportVaultOtherUnlock,
                (false, _) => Key::ImportVaultOtherLocked,
            };
            Some((key, Some(waiting as u64)))
        }
    }
}

/// The label of a snapshot kind (components-app.md 5, Snapshot restore).
pub fn snapshot_label(locale: Locale, kind: SnapshotKind) -> String {
    match kind {
        SnapshotKind::Daily => text(locale, Key::SnapshotDaily),
        SnapshotKind::Import => text(locale, Key::SnapshotBeforeImport),
        SnapshotKind::Restore => text(locale, Key::SnapshotBeforeRestore),
        SnapshotKind::Migration => tr(
            locale,
            Key::SnapshotBeforeUpdate,
            &[("version", Arg::Text(acta_core::VERSION))],
        ),
        // Acta takes no manual snapshot itself and the catalogue has no word
        // for one; one made by the CLI reads as a daily one.
        SnapshotKind::Manual => text(locale, Key::SnapshotDaily),
    }
}

impl Dialog {
    pub fn new(
        ws: Option<Entity<Workspace>>,
        kind: Kind,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let focus = cx.focus_handle();
        // components.md 5, Dialog: focus starts on the safe button, except
        // in a passphrase dialog, where it starts in the field.
        let safe = cx.focus_handle().tab_index(0).tab_stop(true);
        window.focus(&safe, cx);
        // The export's checkbox says what the files add.
        if let (Kind::Export { project, .. }, Some(ws)) = (&kind, &ws) {
            let project = project.as_ref().map(|p| p.0);
            let task = ws.read(cx).db.run(cx, move |store| {
                let all = store.attachment_totals(None)?;
                let one = match project {
                    Some(p) => Some(store.attachment_totals(Some(p))?),
                    None => None,
                };
                Ok((all, one))
            });
            cx.spawn(async move |dialog, cx| {
                if let Ok(totals) = task.await {
                    let _ = dialog.update(cx, |d, cx| {
                        if let Kind::Export { files, .. } = &mut d.kind {
                            *files = Some(totals);
                        }
                        cx.notify();
                    });
                }
            })
            .detach();
        }
        // The reset says what it erases, in numbers.
        if let (Kind::Reset { .. }, Some(ws)) = (&kind, &ws) {
            let task = ws
                .read(cx)
                .db
                .run(cx, |store| acta_core::reset::counts(store));
            cx.spawn(async move |dialog, cx| {
                if let Ok(found) = task.await {
                    let _ = dialog.update(cx, |d, cx| {
                        if let Kind::Reset { counts, .. } = &mut d.kind {
                            *counts = Some(found);
                        }
                        cx.notify();
                    });
                }
            })
            .detach();
        }
        let mut subs = Vec::new();
        // "Back up" and the import preview say what the vault's state
        // means for the backup: they follow it.
        if let (Kind::Export { .. } | Kind::ImportPassphrase { .. }, Some(ws)) = (&kind, &ws) {
            subs.push(cx.observe(ws, |_, _, cx| cx.notify()));
        }
        let follows = subs.len();
        let locale = settings::locale(cx);
        let placeholders: &[Key] = match &kind {
            // A project with no topic has nothing to seal: no fields.
            Kind::Handover { pick, .. } if pick.rows.is_empty() => &[],
            Kind::Export { .. } | Kind::Handover { .. } => {
                &[Key::ExportPassphrase, Key::ExportPassphraseRepeat]
            }
            Kind::ImportPassphrase { .. } => &[Key::ExportPassphrase],
            Kind::Reset { .. } => &[Key::ResetWord],
            _ => &[],
        };
        let masked = !matches!(kind, Kind::Reset { .. });
        let mut fields = Vec::new();
        for (i, key) in placeholders.iter().enumerate() {
            let placeholder = text(locale, *key);
            let field = cx.new(|cx| {
                InputState::new(window, cx)
                    .masked(masked)
                    .placeholder(placeholder)
            });
            subs.push(cx.subscribe_in(
                &field,
                window,
                move |d: &mut Dialog, _, event: &InputEvent, window, cx| match event {
                    InputEvent::PressEnter { .. } => match &d.kind {
                        Kind::Export { .. } | Kind::Handover { .. } if i + 1 < d.fields.len() => {
                            let next = d.fields[i + 1].clone();
                            next.update(cx, |s, cx| s.focus(window, cx));
                        }
                        Kind::Export { .. } => d.export(cx),
                        Kind::Handover { .. } => d.handover(cx),
                        Kind::ImportPassphrase { .. } => d.open_backup(window, cx),
                        Kind::Reset { .. } => d.reset(cx),
                        _ => {}
                    },
                    InputEvent::Change => {
                        d.read_fields(cx);
                        cx.notify();
                    }
                    _ => {}
                },
            ));
            fields.push(field);
        }
        // The reset starts on Cancel, as every destructive confirmation;
        // the handover on its tree, the first thing to choose.
        let list = cx.focus_handle().tab_index(0).tab_stop(true);
        // Tab away from "Into" closes its menu.
        let into_focus = cx.focus_handle().tab_index(0).tab_stop(true);
        let into_blur = cx.on_blur(&into_focus, window, |d: &mut Dialog, _, cx| {
            if d.into_menu.take().is_some() {
                cx.notify();
            }
        });
        if matches!(&kind, Kind::Handover { pick, .. } if !pick.rows.is_empty()) {
            window.focus(&list, cx);
        } else if let (Some(first), true) = (fields.first(), masked) {
            first.update(cx, |s, cx| s.focus(window, cx));
        }
        Self {
            ws,
            kind,
            focus,
            safe,
            details_open: false,
            fields,
            list,
            list_scroll: gpui::ScrollHandle::new(),
            list_focused: false,
            into_menu: None,
            into_focus,
            _into_blur: into_blur,
            into_anchor: Default::default(),
            into_scroll: gpui::ScrollHandle::new(),
            changes_open: false,
            body_scroll: gpui::ScrollHandle::new(),
            changes_list: gpui::ListState::new(0, gpui::ListAlignment::Top, gpui::px(200.)),
            counting: None,
            focused_field: None,
            typed: Typed::default(),
            follows,
            _subs: subs,
        }
    }

    /// Reads the fields once, after a change.
    fn read_fields(&mut self, cx: &App) {
        let locale = settings::locale(cx);
        let first = self.field(0, cx);
        self.typed = match &self.kind {
            Kind::Export { .. } | Kind::Handover { .. } => {
                let repeat = self.field(1, cx);
                Typed {
                    hint: passphrase_hint(&first, &repeat),
                    ready: passphrase_ready(&first, &repeat),
                }
            }
            Kind::ImportPassphrase { .. } => Typed {
                hint: None,
                ready: !first.is_empty(),
            },
            Kind::Reset { .. } => Typed {
                hint: None,
                ready: reset_word_matches(locale, &first),
            },
            _ => Typed::default(),
        };
    }

    /// The key of the backup's vault, for the key-loss import.
    pub fn take_backup_key(&mut self) -> Option<BackupKey> {
        match &mut self.kind {
            Kind::Import { key, .. } => key.take(),
            _ => None,
        }
    }

    /// (W) "Unlock..." of "Back up": Windows Hello's own prompt, with no
    /// dialog over this one. A cancel changes nothing.
    fn unlock_vault(&mut self, cx: &mut Context<Self>) {
        use crate::vault_dialog::HelloUnlock;
        let Some(ws) = self.ws.clone() else { return };
        if let Kind::Export { hello_failed, .. } = &mut self.kind {
            *hello_failed = false;
        }
        let task = crate::vault_dialog::hello_unlock(&ws, cx);
        cx.spawn(async move |dialog, cx| {
            let done = task.await;
            let failed = matches!(done, HelloUnlock::Ask(_));
            if let HelloUnlock::Unlocked(vault) = done {
                ws.update(cx, |ws, cx| ws.vault_unlocked(vault, cx));
            }
            let _ = dialog.update(cx, |d, cx| {
                if let Kind::Export { hello_failed, .. } = &mut d.kind {
                    *hello_failed = failed;
                }
                cx.notify();
            });
        })
        .detach();
        cx.notify();
    }

    /// What "Back up" says of the vault, when its scope holds entries.
    fn vault_lines(
        &self,
        this_project: Option<ProjectId>,
        hello_failed: bool,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let (unlocked, info) = {
            let vault = &self.ws.as_ref()?.read(cx).vault;
            let info = vault.info.clone()?;
            let inside = match this_project {
                Some(p) => vault.projects.contains(&p),
                None => info.entries > 0,
            };
            if !inside {
                return None;
            }
            (vault.lock.is_unlocked(), info)
        };
        let windows = crate::vault_dialog::windows();
        let line = |key: Key| {
            type_scale::SMALL
                .el()
                .text_color(t.text_secondary)
                .child(text(locale, key))
        };
        let col = div().flex().flex_col().gap(px(4.));
        if unlocked {
            return Some(col.child(line(Key::ExportVaultIncluded)).into_any_element());
        }
        let by_hello = windows && crate::vault_dialog::unlock_step(&info).is_none();
        let hint = div()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .child(line(Key::ExportVaultUnlockHint).flex_1().min_w_0())
            .when(by_hello, |row| {
                row.child(
                    ui::button(
                        "export-unlock",
                        text(locale, Key::VaultUnlockEllipsis),
                        Variant::Ghost,
                        false,
                        t,
                    )
                    .on_click(cx.listener(|d, _, _, cx| d.unlock_vault(cx))),
                )
            });
        Some(
            col.child(line(opened_by(
                info.recovery_made_at.is_some(),
                info.password_changed_at.is_some(),
                windows,
                Key::ExportVaultOpensRecovery,
                Key::ExportVaultOpensMaster,
            )))
            .child(hint)
            .when(hello_failed, |c| c.child(line(Key::VaultUnlockHelloFailed)))
            .into_any_element(),
        )
    }

    fn close(&mut self, cx: &mut Context<Self>) {
        cx.emit(DialogEvent::Close);
    }

    /// The text of passphrase field `i`, empty when there is none.
    fn field(&self, i: usize, cx: &App) -> gpui::SharedString {
        self.fields
            .get(i)
            .map(|f| f.read(cx).value())
            .unwrap_or_default()
    }

    /// The passphrase fields are dropped once read: the text lives no
    /// longer than the dialog step that needs it.
    fn drop_fields(&mut self) {
        self.fields.clear();
        self._subs.truncate(self.follows);
        self.focused_field = None;
        self.typed = Typed::default();
    }

    fn export(&mut self, cx: &mut Context<Self>) {
        let Kind::Export {
            project,
            this_project,
            include_files,
            ..
        } = &self.kind
        else {
            return;
        };
        if !self.typed.ready {
            return;
        }
        let pass = Passphrase::new(self.field(0, cx).to_string());
        let include_files = *include_files;
        let Some(ws) = self.ws.clone() else { return };
        let scope = if *this_project {
            project.as_ref().map(|p| p.0)
        } else {
            None
        };
        self.drop_fields();
        let name = export_name(acta_core::time::now_ms());
        self.save_encrypted(
            ws,
            name,
            pass,
            move |store| store.export_with(scope, include_files),
            |locale, file, file_name| {
                tr(
                    locale,
                    Key::ExportDone,
                    &[
                        ("n", Arg::Count(file.projects.len() as u64)),
                        ("file", Arg::Text(file_name)),
                    ],
                )
            },
            Key::ExportTooLarge,
            true,
            cx,
        );
    }

    /// "Save handover...": the ticked topics, encrypted as a backup is.
    fn handover(&mut self, cx: &mut Context<Self>) {
        let Kind::Handover { project, pick, .. } = &self.kind else {
            return;
        };
        if !self.typed.ready || !pick.any() {
            return;
        }
        let selection = pick.selection(project.0);
        let name = crate::handover::file_name(&project.1, acta_core::time::now_ms());
        let pass = Passphrase::new(self.field(0, cx).to_string());
        let Some(ws) = self.ws.clone() else { return };
        self.drop_fields();
        self.save_encrypted(
            ws,
            name,
            pass,
            move |store| store.export_handover(&selection, true),
            |locale, file, file_name| {
                crate::handover::done_line(locale, file.topics.len(), file.epics.len(), file_name)
            },
            Key::HandoverTooLarge,
            false,
            cx,
        );
    }

    /// The system save dialog, then the payload `read` under the store,
    /// encrypted with `pass` and written without it; a toast says `done`.
    /// `too_large` says what to do when the file would be too large to
    /// import; `backup`: counts as the last backup (Settings, Data).
    #[allow(clippy::too_many_arguments)]
    fn save_encrypted(
        &mut self,
        ws: Entity<Workspace>,
        name: String,
        pass: Passphrase,
        read: impl FnOnce(&mut acta_core::Store) -> acta_core::Result<ExportFile> + Send + 'static,
        done: impl FnOnce(Locale, &ExportFile, &str) -> String + 'static,
        too_large_key: Key,
        backup: bool,
        cx: &mut Context<Self>,
    ) {
        let dir = crate::paths_view::home()
            .map(PathBuf::from)
            .unwrap_or_else(std::env::temp_dir);
        // A backup made while the vault is unlocked opens it with its own
        // passphrase (ADR 0018), as the dialog said when it was confirmed:
        // the wrap is made now, and the vault's key is not held while the
        // person chooses a file. A handover carries no vault.
        let vault = backup.then(|| ws.read(cx).vault.lock.key()).flatten();
        let pass = Arc::new(pass);
        let wrap = cx.background_spawn({
            let pass = Arc::clone(&pass);
            async move { vault.map(|v| v.backup_wrap(&pass)) }
        });
        let chosen = cx.prompt_for_new_path(&dir, Some(&name));
        cx.emit(DialogEvent::Close);
        cx.spawn(async move |_, cx| {
            let Ok(Ok(Some(path))) = chosen.await else {
                return;
            };
            let file_name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            // Read under the store, encrypt and write without it.
            let read = ws.update(cx, |ws, cx| ws.db.run(cx, read));
            let file = match read.await {
                Ok(file) => file,
                // Too large with its files to import back: back up without
                // them (ADR 0012, amendment), or hand over less.
                Err(acta_core::Error::ExportTooLarge { size, limit }) => {
                    ws.update(cx, |ws, cx| {
                        let message = too_large(settings::locale(cx), too_large_key, size, limit);
                        ws.toast(message, ToastKind::Error, cx);
                    });
                    return;
                }
                Err(_) => {
                    ws.update(cx, |ws, cx| ws.toast_error(Key::ErrorSave, cx));
                    return;
                }
            };
            let written = cx
                .background_executor()
                .spawn(async move {
                    let mut file = file;
                    if let Some(wrap) = wrap.await {
                        file.add_vault_wrap(wrap?);
                    }
                    file.save_backup(&path, &pass)?;
                    Ok::<_, acta_core::Error>(file)
                })
                .await;
            let Ok(file) = written else {
                ws.update(cx, |ws, cx| ws.toast_error(Key::ErrorSave, cx));
                return;
            };
            ws.update(cx, |ws, cx| {
                if backup {
                    ws.write_detached(cx, Key::ErrorSave, |store| store.record_export());
                }
                let message = done(settings::locale(cx), &file, &file_name);
                ws.toast(message, ToastKind::Done, cx);
            });
        })
        .detach();
    }

    /// Decrypts the backup with the typed passphrase, then shows the
    /// preview. A wrong passphrase stays in this dialog; nothing is read
    /// into the store before Import.
    fn open_backup(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.typed.ready {
            return;
        }
        let typed = self.field(0, cx);
        let Kind::ImportPassphrase {
            path,
            file_name,
            error,
            opening,
        } = &mut self.kind
        else {
            return;
        };
        if *opening || typed.is_empty() {
            return;
        }
        *opening = true;
        *error = None;
        cx.notify();
        let pass = Passphrase::new(typed.to_string());
        let path = path.clone();
        let file_name = file_name.clone();
        let db = self.ws.as_ref().map(|ws| ws.read(cx).db.clone());
        let task = cx.background_spawn(async move {
            let file = ExportFile::read_backup(&path, &pass)?;
            let key = BackupKey::open(&file, &pass);
            drop(pass);
            let Some(db) = db else {
                let report = report_into_empty(&file);
                return Ok((file, report, ImportChanges::default(), None, key));
            };
            let mut store = db.lock();
            let into = store.import_places(&file)?.map(|places| {
                let chosen = places.default;
                (places, chosen)
            });
            let preview = store.preview_import(&file, into.as_ref().map(|(_, chosen)| *chosen))?;
            drop(store);
            // Kept only for an import that uses it: the key of this very
            // vault would outlive a lock under the open preview.
            let key = key.filter(|_| {
                matches!(
                    preview.report.vault,
                    VaultImport::Adopted | VaultImport::Other { .. }
                )
            });
            Ok::<_, acta_core::Error>((file, preview.report, preview.changes, into, key))
        });
        cx.spawn_in(window, async move |dialog, cx| {
            let result = task.await;
            let _ = dialog.update_in(cx, |d, window, cx| {
                let locale = settings::locale(cx);
                match result {
                    Ok((file, report, changes, into, key)) => {
                        d.drop_fields();
                        d.changes_list
                            .reset(crate::import_preview::row_count(&changes));
                        d.kind = Kind::Import {
                            file_name,
                            file: Arc::new(file),
                            report,
                            changes: Arc::new(changes),
                            into,
                            recovery: d.ws.is_none(),
                            key,
                        };
                        window.focus(&d.safe, cx);
                    }
                    Err(acta_core::Error::WrongPassphrase) => {
                        if let Kind::ImportPassphrase { error, opening, .. } = &mut d.kind {
                            *error = Some(text(locale, Key::ImportWrongPassphrase));
                            *opening = false;
                        }
                    }
                    Err(err) => {
                        d.drop_fields();
                        d.kind = Kind::ImportRefused {
                            file_name,
                            message: import_refusal(locale, err),
                        };
                        window.focus(&d.safe, cx);
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// Another project chosen in "Into": the table and the list are
    /// computed again for it, off the UI thread; Import waits for them.
    fn choose_into(&mut self, at: usize, cx: &mut Context<Self>) {
        self.into_menu = None;
        cx.notify();
        let Kind::Import {
            file,
            into: Some((places, chosen)),
            ..
        } = &mut self.kind
        else {
            return;
        };
        let next = crate::import_preview::into_at(places, at);
        let was = *chosen;
        let Some(ws) = &self.ws else { return };
        if next == was {
            return;
        }
        *chosen = next;
        let file = Arc::clone(file);
        let preview = ws
            .read(cx)
            .db
            .run(cx, move |store| store.preview_import(&file, Some(next)));
        // A choice made meanwhile drops this one's task.
        self.counting = Some(cx.spawn(async move |dialog, cx| {
            let result = preview.await;
            let _ = dialog.update(cx, |d, cx| {
                d.counting = None;
                if let Kind::Import {
                    report,
                    changes,
                    into: Some((_, chosen)),
                    ..
                } = &mut d.kind
                {
                    match result {
                        Ok(preview) => {
                            *report = preview.report;
                            *changes = Arc::new(preview.changes);
                            d.changes_list
                                .reset(crate::import_preview::row_count(changes));
                        }
                        // That project is gone: back to the file's own.
                        Err(_) if *chosen != ImportInto::OwnProject => d.choose_into(0, cx),
                        // Nothing to show that the import would do.
                        Err(_) => {
                            cx.emit(DialogEvent::Close);
                            if let Some(ws) = &d.ws {
                                ws.update(cx, |ws, cx| ws.toast_error(Key::ErrorSave, cx));
                            }
                        }
                    }
                }
                cx.notify();
            });
        }));
    }

    fn import(&mut self, cx: &mut Context<Self>) {
        let Kind::Import {
            file,
            recovery,
            into,
            ..
        } = &self.kind
        else {
            return;
        };
        if self.counting.is_some() {
            return;
        }
        let into = into.as_ref().map(|(_, chosen)| *chosen);
        let file = Arc::clone(file);
        if *recovery {
            // Key loss: the unreadable database is set aside only now.
            cx.emit(DialogEvent::Recover(file));
            return;
        }
        let Some(ws) = self.ws.clone() else { return };
        let key = self.take_backup_key();
        cx.emit(DialogEvent::Close);
        cx.spawn(async move |_, cx| {
            let task = ws.update(cx, |ws, cx| {
                let file = Arc::clone(&file);
                let current = ws.vault.lock.key();
                ws.write(cx, Key::ErrorSave, move |store| {
                    store.import_backup(&file, into, key, current.as_deref())
                })
            });
            let Ok(done) = task.await else { return };
            let report = done.report;
            // Existence is checked off the store.
            let paths = probe_safe_paths(&file);
            let missing = cx
                .background_executor()
                .spawn(async move { crate::workspace::missing_paths(paths).len() as u64 })
                .await;
            ws.update(cx, |ws, cx| {
                let message = import_done(settings::locale(cx), &report, missing);
                ws.toast(message, ToastKind::Done, cx);
                ws.vault_imported(done.unlocked, done.waiting, cx);
            });
        })
        .detach();
    }

    /// "Reset Acta": Acta's entries leave the folders' Claude Code
    /// settings, the request is recorded, and Acta restarts; the data is
    /// erased at the start, before the database is opened
    /// (`acta_core::reset`).
    fn reset(&mut self, cx: &mut Context<Self>) {
        let Kind::Reset {
            sign_out,
            voice_models,
            ..
        } = self.kind
        else {
            return;
        };
        let anyway = matches!(
            self.kind,
            Kind::Reset {
                unreachable: Some(_),
                ..
            }
        );
        if !self.typed.ready {
            return;
        }
        let options = acta_core::reset::ResetOptions {
            sign_out,
            voice_models,
        };
        // The key-loss screen: no store, no request; erased here.
        let Some(ws) = self.ws.clone() else {
            cx.emit(DialogEvent::ResetHere(options));
            return;
        };
        let task = ws.update(cx, |ws, cx| {
            ws.write(cx, Key::ErrorSave, move |store| {
                acta_core::reset::request(store, options, anyway)
            })
        });
        cx.spawn(async move |dialog, cx| match task.await {
            Ok(acta_core::reset::Requested::Done { .. }) => {
                let _ = dialog.update(cx, |_, cx| cx.emit(DialogEvent::Close));
                cx.update(|cx| {
                    crate::settings::change(cx, |prefs| {
                        crate::preferences::forget_records(prefs, sign_out)
                    });
                    crate::settings::flush(cx);
                    cx.restart();
                });
            }
            Ok(acta_core::reset::Requested::Unreachable { kept }) => {
                let _ = dialog.update(cx, |d, cx| {
                    if let Kind::Reset { unreachable, .. } = &mut d.kind {
                        *unreachable = Some(kept);
                    }
                    cx.notify();
                });
            }
            Err(_) => {}
        })
        .detach();
    }

    /// Cancel. After "could not be reached", the reachable folders get
    /// Acta's settings back: nothing is reset.
    fn cancel(&mut self, cx: &mut Context<Self>) {
        if let (
            Kind::Reset {
                unreachable: Some(_),
                ..
            },
            Some(ws),
        ) = (&self.kind, &self.ws)
        {
            ws.update(cx, |ws, cx| {
                ws.write_detached(cx, Key::ErrorSave, |store| {
                    acta_core::claude_settings::sync_all(store).map(|_| ())
                })
            });
        }
        self.close(cx);
    }

    fn restore_snapshot(&mut self, cx: &mut Context<Self>) {
        let Kind::Snapshots {
            list,
            selected: Some(at),
            ..
        } = &self.kind
        else {
            return;
        };
        let Some(snapshot) = list.get(*at).cloned() else {
            return;
        };
        let Some(ws) = self.ws.clone() else { return };
        let task = ws.update(cx, |ws, cx| {
            ws.write(cx, Key::ErrorSave, move |store| {
                store.restore_snapshot(&snapshot.path)
            })
        });
        cx.spawn(async move |_, cx| {
            if task.await.is_ok() {
                cx.update(|cx| {
                    crate::settings::flush(cx);
                    cx.restart();
                });
            }
        })
        .detach();
    }

    fn body(
        &mut self,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> (String, AnyElement, Vec<AnyElement>, f32) {
        match &self.kind {
            Kind::Export {
                project,
                this_project,
                include_files,
                files,
                hello_failed,
            } => {
                let this_project = *this_project;
                let of = project.as_ref().filter(|_| this_project).map(|p| p.0);
                let vault = self.vault_lines(of, *hello_failed, locale, t, cx);
                let include = *include_files;
                // Hidden when the scope holds no file.
                let totals = files.as_ref().and_then(
                    |(all, one)| {
                        if this_project { *one } else { Some(*all) }
                    },
                );
                let checkbox = totals.filter(|f| f.files > 0).map(|f| {
                    let size = crate::attach::size_label(locale, f.bytes.max(0) as u64);
                    div()
                        .id("export-files")
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.))
                        .h(px(28.))
                        .cursor_pointer()
                        .child(ui::checkbox(include, t))
                        .child(type_scale::UI.el().text_color(t.text_primary).child(tr(
                            locale,
                            Key::ExportIncludeFiles,
                            &[("size", Arg::Text(&size))],
                        )))
                        .on_click(cx.listener(|d, _, _, cx| {
                            if let Kind::Export { include_files, .. } = &mut d.kind {
                                *include_files = !*include_files;
                            }
                            cx.notify();
                        }))
                });
                let scope = project.as_ref().map(|_| {
                    ui::segmented(t)
                        .child(
                            ui::segment(
                                "export-all",
                                text(locale, Key::ExportScopeAll),
                                !this_project,
                                t,
                            )
                            .on_click(cx.listener(|d, _, _, cx| {
                                if let Kind::Export { this_project, .. } = &mut d.kind {
                                    *this_project = false;
                                }
                                cx.notify();
                            })),
                        )
                        .child(
                            ui::segment(
                                "export-project",
                                text(locale, Key::ExportScopeProject),
                                this_project,
                                t,
                            )
                            .on_click(cx.listener(|d, _, _, cx| {
                                if let Kind::Export { this_project, .. } = &mut d.kind {
                                    *this_project = true;
                                }
                                cx.notify();
                            })),
                        )
                });
                let body = div()
                    .flex()
                    .flex_col()
                    .gap(px(16.))
                    .children(scope)
                    .children(vault)
                    .children(checkbox.map(|c| ui::focusable(c, t, false)))
                    .child(self.passphrase_fields(locale, t))
                    .into_any_element();
                let ready = self.typed.ready;
                let buttons = vec![
                    ui::button(
                        "dialog-cancel",
                        text(locale, Key::CommonCancel),
                        Variant::Secondary,
                        false,
                        t,
                    )
                    .track_focus(&self.safe)
                    .on_click(cx.listener(|d, _, _, cx| d.close(cx)))
                    .into_any_element(),
                    ui::button(
                        "export-choose",
                        text(locale, Key::ExportChoose),
                        Variant::Primary,
                        !ready,
                        t,
                    )
                    .on_click(cx.listener(|d, _, _, cx| d.export(cx)))
                    .into_any_element(),
                ];
                (text(locale, Key::ExportTitle), body, buttons, 440.)
            }
            // A project with no topic: the line and Close.
            Kind::Handover { pick, .. } if pick.rows.is_empty() => {
                let body = type_scale::UI
                    .el()
                    .text_color(t.text_secondary)
                    .child(text(locale, Key::HandoverEmpty))
                    .into_any_element();
                let buttons = vec![
                    ui::button(
                        "dialog-cancel",
                        text(locale, Key::CommonClose),
                        Variant::Secondary,
                        false,
                        t,
                    )
                    .track_focus(&self.safe)
                    .on_click(cx.listener(|d, _, _, cx| d.close(cx)))
                    .into_any_element(),
                ];
                (text(locale, Key::HandoverTitle), body, buttons, 440.)
            }
            Kind::Handover { pick, cursor, .. } => {
                let body = self.handover_body(pick, *cursor, locale, t, cx);
                let ready = self.typed.ready && pick.any();
                let buttons = vec![
                    ui::button(
                        "dialog-cancel",
                        text(locale, Key::CommonCancel),
                        Variant::Secondary,
                        false,
                        t,
                    )
                    .track_focus(&self.safe)
                    .on_click(cx.listener(|d, _, _, cx| d.close(cx)))
                    .into_any_element(),
                    ui::button(
                        "handover-choose",
                        text(locale, Key::HandoverChoose),
                        Variant::Primary,
                        !ready,
                        t,
                    )
                    .on_click(cx.listener(|d, _, _, cx| d.handover(cx)))
                    .into_any_element(),
                ];
                (text(locale, Key::HandoverTitle), body, buttons, 520.)
            }
            Kind::ImportPassphrase {
                file_name,
                error,
                opening,
                ..
            } => {
                let title = tr(locale, Key::ImportTitle, &[("file", Arg::Text(file_name))]);
                let invalid = error.is_some();
                let body = div()
                    .flex()
                    .flex_col()
                    .gap(px(8.))
                    .children(
                        self.fields
                            .first()
                            .map(|f| text_field(f, self.focused_field == Some(0), invalid, t)),
                    )
                    .children(error.clone().map(|message| {
                        type_scale::SMALL
                            .el()
                            .flex()
                            .flex_row()
                            .items_center()
                            .gap(px(4.))
                            .text_color(t.danger)
                            .child(crate::icons::icon(Icon::TriangleAlert, 14., t.danger))
                            .child(message)
                    }))
                    .into_any_element();
                let blocked = *opening || !self.typed.ready;
                let buttons = vec![
                    ui::button(
                        "dialog-cancel",
                        text(locale, Key::CommonCancel),
                        Variant::Secondary,
                        false,
                        t,
                    )
                    .track_focus(&self.safe)
                    .on_click(cx.listener(|d, _, _, cx| d.close(cx)))
                    .into_any_element(),
                    ui::button(
                        "import-open",
                        text(locale, Key::ImportOpen),
                        Variant::Primary,
                        blocked,
                        t,
                    )
                    .on_click(cx.listener(|d, _, window, cx| d.open_backup(window, cx)))
                    .into_any_element(),
                ];
                (title, body, buttons, 440.)
            }
            Kind::Reset {
                sign_out,
                voice_models,
                has_models,
                counts,
                unreachable,
            } => {
                let unreachable = *unreachable;
                let counted = counts.map(|c| reset_counts_line(locale, &c));
                let (sign_out, voice_models, has_models) = (*sign_out, *voice_models, *has_models);
                let check = |id: &'static str, on: bool, label: String| {
                    div()
                        .id(id)
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(8.))
                        .h(px(28.))
                        .cursor_pointer()
                        .child(ui::checkbox(on, t))
                        .child(type_scale::UI.el().text_color(t.text_primary).child(label))
                };
                let sign_out_box =
                    check("reset-sign-out", sign_out, text(locale, Key::ResetSignOut)).on_click(
                        cx.listener(|d, _, _, cx| {
                            if let Kind::Reset { sign_out, .. } = &mut d.kind {
                                *sign_out = !*sign_out;
                            }
                            cx.notify();
                        }),
                    );
                let models_box = has_models.then(|| {
                    check(
                        "reset-voice-models",
                        voice_models,
                        text(locale, Key::ResetVoiceModels),
                    )
                    .on_click(cx.listener(|d, _, _, cx| {
                        if let Kind::Reset { voice_models, .. } = &mut d.kind {
                            *voice_models = !*voice_models;
                        }
                        cx.notify();
                    }))
                });
                let word = text(locale, Key::ResetWord);
                let body =
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(12.))
                        .child(
                            type_scale::UI
                                .el()
                                .text_color(t.text_primary)
                                .child(text(locale, Key::ResetBody)),
                        )
                        .children(counted.filter(|line| !line.is_empty()).map(|line| {
                            type_scale::UI
                                .el()
                                .font_features(type_scale::tabular())
                                .text_color(t.text_primary)
                                .child(line)
                        }))
                        .child(
                            type_scale::SMALL
                                .el()
                                .text_color(t.text_secondary)
                                .child(text(locale, Key::ResetKept)),
                        )
                        .child(
                            div().flex().flex_row().child(
                                ui::button(
                                    "reset-backup",
                                    text(locale, Key::ResetBackup),
                                    Variant::Secondary,
                                    false,
                                    t,
                                )
                                .on_click(
                                    cx.listener(|_, _, _, cx| cx.emit(DialogEvent::BackUpFirst)),
                                ),
                            ),
                        )
                        .child(ui::focusable(sign_out_box, t, false))
                        .children(models_box.map(|b| ui::focusable(b, t, false)))
                        .child(
                            div()
                                .flex()
                                .flex_col()
                                .gap(px(4.))
                                .child(type_scale::SMALL.el().text_color(t.text_secondary).child(
                                    tr(locale, Key::ResetType, &[("word", Arg::Text(&word))]),
                                ))
                                .children(self.fields.first().map(|f| {
                                    text_field(f, self.focused_field == Some(0), false, t)
                                })),
                        )
                        .into_any_element();
                let body = div()
                    .flex()
                    .flex_col()
                    .gap(px(12.))
                    .child(body)
                    .children(unreachable.map(|n| {
                        ui::notice(
                            Some((Icon::TriangleAlert, t.warning)),
                            tr(
                                locale,
                                Key::ResetUnreachable,
                                &[("n", Arg::Count(n as u64))],
                            ),
                            t,
                        )
                    }))
                    .into_any_element();
                let ready = self.typed.ready;
                let confirm = if unreachable.is_some() {
                    Key::ResetAnyway
                } else {
                    Key::ResetConfirm
                };
                let buttons = vec![
                    ui::button(
                        "dialog-cancel",
                        text(locale, Key::CommonCancel),
                        Variant::Secondary,
                        false,
                        t,
                    )
                    .track_focus(&self.safe)
                    .on_click(cx.listener(|d, _, _, cx| d.cancel(cx)))
                    .into_any_element(),
                    ui::button(
                        "reset-confirm",
                        text(locale, confirm),
                        Variant::Primary,
                        !ready,
                        t,
                    )
                    .on_click(cx.listener(|d, _, _, cx| d.reset(cx)))
                    .into_any_element(),
                ];
                (text(locale, Key::ResetTitle), body, buttons, 480.)
            }
            Kind::Import {
                file_name,
                file,
                report,
                changes,
                into,
                key,
                ..
            } => {
                let unlocked = self
                    .ws
                    .as_ref()
                    .is_some_and(|ws| ws.read(cx).vault.lock.is_unlocked());
                let vault = import_vault_line(
                    file,
                    report.vault,
                    key.is_some(),
                    unlocked,
                    crate::vault_dialog::windows(),
                )
                .map(|(key, n)| tr(locale, key, &[("n", Arg::Count(n.unwrap_or(0)))]));
                let title = tr(locale, Key::ImportTitle, &[("file", Arg::Text(file_name))]);
                let date = when::date(locale, file.exported_at);
                let projects = tr(
                    locale,
                    Key::CountProjects,
                    &[("n", Arg::Count(file.projects.len() as u64))],
                );
                let version = file.version.to_string();
                let meta = tr(
                    locale,
                    Key::ImportMeta,
                    &[
                        ("date", Arg::Text(&date)),
                        ("n", Arg::Text(&version)),
                        ("projects", Arg::Text(&projects)),
                    ],
                );
                let cell = |n: i64, t: &Tokens| {
                    type_scale::UI
                        .el()
                        .w(px(80.))
                        .text_right()
                        .font_features(type_scale::tabular())
                        .text_color(if n == 0 {
                            t.text_tertiary
                        } else {
                            t.text_primary
                        })
                        .child(number(locale, n.max(0) as u64))
                };
                let rows = [
                    (Key::ImportKindProjects, report.projects),
                    (Key::ImportKindEpics, report.epics),
                    (Key::ImportKindTopics, report.topics),
                    (Key::ImportKindEntries, report.entries),
                    (Key::ImportKindNotes, report.notes),
                    (Key::SectionKnowledge, report.knowledge),
                    (Key::ImportKindVault, report.vault_entries),
                ];
                let header = type_scale::SMALL
                    .el()
                    .flex()
                    .flex_row()
                    .h(px(28.))
                    .items_center()
                    .text_color(t.text_tertiary)
                    .child(div().flex_1())
                    .child(
                        div()
                            .w(px(80.))
                            .text_right()
                            .child(text(locale, Key::ImportCreated)),
                    )
                    .child(
                        div()
                            .w(px(80.))
                            .text_right()
                            .child(text(locale, Key::ImportUpdated)),
                    )
                    .child(
                        div()
                            .w(px(80.))
                            .text_right()
                            .child(text(locale, Key::ImportSkipped)),
                    );
                let table = div().flex().flex_col().mt(px(16.)).child(header).children(
                    rows.into_iter().map(|(key, counts)| {
                        div()
                            .flex()
                            .flex_row()
                            .h(px(28.))
                            .items_center()
                            .child(
                                type_scale::UI
                                    .el()
                                    .flex_1()
                                    .text_color(t.text_primary)
                                    .child(text(locale, key)),
                            )
                            .child(cell(counts.created, t))
                            .child(cell(counts.updated, t))
                            .child(cell(counts.skipped, t))
                    }),
                );
                let body = scroll_body()
                    .track_scroll(&self.body_scroll)
                    .child(
                        type_scale::SMALL
                            .el()
                            .flex_shrink_0()
                            .text_color(t.text_tertiary)
                            .child(meta),
                    )
                    .children(
                        into.as_ref()
                            .map(|(places, chosen)| self.place_row(places, *chosen, locale, t, cx)),
                    )
                    .child(table.flex_shrink_0())
                    .when(report.revived > 0, |this| {
                        this.child(
                            type_scale::SMALL
                                .el()
                                .mt(px(8.))
                                .flex_shrink_0()
                                .text_color(t.text_secondary)
                                .child(tr(
                                    locale,
                                    Key::ImportRevives,
                                    &[("n", Arg::Count(report.revived as u64))],
                                )),
                        )
                    })
                    .child(
                        type_scale::UI
                            .el()
                            .mt(px(16.))
                            .flex_shrink_0()
                            .text_color(t.text_secondary)
                            .child(text(locale, Key::ImportSafe)),
                    )
                    .children(vault.map(|line| {
                        type_scale::SMALL
                            .el()
                            .mt(px(8.))
                            .flex_shrink_0()
                            .text_color(t.text_secondary)
                            .child(line)
                    }))
                    .when(!changes.is_empty(), |this| {
                        this.children(self.changes_view(changes, locale, t, cx))
                    })
                    .into_any_element();
                let buttons = vec![
                    ui::button(
                        "dialog-cancel",
                        text(locale, Key::CommonCancel),
                        Variant::Secondary,
                        false,
                        t,
                    )
                    .track_focus(&self.safe)
                    .on_click(cx.listener(|d, _, _, cx| d.close(cx)))
                    .into_any_element(),
                    ui::button(
                        "import-confirm",
                        text(locale, Key::ImportConfirm),
                        Variant::Primary,
                        self.counting.is_some(),
                        t,
                    )
                    .on_click(cx.listener(|d, _, _, cx| d.import(cx)))
                    .into_any_element(),
                ];
                (title, body, buttons, 520.)
            }
            Kind::ImportRefused { file_name, message } => {
                let title = tr(locale, Key::ImportTitle, &[("file", Arg::Text(file_name))]);
                let body = ui::notice(Some((Icon::Info, t.text_secondary)), message.clone(), t)
                    .into_any_element();
                let buttons = vec![
                    ui::button(
                        "dialog-close",
                        text(locale, Key::CommonClose),
                        Variant::Secondary,
                        false,
                        t,
                    )
                    .track_focus(&self.safe)
                    .on_click(cx.listener(|d, _, _, cx| d.close(cx)))
                    .into_any_element(),
                ];
                (title, body, buttons, 520.)
            }
            Kind::Snapshots {
                list,
                sizes,
                selected,
            } => {
                let selected = *selected;
                let rows = list.iter().enumerate().map(|(i, s)| {
                    let is = selected == Some(i);
                    div()
                        .id(("snapshot", i))
                        .flex()
                        .flex_row()
                        .items_center()
                        .gap(px(12.))
                        .h(px(32.))
                        .px(px(8.))
                        .rounded(px(RADIUS_SM))
                        .when(is, |this| this.bg(t.fill_selected))
                        .hover({
                            let hover = t.fill_hover;
                            move |st| st.bg(hover)
                        })
                        .on_click(cx.listener(move |d, _, _, cx| {
                            if let Kind::Snapshots { selected, .. } = &mut d.kind {
                                *selected = Some(i);
                            }
                            cx.notify();
                        }))
                        .child(
                            type_scale::UI
                                .el()
                                .font_features(type_scale::tabular())
                                .text_color(t.text_primary)
                                .child(when::datetime(locale, s.taken_at)),
                        )
                        .child(
                            type_scale::UI
                                .el()
                                .flex_1()
                                .text_color(t.text_secondary)
                                .child(snapshot_label(locale, s.kind)),
                        )
                        .child(
                            type_scale::SMALL
                                .el()
                                .font_features(type_scale::tabular())
                                .text_color(t.text_tertiary)
                                .child(size_mb(locale, sizes.get(i).copied().unwrap_or(0))),
                        )
                });
                let note = selected.and_then(|i| list.get(i)).map(|s| {
                    type_scale::UI
                        .el()
                        .mt(px(16.))
                        .text_color(t.text_secondary)
                        .child(tr(
                            locale,
                            Key::SnapshotBody,
                            &[("datetime", Arg::Text(&when::datetime(locale, s.taken_at)))],
                        ))
                });
                let body = div()
                    .flex()
                    .flex_col()
                    .child(
                        div()
                            .id("snapshot-list")
                            .max_h(px(320.))
                            .overflow_y_scroll()
                            .children(rows),
                    )
                    .children(note)
                    .into_any_element();
                let danger = selected.is_some();
                let confirm = ui::button(
                    "snapshot-confirm",
                    text(locale, Key::SnapshotConfirm),
                    Variant::Primary,
                    !danger,
                    t,
                )
                .when(danger, |this| this.bg(t.danger))
                .on_click(cx.listener(|d, _, _, cx| d.restore_snapshot(cx)));
                let buttons = vec![
                    ui::button(
                        "dialog-cancel",
                        text(locale, Key::CommonCancel),
                        Variant::Secondary,
                        false,
                        t,
                    )
                    .track_focus(&self.safe)
                    .on_click(cx.listener(|d, _, _, cx| d.close(cx)))
                    .into_any_element(),
                    confirm.into_any_element(),
                ];
                (text(locale, Key::SnapshotTitle), body, buttons, 520.)
            }
            Kind::RestartTerminal => {
                let body = type_scale::UI
                    .el()
                    .text_color(t.text_secondary)
                    .child(text(locale, Key::TerminalRestartBody))
                    .into_any_element();
                let buttons = vec![
                    ui::button(
                        "dialog-cancel",
                        text(locale, Key::CommonCancel),
                        Variant::Secondary,
                        false,
                        t,
                    )
                    .track_focus(&self.safe)
                    .on_click(cx.listener(|d, _, _, cx| d.close(cx)))
                    .into_any_element(),
                    ui::button(
                        "restart-confirm",
                        text(locale, Key::TerminalRestartConfirm),
                        Variant::Primary,
                        false,
                        t,
                    )
                    .on_click(cx.listener(|_, _, _, cx| cx.emit(DialogEvent::RestartTerminal)))
                    .into_any_element(),
                ];
                (text(locale, Key::TerminalRestartTitle), body, buttons, 440.)
            }
            Kind::VoiceSetup => crate::voice::setup::body(&self.safe, locale, t, cx),
            Kind::Confirm(c) => {
                let body = type_scale::UI
                    .el()
                    .text_color(t.text_secondary)
                    .child(c.body.clone())
                    .into_any_element();
                let on_confirm = c.on_confirm.clone();
                let buttons = vec![
                    ui::button(
                        "dialog-cancel",
                        text(locale, Key::CommonCancel),
                        Variant::Secondary,
                        false,
                        t,
                    )
                    .track_focus(&self.safe)
                    .on_click(cx.listener(|d, _, _, cx| d.close(cx)))
                    .into_any_element(),
                    ui::button(
                        "confirm-confirm",
                        c.confirm.clone(),
                        Variant::Primary,
                        false,
                        t,
                    )
                    .on_click(cx.listener(move |_, _, _, cx| {
                        cx.emit(DialogEvent::Confirmed(on_confirm.clone()))
                    }))
                    .into_any_element(),
                ];
                (c.title.clone(), body, buttons, 440.)
            }
            Kind::Setup { project, folders } => {
                let mut sentence = text(locale, Key::SettingsSetupBody);
                if let Some((_, name)) = project.as_ref().filter(|_| *folders > 0) {
                    sentence.push(' ');
                    sentence.push_str(&crate::i18n::tr(
                        locale,
                        Key::SettingsSetupFolders,
                        &[
                            ("n", crate::i18n::Arg::Count(*folders as u64)),
                            ("project", crate::i18n::Arg::Text(name)),
                        ],
                    ));
                }
                let body = type_scale::UI
                    .el()
                    .text_color(t.text_secondary)
                    .child(sentence)
                    .into_any_element();
                let id = project.as_ref().map(|(id, _)| *id);
                let buttons = vec![
                    ui::button(
                        "dialog-cancel",
                        text(locale, Key::CommonCancel),
                        Variant::Secondary,
                        false,
                        t,
                    )
                    .track_focus(&self.safe)
                    .on_click(cx.listener(|d, _, _, cx| d.close(cx)))
                    .into_any_element(),
                    ui::button(
                        "setup-confirm",
                        text(locale, Key::SettingsSetupConfirm),
                        Variant::Primary,
                        false,
                        t,
                    )
                    .on_click(cx.listener(move |_, _, _, cx| cx.emit(DialogEvent::Setup(id))))
                    .into_any_element(),
                ];
                (text(locale, Key::SettingsSetupTitle), body, buttons, 440.)
            }
            Kind::ReadyInstall {
                tool,
                plan,
                update,
                platform,
            } => {
                let me = cx.entity().downgrade();
                let toggle = move |_: &mut Window, cx: &mut App| {
                    let _ = me.update(cx, |d, cx| {
                        d.details_open = !d.details_open;
                        cx.notify();
                    });
                };
                let (title, body, confirm) = crate::ready::dialog_parts(
                    *tool,
                    plan,
                    *update,
                    platform,
                    self.details_open,
                    toggle,
                    locale,
                    t,
                );
                // A command Acta does not run (npm) has Close only.
                let safe = if confirm.is_some() {
                    Key::CommonCancel
                } else {
                    Key::CommonClose
                };
                let mut buttons = vec![
                    ui::button(
                        "dialog-cancel",
                        text(locale, safe),
                        Variant::Secondary,
                        false,
                        t,
                    )
                    .track_focus(&self.safe)
                    .on_click(cx.listener(|d, _, _, cx| d.close(cx)))
                    .into_any_element(),
                ];
                if let Some(confirm) = confirm {
                    let (tool, plan, update) = (*tool, plan.clone(), *update);
                    buttons.push(
                        ui::button("ready-confirm", confirm, Variant::Primary, false, t)
                            .on_click(cx.listener(move |_, _, _, cx| {
                                cx.emit(DialogEvent::ReadyRun {
                                    tool,
                                    plan: plan.clone(),
                                    update,
                                })
                            }))
                            .into_any_element(),
                    );
                }
                (title, body, buttons, 440.)
            }
            Kind::QuitInstalling { tool } => {
                let body = type_scale::UI
                    .el()
                    .text_color(t.text_secondary)
                    .child(tr(
                        locale,
                        Key::QuitInstalling,
                        &[("name", Arg::Text(tool.display_name()))],
                    ))
                    .into_any_element();
                let buttons = vec![
                    ui::button(
                        "dialog-cancel",
                        text(locale, Key::CommonCancel),
                        Variant::Secondary,
                        false,
                        t,
                    )
                    .track_focus(&self.safe)
                    .on_click(cx.listener(|d, _, _, cx| d.close(cx)))
                    .into_any_element(),
                    ui::button(
                        "quit-confirm",
                        text(locale, Key::QuitConfirm),
                        Variant::Primary,
                        false,
                        t,
                    )
                    .on_click(cx.listener(|_, _, _, cx| cx.emit(DialogEvent::Quit)))
                    .into_any_element(),
                ];
                (text(locale, Key::QuitTitle), body, buttons, 440.)
            }
            Kind::RemoveSetup => {
                let body = type_scale::UI
                    .el()
                    .text_color(t.text_secondary)
                    .child(text(locale, Key::SettingsRemoveBody))
                    .into_any_element();
                let buttons = vec![
                    ui::button(
                        "dialog-cancel",
                        text(locale, Key::CommonCancel),
                        Variant::Secondary,
                        false,
                        t,
                    )
                    .track_focus(&self.safe)
                    .on_click(cx.listener(|d, _, _, cx| d.close(cx)))
                    .into_any_element(),
                    ui::button(
                        "remove-setup-confirm",
                        text(locale, Key::SettingsRemoveConfirm),
                        Variant::Primary,
                        false,
                        t,
                    )
                    .on_click(cx.listener(|_, _, _, cx| cx.emit(DialogEvent::RemoveSetup)))
                    .into_any_element(),
                ];
                (text(locale, Key::SettingsRemoveTitle), body, buttons, 440.)
            }
            #[cfg(windows)]
            Kind::ChatSignOut => {
                let body = type_scale::UI
                    .el()
                    .text_color(t.text_secondary)
                    .child(text(locale, Key::ChatSignoutBody))
                    .into_any_element();
                let buttons = vec![
                    ui::button(
                        "dialog-cancel",
                        text(locale, Key::CommonCancel),
                        Variant::Secondary,
                        false,
                        t,
                    )
                    .track_focus(&self.safe)
                    .on_click(cx.listener(|d, _, _, cx| d.close(cx)))
                    .into_any_element(),
                    ui::button(
                        "chat-signout-confirm",
                        text(locale, Key::ChatSignoutConfirm),
                        Variant::Primary,
                        false,
                        t,
                    )
                    .on_click(cx.listener(|_, _, _, cx| cx.emit(DialogEvent::ChatSignOut)))
                    .into_any_element(),
                ];
                (text(locale, Key::ChatSignoutTitle), body, buttons, 440.)
            }
            #[cfg(windows)]
            Kind::BrowserClear => {
                let body = type_scale::UI
                    .el()
                    .text_color(t.text_secondary)
                    .child(text(locale, Key::BrowserClearBody))
                    .into_any_element();
                let buttons = vec![
                    ui::button(
                        "dialog-cancel",
                        text(locale, Key::CommonCancel),
                        Variant::Secondary,
                        false,
                        t,
                    )
                    .track_focus(&self.safe)
                    .on_click(cx.listener(|d, _, _, cx| d.close(cx)))
                    .into_any_element(),
                    ui::button(
                        "browser-clear-confirm",
                        text(locale, Key::BrowserClearConfirm),
                        Variant::Primary,
                        false,
                        t,
                    )
                    .on_click(cx.listener(|_, _, _, cx| cx.emit(DialogEvent::BrowserClear)))
                    .into_any_element(),
                ];
                (text(locale, Key::BrowserClearTitle), body, buttons, 440.)
            }
        }
    }
}

impl Dialog {
    /// "Hand over topics": what goes and what stays, the tree of epics and
    /// topics with their checkboxes, the count, the passphrase, and that
    /// it travels apart from the file.
    fn handover_body(
        &self,
        pick: &crate::handover::Pick,
        cursor: usize,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        use crate::handover::{PickRow, Tick};
        let focused = self.list_focused;
        let rows = pick.rows.iter().enumerate().map(|(i, row)| {
            let (title, status, indent) = match row {
                PickRow::Epic { title, .. } => (title.clone(), None, 0.),
                PickRow::Topic {
                    title,
                    status,
                    nested,
                    ..
                } => (title.clone(), Some(*status), if *nested { 24. } else { 0. }),
            };
            let check = match pick.tick(i) {
                Tick::On => ui::checkbox(true, t),
                Tick::Mixed => ui::checkbox_mixed(t),
                Tick::Off => ui::checkbox(false, t),
            };
            let role = if status.is_none() {
                type_scale::UI_STRONG
            } else {
                type_scale::UI
            };
            let (hover, selected) = (t.fill_hover, t.fill_selected);
            div()
                .id(("handover-row", i))
                .flex()
                .flex_row()
                .flex_shrink_0()
                .items_center()
                .gap(px(8.))
                .h(px(28.))
                .pl(px(8. + indent))
                .pr(px(8.))
                .rounded(px(RADIUS_SM))
                .cursor_pointer()
                .hover(move |s| s.bg(hover))
                .when(focused && i == cursor, move |d| d.bg(selected))
                .child(check)
                .children(status.map(|s| {
                    crate::icons::icon(
                        ui::status_icon(s),
                        14.,
                        crate::shell::tree_status_color(s, t),
                    )
                }))
                .child(
                    role.el()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        // A closed topic reads apart, as in the tree.
                        .text_color(if status.is_none_or(|s| s.is_open()) {
                            t.text_primary
                        } else {
                            t.text_tertiary
                        })
                        .child(title),
                )
                .on_click(cx.listener(move |d, _, window, cx| {
                    if let Kind::Handover { pick, cursor, .. } = &mut d.kind {
                        pick.toggle(i);
                        *cursor = i;
                    }
                    window.focus(&d.list, cx);
                    cx.notify();
                }))
        });
        let ring = ui::ring_shadow(t, false);
        // Rows hang 8 into the dialog's padding, so the checkboxes start at
        // the edge of the text above. The tree gives way first in a small
        // window, down to three rows.
        let list = div()
            .id("handover-list")
            .track_focus(&self.list)
            .focus_visible(move |s| s.shadow(ring))
            .rounded(px(RADIUS_SM))
            .mx(px(-8.))
            .mt(px(16.))
            .flex()
            .flex_col()
            .min_h(px(28. * pick.rows.len().min(3) as f32))
            .max_h(px(280.))
            .overflow_y_scroll()
            .track_scroll(&self.list_scroll)
            .on_key_down(cx.listener(|d, event: &gpui::KeyDownEvent, _, cx| {
                let Kind::Handover { pick, cursor, .. } = &mut d.kind else {
                    return;
                };
                let last = pick.rows.len().saturating_sub(1);
                match event.keystroke.key.as_str() {
                    "down" => *cursor = (*cursor + 1).min(last),
                    "up" => *cursor = cursor.saturating_sub(1),
                    "home" => *cursor = 0,
                    "end" => *cursor = last,
                    "space" => pick.toggle(*cursor),
                    _ => return,
                }
                let at = *cursor;
                d.list_scroll.scroll_to_item(at);
                cx.stop_propagation();
                cx.notify();
            }))
            .children(rows);
        let count = crate::handover::count_line(locale, pick);
        let whole = !pick.whole_epics().is_empty();
        let count = type_scale::SMALL
            .el()
            .flex()
            .flex_row()
            .whitespace_nowrap()
            .font_features(type_scale::tabular())
            .text_color(t.text_secondary)
            .child(count.before)
            .children(count.epic.map(|title| {
                div()
                    .id("handover-whole")
                    .max_w(px(200.))
                    .truncate()
                    .child(title.clone())
                    .tooltip(ui::tip(title))
            }))
            .child(count.after);
        scroll_body()
            .child(
                type_scale::UI
                    .el()
                    .flex_shrink_0()
                    .text_color(t.text_secondary)
                    .child(text(locale, Key::HandoverBody)),
            )
            .child(list)
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_shrink_0()
                    .mt(px(8.))
                    .gap(px(4.))
                    .child(count)
                    .when(whole, |this| {
                        this.child(
                            type_scale::SMALL
                                .el()
                                .text_color(t.text_tertiary)
                                .child(text(locale, Key::HandoverWholeNote)),
                        )
                    }),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_shrink_0()
                    .mt(px(16.))
                    .gap(px(8.))
                    .child(self.passphrase_fields(locale, t))
                    .child(
                        type_scale::SMALL
                            .el()
                            .text_color(t.text_secondary)
                            .child(text(locale, Key::HandoverApart)),
                    ),
            )
            .into_any_element()
    }

    /// "Into": the label and the button that opens the menu of projects.
    fn place_row(
        &self,
        places: &ImportPlaces,
        chosen: ImportInto,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        use crate::import_preview::{into_child, into_index, into_items, into_menu};
        use crate::settings_page::{MenuKey, menu_key};
        let items = into_items(locale, places);
        let count = items.len();
        let selected = into_index(places, chosen);
        let hover = t.fill_hover;
        let button = type_scale::UI
            .el()
            .id("import-into")
            .relative()
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .h(px(28.))
            .max_w(px(320.))
            .px(px(12.))
            .rounded(px(RADIUS_SM))
            .border(px(1.))
            .border_color(t.border_strong)
            .text_color(t.text_primary)
            .hover(move |style| style.bg(hover))
            .on_click(cx.listener(move |d, _, _, cx| {
                d.into_menu = match d.into_menu {
                    Some(_) => None,
                    None => Some(selected),
                };
                cx.notify();
            }))
            .child(
                div()
                    .min_w_0()
                    .truncate()
                    .child(items.get(selected).cloned().unwrap_or_default()),
            )
            .child(crate::icons::icon(Icon::ChevronDown, 16., t.text_secondary))
            .child(self.into_anchor.measure());
        let control = ui::focus_ring("import-into-ring", &self.into_focus, RADIUS_SM, t)
            .min_w_0()
            .on_key_down(cx.listener(move |d, event: &gpui::KeyDownEvent, _, cx| {
                match menu_key(
                    d.into_menu.is_some(),
                    selected,
                    d.into_menu.unwrap_or(selected),
                    count,
                    &event.keystroke.key,
                    event.keystroke.modifiers.modified(),
                ) {
                    MenuKey::Open(i) | MenuKey::Highlight(i) => {
                        d.into_menu = Some(i);
                        d.into_scroll.scroll_to_item(into_child(i));
                    }
                    MenuKey::Choose(i) => d.choose_into(i, cx),
                    MenuKey::Close => d.into_menu = None,
                    MenuKey::Ignore => return,
                }
                cx.stop_propagation();
                cx.notify();
            }))
            .child(button);
        let layer = self.into_menu.and_then(|highlighted| {
            let me = cx.entity().downgrade();
            let choose = move |i: usize, cx: &mut App| {
                let _ = me.update(cx, |d, cx| d.choose_into(i, cx));
            };
            let menu = into_menu(items, selected, highlighted, &self.into_scroll, choose, t)
                .on_mouse_down_out(cx.listener(|d, _, _, cx| {
                    d.into_menu = None;
                    cx.notify();
                }));
            // Over the dialog, itself a deferred layer.
            self.into_anchor
                .below_at(menu, crate::menu::Align::Start, 12)
        });
        div()
            .flex_shrink_0()
            .mt(px(16.))
            .flex()
            .flex_row()
            .items_center()
            .gap(px(12.))
            .child(
                type_scale::UI
                    .el()
                    .text_color(t.text_secondary)
                    .child(text(locale, Key::ImportInto)),
            )
            .child(control)
            .children(layer)
            .into_any_element()
    }

    /// "Show what changes" and, unfolded, the list.
    fn changes_view(
        &self,
        changes: &Arc<ImportChanges>,
        locale: Locale,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> Vec<AnyElement> {
        use crate::import_preview::{LIST_MAX, VIRTUAL_FROM, row, row_count};
        let open = self.changes_open;
        let toggle = ui::button(
            "import-changes",
            text(locale, Key::ImportShowChanges),
            Variant::Ghost,
            false,
            t,
        )
        .child(crate::icons::icon(
            if open {
                Icon::ChevronUp
            } else {
                Icon::ChevronDown
            },
            14.,
            t.text_tertiary,
        ))
        .on_click(cx.listener(|d, _, _, cx| {
            d.changes_open = !d.changes_open;
            if d.changes_open {
                // Under the fold of a small window it would open unseen.
                d.body_scroll.scroll_to_bottom();
            }
            cx.notify();
        }));
        // The button's label starts at the text's edge.
        let mut out = vec![
            div()
                .flex_shrink_0()
                .mt(px(8.))
                .ml(px(-12.))
                .flex()
                .flex_row()
                .child(toggle)
                .into_any_element(),
        ];
        if !open {
            return out;
        }
        let count = row_count(changes);
        let rows = div()
            .id("import-changes-list")
            .flex_shrink_0()
            .mt(px(4.))
            .mx(px(-8.));
        out.push(if count < VIRTUAL_FROM {
            rows.max_h(px(LIST_MAX))
                .overflow_y_scroll()
                .children((0..count).map(|i| row(locale, changes, i, t)))
                .into_any_element()
        } else {
            let (changes, t) = (Arc::clone(changes), t.clone());
            rows.h(px(LIST_MAX))
                .child(
                    gpui::list(self.changes_list.clone(), move |i, _, _| {
                        row(locale, &changes, i, &t)
                    })
                    .size_full(),
                )
                .into_any_element()
        });
        out
    }

    /// "Back up": the two masked fields, the hint line under them, and
    /// that a lost passphrase cannot be recovered.
    fn passphrase_fields(&self, locale: Locale, t: &Tokens) -> AnyElement {
        let hint = self.typed.hint;
        let mismatch = matches!(hint, Some((Key::ExportPassphraseMismatch, _)));
        let line = |message: String, color| {
            type_scale::SMALL
                .el()
                .text_color(color)
                .child(message)
                .into_any_element()
        };
        let hint = hint.map(|(key, alarm)| {
            let message = tr(
                locale,
                key,
                &[(
                    "n",
                    Arg::Count(acta_core::store::MIN_PASSPHRASE_CHARS as u64),
                )],
            );
            let color = match key {
                Key::ExportPassphraseMismatch => t.danger,
                _ if alarm => t.warning,
                _ => t.text_secondary,
            };
            line(message, color)
        });
        div()
            .flex()
            .flex_col()
            .gap(px(8.))
            .children(
                self.fields.iter().enumerate().map(|(i, f)| {
                    text_field(f, self.focused_field == Some(i), i == 1 && mismatch, t)
                }),
            )
            .children(hint)
            .child(line(
                text(locale, Key::ExportPassphraseLost),
                t.text_secondary,
            ))
            .into_any_element()
    }
}

/// The body of a dialog that may outgrow a small window: it scrolls as a
/// whole between the title and the buttons, which stay. It reaches the
/// dialog's edges, so rows that hang into the padding are not cut.
fn scroll_body() -> gpui::Stateful<gpui::Div> {
    div()
        .id("dialog-body")
        .flex()
        .flex_col()
        .min_h_0()
        .mx(px(-DIALOG_PAD))
        .px(px(DIALOG_PAD))
        .overflow_y_scroll()
}

/// A dialog's padding, and the window it leaves above and below.
const DIALOG_PAD: f32 = 24.;
const DIALOG_MARGIN: f32 = 32.;

/// A text input (components.md, Text input): 28 high, `bg.raised`,
/// `border.strong`, the focus ring drawn inside, `danger` when invalid.
fn text_field(input: &Entity<InputState>, focused: bool, invalid: bool, t: &Tokens) -> AnyElement {
    let border = if invalid {
        t.danger
    } else if focused {
        t.focus_ring
    } else {
        t.border_strong
    };
    div()
        .h(px(28.))
        .px(px(if focused { 7. } else { 8. }))
        .flex()
        .items_center()
        .rounded(px(RADIUS_SM))
        .bg(t.bg_raised)
        .when(focused, |d| d.border_2())
        .when(!focused, |d| d.border_1())
        .border_color(border)
        .child(
            Input::new(input)
                .appearance(false)
                .px(px(0.))
                .text_size(px(type_scale::UI.size())),
        )
        .into_any_element()
}

impl Render for Dialog {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = cx.global::<Tokens>().clone();
        self.focused_field = self
            .fields
            .iter()
            .position(|f| f.read(cx).focus_handle(cx).is_focused(window));
        self.list_focused = self.list.is_focused(window);
        let locale = settings::locale(cx);
        // These grow with their lists: never taller than the window, their
        // body scrolling when what cannot shrink is still too tall.
        let bounded = matches!(self.kind, Kind::Handover { .. } | Kind::Import { .. });
        let tallest = window.viewport_size().height - px(DIALOG_MARGIN * 2.);
        let (title, body, mut buttons, width) = self.body(locale, &t, cx);
        // The confirming action is last, first on Windows (platform order).
        if cfg!(windows) {
            buttons.reverse();
        }
        div()
            .id("dialog-scrim")
            .absolute()
            .inset_0()
            .flex()
            .items_center()
            .justify_center()
            .bg(t.scrim)
            .occlude()
            .child(
                div()
                    .id("dialog")
                    .track_focus(&self.focus)
                    .key_context("Dialog")
                    .on_action(cx.listener(|d, _: &CancelDialog, _, cx| {
                        // `Esc` closes an open menu first.
                        if d.into_menu.take().is_some() {
                            cx.notify();
                        } else {
                            d.close(cx);
                        }
                    }))
                    .w(px(width))
                    .when(bounded, |this| this.max_h(tallest))
                    .flex()
                    .flex_col()
                    .p(px(DIALOG_PAD))
                    .bg(t.bg_overlay)
                    .border(px(1.))
                    .border_color(t.border_default)
                    .rounded(px(RADIUS_XL))
                    .shadow(vec![t.shadow_overlay()])
                    .child(
                        type_scale::HEADING
                            .el()
                            .flex_shrink_0()
                            .text_color(t.text_primary)
                            .child(title),
                    )
                    .child(div().mt(px(8.)).min_h_0().flex().flex_col().child(body))
                    .child(
                        div()
                            .flex_shrink_0()
                            .mt(px(24.))
                            .flex()
                            .flex_row()
                            .justify_end()
                            .gap(px(8.))
                            .children(buttons),
                    ),
            )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_backup_is_named_after_the_day() {
        // 2026-11-20T12:00:00Z
        assert_eq!(
            export_name(1_795_176_000_000),
            "acta-2026-11-20.acta-backup"
        );
    }

    #[test]
    fn the_passphrase_line_hints_and_only_length_and_repeat_block() {
        assert_eq!(passphrase_hint("", ""), None);
        assert_eq!(
            passphrase_hint("short", ""),
            Some((Key::ExportPassphraseShort, false))
        );
        assert_eq!(
            passphrase_hint("12345678", ""),
            Some((Key::ExportPassphraseWeak, true))
        );
        assert_eq!(
            passphrase_hint("Password1!", "Pass"),
            Some((Key::ExportPassphraseFair, false)),
            "a repeat still being typed is not judged"
        );
        assert_eq!(
            passphrase_hint("Password1!", "Password1?"),
            Some((Key::ExportPassphraseMismatch, true))
        );
        assert_eq!(
            passphrase_hint("correct horse battery staple", ""),
            Some((Key::ExportPassphraseStrong, false))
        );
        // A weak passphrase may be used: the hint is not a rule.
        assert!(passphrase_ready("12345678", "12345678"));
        assert!(!passphrase_ready("1234567", "1234567"));
        assert!(!passphrase_ready("12345678", "12345679"));
        assert_eq!(
            tr(
                Locale::Fr,
                Key::ExportPassphraseShort,
                &[("n", Arg::Count(8))]
            ),
            "Au moins 8 caractères"
        );
    }

    #[test]
    fn the_reset_counts_name_each_kind_once() {
        let c = acta_core::reset::ResetCounts {
            projects: 4,
            topics: 1,
            files: 2,
            ..Default::default()
        };
        assert_eq!(
            reset_counts_line(Locale::En, &c),
            "4 projects \u{b7} 1 topic \u{b7} 2 files"
        );
        assert_eq!(reset_counts_line(Locale::Fr, &Default::default()), "");
    }

    #[test]
    fn the_reset_word_is_the_language_s_own() {
        assert!(reset_word_matches(Locale::En, " Reset "));
        assert!(reset_word_matches(Locale::Fr, "Réinitialiser"));
        assert!(!reset_word_matches(Locale::Fr, "reset"));
        assert!(!reset_word_matches(Locale::En, "reset acta"));
        assert!(!reset_word_matches(Locale::En, ""));
    }

    #[test]
    fn every_refusal_reads_as_a_sentence() {
        use acta_core::Error;
        let say = |e| import_refusal(Locale::En, e);
        assert_eq!(say(Error::WrongPassphrase), "Wrong passphrase.");
        assert_eq!(
            say(Error::BackupDamaged),
            "This backup is damaged or incomplete. Nothing was imported."
        );
        assert_eq!(
            say(Error::Invalid("this is not an Acta backup".into())),
            "This is not an Acta backup."
        );
        assert_eq!(
            say(Error::FormatTooOld {
                found: 4,
                oldest: 5
            }),
            "This is not an Acta backup."
        );
        assert!(
            say(Error::FormatTooNew {
                found: 6,
                supported: 5
            })
            .contains("format 6")
        );
    }

    #[test]
    fn the_import_says_what_happens_to_the_vault() {
        use acta_core::store::{VaultImport as I, XVault, XVaultKey};
        let temp = crate::db::test_support::temp_store();
        let mut file = temp.store.export(None).unwrap();
        let mut keys = |kinds: &[&str]| {
            file.vault = Some(XVault {
                uuid: "v".into(),
                created_at: 0,
                keys: kinds
                    .iter()
                    .map(|k| XVaultKey {
                        uuid: "k".into(),
                        key_id: "v".into(),
                        kind: (*k).into(),
                        wrap: String::new(),
                        created_at: 0,
                        imported_at: None,
                    })
                    .collect(),
                entries: vec![],
            });
            file.clone()
        };
        let mac = keys(&["password"]);
        let win = keys(&["recovery"]);
        let say = |file, vault, opened, unlocked, windows| {
            import_vault_line(file, vault, opened, unlocked, windows)
        };
        let one = |key| Some((key, None));
        assert_eq!(
            say(&mac, I::Adopted, true, false, true),
            one(Key::ImportVaultNew)
        );
        assert_eq!(
            say(&mac, I::Adopted, true, false, false),
            one(Key::ImportVaultNewMaster)
        );
        assert_eq!(
            say(&win, I::Adopted, true, false, false),
            one(Key::ImportVaultNewChoose)
        );
        assert_eq!(
            say(&win, I::Adopted, false, false, false),
            one(Key::ImportVaultNewRecovery)
        );
        assert_eq!(
            say(&mac, I::Adopted, false, false, true),
            one(Key::ImportVaultNewLockedMaster)
        );
        assert_eq!(
            say(&mac, I::Same, true, false, true),
            one(Key::ImportVaultSame)
        );
        let other = I::Other { waiting: 12 };
        let n = |key| Some((key, Some(12)));
        assert_eq!(say(&mac, other, true, true, true), n(Key::ImportVaultOther));
        assert_eq!(
            say(&mac, other, true, false, true),
            n(Key::ImportVaultOtherUnlock)
        );
        assert_eq!(
            say(&mac, other, false, true, true),
            n(Key::ImportVaultOtherLocked)
        );
        assert_eq!(say(&mac, I::Other { waiting: 0 }, true, true, true), None);
        assert_eq!(say(&mac, I::None, false, false, true), None);
    }

    #[test]
    fn an_import_into_an_empty_database_creates_everything() {
        let mut temp = crate::db::test_support::temp_store();
        let p = temp
            .store
            .create_project("Acta", "", acta_core::model::Author::Human)
            .unwrap();
        temp.store
            .add_note(p, "Alexandre's note", acta_core::model::Author::Human)
            .unwrap();
        let file = temp.store.export(None).unwrap();
        let report = report_into_empty(&file);
        assert_eq!(report.projects.created, 1);
        assert_eq!(report.notes.created, 1);
        let empty = crate::db::test_support::temp_store();
        let mut store = empty.store;
        let real = store.import(&file, true).unwrap();
        assert_eq!(real.projects, report.projects);
        assert_eq!(real.notes, report.notes);
    }

    #[test]
    fn network_folders_are_counted_and_never_probed() {
        let mut temp = crate::db::test_support::temp_store();
        temp.store
            .create_project("Acta", "", acta_core::model::Author::Human)
            .unwrap();
        let mut file = temp.store.export(None).unwrap();
        let project = file.projects[0].stamp.uuid.clone();
        let folder = |path: &str, uuid: &str| acta_core::store::XFolder {
            stamp: acta_core::store::XStamp {
                uuid: uuid.into(),
                created_at: 1,
                updated_at: 1,
                updated_by: acta_core::model::Author::Human,
                deleted_at: None,
                deleted_by: None,
            },
            project: project.clone(),
            epic: None,
            topic: None,
            path: path.into(),
            position: 0,
            local: true,
            name: String::new(),
            icon: String::new(),
            commit_mode: Default::default(),
            commit_as_user: None,
            commit_on_default: false,
        };
        file.folders = vec![
            folder(r"C:\Users\Alexandre\acta", "f1"),
            folder(r"\\10.0.0.5\share", "f2"),
        ];
        assert_eq!(probe_safe_paths(&file), vec![r"C:\Users\Alexandre\acta"]);
        let report = report_into_empty(&file);
        assert_eq!((report.folders.created, report.folders_refused), (1, 1));
        let message = import_done(Locale::En, &report, 0);
        assert!(
            message.ends_with(
                "1 working folder on a network path was left out. \
                 Add it again from its project, epic or topic."
            ),
            "{message}"
        );
        // Key-loss recovery says commit modes are Manual again, only when
        // the file had automatic ones.
        assert_eq!(recovery_done(Locale::En, &report, 0, false), message);
        assert!(recovery_done(Locale::En, &report, 0, true).ends_with(
            "Commit modes come back as Manual: set them again in each folder\u{2019}s settings."
        ));
        assert_eq!(
            import_too_large(Locale::En, 600 * 1024 * 1024, 512 * 1024 * 1024),
            "This file is too large to import (600.0 MB). The limit is 512 MB. \
             Back up one project at a time, then import each backup."
        );
    }

    #[test]
    fn sizes_read_in_megabytes_in_each_language() {
        assert_eq!(size_mb(Locale::En, 13_002_342), "12.4 MB");
        assert_eq!(size_mb(Locale::Fr, 13_002_342), "12,4 Mo");
        assert_eq!(size_mb(Locale::En, 0), "0.0 MB");
    }

    #[test]
    fn every_snapshot_kind_has_a_label() {
        for locale in Locale::ALL {
            for kind in [
                SnapshotKind::Daily,
                SnapshotKind::Import,
                SnapshotKind::Restore,
                SnapshotKind::Migration,
                SnapshotKind::Manual,
            ] {
                assert!(!snapshot_label(locale, kind).is_empty());
            }
        }
    }
}
