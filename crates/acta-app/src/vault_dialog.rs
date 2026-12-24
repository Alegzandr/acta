//! The vault's dialogs (components-vault.md 5, Creating the vault,
//! Unlocking, Settings > Vault; wireframes screens.md 8.50 to 8.52): every
//! one 440 wide, focus trapped, `Esc` cancels, nothing written before the
//! last button.
//!
//! (W) Windows: Windows Hello and the recovery key; (M/L) macOS and Linux:
//! the master password. Every secret the dialog held (the recovery key,
//! the master password) goes with it: the core's types wipe themselves
//! when dropped. The text inputs are GPUI's and are not wiped, only
//! dropped (PLAN).

use std::path::PathBuf;
use std::sync::Arc;

use acta_core::Error;
use acta_core::store::{Passphrase, Strength};
use acta_core::vault::{
    self as v, BackupKey, ForeignKey, MasterPassword, RecoveryInput, RecoveryKey, UnlockedVault,
    VaultInfo,
};
use acta_ui::component::input::{Input, InputEvent, InputState, Textarea, TextareaState};
use gpui::prelude::FluentBuilder as _;
use gpui::{
    AnyElement, App, AppContext as _, Context, Entity, EventEmitter, FocusHandle, Focusable,
    InteractiveElement, IntoElement, ParentElement, PathPromptOptions, Render,
    StatefulInteractiveElement, Styled, Subscription, Task, Window, div,
};

use crate::i18n::{Arg, Key, Locale, text, tr};
use crate::icons::{Icon, icon};
use crate::settings;
use crate::theme::{RADIUS_MD, RADIUS_SM, RADIUS_XL, Tokens};
use crate::type_scale;
use crate::ui::{self, Variant};
use crate::vault_hello::{self as hello, Hello};
use crate::workspace::Workspace;
use crate::zoom::px;

/// Whether this build is the Windows one (Windows Hello and the recovery
/// key). `ACTA_DEV_VAULT_PLATFORM=other` in a development build draws the
/// macOS and Linux forms on Windows, for screenshots.
pub fn windows() -> bool {
    #[cfg(debug_assertions)]
    if std::env::var("ACTA_DEV_VAULT_PLATFORM").as_deref() == Ok("other") {
        return false;
    }
    cfg!(windows)
}

/// What the recovery key's words are shown for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Words {
    /// Creation's step 2: "I have kept it" creates the vault.
    Create,
    /// "Replace recovery key...": the vault is unlocked.
    Replace,
    /// A vault with no recovery key yet (made on macOS or Linux): writes
    /// it, with Windows Hello's wrap when missing.
    Make,
}

/// Why the recovery-key form opens.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RecoveryWhy {
    /// Windows Hello was reset: it no longer opens the vault.
    Reset,
    /// Windows Hello is not set up for the vault here.
    NotSet,
    /// Reached on purpose.
    Plain,
}

/// A step of the dialog.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Step {
    /// (W) The computer has no Windows Hello yet.
    PinFirst,
    /// (W) Creation's step 1.
    CreateIntro,
    /// (W) The 24 words.
    RecoveryWords(Words),
    /// (W) "Replace the recovery key": step 1.
    ReplaceIntro,
    /// (M/L) Creation's step 1: the master password twice.
    MasterCreate,
    /// (M/L) Creation's step 2: "Write it down".
    WriteItDown,
    /// (W) Windows Hello answered with an error.
    HelloFailed,
    RecoveryUnlock(RecoveryWhy),
    /// The master password unlock.
    MasterUnlock,
    /// (W) "Set up Windows Hello again" (`new`: after an import).
    HelloSetup {
        new: bool,
    },
    /// (M/L) "Choose a master password", for a vault from Windows.
    MasterSetup,
    /// (M/L) "Change master password".
    ChangeMaster,
    /// "Entries from a backup": what another vault's entries wait for.
    Foreign(ForeignWith),
    /// "Delete them...", confirmed; Cancel goes back to the step.
    ForeignDelete(ForeignWith),
    /// The key record cannot be read.
    Damaged,
}

/// What opens the entries of a backup of another vault.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ForeignWith {
    /// That backup's passphrase: it was made with its vault unlocked.
    Passphrase,
    Recovery,
    Master,
}

/// What the step asks for first, from the keys the backup carries.
fn foreign_with(key: &ForeignKey) -> ForeignWith {
    if key.passphrase {
        ForeignWith::Passphrase
    } else if key.recovery {
        ForeignWith::Recovery
    } else {
        ForeignWith::Master
    }
}

/// The other key the step offers: that vault's own, whichever it has.
fn foreign_other(key: &ForeignKey, now: ForeignWith) -> Option<ForeignWith> {
    match now {
        ForeignWith::Passphrase if key.recovery => Some(ForeignWith::Recovery),
        ForeignWith::Passphrase | ForeignWith::Recovery if key.password => {
            Some(ForeignWith::Master)
        }
        _ => None,
    }
}

/// What follows an unlock, read from the store.
#[derive(Default)]
pub struct AfterUnlock {
    info: Option<VaultInfo>,
    foreign: Vec<ForeignKey>,
    /// Windows Hello no longer opens the vault: it was opened by its
    /// recovery key because of that, or it came with an import.
    pub reset: bool,
    pub imported: bool,
}

/// This computer's own way to unlock the vault, when it is missing (the
/// set-up step).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SetUp {
    /// (W) The recovery key first, with Windows Hello.
    Recovery,
    /// (W) Windows Hello.
    Hello,
    /// (M/L) A master password.
    Master,
}

fn set_up(info: &VaultInfo, reset: bool, windows: bool) -> Option<SetUp> {
    if windows {
        if info.recovery_made_at.is_none() {
            Some(SetUp::Recovery)
        } else if !info.hello || reset {
            Some(SetUp::Hello)
        } else {
            None
        }
    } else {
        info.password_changed_at.is_none().then_some(SetUp::Master)
    }
}

impl AfterUnlock {
    /// Whether the dialog has a step to show.
    pub fn asks(&self) -> bool {
        !self.foreign.is_empty()
            || self
                .info
                .as_ref()
                .is_some_and(|i| set_up(i, self.reset, windows()).is_some())
    }
}

/// Reads what follows an unlock, off the UI thread; first re-seals the
/// entries of the backup just imported, when its key was kept for this
/// unlock (it is wiped here).
pub fn after_unlock(
    ws: &Entity<Workspace>,
    backup: Option<BackupKey>,
    reset: bool,
    imported: bool,
    cx: &mut App,
) -> Task<AfterUnlock> {
    let vault = ws.read(cx).vault.lock.key();
    let resealing = backup.is_some();
    let task = ws.read(cx).db.run(cx, move |store| {
        if let (Some(backup), Some(vault)) = (backup, vault) {
            // What does not open keeps waiting: the step asks for it.
            let _ = vault.reseal_backup(store, &backup);
        }
        Ok((store.vault_info()?, store.vault_foreign_keys()?))
    });
    let ws = ws.clone();
    cx.spawn(async move |cx| {
        let read = task.await;
        if resealing {
            ws.update(cx, |ws, cx| ws.reload(cx));
        }
        let (info, foreign) = read.unwrap_or_default();
        AfterUnlock {
            info,
            foreign,
            reset,
            imported,
        }
    })
}

pub enum VaultDialogEvent {
    /// Closed, the vault unlocked or not.
    Done,
    /// "Restore from snapshot..." of the damaged form.
    Snapshots,
}

/// The first step of an unlock, from what the vault holds (Unlocking):
/// `None` asks Windows Hello first, with no dialog.
pub fn unlock_step(info: &VaultInfo) -> Option<Step> {
    if windows() {
        if info.hello {
            None
        } else if info.recovery_made_at.is_some() {
            Some(Step::RecoveryUnlock(RecoveryWhy::NotSet))
        } else if info.password_changed_at.is_some() {
            Some(Step::MasterUnlock)
        } else {
            Some(Step::Damaged)
        }
    } else if info.password_changed_at.is_some() {
        Some(Step::MasterUnlock)
    } else if info.recovery_made_at.is_some() {
        Some(Step::RecoveryUnlock(RecoveryWhy::Plain))
    } else {
        Some(Step::Damaged)
    }
}

/// How a Windows Hello unlock ended.
pub enum HelloUnlock {
    Unlocked(UnlockedVault),
    Cancelled,
    /// Open the dialog at this step.
    Ask(Step),
}

/// Asks Windows Hello to sign and unlocks with its signature, off the UI
/// thread (the prompt is the system's; Acta draws nothing meanwhile).
pub fn hello_unlock(ws: &Entity<Workspace>, cx: &mut App) -> Task<HelloUnlock> {
    let db = ws.read(cx).db.clone();
    cx.background_executor().spawn(async move {
        let uuid = match db.lock().vault_info() {
            Ok(Some(info)) => info.uuid,
            _ => return HelloUnlock::Ask(Step::Damaged),
        };
        match hello::sign(&uuid) {
            Hello::Signed(sig) => match UnlockedVault::unlock_hello(&db.lock(), &sig) {
                Ok(vault) => HelloUnlock::Unlocked(vault),
                Err(Error::HelloMismatch | Error::NoHelloWrap) => {
                    HelloUnlock::Ask(Step::RecoveryUnlock(RecoveryWhy::Reset))
                }
                Err(_) => HelloUnlock::Ask(Step::Damaged),
            },
            Hello::Cancelled => HelloUnlock::Cancelled,
            Hello::NoKey => HelloUnlock::Ask(Step::RecoveryUnlock(RecoveryWhy::Reset)),
            Hello::Failed => HelloUnlock::Ask(Step::HelloFailed),
        }
    })
}

/// The first step of "Create the vault...": (W) asks Windows whether
/// Windows Hello is set up first.
pub fn create_step(cx: &mut App) -> Task<Step> {
    if !windows() {
        return Task::ready(Step::MasterCreate);
    }
    cx.background_executor().spawn(async move {
        if hello::supported() {
            Step::CreateIntro
        } else {
            Step::PinFirst
        }
    })
}

/// What "I have kept it" did.
enum Kept {
    Created(UnlockedVault),
    Done,
    /// The recovery key is written; Windows Hello is not on this computer
    /// yet: the set-up step's PIN case follows.
    HelloNext,
}

/// The line under the master password inputs.
fn strength_line(first: &str, second: &str) -> Option<(Key, bool)> {
    if first.is_empty() {
        return None;
    }
    if !second.is_empty() && second.chars().count() >= first.chars().count() && first != second {
        return Some((Key::VaultMasterMismatch, true));
    }
    Some(match v::master_password_strength(first) {
        Strength::TooShort => (Key::VaultMasterShort, false),
        Strength::Weak => (Key::VaultMasterWeak, true),
        Strength::Fair => (Key::VaultMasterFair, false),
        Strength::Strong => (Key::VaultMasterStrong, false),
    })
}

/// A new master password that can be taken: long enough, typed twice.
fn passwords_ready(first: &str, second: &str) -> bool {
    first.chars().count() >= v::MIN_MASTER_PASSWORD_CHARS && first == second
}

/// A step drawn: the title, the body, the buttons at the left and at the
/// right.
type StepView = (String, Vec<AnyElement>, Vec<AnyElement>, Vec<AnyElement>);

pub struct VaultDialog {
    ws: Entity<Workspace>,
    step: Step,
    focus: FocusHandle,
    /// The recovery key being shown, and the uuid the new vault takes.
    key: Option<Arc<RecoveryKey>>,
    uuid: String,
    /// "Saved as ..." under the hint: the file's name and path.
    saved: Option<(String, PathBuf)>,
    /// "Print...", focused when the words show, and "I have kept it",
    /// focused once they were printed or saved.
    print_focus: FocusHandle,
    kept_focus: FocusHandle,
    /// The system's print dialog is open.
    printing: bool,
    /// The 5 inline error of the step.
    error: Option<String>,
    /// A write or an unwrap is running: the buttons wait.
    busy: bool,
    /// "Creating the vault..." / "Unlocking..." after 400 ms of `busy`.
    slow: bool,
    written: bool,
    /// The recovery-key input's state line.
    recovery: RecoveryInput,
    /// (W) Whether Windows says Windows Hello is set up, asked off the UI
    /// thread when a step needs it; unknown reads as set up.
    hello_ready: Option<bool>,
    inputs: Vec<Entity<InputState>>,
    /// What the open unlock leads to: the set-up step, then the backups'
    /// steps. `None` outside that chain (a command's own step).
    after: Option<AfterUnlock>,
    /// Which backup of `after` the step is on.
    foreign_at: usize,
    /// Its key was right, and some of its values are damaged.
    foreign_damaged: bool,
    /// The key of the backup just imported, for this unlock only.
    backup: Option<BackupKey>,
    /// The recovery-key form's multi-line input.
    words_input: Option<Entity<TextareaState>>,
    _subs: Vec<Subscription>,
    _task: Task<()>,
    /// The check of Windows Hello, apart: it never drops the step's work.
    _hello_check: Task<()>,
}

impl EventEmitter<VaultDialogEvent> for VaultDialog {}

impl Focusable for VaultDialog {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl VaultDialog {
    pub fn new(
        ws: Entity<Workspace>,
        step: Step,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let focus = cx.focus_handle();
        window.focus(&focus, cx);
        // (W) The PIN-first step goes on by itself once Windows says
        // Windows Hello is set up, checked when Acta's window is active
        // again; so does the set-up step's "Open sign-in options".
        let activation = cx.observe_window_activation(window, |d, window, cx| {
            if window.is_window_active()
                && matches!(d.step, Step::PinFirst | Step::HelloSetup { .. })
            {
                d.recheck_hello(window, cx);
            }
        });
        let mut d = Self {
            ws,
            step,
            focus,
            key: None,
            uuid: String::new(),
            saved: None,
            print_focus: cx.focus_handle(),
            kept_focus: cx.focus_handle(),
            printing: false,
            error: None,
            busy: false,
            slow: false,
            written: false,
            recovery: RecoveryInput::Typing(0),
            hello_ready: None,
            inputs: Vec::new(),
            after: None,
            foreign_at: 0,
            foreign_damaged: false,
            backup: None,
            words_input: None,
            _subs: vec![activation],
            _task: Task::ready(()),
            _hello_check: Task::ready(()),
        };
        d.enter(step, window, cx);
        d
    }

    /// Opens on the recovery key's words (`Make` after an unlock,
    /// captures).
    pub fn show_words(&mut self, words: Words, window: &mut Window, cx: &mut Context<Self>) {
        self.create_continue(words, window, cx);
    }

    /// Keeps the key of the backup just imported until this unlock ends.
    pub fn hold_backup(&mut self, key: BackupKey) {
        self.backup = Some(key);
    }

    /// Goes on after an unlock made outside the dialog (Windows Hello, an
    /// import).
    pub fn go_on(&mut self, after: AfterUnlock, window: &mut Window, cx: &mut Context<Self>) {
        let step = after
            .info
            .as_ref()
            .and_then(|i| set_up(i, after.reset, windows()));
        let new = after.imported;
        self.after = Some(after);
        match step {
            Some(SetUp::Recovery) => self.create_continue(Words::Make, window, cx),
            Some(SetUp::Hello) => self.enter(Step::HelloSetup { new }, window, cx),
            Some(SetUp::Master) => self.enter(Step::MasterSetup, window, cx),
            None => self.next_foreign(0, window, cx),
        }
    }

    /// The vault opened in this dialog: what follows, or it closes.
    fn unlocked(
        &mut self,
        vault: UnlockedVault,
        reset: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.ws.update(cx, |ws, cx| ws.vault_unlocked(vault, cx));
        self.busy = true;
        let task = after_unlock(&self.ws, self.backup.take(), reset, false, cx);
        self._task = cx.spawn_in(window, async move |d, cx| {
            let after = task.await;
            let _ = d.update_in(cx, |d, window, cx| {
                d.busy = false;
                d.go_on(after, window, cx)
            });
        });
    }

    /// The set-up step is done or left for later: the backups' steps when
    /// this is an unlock, else the dialog closes.
    /// Not while the step is at work: a disabled button still gets its
    /// clicks.
    fn set_up_over(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        self.key = None;
        self.next_foreign(0, window, cx);
    }

    /// A button that leads to another step, unless this one is at work.
    fn go(&mut self, step: Step, window: &mut Window, cx: &mut Context<Self>) {
        if !self.busy {
            self.enter(step, window, cx);
        }
    }

    /// "Skip" of the backup step: closes, or goes on to the next backup
    /// when this one gave all it could (it would hide the next ones at
    /// every unlock).
    fn skip_foreign(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        if self.foreign_damaged {
            self.next_foreign(self.foreign_at + 1, window, cx);
        } else {
            self.close(cx);
        }
    }

    /// The step of the backup at `at`, or the dialog closes after the last.
    fn next_foreign(&mut self, at: usize, window: &mut Window, cx: &mut Context<Self>) {
        self.foreign_at = at;
        self.foreign_damaged = false;
        match self.foreign().map(foreign_with) {
            Some(with) => self.enter(Step::Foreign(with), window, cx),
            None => self.close(cx),
        }
    }

    fn foreign(&self) -> Option<&ForeignKey> {
        self.after.as_ref()?.foreign.get(self.foreign_at)
    }

    /// Debug builds: the backup step with a sample, for captures.
    #[cfg(debug_assertions)]
    pub fn dev_foreign(&mut self, with: ForeignWith, window: &mut Window, cx: &mut Context<Self>) {
        let key = ForeignKey {
            key_id: String::new(),
            imported_at: acta_core::time::now_ms(),
            entries: 12,
            passphrase: with == ForeignWith::Passphrase,
            recovery: with != ForeignWith::Master,
            password: with == ForeignWith::Master,
        };
        self.after = Some(AfterUnlock {
            foreign: vec![key.clone(), key],
            ..Default::default()
        });
        self.next_foreign(0, window, cx);
    }

    /// Debug builds: the master password's step 2 with a sample typed.
    #[cfg(debug_assertions)]
    pub fn dev_write(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        for input in self.inputs.clone() {
            input.update(cx, |s, cx| {
                s.set_value("violet anchor pebble trumpet", window, cx)
            });
        }
        self.master_continue(window, cx);
    }

    /// `Esc`: Cancel, except while a step writes or Windows Hello asks,
    /// where its Cancel waits too (what is confirmed there is written).
    fn escape(&mut self, cx: &mut Context<Self>) {
        let unlocking = matches!(self.step, Step::MasterUnlock | Step::RecoveryUnlock(_));
        if !self.busy || unlocking {
            self.close(cx);
        }
    }

    fn close(&mut self, cx: &mut Context<Self>) {
        self.key = None;
        cx.emit(VaultDialogEvent::Done);
    }

    /// Moves to `step`: its inputs, its focus.
    fn enter(&mut self, step: Step, window: &mut Window, cx: &mut Context<Self>) {
        let locale = settings::locale(cx);
        self.step = step;
        self.error = None;
        self.busy = false;
        self.slow = false;
        let keep_master = step == Step::MasterCreate && self.inputs.len() == 2;
        if !keep_master {
            self.inputs.clear();
            self.words_input = None;
            self._subs.truncate(1);
        }
        let placeholders: Vec<(Key, bool)> = match step {
            Step::MasterCreate if keep_master => Vec::new(),
            Step::MasterCreate | Step::MasterSetup => {
                vec![(Key::VaultMaster, true), (Key::VaultMasterRepeat, true)]
            }
            Step::MasterUnlock => vec![(Key::VaultMaster, true)],
            Step::ChangeMaster => vec![
                (Key::VaultChangeCurrent, true),
                (Key::VaultChangeNew, true),
                (Key::VaultChangeRepeat, true),
            ],
            Step::Foreign(ForeignWith::Passphrase) => vec![(Key::VaultForeignPlaceholder, true)],
            Step::Foreign(ForeignWith::Master) => vec![(Key::VaultForeignPlaceholderMaster, true)],
            _ => Vec::new(),
        };
        if let Step::RecoveryUnlock(_) | Step::Foreign(ForeignWith::Recovery) = step {
            let placeholder = text(locale, Key::VaultRecoveryPlaceholder);
            let input = cx.new(|cx| {
                TextareaState::new(window, cx)
                    .auto_grow(4, 4)
                    .placeholder(placeholder)
            });
            let sub = cx.subscribe_in(
                &input,
                window,
                |d: &mut VaultDialog, input, event: &InputEvent, _, cx| {
                    if let InputEvent::Change = event {
                        let value = zeroize::Zeroizing::new(input.read(cx).value().to_string());
                        d.recovery = v::check_recovery_input(&value);
                        d.error = None;
                        cx.notify();
                    }
                },
            );
            self._subs.push(sub);
            input.update(cx, |s, cx| s.focus(window, cx));
            self.words_input = Some(input);
        }
        for (i, (key, masked)) in placeholders.into_iter().enumerate() {
            let placeholder = text(locale, key);
            let input = cx.new(|cx| {
                InputState::new(window, cx)
                    .placeholder(placeholder)
                    .masked(masked)
            });
            let sub = cx.subscribe_in(
                &input,
                window,
                move |d: &mut VaultDialog, _, event: &InputEvent, window, cx| match event {
                    InputEvent::PressEnter { .. } => d.enter_pressed(i, window, cx),
                    InputEvent::Change => {
                        d.error = None;
                        cx.notify();
                    }
                    _ => {}
                },
            );
            self._subs.push(sub);
            self.inputs.push(input);
        }
        if let Some(first) = self.inputs.first() {
            first.update(cx, |s, cx| s.focus(window, cx));
        } else if self.words_input.is_none() {
            window.focus(&self.focus, cx);
        }
        self.recovery = RecoveryInput::Typing(0);
        if matches!(step, Step::HelloSetup { .. }) {
            self.recheck_hello(window, cx);
        }
        cx.notify();
    }

    fn enter_pressed(&mut self, i: usize, window: &mut Window, cx: &mut Context<Self>) {
        match self.step {
            Step::MasterCreate | Step::MasterSetup if i == 0 => {
                let next = self.inputs[1].clone();
                next.update(cx, |s, cx| s.focus(window, cx));
            }
            Step::ChangeMaster if i < 2 => {
                let next = self.inputs[i + 1].clone();
                next.update(cx, |s, cx| s.focus(window, cx));
            }
            Step::MasterCreate => self.master_continue(window, cx),
            Step::MasterSetup => self.master_setup(window, cx),
            Step::ChangeMaster => self.change_master(window, cx),
            Step::MasterUnlock => self.master_unlock(window, cx),
            Step::Foreign(with) => self.foreign_unlock(with, window, cx),
            _ => {}
        }
    }

    /// An input's text, in a buffer wiped when dropped (a master password
    /// is never held in a plain `String` here).
    fn value(&self, i: usize, cx: &App) -> zeroize::Zeroizing<String> {
        zeroize::Zeroizing::new(
            self.inputs
                .get(i)
                .map(|s| s.read(cx).value().to_string())
                .unwrap_or_default(),
        )
    }

    /// An input's text as a master password, with no copy left behind.
    fn password(&self, i: usize, cx: &App) -> MasterPassword {
        let mut text = self.value(i, cx);
        MasterPassword::new(std::mem::take(&mut *text))
    }

    /// The buttons wait; after 400 ms the step says it is working.
    fn start_busy(&mut self, cx: &mut Context<Self>) {
        self.busy = true;
        self.slow = false;
        cx.spawn(async move |d, cx| {
            cx.background_executor()
                .timer(std::time::Duration::from_millis(400))
                .await;
            let _ = d.update(cx, |d, cx| {
                if d.busy {
                    d.slow = true;
                    cx.notify();
                }
            });
        })
        .detach();
        cx.notify();
    }

    fn recheck_hello(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let task = cx
            .background_executor()
            .spawn(async move { hello::supported() });
        self._hello_check = cx.spawn_in(window, async move |d, cx| {
            let ok = task.await;
            let _ = d.update_in(cx, |d, window, cx| {
                d.hello_ready = Some(ok);
                if ok && d.step == Step::PinFirst {
                    d.enter(Step::CreateIntro, window, cx);
                } else {
                    cx.notify();
                }
            });
        });
    }

    // ---- creation, (W) ----

    fn create_continue(&mut self, words: Words, window: &mut Window, cx: &mut Context<Self>) {
        match RecoveryKey::generate() {
            Ok(key) => {
                self.key = Some(Arc::new(key));
                if words == Words::Create {
                    self.uuid = v::new_vault_uuid();
                }
                self.saved = None;
                self.enter(Step::RecoveryWords(words), window, cx);
                window.focus(&self.print_focus, cx);
            }
            Err(_) => {
                self.error = Some(text(settings::locale(cx), Key::VaultCreateFailed));
                cx.notify();
            }
        }
    }

    /// "I have kept it".
    fn kept(&mut self, words: Words, window: &mut Window, cx: &mut Context<Self>) {
        let Some(key) = self.key.clone() else { return };
        if self.busy {
            return;
        }
        let db = self.ws.read(cx).db.clone();
        let vault = self.ws.read(cx).vault.lock.key();
        if words != Words::Create && vault.is_none() {
            // Locked meanwhile: the command, or the next unlock, asks again.
            self.close(cx);
            return;
        }
        self.start_busy(cx);
        let uuid = self.uuid.clone();
        let task = cx.background_executor().spawn(async move {
            match words {
                Words::Create => {
                    let sig = match hello::enrol(&uuid) {
                        Hello::Signed(sig) => sig,
                        _ => return Err(Key::VaultCreateHelloFailed),
                    };
                    let mut store = db.lock();
                    UnlockedVault::create_with_recovery(&mut store, &uuid, &key, Some(&sig))
                        .map(Kept::Created)
                        .map_err(|_| Key::VaultCreateFailed)
                }
                Words::Replace => {
                    let vault = vault.ok_or(Key::VaultCreateFailed)?;
                    vault
                        .set_recovery_key(&mut db.lock(), &key)
                        .map(|()| Kept::Done)
                        .map_err(|_| Key::VaultCreateFailed)
                }
                // A vault from macOS or Linux: Windows Hello confirms
                // before anything is written, then both wraps are written
                // together.
                Words::Make => {
                    let vault = vault.ok_or(Key::VaultCreateFailed)?;
                    let missing = matches!(db.lock().vault_info(), Ok(Some(i)) if !i.hello);
                    let ready = missing && hello::supported();
                    let sig = if ready {
                        match hello::enrol(vault.vault_uuid()) {
                            Hello::Signed(sig) => Some(sig),
                            _ => return Err(Key::VaultRecoveryHelloFailed),
                        }
                    } else {
                        None
                    };
                    vault
                        .make_recovery_key(&mut db.lock(), &key, sig.as_ref())
                        .map_err(|_| Key::VaultCreateFailed)?;
                    Ok(if missing && !ready {
                        Kept::HelloNext
                    } else {
                        Kept::Done
                    })
                }
            }
        });
        self._task = cx.spawn_in(window, async move |d, cx| {
            let done = task.await;
            let _ = d.update_in(cx, |d, window, cx| {
                d.busy = false;
                match done {
                    Ok(kept) => {
                        d.key = None;
                        let hello_next = matches!(kept, Kept::HelloNext);
                        d.ws.update(cx, |ws, cx| {
                            if let Kept::Created(vault) = kept {
                                ws.vault_unlocked(vault, cx);
                            }
                            ws.reload(cx);
                        });
                        if hello_next {
                            let new = d.after.as_ref().is_some_and(|a| a.imported);
                            d.enter(Step::HelloSetup { new }, window, cx);
                        } else {
                            d.set_up_over(window, cx);
                        }
                    }
                    Err(key) => {
                        d.error = Some(text(settings::locale(cx), key));
                        cx.notify();
                    }
                }
            });
        });
    }

    /// "Print...": the system's print dialog, on a thread of its own (it
    /// blocks until it closes), with a page laid out in memory. Printed or
    /// cancelled, the next thing to answer is "I have kept it".
    fn print_words(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(key) = self.key.clone().filter(|_| !self.printing && !self.busy) else {
            return;
        };
        self.printing = true;
        let locale = settings::locale(cx);
        let page = key.words().file_text(
            &text(locale, Key::VaultRecoveryFileName),
            &crate::when::date(locale, acta_core::time::now_ms()),
        );
        self.error = None;
        // Whether it failed.
        let (done, over) = async_channel::bounded::<bool>(1);
        #[cfg(windows)]
        {
            use acta_webview::wry::raw_window_handle::{HasWindowHandle, RawWindowHandle};
            let owner = match HasWindowHandle::window_handle(window).map(|h| h.as_raw()) {
                Ok(RawWindowHandle::Win32(h)) => h.hwnd.get(),
                _ => 0,
            };
            std::thread::spawn(move || {
                let printed = crate::print::print(owner, &page);
                let _ = done.try_send(printed == crate::print::Printed::Failed);
            });
        }
        // Drawn on Windows only.
        #[cfg(not(windows))]
        drop((page, done));
        cx.spawn_in(window, async move |d, cx| {
            let failed = over.recv().await.unwrap_or(false);
            let _ = d.update_in(cx, |d, window, cx| {
                d.printing = false;
                if failed {
                    d.error = Some(text(settings::locale(cx), Key::VaultRecoveryPrintFailed));
                    cx.notify();
                } else {
                    d.focus_kept(window, cx);
                }
            });
        })
        .detach();
    }

    /// The words are on paper or in a file: "I have kept it" is next.
    fn focus_kept(&self, window: &mut Window, cx: &mut Context<Self>) {
        if matches!(self.step, Step::RecoveryWords(_)) {
            window.focus(&self.kept_focus, cx);
        }
        cx.notify();
    }

    /// "Save as file...": the person's own copy, where they choose.
    fn save_words(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(key) = self.key.clone() else { return };
        let locale = settings::locale(cx);
        let heading = text(locale, Key::VaultRecoveryFileName);
        let name = format!("{heading}.txt");
        let date = crate::when::date(locale, acta_core::time::now_ms());
        // No folder suggested: the system's dialog opens where it opens,
        // and the person chooses (ideally off this computer).
        let chosen = cx.prompt_for_new_path(std::path::Path::new(""), Some(&name));
        self._task = cx.spawn_in(window, async move |d, cx| {
            let Ok(Ok(Some(path))) = chosen.await else {
                return;
            };
            let target = path.clone();
            let written = cx
                .background_executor()
                .spawn(async move {
                    let body = key.words().file_text(&heading, &date);
                    std::fs::write(&target, body.as_bytes())
                })
                .await;
            let _ = d.update_in(cx, |d, window, cx| {
                match written {
                    Ok(()) => {
                        d.focus_kept(window, cx);
                        let file = path
                            .file_name()
                            .map(|n| n.to_string_lossy().into_owned())
                            .unwrap_or_default();
                        d.saved = Some((file, path));
                        d.error = None;
                    }
                    Err(e) => {
                        d.error = Some(tr(
                            settings::locale(cx),
                            Key::VaultRecoverySaveFailed,
                            &[("reason", Arg::Text(&e.to_string()))],
                        ));
                    }
                }
                cx.notify();
            });
        });
    }

    // ---- creation, (M/L) ----

    fn master_ready(&self, cx: &App) -> bool {
        passwords_ready(&self.value(0, cx), &self.value(1, cx))
    }

    fn master_continue(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.master_ready(cx) {
            self.written = false;
            self.step = Step::WriteItDown;
            self.error = None;
            window.focus(&self.focus, cx);
            cx.notify();
        }
    }

    fn master_create(&mut self, cx: &mut Context<Self>) {
        if !self.written || self.busy {
            return;
        }
        let password = self.password(0, cx);
        self.start_busy(cx);
        let db = self.ws.read(cx).db.clone();
        let task = cx
            .background_executor()
            .spawn(async move { UnlockedVault::create(&mut db.lock(), &password) });
        self._task = cx.spawn(async move |d, cx| {
            let made = task.await;
            let _ = d.update(cx, |d, cx| {
                d.busy = false;
                match made {
                    Ok(vault) => {
                        d.ws.update(cx, |ws, cx| {
                            ws.vault_unlocked(vault, cx);
                            ws.reload(cx);
                        });
                        d.close(cx);
                    }
                    Err(_) => {
                        d.error = Some(text(settings::locale(cx), Key::VaultCreateFailed));
                        cx.notify();
                    }
                }
            });
        });
    }

    // ---- unlocking ----

    fn master_unlock(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.value(0, cx).is_empty() || self.busy {
            return;
        }
        let password = self.password(0, cx);
        self.start_busy(cx);
        let db = self.ws.read(cx).db.clone();
        let task = cx
            .background_executor()
            .spawn(async move { UnlockedVault::unlock(&db.lock(), &password) });
        self._task = cx.spawn_in(window, async move |d, cx| {
            let done = task.await;
            let _ = d.update_in(cx, |d, window, cx| {
                d.busy = false;
                match done {
                    Ok(vault) => d.unlocked(vault, false, window, cx),
                    Err(Error::VaultKeyDamaged) => d.enter(Step::Damaged, window, cx),
                    // A vault made on Windows: its recovery key opens it.
                    Err(Error::NoMasterPassword) => {
                        d.enter(Step::RecoveryUnlock(RecoveryWhy::Plain), window, cx)
                    }
                    Err(_) => {
                        d.error = Some(text(settings::locale(cx), Key::VaultUnlockWrong));
                        let input = d.inputs[0].clone();
                        input.update(cx, |s, cx| s.select_all(window, cx));
                        cx.notify();
                    }
                }
            });
        });
    }

    fn recovery_unlock(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.recovery != RecoveryInput::Valid || self.busy {
            return;
        }
        let Some(input) = &self.words_input else {
            return;
        };
        let typed = zeroize::Zeroizing::new(input.read(cx).value().to_string());
        let Ok(key) = v::parse_recovery_input(&typed) else {
            return;
        };
        let reset = matches!(
            self.step,
            Step::RecoveryUnlock(RecoveryWhy::Reset | RecoveryWhy::NotSet)
        );
        self.start_busy(cx);
        let db = self.ws.read(cx).db.clone();
        let task = cx
            .background_executor()
            .spawn(async move { UnlockedVault::unlock_recovery(&db.lock(), &key) });
        self._task = cx.spawn_in(window, async move |d, cx| {
            let done = task.await;
            let _ = d.update_in(cx, |d, window, cx| {
                d.busy = false;
                match done {
                    Ok(vault) => d.unlocked(vault, reset, window, cx),
                    Err(Error::WrongRecoveryKey) => {
                        d.error = Some(text(settings::locale(cx), Key::VaultRecoveryWrong));
                        cx.notify();
                    }
                    Err(_) => d.enter(Step::Damaged, window, cx),
                }
            });
        });
    }

    /// "Open the saved file...": the words of its `N. word` lines.
    fn open_saved(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let chosen = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: false,
            prompt: None,
        });
        self._task = cx.spawn_in(window, async move |d, cx| {
            let Ok(Ok(Some(paths))) = chosen.await else {
                return;
            };
            let Some(path) = paths.into_iter().next() else {
                return;
            };
            let read = cx
                .background_executor()
                .spawn(async move {
                    // A key file is a few hundred bytes: anything large is
                    // not one.
                    let meta = std::fs::metadata(&path).ok()?;
                    if meta.len() > 64 * 1024 {
                        return None;
                    }
                    let text = zeroize::Zeroizing::new(std::fs::read_to_string(&path).ok()?);
                    v::file_holds_key(&text)
                        .then(|| v::lines_form(&text))
                        .flatten()
                })
                .await;
            let _ = d.update_in(cx, |d, window, cx| {
                match read {
                    Some(words) => {
                        if let Some(input) = d.words_input.clone() {
                            input.update(cx, |s, cx| s.set_value(words.to_string(), window, cx));
                        }
                        d.recovery = v::check_recovery_input(&words);
                        d.error = None;
                    }
                    None => {
                        d.error = Some(text(settings::locale(cx), Key::VaultRecoveryFileInvalid));
                    }
                }
                cx.notify();
            });
        });
    }

    fn try_hello_again(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let task = hello_unlock(&self.ws, cx);
        self._task = cx.spawn_in(window, async move |d, cx| {
            let done = task.await;
            let _ = d.update_in(cx, |d, window, cx| match done {
                HelloUnlock::Unlocked(vault) => d.unlocked(vault, false, window, cx),
                HelloUnlock::Cancelled => d.close(cx),
                HelloUnlock::Ask(step) => d.enter(step, window, cx),
            });
        });
    }

    /// "Set up Windows Hello": a new key, its wrap replaces the old one.
    fn hello_setup(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(vault) = self.ws.read(cx).vault.lock.key() else {
            self.close(cx);
            return;
        };
        if self.busy {
            return;
        }
        self.start_busy(cx);
        let db = self.ws.read(cx).db.clone();
        let task = cx.background_executor().spawn(async move {
            match hello::enrol(vault.vault_uuid()) {
                Hello::Signed(sig) => vault.enrol_hello(&mut db.lock(), &sig).is_ok(),
                _ => false,
            }
        });
        self._task = cx.spawn_in(window, async move |d, cx| {
            let ok = task.await;
            let _ = d.update_in(cx, |d, window, cx| {
                d.busy = false;
                if ok {
                    d.ws.update(cx, |ws, cx| ws.reload(cx));
                    d.set_up_over(window, cx);
                } else {
                    d.error = Some(text(settings::locale(cx), Key::VaultHelloSetupFailed));
                    cx.notify();
                }
            });
        });
    }

    /// "Set master password", on a vault that came from Windows.
    fn master_setup(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.master_ready(cx) || self.busy {
            return;
        }
        let Some(vault) = self.ws.read(cx).vault.lock.key() else {
            self.close(cx);
            return;
        };
        let password = self.password(0, cx);
        self.start_busy(cx);
        let db = self.ws.read(cx).db.clone();
        let task = cx
            .background_executor()
            .spawn(async move { vault.set_master_password(&mut db.lock(), &password) });
        self._task = cx.spawn_in(window, async move |d, cx| {
            let done = task.await;
            let _ = d.update_in(cx, |d, window, cx| {
                d.busy = false;
                if done.is_ok() {
                    d.ws.update(cx, |ws, cx| ws.reload(cx));
                    d.set_up_over(window, cx);
                } else {
                    d.error = Some(text(settings::locale(cx), Key::ErrorSave));
                    cx.notify();
                }
            });
        });
    }

    /// Whether the change dialog can run: a current password, and a new one
    /// that is long enough and typed twice.
    fn change_ready(&self, cx: &App) -> bool {
        let (new, repeat) = (self.value(1, cx), self.value(2, cx));
        !self.busy && !self.value(0, cx).is_empty() && passwords_ready(&new, &repeat)
    }

    /// "Change master password": works locked or unlocked, and leaves the
    /// vault unlocked.
    fn change_master(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.change_ready(cx) {
            return;
        }
        let (current, new) = (self.password(0, cx), self.password(1, cx));
        self.start_busy(cx);
        let db = self.ws.read(cx).db.clone();
        let task = cx.background_executor().spawn(async move {
            UnlockedVault::change_master_password(&mut db.lock(), &current, &new)
        });
        self._task = cx.spawn_in(window, async move |d, cx| {
            let done = task.await;
            let _ = d.update_in(cx, |d, window, cx| {
                d.busy = false;
                let wrong = match done {
                    Ok(vault) => {
                        d.ws.update(cx, |ws, cx| {
                            // Already unlocked: the key held is the same.
                            if !ws.vault.lock.is_unlocked() {
                                ws.vault_unlocked(vault, cx);
                            }
                            ws.reload(cx);
                        });
                        d.close(cx);
                        return;
                    }
                    Err(Error::VaultKeyDamaged) => {
                        d.enter(Step::Damaged, window, cx);
                        return;
                    }
                    Err(Error::WrongMasterPassword) => true,
                    Err(_) => false,
                };
                let locale = settings::locale(cx);
                d.error = Some(text(
                    locale,
                    if wrong {
                        Key::VaultUnlockWrong
                    } else {
                        Key::ErrorSave
                    },
                ));
                if wrong {
                    let input = d.inputs[0].clone();
                    input.update(cx, |s, cx| {
                        s.focus(window, cx);
                        s.select_all(window, cx);
                    });
                }
                cx.notify();
            });
        });
    }

    // ---- entries from another vault's backup ----

    /// "Unlock" of the backup step: re-seals its entries under this vault,
    /// then the next backup.
    fn foreign_unlock(&mut self, with: ForeignWith, window: &mut Window, cx: &mut Context<Self>) {
        enum Secret {
            Passphrase(Passphrase),
            Recovery(RecoveryKey),
            Master(MasterPassword),
        }
        let Some(key_id) = self.foreign().map(|k| k.key_id.clone()) else {
            return;
        };
        if self.busy {
            return;
        }
        let secret = match with {
            ForeignWith::Recovery => {
                let Some(input) = &self.words_input else {
                    return;
                };
                let typed = zeroize::Zeroizing::new(input.read(cx).value().to_string());
                match v::parse_recovery_input(&typed) {
                    Ok(key) => Secret::Recovery(key),
                    Err(_) => return,
                }
            }
            _ if self.value(0, cx).is_empty() => return,
            ForeignWith::Passphrase => {
                let mut typed = self.value(0, cx);
                Secret::Passphrase(Passphrase::new(std::mem::take(&mut *typed)))
            }
            ForeignWith::Master => Secret::Master(self.password(0, cx)),
        };
        // Locked meanwhile (the session, a sleep): the step comes back at
        // the next unlock.
        let Some(vault) = self.ws.read(cx).vault.lock.key() else {
            self.close(cx);
            return;
        };
        self.start_busy(cx);
        let db = self.ws.read(cx).db.clone();
        let task = cx.background_executor().spawn(async move {
            let store = &mut db.lock();
            match secret {
                Secret::Passphrase(p) => vault.reseal_foreign_passphrase(store, &key_id, &p),
                Secret::Recovery(k) => vault.reseal_foreign_recovery(store, &key_id, &k),
                Secret::Master(p) => vault.reseal_foreign(store, &key_id, &p),
            }
        });
        self._task = cx.spawn_in(window, async move |d, cx| {
            let done = task.await;
            let _ = d.update_in(cx, |d, window, cx| {
                d.busy = false;
                let key = match done {
                    Ok((_, damaged)) => {
                        d.ws.update(cx, |ws, cx| ws.reload(cx));
                        if damaged.is_empty() {
                            d.next_foreign(d.foreign_at + 1, window, cx);
                            return;
                        }
                        // The step stays, with what is left of it.
                        d.foreign_damaged = true;
                        let left = damaged.len();
                        let at = d.foreign_at;
                        if let Some(k) = d.after.as_mut().and_then(|a| a.foreign.get_mut(at)) {
                            k.entries = left as i64;
                        }
                        d.enter(Step::Foreign(with), window, cx);
                        d.error = Some(tr(
                            settings::locale(cx),
                            Key::VaultForeignDamaged,
                            &[("n", Arg::Count(left as u64))],
                        ));
                        return;
                    }
                    Err(
                        Error::WrongPassphrase
                        | Error::WrongRecoveryKey
                        | Error::WrongMasterPassword
                        | Error::VaultKeyDamaged,
                    ) => match with {
                        ForeignWith::Passphrase => Key::VaultForeignWrong,
                        ForeignWith::Recovery => Key::VaultForeignWrongRecovery,
                        ForeignWith::Master => Key::VaultForeignWrongMaster,
                    },
                    Err(_) => Key::ErrorSave,
                };
                d.error = Some(text(settings::locale(cx), key));
                if let Some(input) = d.inputs.first().cloned() {
                    input.update(cx, |s, cx| s.select_all(window, cx));
                }
                cx.notify();
            });
        });
    }

    /// "Delete entries": destroyed with their key record.
    fn foreign_delete(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(key_id) = self.foreign().map(|k| k.key_id.clone()) else {
            return;
        };
        let Some(vault) = self.ws.read(cx).vault.lock.key() else {
            self.close(cx);
            return;
        };
        if self.busy {
            return;
        }
        self.start_busy(cx);
        let task = self.ws.update(cx, |ws, cx| {
            ws.write(cx, Key::ErrorSave, move |store| {
                vault.delete_foreign(store, &key_id)
            })
        });
        self._task = cx.spawn_in(window, async move |d, cx| {
            let done = task.await;
            let _ = d.update_in(cx, |d, window, cx| {
                d.busy = false;
                if done.is_ok() {
                    d.next_foreign(d.foreign_at + 1, window, cx);
                } else {
                    cx.notify();
                }
            });
        });
    }

    // ---- drawing ----

    fn words_block(&self, t: &Tokens) -> AnyElement {
        let Some(key) = &self.key else {
            return div().into_any_element();
        };
        let words: Vec<&'static str> = key.words().iter().collect();
        // Three columns of eight, numbered row by row (1 2 3, then 4 5 6).
        let rows = words.chunks(3).enumerate().map(|(r, row)| {
            div()
                .flex()
                .flex_row()
                .children(row.iter().enumerate().map(|(c, w)| {
                    let n = r * 3 + c + 1;
                    div()
                        .flex_1()
                        .flex()
                        .flex_row()
                        .items_baseline()
                        .gap(px(8.))
                        .child(
                            type_scale::SMALL
                                .el()
                                .w(px(20.))
                                .flex()
                                .justify_end()
                                .text_color(t.text_tertiary)
                                .font_features(type_scale::tabular())
                                .child(n.to_string()),
                        )
                        .child(type_scale::CODE.el().text_color(t.text_primary).child(*w))
                }))
        });
        div()
            .mt(px(12.))
            .p(px(12.))
            .bg(t.bg_sunken)
            .rounded(px(RADIUS_MD))
            .flex()
            .flex_col()
            .gap(px(4.))
            .children(rows)
            .into_any_element()
    }

    fn frame(focused: bool, invalid: bool, t: &Tokens) -> gpui::Div {
        let border = if invalid {
            t.danger
        } else if focused {
            t.focus_ring
        } else {
            t.border_strong
        };
        div()
            .px(px(if focused { 7. } else { 8. }))
            .rounded(px(RADIUS_SM))
            .bg(t.bg_raised)
            .when(focused, |d| d.border_2())
            .when(!focused, |d| d.border_1())
            .border_color(border)
    }

    /// A masked input with its `eye` toggle.
    fn field(&self, i: usize, invalid: bool, window: &Window, t: &Tokens, cx: &App) -> AnyElement {
        let Some(input) = self.inputs.get(i) else {
            return div().into_any_element();
        };
        let focused = input.read(cx).focus_handle(cx).is_focused(window);
        Self::frame(focused, invalid, t)
            .h(px(28.))
            .flex()
            .items_center()
            .child(
                Input::new(input)
                    .appearance(false)
                    .px(px(0.))
                    .text_size(px(type_scale::UI.size()))
                    .mask_toggle(),
            )
            .into_any_element()
    }

    /// The recovery key's input: 4 lines of `type.code`.
    fn words_field(&self, invalid: bool, window: &Window, t: &Tokens, cx: &App) -> AnyElement {
        let Some(input) = &self.words_input else {
            return div().into_any_element();
        };
        let focused = input.read(cx).focus_handle(cx).is_focused(window);
        Self::frame(focused, invalid, t)
            .py(px(6.))
            .font_family(crate::theme::FONT_MONO)
            .child(
                Textarea::new(input)
                    .appearance(false)
                    .text_size(px(type_scale::CODE.size()))
                    .line_height(px(type_scale::CODE.line())),
            )
            .into_any_element()
    }

    fn error_line(&self, t: &Tokens) -> Option<AnyElement> {
        self.error.as_ref().map(|e| {
            type_scale::SMALL
                .el()
                .mt(px(8.))
                .flex()
                .flex_row()
                .gap(px(4.))
                .text_color(t.danger)
                .child(icon(Icon::TriangleAlert, 14., t.danger))
                .child(div().flex_1().min_w_0().child(e.clone()))
                .into_any_element()
        })
    }

    fn body_text(&self, s: String, t: &Tokens) -> AnyElement {
        type_scale::UI
            .el()
            .mt(px(8.))
            .text_color(t.text_secondary)
            .child(s)
            .into_any_element()
    }

    /// The master password twice, with the strength line under them.
    /// They are the inputs from `first`.
    fn master_fields(
        &self,
        first: usize,
        locale: Locale,
        window: &Window,
        t: &Tokens,
        cx: &App,
    ) -> AnyElement {
        let (a, b) = (self.value(first, cx), self.value(first + 1, cx));
        let line = strength_line(&a, &b);
        let mismatch = matches!(line, Some((Key::VaultMasterMismatch, _)));
        let line = line.map(|(key, alarm)| {
            let color = match key {
                Key::VaultMasterMismatch => t.danger,
                _ if alarm => t.warning,
                _ => t.text_secondary,
            };
            type_scale::SMALL
                .el()
                .text_color(color)
                .child(tr(
                    locale,
                    key,
                    &[("n", Arg::Count(v::MIN_MASTER_PASSWORD_CHARS as u64))],
                ))
                .into_any_element()
        });
        div()
            .mt(px(12.))
            .flex()
            .flex_col()
            .gap(px(8.))
            .child(self.field(first, false, window, t, cx))
            .child(self.field(first + 1, mismatch, window, t, cx))
            .children(line)
            .into_any_element()
    }

    /// The recovery-key input, its state line and "Open the saved file...".
    fn words_entry(
        &self,
        locale: Locale,
        window: &Window,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let (line, danger) = match (&self.error, &self.recovery) {
            (Some(e), _) => (e.clone(), true),
            (None, RecoveryInput::Typing(n)) => (
                tr(
                    locale,
                    Key::VaultRecoveryCount,
                    &[("n", Arg::Count(*n as u64))],
                ),
                false,
            ),
            (None, RecoveryInput::UnknownWord(w)) => (
                tr(
                    locale,
                    Key::VaultRecoveryUnknownWord,
                    &[("word", Arg::Text(w))],
                ),
                true,
            ),
            (None, RecoveryInput::Invalid) => (text(locale, Key::VaultRecoveryInvalid), true),
            (None, RecoveryInput::Valid) => (
                tr(locale, Key::VaultRecoveryCount, &[("n", Arg::Count(24))]),
                false,
            ),
        };
        let line = div()
            .mt(px(4.))
            .flex()
            .flex_row()
            .items_center()
            .gap(px(8.))
            .child(
                type_scale::SMALL
                    .el()
                    .flex_1()
                    .min_w_0()
                    .flex()
                    .flex_row()
                    .gap(px(4.))
                    .text_color(if danger { t.danger } else { t.text_tertiary })
                    .when(danger, |d| {
                        d.child(icon(Icon::TriangleAlert, 14., t.danger))
                    })
                    .when(!danger, |d| d.font_features(type_scale::tabular()))
                    .child(line),
            )
            .child(
                ui::button(
                    "vault-open-file",
                    text(locale, Key::VaultRecoveryOpenFile),
                    Variant::Ghost,
                    false,
                    t,
                )
                .on_click(cx.listener(|d, _, window, cx| d.open_saved(window, cx))),
            )
            .into_any_element();
        div()
            .mt(px(12.))
            .child(self.words_field(danger && self.error.is_some(), window, t, cx))
            .child(line)
            .into_any_element()
    }

    /// "Unlocking..." and its like, after 400 ms of work.
    fn slow_line(&self, key: Key, locale: Locale, t: &Tokens) -> Option<AnyElement> {
        self.slow.then(|| {
            type_scale::SMALL
                .el()
                .mt(px(8.))
                .text_color(t.text_tertiary)
                .child(text(locale, key))
                .into_any_element()
        })
    }

    /// "Entries from a backup" (Backups and the vault).
    fn foreign_step(
        &self,
        with: ForeignWith,
        locale: Locale,
        window: &Window,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> StepView {
        let Some(key) = self.foreign() else {
            return (String::new(), vec![], vec![], vec![]);
        };
        let of = self.after.as_ref().map_or(1, |a| a.foreign.len());
        let title = if of > 1 {
            tr(
                locale,
                Key::VaultForeignStep,
                &[
                    ("i", Arg::Text(&(self.foreign_at + 1).to_string())),
                    ("n", Arg::Text(&of.to_string())),
                ],
            )
        } else {
            text(locale, Key::VaultForeignTitle)
        };
        let body_key = match with {
            ForeignWith::Passphrase => Key::VaultForeignBody,
            ForeignWith::Recovery => Key::VaultForeignBodyRecovery,
            ForeignWith::Master => Key::VaultForeignBodyMaster,
        };
        let n = key.entries.max(0) as u64;
        let date = crate::when::date(locale, key.imported_at);
        let mut body = vec![
            type_scale::SMALL
                .el()
                .mt(px(4.))
                .text_color(t.text_tertiary)
                .child(tr(
                    locale,
                    Key::VaultForeignImported,
                    &[("date", Arg::Text(&date))],
                ))
                .into_any_element(),
            self.body_text(tr(locale, body_key, &[("n", Arg::Count(n))]), t),
        ];
        let ready = if with == ForeignWith::Recovery {
            body.push(self.words_entry(locale, window, t, cx));
            self.recovery == RecoveryInput::Valid
        } else {
            body.push(
                div()
                    .mt(px(12.))
                    .child(self.field(0, self.error.is_some(), window, t, cx))
                    .into_any_element(),
            );
            body.extend(self.error_line(t));
            !self.value(0, cx).is_empty()
        };
        if with != ForeignWith::Recovery {
            body.extend(self.slow_line(Key::VaultUnlocking, locale, t));
        }
        let button = |id: &'static str, key: Key, variant, disabled: bool| {
            ui::button(id, text(locale, key), variant, disabled, t)
        };
        if let Some(other) = foreign_other(key, with) {
            let label = if other == ForeignWith::Recovery {
                Key::VaultForeignUseRecovery
            } else {
                Key::VaultForeignUseMaster
            };
            body.push(
                div()
                    .mt(px(8.))
                    .flex()
                    .child(
                        button("vault-foreign-other", label, Variant::Ghost, self.busy).on_click(
                            cx.listener(move |d, _, window, cx| {
                                d.go(Step::Foreign(other), window, cx)
                            }),
                        ),
                    )
                    .into_any_element(),
            );
        }
        let ready = ready && !self.busy;
        (
            title,
            body,
            vec![
                button(
                    "vault-foreign-delete-ask",
                    Key::VaultForeignDelete,
                    Variant::Ghost,
                    self.busy,
                )
                .on_click(
                    cx.listener(move |d, _, window, cx| {
                        d.go(Step::ForeignDelete(with), window, cx)
                    }),
                )
                .into_any_element(),
            ],
            vec![
                button(
                    "vault-foreign-skip",
                    Key::VaultForeignSkip,
                    Variant::Secondary,
                    self.busy,
                )
                .on_click(cx.listener(|d, _, window, cx| d.skip_foreign(window, cx)))
                .into_any_element(),
                button(
                    "vault-unlock",
                    Key::VaultUnlockConfirm,
                    Variant::Primary,
                    !ready,
                )
                .when(ready, |b| {
                    b.on_click(
                        cx.listener(move |d, _, window, cx| d.foreign_unlock(with, window, cx)),
                    )
                })
                .into_any_element(),
            ],
        )
    }

    fn render_step(
        &mut self,
        locale: Locale,
        window: &Window,
        t: &Tokens,
        cx: &mut Context<Self>,
    ) -> StepView {
        let btn = |id: &'static str, key: Key, variant, disabled: bool| {
            ui::button(id, text(locale, key), variant, disabled, t)
        };
        let busy = self.busy;
        let cancel = btn("vault-cancel", Key::CommonCancel, Variant::Secondary, false)
            .on_click(cx.listener(|d, _, _, cx| d.close(cx)))
            .into_any_element();
        match self.step {
            Step::PinFirst => (
                text(locale, Key::VaultCreatePinTitle),
                vec![self.body_text(text(locale, Key::VaultCreatePinBody), t)],
                vec![],
                vec![
                    cancel,
                    btn(
                        "vault-signin",
                        Key::VaultCreateOpenSignin,
                        Variant::Primary,
                        false,
                    )
                    .on_click(cx.listener(|_, _, _, cx| cx.open_url("ms-settings:signinoptions")))
                    .into_any_element(),
                ],
            ),
            Step::CreateIntro => {
                (
                    text(locale, Key::VaultCreateTitle),
                    vec![self.body_text(text(locale, Key::VaultCreateHelloBody), t)],
                    vec![],
                    vec![
                        cancel,
                        btn(
                            "vault-continue",
                            Key::VaultCreateContinue,
                            Variant::Primary,
                            false,
                        )
                        .on_click(cx.listener(|d, _, window, cx| {
                            d.create_continue(Words::Create, window, cx)
                        }))
                        .into_any_element(),
                    ],
                )
            }
            Step::ReplaceIntro => {
                (
                    text(locale, Key::VaultReplaceTitle),
                    vec![self.body_text(text(locale, Key::VaultReplaceBody), t)],
                    vec![],
                    vec![
                        cancel,
                        btn(
                            "vault-continue",
                            Key::VaultCreateContinue,
                            Variant::Primary,
                            false,
                        )
                        .on_click(cx.listener(|d, _, window, cx| {
                            d.create_continue(Words::Replace, window, cx)
                        }))
                        .into_any_element(),
                    ],
                )
            }
            Step::RecoveryWords(words) => {
                let title = if words == Words::Replace {
                    Key::VaultRecoveryTitleNew
                } else {
                    Key::VaultRecoveryTitle
                };
                let saved = self.saved.as_ref().map(|(file, path)| {
                    type_scale::SMALL
                        .el()
                        .id("vault-saved")
                        .mt(px(4.))
                        .text_color(t.text_tertiary)
                        .child(tr(
                            locale,
                            Key::VaultRecoverySaved,
                            &[("file", Arg::Text(file))],
                        ))
                        .tooltip(ui::tip(path.display().to_string()))
                        .into_any_element()
                });
                let mut body = vec![
                    self.body_text(text(locale, Key::VaultRecoveryBody), t),
                    self.words_block(t),
                    type_scale::SMALL
                        .el()
                        .mt(px(8.))
                        .text_color(t.text_secondary)
                        .child(text(locale, Key::VaultRecoveryHint))
                        .into_any_element(),
                ];
                body.extend(saved);
                (
                    text(locale, title),
                    body,
                    vec![
                        btn(
                            "vault-print",
                            Key::VaultRecoveryPrint,
                            Variant::Secondary,
                            busy,
                        )
                        .track_focus(&self.print_focus)
                        .on_click(cx.listener(|d, _, window, cx| d.print_words(window, cx)))
                        .into_any_element(),
                        btn(
                            "vault-save",
                            Key::VaultRecoverySave,
                            Variant::Secondary,
                            busy,
                        )
                        .on_click(cx.listener(|d, _, window, cx| d.save_words(window, cx)))
                        .into_any_element(),
                    ],
                    vec![
                        // In an unlock, what follows still comes.
                        btn("vault-cancel", Key::CommonCancel, Variant::Secondary, busy)
                            .on_click(cx.listener(|d, _, window, cx| d.set_up_over(window, cx)))
                            .into_any_element(),
                        btn("vault-kept", Key::VaultRecoveryKept, Variant::Primary, busy)
                            .track_focus(&self.kept_focus)
                            .on_click(
                                cx.listener(move |d, _, window, cx| d.kept(words, window, cx)),
                            )
                            .into_any_element(),
                    ],
                )
            }
            Step::MasterCreate => {
                let ready = self.master_ready(cx);
                let fields = self.master_fields(0, locale, window, t, cx);
                (
                    text(locale, Key::VaultCreateTitle),
                    vec![
                        self.body_text(text(locale, Key::VaultCreateBody), t),
                        fields,
                    ],
                    vec![],
                    vec![
                        cancel,
                        btn(
                            "vault-continue",
                            Key::VaultCreateContinue,
                            Variant::Primary,
                            !ready,
                        )
                        .when(ready, |b| {
                            b.on_click(
                                cx.listener(|d, _, window, cx| d.master_continue(window, cx)),
                            )
                        })
                        .into_any_element(),
                    ],
                )
            }
            Step::MasterSetup => {
                let ready = self.master_ready(cx) && !busy;
                let mut body = vec![
                    self.body_text(text(locale, Key::VaultMasterSetupBody), t),
                    self.master_fields(0, locale, window, t, cx),
                ];
                body.extend(self.slow_line(Key::VaultChanging, locale, t));
                (
                    text(locale, Key::VaultMasterSetupTitle),
                    body,
                    vec![],
                    vec![
                        btn(
                            "vault-later",
                            Key::VaultSetupLater,
                            Variant::Secondary,
                            busy,
                        )
                        .on_click(cx.listener(|d, _, window, cx| d.set_up_over(window, cx)))
                        .into_any_element(),
                        btn(
                            "vault-master-setup",
                            Key::VaultMasterSetupConfirm,
                            Variant::Primary,
                            !ready,
                        )
                        .on_click(cx.listener(|d, _, window, cx| d.master_setup(window, cx)))
                        .into_any_element(),
                    ],
                )
            }
            Step::Foreign(with) => self.foreign_step(with, locale, window, t, cx),
            Step::ForeignDelete(with) => {
                let n = self.foreign().map_or(0, |k| k.entries.max(0) as u64);
                (
                    tr(
                        locale,
                        Key::VaultForeignDeleteTitle,
                        &[("n", Arg::Count(n))],
                    ),
                    vec![self.body_text(text(locale, Key::VaultForeignDeleteBody), t)],
                    vec![],
                    vec![
                        btn("vault-cancel", Key::CommonCancel, Variant::Secondary, busy)
                            .on_click(cx.listener(move |d, _, window, cx| {
                                d.go(Step::Foreign(with), window, cx)
                            }))
                            .into_any_element(),
                        btn(
                            "vault-foreign-delete",
                            Key::VaultForeignDeleteConfirm,
                            Variant::Primary,
                            busy,
                        )
                        .when(!busy, |b| b.bg(t.danger))
                        .on_click(cx.listener(|d, _, window, cx| d.foreign_delete(window, cx)))
                        .into_any_element(),
                    ],
                )
            }
            Step::WriteItDown => {
                let written = self.written;
                let check = div()
                    .id("vault-written")
                    .mt(px(12.))
                    .flex()
                    .flex_row()
                    .gap(px(8.))
                    .items_start()
                    .cursor_pointer()
                    .child(ui::checkbox(written, t))
                    .child(
                        type_scale::UI
                            .el()
                            .text_color(t.text_primary)
                            .child(text(locale, Key::VaultCreateWritten)),
                    )
                    .on_click(cx.listener(|d, _, _, cx| {
                        d.written = !d.written;
                        cx.notify();
                    }))
                    .into_any_element();
                let mut body = vec![
                    self.body_text(text(locale, Key::VaultCreateWriteBody), t),
                    check,
                ];
                if self.slow {
                    body.push(
                        type_scale::SMALL
                            .el()
                            .mt(px(8.))
                            .text_color(t.text_tertiary)
                            .child(text(locale, Key::VaultCreating))
                            .into_any_element(),
                    );
                }
                (
                    text(locale, Key::VaultCreateWriteTitle),
                    body,
                    vec![],
                    vec![
                        btn("vault-back", Key::VaultCreateBack, Variant::Secondary, busy)
                            .on_click(
                                cx.listener(|d, _, window, cx| {
                                    d.go(Step::MasterCreate, window, cx)
                                }),
                            )
                            .into_any_element(),
                        btn(
                            "vault-create",
                            Key::VaultCreateConfirm,
                            Variant::Primary,
                            !written || busy,
                        )
                        .on_click(cx.listener(|d, _, _, cx| d.master_create(cx)))
                        .into_any_element(),
                    ],
                )
            }
            Step::HelloFailed => (
                text(locale, Key::VaultUnlockTitle),
                vec![self.body_text(text(locale, Key::VaultUnlockHelloFailed), t)],
                vec![
                    btn(
                        "vault-use-recovery",
                        Key::VaultUnlockUseRecovery,
                        Variant::Ghost,
                        false,
                    )
                    .on_click(cx.listener(|d, _, window, cx| {
                        d.enter(Step::RecoveryUnlock(RecoveryWhy::Plain), window, cx)
                    }))
                    .into_any_element(),
                ],
                vec![
                    cancel,
                    btn(
                        "vault-try-again",
                        Key::VaultUnlockTryAgain,
                        Variant::Primary,
                        false,
                    )
                    .on_click(cx.listener(|d, _, window, cx| d.try_hello_again(window, cx)))
                    .into_any_element(),
                ],
            ),
            Step::RecoveryUnlock(why) => {
                let body_key = match why {
                    RecoveryWhy::Reset => Key::VaultRecoveryBodyReset,
                    RecoveryWhy::NotSet => Key::VaultRecoveryBodyNotSet,
                    RecoveryWhy::Plain => Key::VaultRecoveryBodyPlain,
                };
                let ready = self.recovery == RecoveryInput::Valid && !busy;
                (
                    text(locale, Key::VaultRecoveryUnlockTitle),
                    vec![
                        self.body_text(text(locale, body_key), t),
                        self.words_entry(locale, window, t, cx),
                    ],
                    vec![],
                    vec![
                        cancel,
                        btn(
                            "vault-unlock",
                            Key::VaultUnlockConfirm,
                            Variant::Primary,
                            !ready,
                        )
                        .when(ready, |b| {
                            b.on_click(
                                cx.listener(|d, _, window, cx| d.recovery_unlock(window, cx)),
                            )
                        })
                        .into_any_element(),
                    ],
                )
            }
            Step::ChangeMaster => {
                let ready = self.change_ready(cx);
                let mut body = vec![
                    div()
                        .mt(px(12.))
                        .child(self.field(0, self.error.is_some(), window, t, cx))
                        .into_any_element(),
                ];
                body.extend(self.error_line(t));
                body.push(self.master_fields(1, locale, window, t, cx));
                body.push(
                    type_scale::SMALL
                        .el()
                        .mt(px(12.))
                        .text_color(t.text_secondary)
                        .child(text(locale, Key::VaultChangeBackupsNote))
                        .into_any_element(),
                );
                body.extend(self.slow_line(Key::VaultChanging, locale, t));
                (
                    text(locale, Key::VaultChangeTitle),
                    body,
                    vec![],
                    vec![
                        // Not while the key is being written.
                        btn("vault-cancel", Key::CommonCancel, Variant::Secondary, busy)
                            .on_click(cx.listener(|d, _, _, cx| d.escape(cx)))
                            .into_any_element(),
                        btn(
                            "vault-change-master",
                            Key::VaultChangeConfirm,
                            Variant::Primary,
                            !ready,
                        )
                        .on_click(cx.listener(|d, _, window, cx| d.change_master(window, cx)))
                        .into_any_element(),
                    ],
                )
            }
            Step::MasterUnlock => {
                let empty = self.value(0, cx).is_empty();
                let wrong = self.error.is_some();
                let mut body = vec![
                    div()
                        .mt(px(12.))
                        .child(self.field(0, wrong, window, t, cx))
                        .into_any_element(),
                ];
                body.extend(self.error_line(t));
                if self.slow {
                    body.push(
                        type_scale::SMALL
                            .el()
                            .mt(px(8.))
                            .text_color(t.text_tertiary)
                            .child(text(locale, Key::VaultUnlocking))
                            .into_any_element(),
                    );
                }
                let has_recovery = self
                    .ws
                    .read(cx)
                    .vault
                    .info
                    .as_ref()
                    .is_some_and(|i| i.recovery_made_at.is_some());
                let left = if has_recovery {
                    vec![
                        btn(
                            "vault-use-recovery",
                            Key::VaultUnlockUseRecovery,
                            Variant::Ghost,
                            false,
                        )
                        .on_click(cx.listener(|d, _, window, cx| {
                            d.enter(Step::RecoveryUnlock(RecoveryWhy::Plain), window, cx)
                        }))
                        .into_any_element(),
                    ]
                } else {
                    vec![]
                };
                (
                    text(locale, Key::VaultUnlockTitle),
                    body,
                    left,
                    vec![
                        cancel,
                        btn(
                            "vault-unlock",
                            Key::VaultUnlockConfirm,
                            Variant::Primary,
                            empty || busy,
                        )
                        .on_click(cx.listener(|d, _, window, cx| d.master_unlock(window, cx)))
                        .into_any_element(),
                    ],
                )
            }
            Step::HelloSetup { new } => {
                let supported = self.hello_ready.unwrap_or(true);
                let title = if new {
                    Key::VaultHelloSetupTitleNew
                } else {
                    Key::VaultHelloSetupTitle
                };
                let body = if supported {
                    Key::VaultHelloSetupBody
                } else {
                    Key::VaultHelloSetupPinNeeded
                };
                let mut body = vec![self.body_text(text(locale, body), t)];
                body.extend(self.error_line(t));
                let primary = if supported {
                    btn(
                        "vault-hello-setup",
                        Key::VaultHelloSetupConfirm,
                        Variant::Primary,
                        busy,
                    )
                    .on_click(cx.listener(|d, _, window, cx| d.hello_setup(window, cx)))
                    .into_any_element()
                } else {
                    btn(
                        "vault-signin",
                        Key::VaultCreateOpenSignin,
                        Variant::Primary,
                        false,
                    )
                    .on_click(cx.listener(|_, _, _, cx| cx.open_url("ms-settings:signinoptions")))
                    .into_any_element()
                };
                (
                    text(locale, title),
                    body,
                    vec![],
                    vec![
                        btn(
                            "vault-later",
                            Key::VaultSetupLater,
                            Variant::Secondary,
                            busy,
                        )
                        .on_click(cx.listener(|d, _, window, cx| d.set_up_over(window, cx)))
                        .into_any_element(),
                        primary,
                    ],
                )
            }
            Step::Damaged => (
                text(locale, Key::VaultUnlockTitle),
                vec![
                    div()
                        .mt(px(8.))
                        .child(ui::notice(
                            Some((Icon::TriangleAlert, t.danger)),
                            text(locale, Key::VaultUnlockDamaged),
                            t,
                        ))
                        .into_any_element(),
                ],
                vec![],
                vec![
                    btn("vault-close", Key::CommonClose, Variant::Secondary, false)
                        .on_click(cx.listener(|d, _, _, cx| d.close(cx)))
                        .into_any_element(),
                    btn("vault-snapshots", Key::CmdSnapshot, Variant::Primary, false)
                        .on_click(cx.listener(|_, _, _, cx| cx.emit(VaultDialogEvent::Snapshots)))
                        .into_any_element(),
                ],
            ),
        }
    }
}

impl Render for VaultDialog {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = cx.global::<Tokens>().clone();
        let locale = settings::locale(cx);
        let (title, mut body, left, mut right) = self.render_step(locale, window, &t, cx);
        if !matches!(
            self.step,
            Step::MasterUnlock
                | Step::ChangeMaster
                | Step::HelloSetup { .. }
                | Step::RecoveryUnlock(_)
                | Step::Foreign(_)
        ) {
            body.extend(self.error_line(&t));
        }
        // The confirming action is last, first on Windows (platform order).
        if cfg!(windows) {
            right.reverse();
        }
        div()
            .id("vault-dialog-scrim")
            .absolute()
            .inset_0()
            .flex()
            .items_center()
            .justify_center()
            .bg(t.scrim)
            .occlude()
            .child(
                div()
                    .id("vault-dialog")
                    .track_focus(&self.focus)
                    .key_context("Dialog")
                    .on_action(
                        cx.listener(|d, _: &crate::dialogs::CancelDialog, _, cx| d.escape(cx)),
                    )
                    .w(px(440.))
                    .max_h(gpui::relative(0.9))
                    .overflow_y_scroll()
                    .flex()
                    .flex_col()
                    .p(px(24.))
                    .bg(t.bg_overlay)
                    .border(px(1.))
                    .border_color(t.border_default)
                    .rounded(px(RADIUS_XL))
                    .shadow(vec![t.shadow_overlay()])
                    .child(
                        type_scale::HEADING
                            .el()
                            .text_color(t.text_primary)
                            .child(title),
                    )
                    .children(body)
                    .child(
                        // The leading buttons go on their own line when the
                        // labels do not fit one (French is longer).
                        div()
                            .mt(px(24.))
                            .flex()
                            .flex_row()
                            .flex_wrap()
                            .items_center()
                            .gap(px(8.))
                            .child(div().flex().flex_row().gap(px(8.)).children(left))
                            .child(
                                div()
                                    .ml_auto()
                                    .flex()
                                    .flex_row()
                                    .gap(px(8.))
                                    .children(right),
                            ),
                    ),
            )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info(password: bool, recovery: bool, hello: bool) -> VaultInfo {
        VaultInfo {
            uuid: "u".into(),
            created_at: 0,
            password_changed_at: password.then_some(1),
            recovery_made_at: recovery.then_some(1),
            hello,
            entries: 0,
        }
    }

    #[test]
    fn the_unlock_starts_where_this_computer_can_open_the_vault() {
        if cfg!(windows) {
            assert_eq!(unlock_step(&info(false, true, true)), None);
            assert_eq!(
                unlock_step(&info(false, true, false)),
                Some(Step::RecoveryUnlock(RecoveryWhy::NotSet))
            );
            assert_eq!(
                unlock_step(&info(true, false, false)),
                Some(Step::MasterUnlock)
            );
        } else {
            assert_eq!(
                unlock_step(&info(true, true, false)),
                Some(Step::MasterUnlock)
            );
            assert_eq!(
                unlock_step(&info(false, true, false)),
                Some(Step::RecoveryUnlock(RecoveryWhy::Plain))
            );
        }
        assert_eq!(unlock_step(&info(false, false, false)), Some(Step::Damaged));
    }

    #[test]
    fn an_unlock_goes_on_to_what_this_computer_misses() {
        // Windows: the recovery key first, then Windows Hello.
        assert_eq!(
            set_up(&info(true, false, false), false, true),
            Some(SetUp::Recovery)
        );
        assert_eq!(
            set_up(&info(false, true, false), false, true),
            Some(SetUp::Hello)
        );
        assert_eq!(
            set_up(&info(false, true, true), true, true),
            Some(SetUp::Hello)
        );
        assert_eq!(set_up(&info(false, true, true), false, true), None);
        // macOS and Linux: the master password.
        assert_eq!(
            set_up(&info(false, true, true), false, false),
            Some(SetUp::Master)
        );
        assert_eq!(set_up(&info(true, false, false), false, false), None);
    }

    #[test]
    fn a_backup_s_entries_ask_for_the_key_it_carries() {
        let key = |passphrase, recovery, password| ForeignKey {
            key_id: "k".into(),
            imported_at: 0,
            entries: 1,
            passphrase,
            recovery,
            password,
        };
        use ForeignWith::{Master, Passphrase, Recovery};
        let k = key(true, true, false);
        assert_eq!(foreign_with(&k), Passphrase);
        assert_eq!(foreign_other(&k, Passphrase), Some(Recovery));
        assert_eq!(foreign_other(&k, Recovery), None);
        let k = key(true, false, true);
        assert_eq!(foreign_other(&k, Passphrase), Some(Master));
        assert_eq!(foreign_with(&key(false, true, true)), Recovery);
        assert_eq!(
            foreign_other(&key(false, true, true), Recovery),
            Some(Master)
        );
        assert_eq!(foreign_with(&key(false, false, true)), Master);
        assert_eq!(foreign_other(&key(false, false, true), Master), None);
    }

    #[test]
    fn the_strength_line_follows_the_typing() {
        assert_eq!(strength_line("", ""), None);
        assert_eq!(
            strength_line("short", ""),
            Some((Key::VaultMasterShort, false))
        );
        assert_eq!(
            strength_line(
                "violet anchor pebble trumpet",
                "violet anchor pebble trumpeX"
            ),
            Some((Key::VaultMasterMismatch, true))
        );
        // The repeat shorter than the first: not yet a mismatch.
        assert_ne!(
            strength_line("violet anchor pebble trumpet", "violet"),
            Some((Key::VaultMasterMismatch, true))
        );
    }
}
