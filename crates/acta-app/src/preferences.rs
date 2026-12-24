//! `preferences.json` (docs/design/layout.md 4.7): settings that must be readable before
//! the database opens, so that first run comes up in the user's theme and
//! language.
//!
//! It lives in Acta's data directory (`acta_core::paths::data_dir`) and holds
//! settings only: never a title, a path, a draft or any other content
//! (CLAUDE.md). A missing file means defaults, silently; an unreadable,
//! malformed or unknown-version file means defaults and one log line with
//! the kind of error, never its text. Writes replace the file atomically
//! (temporary file in the same directory, then rename) on a writer thread
//! of their own, so the UI thread never waits on the disk and a later
//! change is never overwritten by an earlier one. At quit, and before an
//! update restarts the app, [`Writer::flush`] writes what is pending on the
//! calling thread, since the process may end before the thread runs.

use std::fs;
use std::io::{self, Write as _};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex};
use std::thread;

use serde::{Deserialize, Serialize};

use acta_core::paths::{self, BaseDirs, Os};

use crate::i18n::Locale;
use crate::layout::{Old, Saved, migrate};
use crate::theme::ThemeSetting;
use crate::type_scale::TextSize;

pub const FILE_NAME: &str = "preferences.json";
/// The schema version this build reads and writes.
pub const VERSION: u32 = 1;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Preferences {
    pub theme: ThemeSetting,
    pub language: Locale,
    /// Record ids of the projects and epics folded in the tree.
    pub collapsed: Vec<String>,
    /// Keys of the "3 closed" groups unfolded in the tree (`closed:E-3`).
    pub closed_shown: Vec<String>,
    /// Record ids of the projects whose Overview shows "More", and of the
    /// epics whose "Needs attention" is expanded (components-records.md 5,
    /// Overview section; record ids only).
    pub overview_open: Vec<String>,
    /// The folded page sections, as fixed keys per page kind
    /// (`topic.timeline`; components-records.md 5, Section fold), never a
    /// record id.
    pub folds: Vec<String>,
    /// Each open tab's scroll and focused element, by route key
    /// (interaction.md 6.6, Resume): numbers and fixed keys only.
    pub pages: std::collections::BTreeMap<String, crate::resume::PageState>,
    /// The record ids of the pages whose Claude Code session was running
    /// at quit: they restart with the page's conversation.
    pub sessions: Vec<String>,
    /// A launch restarted those sessions and has not settled yet: set
    /// before the restart, cleared once every restarted session settled.
    /// Found set at launch, the last one never settled (a crash during the
    /// restart), so this one does not restart them.
    pub resuming: bool,
    /// Terminal text size, 11 to 18; `None` is the default 13.
    pub terminal_text_size: Option<u8>,
    /// The size of reading text (typography.md 3.2); the measure follows
    /// it (3.3).
    pub text_size: TextSize,
    /// The chosen zoom (layout.md 4.9), a step in percent; `None` is 100.
    pub zoom: Option<u16>,
    /// The user has opened claude.ai in the panel: showing it starts the
    /// web view without asking again. Cleared by "Sign out and clear".
    pub chat_started: bool,
    /// The sign-in help notice was dismissed ("Got it").
    pub chat_help_dismissed: bool,
    /// "Sign out and clear" has not finished deleting the web view's
    /// profile: it is deleted at the next launch, before any web view.
    pub chat_clear_pending: bool,
    /// The terminal starts a new Claude Code conversation every time,
    /// instead of the page's last one (Settings, Claude Code; off).
    pub new_conversations: bool,
    /// Flash the taskbar when a session started in Acta waits for the
    /// user and no Acta window is active (Settings, Claude Code; off).
    pub flash_waiting: bool,
    /// The plan usage meters are not shown in the status bar (Settings,
    /// Claude Code; shown by default).
    pub hide_usage: bool,
    /// "Show ignored files" in the Files view (components-repo.md 5.R.3).
    pub files_show_ignored: bool,
    /// The first "Open in another app" showed its sentence (once per
    /// installation, components-attachments.md 5).
    pub open_notice_seen: bool,
    /// Markdown editors show their whole source ("Show Markdown source",
    /// components-editor.md 5, Source view; layout.md 4.7): a boolean, no
    /// content.
    pub editor_source: bool,
    /// The width of the Commits view's details pane (5.R.5), when resized.
    pub commits_details: Option<u16>,
    /// The version that last ran ("0.4.1"): a launch on another version
    /// shows "Updated to ..." in the status bar for that session.
    pub last_version: Option<String>,
    /// The workbench layout (docs/design/workbench.md 4.8.12): areas,
    /// sizes, where each view is, the page groups and their tabs as route
    /// keys (record ids or fixed page keys, never a title). `None` until
    /// the layout first changes: the defaults.
    pub layout: Option<Saved>,
    /// Dictation (components-voice.md 5, Settings > Voice): the engine,
    /// the model, the language and the graphics checkbox. Settings only;
    /// the microphone is in the database's local values.
    pub voice: crate::voice::VoicePrefs,
    /// The vault's "Lock after" (components-vault.md 5, Settings > Vault).
    pub vault_lock: crate::vault_lock::LockAfter,
    /// The password generator's options, never a value.
    pub vault_generator: acta_core::vault::Generator,
}

/// Reset Acta: the record ids go with the records (the tree's folds and
/// closed groups, the Overview's open sections, the page tabs that name a
/// record), and the chat's state when signing out. Theme, language,
/// sizes, zoom and the fixed pages stay.
pub fn forget_records(prefs: &mut Preferences, sign_out: bool) {
    prefs.collapsed.clear();
    prefs.closed_shown.clear();
    prefs.overview_open.clear();
    prefs.pages.clear();
    prefs.sessions.clear();
    prefs.resuming = false;
    if let Some(saved) = &prefs.layout {
        prefs.layout = Saved::from_value(&saved.to_value(), |key| {
            matches!(key, "trash" | "settings" | "shortcuts" | "contacts")
        });
    }
    if sign_out {
        prefs.chat_started = false;
        prefs.chat_help_dismissed = false;
    }
}

/// The file as stored. Every field but the version may be missing (it then
/// takes its default); fields this build does not know are ignored.
#[derive(Serialize, Deserialize)]
struct Stored {
    version: u32,
    #[serde(default)]
    theme: StoredTheme,
    #[serde(default)]
    language: StoredLanguage,
    /// This and the other M7 pane fields are read for the migration of
    /// 4.8.12 only, and no longer written.
    #[serde(default, skip_serializing)]
    page: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    collapsed: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    closed_shown: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    overview_open: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    folds: Vec<String>,
    /// Read forgivingly on its own, like the layout.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pages: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    sessions: Vec<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    resuming: bool,
    #[serde(default, skip_serializing)]
    sidebar_hidden: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    terminal_text_size: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    text_size: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    /// Read on its own: a value that is not a number reads as 100 and
    /// leaves the rest of the file alone (layout.md 4.9).
    zoom: Option<serde_json::Value>,
    #[serde(default, skip_serializing)]
    chat_bottom: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    chat_started: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    chat_help_dismissed: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    chat_clear_pending: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    new_conversations: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    flash_waiting: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    hide_usage: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    files_show_ignored: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    open_notice_seen: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    editor_source: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    commits_details: Option<u16>,
    #[serde(default, skip_serializing)]
    sidebar_width: Option<u16>,
    #[serde(default, skip_serializing)]
    terminal_width: Option<u16>,
    #[serde(default, skip_serializing)]
    chat_width: Option<u16>,
    #[serde(default, skip_serializing)]
    chat_height: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    last_version: Option<String>,
    #[serde(default, skip_serializing)]
    tabs: Vec<String>,
    #[serde(default, skip_serializing)]
    active_tab: usize,
    /// Read forgivingly on its own: a damaged layout never makes the rest
    /// of the file unreadable (4.8.12).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    layout: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    voice_engine: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    voice_model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    voice_language: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    voice_no_gpu: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    vault_lock: Option<String>,
    /// Read forgivingly on its own, as the layout.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    vault_generator: Option<serde_json::Value>,
}

/// A stored version ("0.4.1", "1.0.0-rc.1"): ASCII letters, digits, dots
/// and dashes, at most 32, no spaces.
fn is_version(v: &str) -> bool {
    !v.is_empty()
        && v.len() <= 32
        && v.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
}

/// A stored pane size: kept only when it is a plausible number of pixels.
fn pane_size(size: Option<u16>) -> Option<u16> {
    size.filter(|s| (100..=8000).contains(s))
}

#[derive(Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum StoredLanguage {
    #[default]
    En,
    Fr,
}

impl From<StoredLanguage> for Locale {
    fn from(value: StoredLanguage) -> Self {
        match value {
            StoredLanguage::En => Locale::En,
            StoredLanguage::Fr => Locale::Fr,
        }
    }
}

impl From<Locale> for StoredLanguage {
    fn from(value: Locale) -> Self {
        match value {
            Locale::En => StoredLanguage::En,
            Locale::Fr => StoredLanguage::Fr,
        }
    }
}

#[derive(Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum StoredTheme {
    #[default]
    System,
    Light,
    Dark,
}

impl From<StoredTheme> for ThemeSetting {
    fn from(value: StoredTheme) -> Self {
        match value {
            StoredTheme::System => ThemeSetting::System,
            StoredTheme::Light => ThemeSetting::Light,
            StoredTheme::Dark => ThemeSetting::Dark,
        }
    }
}

impl From<ThemeSetting> for StoredTheme {
    fn from(value: ThemeSetting) -> Self {
        match value {
            ThemeSetting::System => StoredTheme::System,
            ThemeSetting::Light => StoredTheme::Light,
            ThemeSetting::Dark => StoredTheme::Dark,
        }
    }
}

/// A stored Text size; anything unknown is the default.
fn text_size_of(stored: Option<&str>) -> TextSize {
    match stored {
        Some("small") => TextSize::Small,
        Some("large") => TextSize::Large,
        _ => TextSize::Default,
    }
}

fn text_size_name(size: TextSize) -> Option<String> {
    match size {
        TextSize::Small => Some("small".into()),
        TextSize::Default => None,
        TextSize::Large => Some("large".into()),
    }
}

/// Why the file was not used. Carries no text from the file or the system.
#[derive(Debug, PartialEq, Eq)]
pub enum LoadError {
    Unreadable(io::ErrorKind),
    Malformed,
    UnsupportedVersion(u32),
}

/// The file's path for this user, or `None` when the data directory is
/// unknown (then nothing is read or written).
pub fn path() -> Option<PathBuf> {
    Some(paths::data_dir(Os::CURRENT, &BaseDirs::from_env())?.join(FILE_NAME))
}

/// Parse the file's contents.
pub fn parse(text: &str) -> Result<Preferences, LoadError> {
    #[derive(Deserialize)]
    struct Versioned {
        version: u32,
    }
    let versioned: Versioned = serde_json::from_str(text).map_err(|_| LoadError::Malformed)?;
    if versioned.version != VERSION {
        return Err(LoadError::UnsupportedVersion(versioned.version));
    }
    let stored: Stored = serde_json::from_str(text).map_err(|_| LoadError::Malformed)?;
    let layout = match &stored.layout {
        Some(value) => Saved::from_value(value, is_reference),
        None => {
            // 4.8.12, Migration: the fields M7 wrote.
            let old = Old {
                sidebar_hidden: stored.sidebar_hidden,
                sidebar_width: pane_size(stored.sidebar_width),
                terminal_width: pane_size(stored.terminal_width),
                chat_width: pane_size(stored.chat_width),
                chat_bottom: stored.chat_bottom,
                chat_height: pane_size(stored.chat_height),
                tabs: stored
                    .tabs
                    .iter()
                    .filter(|k| is_reference(k))
                    .cloned()
                    .collect(),
                active_tab: stored.active_tab,
                page: stored.page.clone().filter(|key| is_reference(key)),
            };
            (!old.is_empty()).then(|| migrate(&old))
        }
    };
    Ok(Preferences {
        theme: stored.theme.into(),
        language: stored.language.into(),
        collapsed: stored
            .collapsed
            .into_iter()
            .filter(|k| is_reference(k))
            .collect(),
        closed_shown: stored
            .closed_shown
            .into_iter()
            .filter(|k| is_reference(k))
            .collect(),
        overview_open: stored
            .overview_open
            .into_iter()
            .filter(|k| is_reference(k))
            .collect(),
        folds: crate::fold::read(stored.folds),
        pages: stored.pages.map(pages_of).unwrap_or_default(),
        sessions: crate::resume::read_sessions(stored.sessions),
        resuming: stored.resuming,
        terminal_text_size: stored
            .terminal_text_size
            .filter(|size| (11..=18).contains(size)),
        text_size: text_size_of(stored.text_size.as_deref()),
        zoom: stored
            .zoom
            .and_then(|v| v.as_f64())
            .filter(|v| v.is_finite())
            .map(|v| crate::zoom::nearest_step(v.round() as i64))
            .filter(|z| *z != crate::zoom::DEFAULT),
        chat_started: stored.chat_started,
        chat_help_dismissed: stored.chat_help_dismissed,
        chat_clear_pending: stored.chat_clear_pending,
        new_conversations: stored.new_conversations,
        flash_waiting: stored.flash_waiting,
        hide_usage: stored.hide_usage,
        files_show_ignored: stored.files_show_ignored,
        open_notice_seen: stored.open_notice_seen,
        editor_source: stored.editor_source,
        commits_details: stored.commits_details.filter(|w| (300..=520).contains(w)),
        last_version: stored.last_version.filter(|v| is_version(v)),
        layout,
        voice: crate::voice::VoicePrefs::from_stored(
            stored.voice_engine.as_deref(),
            stored.voice_model.as_deref(),
            stored.voice_language.as_deref(),
            stored.voice_no_gpu,
        ),
        vault_lock: crate::vault_lock::LockAfter::of_key(stored.vault_lock.as_deref()),
        vault_generator: stored
            .vault_generator
            .and_then(|v| serde_json::from_value::<acta_core::vault::Generator>(v).ok())
            .unwrap_or_default()
            .clamped(),
    })
}

/// The pages' states as stored: `{"T-4": {"scroll": 320, "focus":
/// "entry:12"}}`. A damaged value reads as nothing kept.
fn pages_of(
    value: serde_json::Value,
) -> std::collections::BTreeMap<String, crate::resume::PageState> {
    #[derive(Deserialize)]
    struct Stored {
        #[serde(default)]
        scroll: u32,
        #[serde(default)]
        focus: Option<String>,
    }
    let Ok(map) = serde_json::from_value::<std::collections::BTreeMap<String, Stored>>(value)
    else {
        return Default::default();
    };
    crate::resume::read_pages(
        map.into_iter()
            .map(|(k, v)| {
                (
                    k,
                    crate::resume::PageState {
                        scroll: v.scroll,
                        focus: v.focus,
                    },
                )
            })
            .collect(),
    )
}

fn pages_value(
    pages: &std::collections::BTreeMap<String, crate::resume::PageState>,
) -> serde_json::Value {
    let map: serde_json::Map<String, serde_json::Value> = pages
        .iter()
        .map(|(route, state)| {
            let mut v = serde_json::Map::new();
            if state.scroll > 0 {
                v.insert("scroll".into(), state.scroll.into());
            }
            if let Some(focus) = &state.focus {
                v.insert("focus".into(), focus.clone().into());
            }
            (route.clone(), serde_json::Value::Object(v))
        })
        .collect();
    serde_json::Value::Object(map)
}

/// The file's contents for `prefs`.
pub fn serialize(prefs: &Preferences) -> String {
    let stored = Stored {
        version: VERSION,
        theme: prefs.theme.into(),
        language: prefs.language.into(),
        page: None,
        collapsed: prefs.collapsed.clone(),
        closed_shown: prefs.closed_shown.clone(),
        overview_open: prefs.overview_open.clone(),
        folds: prefs.folds.clone(),
        pages: (!prefs.pages.is_empty()).then(|| pages_value(&prefs.pages)),
        sessions: prefs.sessions.clone(),
        resuming: prefs.resuming,
        sidebar_hidden: false,
        terminal_text_size: prefs.terminal_text_size,
        text_size: text_size_name(prefs.text_size),
        zoom: prefs
            .zoom
            .filter(|z| *z != crate::zoom::DEFAULT)
            .map(serde_json::Value::from),
        chat_bottom: false,
        chat_started: prefs.chat_started,
        chat_help_dismissed: prefs.chat_help_dismissed,
        chat_clear_pending: prefs.chat_clear_pending,
        new_conversations: prefs.new_conversations,
        flash_waiting: prefs.flash_waiting,
        hide_usage: prefs.hide_usage,
        files_show_ignored: prefs.files_show_ignored,
        open_notice_seen: prefs.open_notice_seen,
        editor_source: prefs.editor_source,
        commits_details: prefs.commits_details,
        sidebar_width: None,
        terminal_width: None,
        chat_width: None,
        chat_height: None,
        last_version: prefs.last_version.clone(),
        tabs: Vec::new(),
        active_tab: 0,
        layout: prefs.layout.as_ref().map(Saved::to_value),
        voice_engine: prefs.voice.engine_key().map(str::to_owned),
        voice_model: prefs.voice.model.map(|m| m.key().to_owned()),
        voice_language: prefs.voice.language_key().map(str::to_owned),
        voice_no_gpu: !prefs.voice.gpu,
        vault_lock: (prefs.vault_lock != Default::default())
            .then(|| prefs.vault_lock.key().to_owned()),
        vault_generator: (prefs.vault_generator != Default::default())
            .then(|| serde_json::to_value(prefs.vault_generator).unwrap_or_default()),
    };
    // A struct of plain enums and numbers always serializes.
    let mut text = serde_json::to_string_pretty(&stored).unwrap_or_default();
    text.push('\n');
    text
}

/// Whether `key` has the shape of a record id or a fixed page key
/// (`T-42`, `closed:E-3`, `inbox:P-1`, `trash`): short, ASCII letters,
/// digits, `-` and `:` only. Anything else (a title someone typed into the
/// file) is dropped on load and so never written back.
fn is_reference(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 32
        && key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == ':')
}

/// Read the preferences at `path`. A missing file is not an error.
pub fn load_from(path: &Path) -> Result<Preferences, LoadError> {
    match fs::read_to_string(path) {
        Ok(text) => parse(&text),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(Preferences::default()),
        Err(err) => Err(LoadError::Unreadable(err.kind())),
    }
}

/// Read this user's preferences, falling back to the defaults. Called once
/// at launch, before any window exists: the file is a few bytes.
///
/// A file this build cannot use (malformed, or written by another schema
/// version) is left in place and the defaults are used; the next change of
/// a setting replaces it with a version-1 file. A newer Acta that finds it
/// then reads version 1, which every later version must accept.
pub fn load() -> Preferences {
    let Some(path) = path() else {
        return Preferences::default();
    };
    remove_stale_temporaries(&path);
    load_from(&path).unwrap_or_else(|err| {
        crate::log::line(&format!(
            "preferences: not used, defaults instead (the next change replaces the file): {err:?}"
        ));
        Preferences::default()
    })
}

/// Delete `preferences.json.<pid>.tmp` files a crash left between writing
/// and renaming. Errors are ignored: a leftover costs a few bytes.
fn remove_stale_temporaries(path: &Path) {
    let (Some(dir), Some(name)) = (path.parent(), path.file_name()) else {
        return;
    };
    let prefix = format!("{}.", name.to_string_lossy());
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let file = entry.file_name();
        let file = file.to_string_lossy();
        if file.starts_with(&prefix) && file.ends_with(".tmp") {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// Replace the file at `path` with `prefs`: write a temporary file next to
/// it, flush it to disk, then rename it over the old one, so a crash leaves
/// either the old file or the new one, never half of one.
pub fn save_to(path: &Path, prefs: &Preferences) -> io::Result<()> {
    let dir = path
        .parent()
        .ok_or_else(|| io::Error::from(io::ErrorKind::InvalidInput))?;
    fs::create_dir_all(dir)?;
    let temp = dir.join(format!("{FILE_NAME}.{}.tmp", std::process::id()));
    let written = (|| {
        let mut file = fs::File::create(&temp)?;
        file.write_all(serialize(prefs).as_bytes())?;
        file.sync_all()
    })();
    let result = written.and_then(|()| fs::rename(&temp, path));
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

/// Writes `prefs` as change number `seq` unless a later change is already on
/// disk. The lock also serializes the writer thread and [`Writer::flush`].
/// Whether what is on disk is this change or a later one.
fn write_if_newer(path: &Path, written: &Mutex<u64>, seq: u64, prefs: &Preferences) -> bool {
    let mut last = written.lock().unwrap_or_else(|poison| poison.into_inner());
    if seq <= *last {
        return true;
    }
    match save_to(path, prefs) {
        Ok(()) => {
            *last = seq;
            true
        }
        Err(err) => {
            crate::log::line(&format!("preferences: could not save: {:?}", err.kind()));
            false
        }
    }
}

/// Saves preferences off the UI thread. Every change gets a number; the
/// newest one wins, whether the writer thread or [`Writer::flush`] writes it.
pub struct Writer {
    path: Option<PathBuf>,
    sender: Option<Sender<(u64, Preferences)>>,
    seq: u64,
    written: Arc<Mutex<u64>>,
    /// A message when saving starts to fail: one, until a save succeeds.
    failures: async_channel::Receiver<()>,
}

impl Writer {
    /// A writer for `path`. `None` writes nothing (no data directory).
    pub fn new(path: Option<PathBuf>) -> Self {
        let written = Arc::new(Mutex::new(0));
        let (failed, failures) = async_channel::unbounded();
        let sender = path.clone().and_then(|path| {
            let (sender, receiver) = mpsc::channel::<(u64, Preferences)>();
            let written = Arc::clone(&written);
            let spawned = thread::Builder::new()
                .name("acta-preferences".into())
                .spawn(move || {
                    let mut failing = false;
                    while let Ok(mut latest) = receiver.recv() {
                        // Only the newest of a burst of changes is written.
                        while let Ok(newer) = receiver.try_recv() {
                            latest = newer;
                        }
                        let saved = write_if_newer(&path, &written, latest.0, &latest.1);
                        if !saved && !failing {
                            let _ = failed.try_send(());
                        }
                        failing = !saved;
                    }
                });
            match spawned {
                Ok(_) => Some(sender),
                Err(err) => {
                    crate::log::line(&format!(
                        "preferences: no writer thread, saving on quit only: {:?}",
                        err.kind()
                    ));
                    None
                }
            }
        });
        Self {
            path,
            sender,
            seq: 0,
            written,
            failures,
        }
    }

    /// Where [`Writer::save`]'s failures are heard.
    pub fn failures(&self) -> async_channel::Receiver<()> {
        self.failures.clone()
    }

    /// Queue `prefs` for the writer thread.
    pub fn save(&mut self, prefs: Preferences) {
        self.seq += 1;
        if let Some(sender) = &self.sender {
            let _ = sender.send((self.seq, prefs));
        }
    }

    /// Write `prefs` now, on the calling thread: at quit, and before an
    /// update restarts the app, when the writer thread may be killed with
    /// the process before it runs. Anything still queued is older and is
    /// then skipped.
    pub fn flush(&mut self, prefs: &Preferences) {
        let Some(path) = &self.path else {
            return;
        };
        let on_disk = *self
            .written
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        if on_disk == self.seq {
            // Every change is on disk already.
            return;
        }
        self.seq += 1;
        write_if_newer(path, &self.written, self.seq, prefs);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_reset_forgets_the_record_ids_and_keeps_the_settings() {
        let layout = serde_json::json!({
            "v": 1,
            "page": { "groups": [{ "tabs": ["T-1", "trash", "K-4"], "active": 0 }] },
        });
        let mut prefs = Preferences {
            theme: ThemeSetting::Dark,
            language: Locale::Fr,
            collapsed: vec!["P-1".into()],
            closed_shown: vec!["closed:E-3".into()],
            overview_open: vec!["P-1".into()],
            zoom: Some(125),
            chat_started: true,
            chat_help_dismissed: true,
            layout: Saved::from_value(&layout, |_| true),
            ..Preferences::default()
        };
        forget_records(&mut prefs, false);
        assert!(prefs.collapsed.is_empty() && prefs.closed_shown.is_empty());
        assert!(prefs.overview_open.is_empty());
        let pages: Vec<&str> = prefs
            .layout
            .as_ref()
            .unwrap()
            .pages
            .iter()
            .map(|(_, k)| k.as_str())
            .collect();
        assert_eq!(pages, ["trash"]);
        assert_eq!(
            (prefs.theme, prefs.language, prefs.zoom),
            (ThemeSetting::Dark, Locale::Fr, Some(125))
        );
        assert!(prefs.chat_started && prefs.chat_help_dismissed);
        forget_records(&mut prefs, true);
        assert!(!prefs.chat_started && !prefs.chat_help_dismissed);
    }

    /// One message when saving starts to fail, not one per change; the next
    /// failure after a save that worked is said again.
    #[test]
    fn a_save_that_fails_is_said_once() {
        let tmp = tempfile::tempdir().unwrap();
        // The parent of the file is a file: nothing can be written there.
        let parent = tmp.path().join("data");
        fs::write(&parent, "").unwrap();
        let mut writer = Writer::new(Some(parent.join(FILE_NAME)));
        let failures = writer.failures();
        writer.save(Preferences::default());
        assert_eq!(failures.recv_blocking(), Ok(()));
        writer.save(Preferences::default());
        writer.save(Preferences::default());
        // Dropped, the writer ends once its queue is empty.
        drop(writer);
        assert!(failures.recv_blocking().is_err());
    }

    #[test]
    fn a_missing_file_gives_the_defaults() {
        let tmp = tempfile::tempdir().unwrap();
        let prefs = load_from(&tmp.path().join(FILE_NAME)).unwrap();
        assert_eq!(prefs, Preferences::default());
        assert_eq!(prefs.theme, ThemeSetting::System);
        assert_eq!(prefs.language, Locale::En);
    }

    #[test]
    fn saved_preferences_read_back_and_leave_no_temporary_file() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("ActaData").join(FILE_NAME);
        let prefs = Preferences {
            theme: ThemeSetting::Light,
            language: Locale::Fr,
            zoom: Some(150),
            collapsed: vec!["P-1".into(), "E-3".into()],
            closed_shown: vec!["closed:E-3".into()],
            overview_open: vec!["P-1".into(), "E-3".into()],
            folds: vec!["contact.report".into(), "topic.timeline".into()],
            pages: [(
                "T-42".to_owned(),
                crate::resume::PageState {
                    scroll: 320,
                    focus: Some("entry:7".into()),
                },
            )]
            .into_iter()
            .collect(),
            sessions: vec!["T-42".into(), "P-1".into()],
            resuming: true,
            terminal_text_size: Some(15),
            text_size: TextSize::Large,
            chat_started: true,
            chat_help_dismissed: true,
            chat_clear_pending: true,
            new_conversations: true,
            flash_waiting: true,
            hide_usage: true,
            files_show_ignored: true,
            open_notice_seen: true,
            editor_source: true,
            commits_details: Some(360),
            last_version: Some("0.3.0".into()),
            layout: Some(migrate(&Old {
                tabs: vec!["T-42".into(), "settings".into()],
                active_tab: 1,
                sidebar_width: Some(300),
                ..Old::default()
            })),
            voice: crate::voice::VoicePrefs {
                engine: Some(crate::voice::EngineChoice::Whisper),
                model: Some(acta_core::voice::models::ModelId::Small),
                language: acta_core::voice::engine::Lang::French,
                gpu: false,
            },
            vault_lock: crate::vault_lock::LockAfter::Hours2,
            vault_generator: acta_core::vault::Generator::Words {
                words: 5,
                separator: acta_core::vault::Separator::Dot,
            },
        };
        save_to(&path, &prefs).unwrap();
        assert_eq!(load_from(&path).unwrap(), prefs);

        let dark = Preferences {
            theme: ThemeSetting::Dark,
            ..Preferences::default()
        };
        save_to(&path, &dark).unwrap();
        assert_eq!(load_from(&path).unwrap(), dark);

        let names: Vec<_> = fs::read_dir(path.parent().unwrap())
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(names, [FILE_NAME]);
    }

    #[test]
    fn the_file_holds_settings_only() {
        let text = serialize(&Preferences {
            theme: ThemeSetting::Dark,
            language: Locale::Fr,
            ..Preferences::default()
        });
        let expected = "{\n  \"version\": 1,\n  \"theme\": \"dark\",\n  \"language\": \"fr\"\n}\n";
        assert_eq!(text, expected);
    }

    #[test]
    fn corrupt_or_unknown_files_are_refused_with_their_kind() {
        assert_eq!(parse(""), Err(LoadError::Malformed));
        assert_eq!(parse("{\"theme\": \"dark\"}"), Err(LoadError::Malformed));
        assert_eq!(parse("not json at all"), Err(LoadError::Malformed));
        assert_eq!(
            parse("{\"version\": 1, \"theme\": \"sepia\"}"),
            Err(LoadError::Malformed)
        );
        assert_eq!(
            parse("{\"version\": 1, \"language\": \"de\"}"),
            Err(LoadError::Malformed)
        );
        assert_eq!(
            parse("{\"version\": 2, \"theme\": \"dark\"}"),
            Err(LoadError::UnsupportedVersion(2))
        );
    }

    #[test]
    fn missing_fields_default_and_unknown_fields_are_ignored() {
        assert_eq!(parse("{\"version\": 1}"), Ok(Preferences::default()));
        let prefs = parse("{\"version\": 1, \"theme\": \"light\", \"future\": [1, 2]}").unwrap();
        assert_eq!(prefs.theme, ThemeSetting::Light);
    }

    #[test]
    fn only_record_ids_and_page_keys_are_kept() {
        let prefs = parse(
            "{\"version\": 1, \"page\": \"Embed the terminal\", \"collapsed\": [\"P-1\", \"my secret title\"], \"terminal_text_size\": 40}",
        )
        .unwrap();
        assert_eq!(prefs.layout, None, "a title is not a page key");
        assert_eq!(prefs.collapsed, ["P-1"]);
        assert_eq!(prefs.terminal_text_size, None);
    }

    #[test]
    fn dictation_settings_round_trip_and_unknown_values_are_the_default() {
        use crate::voice::{EngineChoice, VoicePrefs};
        use acta_core::voice::engine::Lang;
        use acta_core::voice::models::ModelId;
        let text = serialize(&Preferences {
            voice: VoicePrefs {
                engine: Some(EngineChoice::Off),
                model: Some(ModelId::LargeTurbo),
                language: Lang::English,
                gpu: true,
            },
            ..Preferences::default()
        });
        assert!(text.contains("\"voice_engine\": \"off\""));
        assert!(text.contains("\"voice_model\": \"large-turbo\""));
        assert!(text.contains("\"voice_language\": \"en\""));
        assert!(!text.contains("voice_no_gpu"));
        let back = parse(&text).unwrap().voice;
        assert_eq!(back.engine, Some(EngineChoice::Off));
        assert_eq!(back.model, Some(ModelId::LargeTurbo));
        assert_eq!(back.language, Lang::English);
        let odd = parse(
            r#"{"version":1,"voice_engine":"cloud","voice_model":"medium","voice_language":"de"}"#,
        )
        .unwrap()
        .voice;
        assert_eq!(odd, VoicePrefs::default());
        assert_eq!(odd.language, Lang::Detect);
        assert!(odd.gpu);
    }

    #[test]
    fn text_size_round_trips_and_unknown_values_are_the_default() {
        let text = serialize(&Preferences {
            text_size: TextSize::Small,
            ..Preferences::default()
        });
        assert!(text.contains("\"text_size\": \"small\""));
        assert_eq!(parse(&text).unwrap().text_size, TextSize::Small);
        let odd = parse(r#"{"version":1,"text_size":"huge"}"#).unwrap();
        assert_eq!(odd.text_size, TextSize::Default);
    }

    #[test]
    fn a_reading_width_from_an_older_version_is_ignored_and_dropped() {
        // Reading width was removed on 2026-12-15 (layout.md 4.7): any
        // value an older file holds, of any type, is read and ignored, and
        // the next write leaves it out.
        for old in [r#""wide""#, r#""narrow""#, "7", "null", r#"{"a":1}"#] {
            let file = format!(r#"{{"version":1,"text_size":"large","reading_width":{old}}}"#);
            let prefs = parse(&file).unwrap_or_else(|e| panic!("{old}: {e:?}"));
            assert_eq!(prefs.text_size, TextSize::Large, "{old}");
            let written = serialize(&prefs);
            assert!(!written.contains("reading_width"), "{old}");
            assert_eq!(parse(&written).unwrap(), prefs);
        }
    }

    #[test]
    fn the_m7_pane_fields_migrate_once_and_are_no_longer_written() {
        let prefs = parse(
            r#"{"version":1,"sidebar_width":12,"terminal_width":520,"chat_height":9000,"chat_bottom":true,"tabs":["T-42","settings","Alexandre wrote"],"active_tab":1}"#,
        )
        .unwrap();
        let saved = prefs.layout.clone().expect("migrated");
        let l = &saved.layout;
        assert_eq!(l.left.size, 260., "an implausible width is dropped");
        assert_eq!(l.right.size, 520.);
        assert_eq!(l.bottom.size, 320.);
        assert_eq!(
            l.bottom.groups[0].tabs,
            [crate::layout::Tab::View(crate::layout::ViewId::Chat)]
        );
        assert_eq!(saved.pages.len(), 2, "a title is never a page key");
        let text = serialize(&prefs);
        for old in [
            "sidebar_width",
            "terminal_width",
            "chat_height",
            "chat_bottom",
            "active_tab",
        ] {
            assert!(!text.contains(old), "{old} written again");
        }
        let back = parse(&text).unwrap();
        assert_eq!(back.layout.map(|s| s.layout), Some(saved.layout));
    }

    #[test]
    fn a_damaged_layout_gives_the_defaults_and_keeps_the_rest() {
        let prefs = parse(r#"{"version":1,"theme":"dark","layout":{"v":1,"areas":7}}"#).unwrap();
        assert_eq!(prefs.theme, ThemeSetting::Dark);
        assert!(prefs.layout.is_some());
        let prefs = parse(r#"{"version":1,"theme":"dark","layout":"nonsense"}"#).unwrap();
        assert_eq!(prefs.theme, ThemeSetting::Dark);
        assert_eq!(prefs.layout, None);
    }

    #[test]
    fn implausible_versions_are_dropped() {
        let rc = parse(r#"{"version":1,"last_version":"1.0.0-rc.1"}"#).unwrap();
        assert_eq!(rc.last_version.as_deref(), Some("1.0.0-rc.1"));
        let odd = parse(r#"{"version":1,"last_version":"Alexandre wrote"}"#).unwrap();
        assert_eq!(odd.last_version, None);
    }

    #[test]
    fn a_directory_in_place_of_the_file_is_unreadable_not_a_crash() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join(FILE_NAME);
        fs::create_dir(&path).unwrap();
        assert!(matches!(load_from(&path), Err(LoadError::Unreadable(_))));
    }

    #[test]
    fn a_flush_writes_the_last_change_now_and_queued_ones_never_overwrite_it() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join(FILE_NAME);
        let mut writer = Writer::new(Some(path.clone()));
        let prefs = |theme| Preferences {
            theme,
            ..Preferences::default()
        };
        for theme in [ThemeSetting::Dark, ThemeSetting::Dark, ThemeSetting::Light] {
            writer.save(prefs(theme));
        }
        // The quit path: no Drop, no waiting for the thread.
        writer.flush(&prefs(ThemeSetting::Light));
        assert_eq!(load_from(&path).unwrap().theme, ThemeSetting::Light);
        // Whatever the thread still had queued is older and is skipped.
        thread::sleep(std::time::Duration::from_millis(100));
        assert_eq!(load_from(&path).unwrap().theme, ThemeSetting::Light);
    }

    #[test]
    fn a_flush_without_changes_writes_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join(FILE_NAME);
        let mut writer = Writer::new(Some(path.clone()));
        writer.flush(&Preferences::default());
        assert!(!path.exists());
    }

    #[test]
    fn the_writer_thread_saves_the_newest_change() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join(FILE_NAME);
        let mut writer = Writer::new(Some(path.clone()));
        writer.save(Preferences {
            language: Locale::Fr,
            ..Preferences::default()
        });
        // Wait on the writer's own record of what it wrote, not on the
        // file's contents, with a deadline only a hung thread can miss: on a
        // loaded machine the thread may start late.
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(60);
        while *writer.written.lock().unwrap() < 1 {
            assert!(std::time::Instant::now() < deadline, "never written");
            thread::sleep(std::time::Duration::from_millis(10));
        }
        assert_eq!(load_from(&path).map(|p| p.language), Ok(Locale::Fr));
    }

    #[test]
    fn stale_temporary_files_are_removed() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join(FILE_NAME);
        fs::write(tmp.path().join("preferences.json.4242.tmp"), "{").unwrap();
        fs::write(tmp.path().join("notes.tmp"), "kept").unwrap();
        fs::write(&path, "{\"version\": 1}").unwrap();
        remove_stale_temporaries(&path);
        let mut names: Vec<_> = fs::read_dir(tmp.path())
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        assert_eq!(names, ["notes.tmp", FILE_NAME]);
    }

    #[test]
    fn zoom_is_stored_as_a_step_and_a_bad_value_reads_as_the_nearest() {
        let read = |z: &str| {
            parse(&format!("{{\"version\":1,\"zoom\":{z}}}"))
                .unwrap()
                .zoom
        };
        assert_eq!(read("150"), Some(150));
        assert_eq!(read("140"), Some(150));
        assert_eq!(read("100"), None);
        assert_eq!(read("5"), Some(90));
        assert_eq!(read("\"big\""), None);
        // A value that is not a number leaves the rest of the file alone.
        let prefs = parse(r#"{"version":1,"zoom":"big","theme":"dark"}"#).unwrap();
        assert_eq!(prefs.theme, ThemeSetting::Dark);
        let prefs = Preferences {
            zoom: Some(175),
            ..Preferences::default()
        };
        assert_eq!(parse(&serialize(&prefs)).unwrap().zoom, Some(175));
        assert!(!serialize(&Preferences::default()).contains("zoom"));
    }
}
