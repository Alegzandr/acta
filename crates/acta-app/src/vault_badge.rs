//! The badge while Claude Code waits for the vault (components-vault.md 5,
//! Approval bar, Badge): an overlay on Acta's taskbar button on Windows, the
//! dock tile's count on macOS, nothing on Linux. It never activates a
//! window and never takes focus.

use std::cell::Cell;

thread_local! {
    /// What the badge shows now.
    static SHOWN: Cell<usize> = const { Cell::new(0) };
}

/// Shows `waiting` requests, or clears the badge at 0. On the main thread.
pub fn show(waiting: usize, locale: crate::i18n::Locale) {
    if SHOWN.get() != waiting && system::show(waiting, locale) {
        SHOWN.set(waiting);
    }
}

/// The dock tile's text: "1", "99+" above 99, none at 0.
#[cfg(any(target_os = "macos", test))]
fn label(waiting: usize) -> Option<String> {
    match waiting {
        0 => None,
        n @ 1..=99 => Some(n.to_string()),
        _ => Some("99+".into()),
    }
}

#[cfg(windows)]
mod system {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};
    use windows::Win32::UI::HiDpi::GetDpiForWindow;
    use windows::Win32::UI::Shell::{ITaskbarList3, TaskbarList};
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateIconFromResourceEx, DestroyIcon, HICON, LR_DEFAULTCOLOR,
    };
    use windows::core::{HSTRING, PCWSTR};

    use crate::i18n::{Key, text};

    /// The badge drawn at each size the taskbar uses (100, 125, 150 and
    /// 200%), never scaled down.
    const ICONS: [(i32, &[u8]); 4] = [
        (16, include_bytes!("../../../assets/badge/vault-16.png")),
        (20, include_bytes!("../../../assets/badge/vault-20.png")),
        (24, include_bytes!("../../../assets/badge/vault-24.png")),
        (32, include_bytes!("../../../assets/badge/vault-32.png")),
    ];

    /// Whether the taskbar took it.
    pub fn show(waiting: usize, locale: crate::i18n::Locale) -> bool {
        let Some(hwnd) = crate::sessions::main_window() else {
            return false;
        };
        let hwnd = HWND(hwnd);
        // SAFETY: plain COM and Win32 calls on this process's own window,
        // on the main thread, where GPUI has initialised COM. The icon is
        // destroyed after the taskbar has copied it.
        unsafe {
            let Ok(taskbar) =
                CoCreateInstance::<_, ITaskbarList3>(&TaskbarList, None, CLSCTX_INPROC_SERVER)
            else {
                return false;
            };
            if waiting == 0 {
                return taskbar
                    .SetOverlayIcon(hwnd, HICON::default(), PCWSTR::null())
                    .is_ok();
            }
            let size = (GetDpiForWindow(hwnd) as i32 * 16 / 96).max(16);
            let (px, png) = ICONS
                .into_iter()
                .find(|(px, _)| *px >= size)
                .unwrap_or(ICONS[3]);
            let Ok(icon) =
                CreateIconFromResourceEx(png, true, 0x0003_0000, px, px, LR_DEFAULTCOLOR)
            else {
                return false;
            };
            let words = HSTRING::from(text(locale, Key::VaultBadge));
            let done = taskbar.SetOverlayIcon(hwnd, icon, &words).is_ok();
            let _ = DestroyIcon(icon);
            done
        }
    }
}

#[cfg(target_os = "macos")]
mod system {
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use objc2_foundation::NSString;

    pub fn show(waiting: usize, _locale: crate::i18n::Locale) -> bool {
        if objc2_foundation::NSThread::isMainThread_class() {
            let words = super::label(waiting).map(|s| NSString::from_str(&s));
            // SAFETY: documented AppKit calls, on the main thread; a nil
            // label clears the badge.
            unsafe {
                let app: Option<Retained<AnyObject>> =
                    msg_send![class!(NSApplication), sharedApplication];
                let Some(app) = app else { return false };
                let tile: Option<Retained<AnyObject>> = msg_send![&*app, dockTile];
                let Some(tile) = tile else { return false };
                let _: () = msg_send![&*tile, setBadgeLabel: words.as_deref()];
            }
            return true;
        }
        false
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod system {
    pub fn show(_: usize, _: crate::i18n::Locale) -> bool {
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_dock_counts_to_99() {
        assert_eq!(label(0), None);
        assert_eq!(label(1).as_deref(), Some("1"));
        assert_eq!(label(99).as_deref(), Some("99"));
        assert_eq!(label(100).as_deref(), Some("99+"));
    }
}
