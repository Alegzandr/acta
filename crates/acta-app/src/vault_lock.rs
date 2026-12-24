//! The app holding the vault (ADR 0018, 3; components-vault.md 5, Lock):
//! the unlocked vault lives here, in the app process only, and nowhere
//! else. Its key is the core's `VaultKey` (a page locked out of the swap
//! file where the OS allows it, wiped when dropped); locking drops it.
//!
//! The vault locks after the time chosen without vault use (30 minutes by
//! default), when the system session locks, on sleep, when Acta quits,
//! and on "Lock vault". The checks are pure functions here; the workspace
//! runs them on a timer.

use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};

use acta_core::model::{Author, ProjectId, VaultEntryId};
use acta_core::vault::{BackupKey, SecretField, SecretValue, UnlockedVault, VaultInfo};
use gpui::{Context, EntityId};

use crate::i18n::{Key, text};
use crate::settings;
use crate::vault_broker::Broker;
use crate::vault_clipboard::{self as clip, Mark};
use crate::workspace::{ToastKind, Workspace};

/// How often the vault's clock looks: the countdowns of a reveal and a
/// copy show seconds, and a lock on sleep or on a locked session lands
/// within a second of the return.
pub const TICK: Duration = Duration::from_secs(1);
/// How long a revealed value stays on screen (ADR 0018, 3).
pub const REVEAL_FOR: Duration = Duration::from_secs(15);

/// "Lock after" (Settings > Vault): the time without vault use after which
/// the vault locks.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum LockAfter {
    Minutes5,
    Minutes15,
    #[default]
    Minutes30,
    Hours1,
    Hours2,
    Hours4,
    Hours8,
    /// Only when Acta quits (and with the session, and on sleep).
    Quit,
}

impl LockAfter {
    pub const ALL: [LockAfter; 8] = [
        LockAfter::Minutes5,
        LockAfter::Minutes15,
        LockAfter::Minutes30,
        LockAfter::Hours1,
        LockAfter::Hours2,
        LockAfter::Hours4,
        LockAfter::Hours8,
        LockAfter::Quit,
    ];

    /// As stored in `preferences.json`.
    pub fn key(self) -> &'static str {
        match self {
            LockAfter::Minutes5 => "5m",
            LockAfter::Minutes15 => "15m",
            LockAfter::Minutes30 => "30m",
            LockAfter::Hours1 => "1h",
            LockAfter::Hours2 => "2h",
            LockAfter::Hours4 => "4h",
            LockAfter::Hours8 => "8h",
            LockAfter::Quit => "quit",
        }
    }

    /// An unknown value reads as the default.
    pub fn of_key(key: Option<&str>) -> Self {
        Self::ALL
            .into_iter()
            .find(|l| Some(l.key()) == key)
            .unwrap_or_default()
    }

    pub fn label(self) -> Key {
        match self {
            LockAfter::Minutes5 => Key::SettingsVaultLock5m,
            LockAfter::Minutes15 => Key::SettingsVaultLock15m,
            LockAfter::Minutes30 => Key::SettingsVaultLock30m,
            LockAfter::Hours1 => Key::SettingsVaultLock1h,
            LockAfter::Hours2 => Key::SettingsVaultLock2h,
            LockAfter::Hours4 => Key::SettingsVaultLock4h,
            LockAfter::Hours8 => Key::SettingsVaultLock8h,
            LockAfter::Quit => Key::SettingsVaultLockQuit,
        }
    }

    pub fn duration(self) -> Option<Duration> {
        let minutes = match self {
            LockAfter::Minutes5 => 5,
            LockAfter::Minutes15 => 15,
            LockAfter::Minutes30 => 30,
            LockAfter::Hours1 => 60,
            LockAfter::Hours2 => 120,
            LockAfter::Hours4 => 240,
            LockAfter::Hours8 => 480,
            LockAfter::Quit => return None,
        };
        Some(Duration::from_secs(minutes * 60))
    }
}

/// A wall-clock jump this much beyond the monotonic clock between two
/// ticks is a sleep (the monotonic clock stops while the computer sleeps
/// on Windows and macOS; a change of the clock by hand also locks, which
/// is safe).
const SLEEP_GAP: Duration = Duration::from_secs(20);

/// The vault in the app: locked, or unlocked with its key.
pub struct VaultLock {
    unlocked: Option<Arc<UnlockedVault>>,
    /// Told of each lock and unlock, whatever caused it.
    broker: Option<Arc<Broker>>,
    /// The last vault use: reveal, copy, change, generate, opening an
    /// entry or selecting it in the reader.
    last_use: Instant,
    /// The last tick, on both clocks (sleep detection).
    tick: (Instant, SystemTime),
    /// "Lock after"; `None` locks only when Acta quits.
    pub lock_after: Option<Duration>,
    /// Bumped at each lock and unlock: work started before it is stale.
    pub epoch: u64,
}

impl Default for VaultLock {
    fn default() -> Self {
        VaultLock {
            unlocked: None,
            broker: None,
            last_use: Instant::now(),
            tick: (Instant::now(), SystemTime::now()),
            lock_after: LockAfter::default().duration(),
            epoch: 0,
        }
    }
}

/// Why the vault locked by itself.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AutoLock {
    Idle,
    Slept,
    SessionLocked,
}

impl VaultLock {
    pub fn is_unlocked(&self) -> bool {
        self.unlocked.is_some()
    }

    /// The unlocked vault, for a store task off the UI thread. A task that
    /// still holds it when the vault locks finishes with it; the key is
    /// wiped when the last holder drops it.
    pub fn key(&self) -> Option<Arc<UnlockedVault>> {
        self.unlocked.clone()
    }

    /// The uuid of the vault the held key opens.
    pub fn unlocked_uuid(&self) -> Option<&str> {
        self.unlocked.as_ref().map(|v| v.vault_uuid())
    }

    /// The broker of Claude Code's requests, which uses the vault only
    /// while it is held here.
    pub fn set_broker(&mut self, broker: Arc<Broker>) {
        self.broker = Some(broker);
    }

    pub fn unlock(&mut self, vault: UnlockedVault) {
        let vault = Arc::new(vault);
        if let Some(broker) = &self.broker {
            broker.unlocked(&vault);
        }
        self.unlocked = Some(vault);
        self.epoch += 1;
        self.touch();
    }

    /// Locks: the key is dropped (and wiped once no task holds it).
    /// Whether it was unlocked.
    pub fn lock(&mut self) -> bool {
        let was = self.unlocked.take().is_some();
        if let Some(broker) = &self.broker {
            broker.locked();
        }
        if was {
            self.epoch += 1;
        }
        was
    }

    /// A vault use: the idle time starts again.
    pub fn touch(&mut self) {
        self.last_use = Instant::now();
    }

    /// When it locks if unused, for the status item's tooltip; `None`
    /// when it locks only at quit or is locked.
    pub fn locks_at(&self) -> Option<SystemTime> {
        let after = self.lock_after?;
        self.unlocked.as_ref()?;
        let left = after.saturating_sub(self.last_use.elapsed());
        Some(SystemTime::now() + left)
    }

    /// One tick of the auto-lock: whether to lock now, and why.
    pub fn check(&mut self, session_locked: bool) -> Option<AutoLock> {
        let now = (Instant::now(), SystemTime::now());
        let (mono, wall) = self.tick;
        self.tick = now;
        self.unlocked.as_ref()?;
        let wall_gap = now.1.duration_since(wall).unwrap_or_default();
        decide(
            self.last_use.elapsed(),
            self.lock_after,
            now.0.duration_since(mono),
            wall_gap,
            session_locked,
        )
    }
}

/// The auto-lock's rule: the session locked, a sleep, or idle beyond
/// "Lock after".
pub fn decide(
    idle: Duration,
    lock_after: Option<Duration>,
    mono_gap: Duration,
    wall_gap: Duration,
    session_locked: bool,
) -> Option<AutoLock> {
    if session_locked {
        return Some(AutoLock::SessionLocked);
    }
    // Either clock may or may not count the sleep, by system; a tick that
    // came far too late, or a wall clock that ran ahead, is one.
    if wall_gap > mono_gap + SLEEP_GAP || mono_gap > TICK + SLEEP_GAP {
        return Some(AutoLock::Slept);
    }
    match lock_after {
        Some(after) if idle >= after => Some(AutoLock::Idle),
        _ => None,
    }
}

/// Whether the system session is locked, as Windows records it for this
/// session. An answer Windows cannot give reads as not locked: the vault
/// would otherwise lock every second on a computer that refuses the call;
/// sleep and idle still lock it. Elsewhere `false`, for the same reason.
///
/// It is not read from the input desktop (`OpenInputDesktop` failing while
/// the secure desktop shows): that fails the same way when a policy or a
/// restricted token denies the call, and during a UAC prompt.
#[cfg(windows)]
pub fn session_locked() -> bool {
    use windows_sys::Win32::System::RemoteDesktop::{
        WTS_CURRENT_SERVER_HANDLE, WTS_CURRENT_SESSION, WTS_SESSIONSTATE_LOCK, WTSFreeMemory,
        WTSINFOEXW, WTSQuerySessionInformationW, WTSSessionInfoEx,
    };
    let mut buffer: *mut u16 = std::ptr::null_mut();
    let mut bytes = 0u32;
    // SAFETY: Windows allocates `buffer` and says its size; it is read only
    // when it holds a whole `WTSINFOEXW` of level 1 (the only member of the
    // union), and freed once.
    unsafe {
        let ok = WTSQuerySessionInformationW(
            WTS_CURRENT_SERVER_HANDLE,
            WTS_CURRENT_SESSION,
            WTSSessionInfoEx,
            &mut buffer,
            &mut bytes,
        );
        if ok == 0 || buffer.is_null() {
            return false;
        }
        let locked = bytes as usize >= std::mem::size_of::<WTSINFOEXW>() && {
            let info = std::ptr::read_unaligned(buffer.cast::<WTSINFOEXW>());
            info.Level == 1
                && info.Data.WTSInfoExLevel1.SessionFlags as u32 == WTS_SESSIONSTATE_LOCK
        };
        WTSFreeMemory(buffer.cast());
        locked
    }
}

#[cfg(not(windows))]
pub fn session_locked() -> bool {
    false
}

/// The vault's part of the workspace: what the tree, the status item and
/// the pages read, and the one revealed value and the one copied value of
/// the window.
#[derive(Default)]
pub struct VaultSide {
    /// The vault, if this database has one; reloaded with the tree.
    pub info: Option<VaultInfo>,
    /// Projects holding a live entry: their Vault row in the tree.
    pub projects: Vec<ProjectId>,
    pub lock: VaultLock,
    /// The value on screen ("One value on screen at a time, in the
    /// window"), wiped when hidden.
    pub revealed: Option<Revealed>,
    /// The value on the clipboard, until cleared or replaced.
    pub copied: Option<Copied>,
    /// The reveal being read: a hide, a lock or a second click drops it.
    pub reading: RevealGate,
    /// What an import leaves to do, taken at once by the workbench.
    pub imported: Option<Imported>,
    /// Bumped when an unlock the person started is over, done or not: what
    /// waited for it runs, or is dropped.
    pub unlock_over: u64,
    /// The last one opened the vault, for what waited.
    pub unlock_done: bool,
    /// The request the unlock under way was opened for, as the unlock
    /// dialog says it.
    pub for_request: Option<String>,
    /// The command that asked for that unlock, run again after it.
    pub then: Option<crate::commands::Command>,
}

/// What an import leaves to do with the vault.
pub enum Imported {
    /// The vault came with the backup and is unlocked: this computer's own
    /// way to unlock it is set up next.
    Adopted,
    /// Another vault's entries wait for this vault's unlock; the backup's
    /// key re-seals them then.
    Waiting(BackupKey),
}

/// Which read of a value to reveal is still wanted: each start, hide or
/// lock moves the generation on, so a read that finishes after it is
/// dropped instead of showing a value nobody asked for any more.
#[derive(Default)]
pub struct RevealGate {
    generation: u64,
    /// The first read in flight, by page, entry and field.
    pending: Option<(EntityId, VaultEntryId, SecretField)>,
}

impl RevealGate {
    /// A Reveal click: the generation of the read to start, or `None` when
    /// the same value was already being read for that page (the click
    /// cancels it).
    pub fn start(
        &mut self,
        owner: EntityId,
        entry: VaultEntryId,
        field: &SecretField,
    ) -> Option<u64> {
        let same = self
            .pending
            .as_ref()
            .is_some_and(|(o, e, f)| *o == owner && *e == entry && f == field);
        self.generation += 1;
        if same {
            self.pending = None;
            return None;
        }
        self.pending = Some((owner, entry, field.clone()));
        Some(self.generation)
    }

    /// A hide or a lock: every read in flight is dropped.
    pub fn cancel(&mut self) {
        self.generation += 1;
        self.pending = None;
    }

    /// The generation a next code's read (no new click) belongs to.
    pub fn current(&self) -> u64 {
        self.generation
    }

    /// A read of `generation` finished: whether it is still wanted.
    pub fn finish(&mut self, generation: u64) -> bool {
        if generation != self.generation {
            return false;
        }
        self.pending = None;
        true
    }
}

/// A revealed value.
pub struct Revealed {
    pub entry: VaultEntryId,
    pub field: SecretField,
    /// The page that asked: only it draws the value, another group showing
    /// the same entry keeps it masked.
    pub owner: EntityId,
    pub value: SecretValue,
    pub since: Instant,
    /// A one-time code: its validity when read, and when that was.
    pub code: Option<(u64, Instant)>,
    /// The next code is being read.
    refreshing: bool,
}

impl Revealed {
    /// The value `owner` shows for `entry`'s `field`, if this is it.
    pub fn shown_by(&self, owner: EntityId, entry: VaultEntryId, field: &SecretField) -> bool {
        self.owner == owner && self.entry == entry && &self.field == field
    }

    /// Whether it is one of `entry`'s values.
    pub fn of(&self, entry: VaultEntryId) -> bool {
        self.entry == entry
    }

    /// A one-time code's own seconds left ("18 s"), `None` for a value.
    pub fn code_left(&self) -> Option<u64> {
        self.code
            .map(|(left, at)| left.saturating_sub(at.elapsed().as_secs()))
    }

    /// Seconds left on screen ("12 s").
    pub fn seconds_left(&self) -> u64 {
        REVEAL_FOR
            .saturating_sub(self.since.elapsed())
            .as_secs_f32()
            .ceil() as u64
    }
}

/// A copied value waiting to be cleared.
pub struct Copied {
    pub entry: VaultEntryId,
    pub field: SecretField,
    mark: Mark,
    since: Instant,
    /// The clipboard was busy at the clear: retried until this one's
    /// `CLEAR_RETRY` runs out.
    failing_since: Option<Instant>,
}

impl Copied {
    /// Seconds before the clear ("Clears in 28 s").
    pub fn seconds_left(&self) -> u64 {
        clip::CLEAR_AFTER
            .saturating_sub(self.since.elapsed())
            .as_secs_f32()
            .ceil() as u64
    }
}

impl Workspace {
    /// The vault was unlocked: the key is held here until it locks.
    pub fn vault_unlocked(&mut self, vault: UnlockedVault, cx: &mut Context<Self>) {
        self.vault.lock.unlock(vault);
        cx.notify();
    }

    /// An import is done: a vault it brought is held unlocked, and the
    /// workbench goes on with what is left.
    pub fn vault_imported(
        &mut self,
        unlocked: Option<UnlockedVault>,
        waiting: Option<BackupKey>,
        cx: &mut Context<Self>,
    ) {
        self.vault.imported = match (unlocked, waiting) {
            (Some(vault), _) => {
                self.vault_unlocked(vault, cx);
                Some(Imported::Adopted)
            }
            (None, Some(key)) => Some(Imported::Waiting(key)),
            (None, None) => return,
        };
        cx.emit(crate::workspace::WorkspaceEvent::VaultImported);
    }

    /// Locks the vault: a revealed value masks, a copied value still
    /// waiting is cleared, the key is dropped. Silent (components-vault.md
    /// 5, Lock).
    pub fn lock_vault(&mut self, cx: &mut Context<Self>) {
        self.vault.reading.cancel();
        self.vault.revealed = None;
        if let Some(copied) = self.vault.copied.take() {
            let _ = clip::clear_if_ours(&copied.mark, cx);
        }
        if self.vault.lock.lock() {
            cx.notify();
        }
    }

    /// A vault use: the auto-lock's idle time starts again.
    pub fn vault_used(&mut self) {
        self.vault.lock.touch();
    }

    /// Hides the revealed value (window deactivated, page left, `Esc`).
    pub fn vault_hide(&mut self, cx: &mut Context<Self>) {
        self.vault.reading.cancel();
        if self.vault.revealed.take().is_some() {
            cx.notify();
        }
    }

    /// Reveals a value for 15 s on the page `owner`, masking any other; a
    /// second call from the same page on the same value hides it, one from
    /// another page shows it there instead. Records the use.
    pub fn vault_reveal(
        &mut self,
        entry: VaultEntryId,
        field: SecretField,
        owner: EntityId,
        cx: &mut Context<Self>,
    ) {
        if self
            .vault
            .revealed
            .as_ref()
            .is_some_and(|r| r.shown_by(owner, entry, &field))
        {
            self.vault_hide(cx);
            return;
        }
        if self.vault.lock.key().is_none() {
            return;
        }
        if self.vault.revealed.take().is_some() {
            cx.notify();
        }
        // A second click while the value is read cancels the reveal.
        let Some(generation) = self.vault.reading.start(owner, entry, &field) else {
            return;
        };
        self.vault_used();
        self.read_revealed(entry, field, owner, None, generation, cx);
    }

    /// Reads the value to reveal, off the UI thread. `since` is the reveal
    /// a one-time code's next code continues (it keeps showing the current
    /// code until the 15 s end); `None` starts a reveal and records the use.
    /// A next code that cannot be read hides the reveal rather than leave
    /// it at 0 s.
    fn read_revealed(
        &mut self,
        entry: VaultEntryId,
        field: SecretField,
        owner: EntityId,
        since: Option<Instant>,
        generation: u64,
        cx: &mut Context<Self>,
    ) {
        let Some(key) = self.vault.lock.key() else {
            return;
        };
        let epoch = self.vault.lock.epoch;
        let wanted = field.clone();
        let task = self.db.run(cx, move |store| {
            // A one-time code reveals its current digits, never its seed.
            let value = if wanted == SecretField::Totp {
                let now = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_secs();
                key.totp(store, entry, now)?
                    .map(|code| (code.code, Some(code.remaining)))
            } else {
                key.secret(store, entry, &wanted)?.map(|v| (v, None))
            };
            if since.is_none() {
                store.record_vault_use(entry, Author::Human)?;
            }
            Ok(value)
        });
        cx.spawn(async move |ws, cx| {
            let read = task.await;
            let _ = ws.update(cx, |ws, cx| {
                if ws.vault.lock.epoch != epoch {
                    return;
                }
                // Hidden, locked or clicked again while it was read.
                if !ws.vault.reading.finish(generation) {
                    return;
                }
                let same = |r: &Revealed| r.shown_by(owner, entry, &field);
                let still = ws.vault.revealed.as_ref().is_some_and(same);
                let read = read.ok().flatten();
                match read_end(since.is_some(), still, read.is_some()) {
                    ReadEnd::Drop => return,
                    ReadEnd::Hide => return ws.vault_hide(cx),
                    ReadEnd::Show => {}
                }
                let Some((value, left)) = read else { return };
                ws.vault.revealed = Some(Revealed {
                    entry,
                    field,
                    owner,
                    value,
                    since: since.unwrap_or_else(Instant::now),
                    code: left.map(|l| (l, Instant::now())),
                    refreshing: false,
                });
                cx.notify();
            });
        })
        .detach();
    }

    /// Copies a value (a one-time code: its current digits), marked out of
    /// clipboard history; cleared after 30 s if still there. `toast` when
    /// no "Clears in" line is on screen to say it.
    pub fn vault_copy(
        &mut self,
        entry: VaultEntryId,
        field: SecretField,
        toast: bool,
        cx: &mut Context<Self>,
    ) {
        let Some(key) = self.vault.lock.key() else {
            return;
        };
        self.vault_used();
        let epoch = self.vault.lock.epoch;
        let wanted = field.clone();
        let task = self.db.run(cx, move |store| {
            let value = if wanted == SecretField::Totp {
                let now = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_secs();
                key.totp(store, entry, now)?.map(|code| code.code)
            } else {
                key.secret(store, entry, &wanted)?
            };
            store.record_vault_use(entry, Author::Human)?;
            Ok(value)
        });
        cx.spawn(async move |ws, cx| {
            let Ok(Some(value)) = task.await else { return };
            let _ = ws.update(cx, |ws, cx| {
                if ws.vault.lock.epoch != epoch {
                    return;
                }
                let locale = settings::locale(cx);
                match clip::copy_secret(value.expose(), cx) {
                    Ok(mark) => {
                        ws.vault.copied = Some(Copied {
                            entry,
                            field,
                            mark,
                            since: Instant::now(),
                            failing_since: None,
                        });
                        if toast {
                            ws.toast(text(locale, Key::VaultCopiedToast), ToastKind::Done, cx);
                        }
                    }
                    Err(_) => ws.toast(text(locale, Key::VaultCopyFailed), ToastKind::Error, cx),
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// One tick of the vault's clock: the auto-lock, the reveal's 15 s and
    /// the copy's 30 s. Redraws only while a countdown shows.
    pub fn vault_tick(&mut self, cx: &mut Context<Self>) {
        self.vault.lock.lock_after = settings::current(cx).vault_lock.duration();
        if self.vault.lock.check(session_locked()).is_some() {
            self.lock_vault(cx);
            return;
        }
        // The approval bar's time left.
        let mut redraw = self.vault_broker.waits();
        if let Some(r) = &mut self.vault.revealed {
            redraw = true;
            if r.since.elapsed() >= REVEAL_FOR {
                self.vault.revealed = None;
            } else if r.code_left() == Some(0) && !r.refreshing {
                // The code turned: the next one, until the 15 s end.
                r.refreshing = true;
                let (entry, field, owner, since) = (r.entry, r.field.clone(), r.owner, r.since);
                let generation = self.vault.reading.current();
                self.read_revealed(entry, field, owner, Some(since), generation, cx);
            }
        }
        if let Some(c) = &mut self.vault.copied {
            redraw = true;
            if !clip::still_holds(&c.mark, cx) {
                // Something else was copied: the line goes, nothing to clear.
                self.vault.copied = None;
            } else if c.since.elapsed() >= clip::CLEAR_AFTER {
                match clip::clear_if_ours(&c.mark, cx) {
                    Ok(()) => self.vault.copied = None,
                    Err(_) => {
                        let since = *c.failing_since.get_or_insert_with(Instant::now);
                        if since.elapsed() >= clip::CLEAR_RETRY {
                            self.vault.copied = None;
                            let locale = settings::locale(cx);
                            self.toast(text(locale, Key::VaultClearFailed), ToastKind::Error, cx);
                        }
                    }
                }
            }
        }
        if redraw {
            cx.notify();
        }
    }
}

/// What a finished read of a value to reveal does.
#[derive(Debug, PartialEq, Eq)]
enum ReadEnd {
    Show,
    /// A one-time code's next code that could not be read: the reveal
    /// hides rather than stay at 0 s.
    Hide,
    /// Nothing to show, or a next code for a reveal hidden or replaced
    /// meanwhile.
    Drop,
}

fn read_end(refresh: bool, still_shown: bool, read: bool) -> ReadEnd {
    match (refresh, still_shown, read) {
        (true, false, _) => ReadEnd::Drop,
        (_, _, true) => ReadEnd::Show,
        (true, true, false) => ReadEnd::Hide,
        (false, _, false) => ReadEnd::Drop,
    }
}

/// Whether a reload of the store must drop the held key: the vault it
/// opens is gone (Reset, a restore) or is another one. A key made or
/// unlocked before the reload that names the same vault stays.
pub fn stale_key(unlocked: Option<&str>, loaded: Option<&str>) -> bool {
    unlocked.is_some() && unlocked != loaded
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_reload_keeps_the_key_of_the_vault_it_finds() {
        // Just created: the workspace knew no vault, the key is held, the
        // reload finds that vault.
        assert!(!stale_key(Some("u1"), Some("u1")));
        // Gone or replaced.
        assert!(stale_key(Some("u1"), None));
        assert!(stale_key(Some("u1"), Some("u2")));
        // Nothing held, nothing to drop.
        assert!(!stale_key(None, Some("u1")));
    }

    #[test]
    fn a_failed_next_code_hides_the_reveal_instead_of_sticking() {
        assert_eq!(read_end(true, true, false), ReadEnd::Hide);
        assert_eq!(read_end(true, true, true), ReadEnd::Show);
        // Hidden or replaced while the code was read: dropped.
        assert_eq!(read_end(true, false, true), ReadEnd::Drop);
        assert_eq!(read_end(true, false, false), ReadEnd::Drop);
        // A first reveal shows what it read, or nothing.
        assert_eq!(read_end(false, false, true), ReadEnd::Show);
        assert_eq!(read_end(false, false, false), ReadEnd::Drop);
    }

    #[test]
    fn a_read_finishing_after_a_hide_a_lock_or_a_second_click_is_dropped() {
        let (a, b) = (EntityId::from(1u64), EntityId::from(2u64));
        let (e, f) = (VaultEntryId(7), SecretField::Password);
        let mut gate = RevealGate::default();
        // Read, then shown.
        let g = gate.start(a, e, &f).unwrap();
        assert!(gate.finish(g));
        // Hidden (or locked) while read: dropped.
        let g = gate.start(a, e, &f).unwrap();
        gate.cancel();
        assert!(!gate.finish(g));
        // A second click on the same value while read: cancelled, no
        // second read, and the first is dropped.
        let g = gate.start(a, e, &f).unwrap();
        assert_eq!(gate.start(a, e, &f), None);
        assert!(!gate.finish(g));
        // Another page's click replaces the first read.
        let g1 = gate.start(a, e, &f).unwrap();
        let g2 = gate.start(b, e, &f).unwrap();
        assert!(!gate.finish(g1));
        assert!(gate.finish(g2));
        // A next code read in the current generation is kept.
        let g = gate.current();
        assert!(gate.finish(g));
    }

    #[test]
    fn a_reveal_belongs_to_the_page_that_asked() {
        let entry = VaultEntryId(7);
        let (a, b) = (EntityId::from(1u64), EntityId::from(2u64));
        let r = Revealed {
            entry,
            field: SecretField::Password,
            owner: a,
            value: SecretValue::new("hunter2-Alexandre".into()),
            since: Instant::now(),
            code: None,
            refreshing: false,
        };
        assert!(r.shown_by(a, entry, &SecretField::Password));
        // Another group's page on the same entry: not its reveal (so its
        // Reveal replaces this one instead of hiding it).
        assert!(!r.shown_by(b, entry, &SecretField::Password));
        assert!(!r.shown_by(a, VaultEntryId(8), &SecretField::Password));
        assert!(!r.shown_by(a, entry, &SecretField::Totp));
    }

    const S: fn(u64) -> Duration = Duration::from_secs;

    #[test]
    fn the_vault_locks_when_idle_past_lock_after() {
        assert_eq!(decide(S(60), Some(S(1800)), S(5), S(5), false), None);
        assert_eq!(
            decide(S(1800), Some(S(1800)), S(5), S(5), false),
            Some(AutoLock::Idle)
        );
        // "When Acta quits": never idle.
        assert_eq!(decide(S(99_999), None, S(5), S(5), false), None);
    }

    #[test]
    fn a_sleep_or_a_locked_session_locks_it() {
        assert_eq!(
            decide(S(1), Some(S(1800)), S(5), S(3600), false),
            Some(AutoLock::Slept)
        );
        assert_eq!(
            decide(S(1), Some(S(1800)), S(3600), S(3600), false),
            Some(AutoLock::Slept)
        );
        assert_eq!(decide(S(1), Some(S(1800)), S(5), S(20), false), None);
        assert_eq!(
            decide(S(1), None, S(5), S(5), true),
            Some(AutoLock::SessionLocked)
        );
    }

    #[test]
    fn locking_bumps_the_epoch_once() {
        let mut lock = VaultLock::default();
        assert!(!lock.lock());
        assert_eq!(lock.epoch, 0);
        assert!(lock.locks_at().is_none());
        assert_eq!(lock.check(false), None);
    }
}
