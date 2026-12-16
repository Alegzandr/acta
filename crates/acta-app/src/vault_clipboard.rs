//! A secret on the clipboard (components-vault.md 5, Copy): written so the
//! system keeps it out of clipboard history and cloud clipboard, and
//! emptied after 30 s if the clipboard still holds it, compared by the
//! clipboard's change counter, never by reading it back.
//!
//! Windows: `CF_UNICODETEXT` with the formats
//! `ExcludeClipboardContentFromMonitorProcessing`,
//! `CanIncludeInClipboardHistory` = 0 and `CanUploadToCloudClipboard` = 0,
//! and `GetClipboardSequenceNumber` as the counter. Elsewhere the text goes
//! through GPUI's clipboard, which has no counter or marker: the clear
//! empties it when the text there is still the copied one (macOS and
//! Linux are not verified yet; PLAN).

use std::time::Duration;

use zeroize::Zeroizing;

/// How long a copied secret stays on the clipboard.
pub const CLEAR_AFTER: Duration = Duration::from_secs(30);
/// A clipboard held by another program is retried each second this long
/// before `vault.clear_failed` (components-vault.md 5, Errors).
pub const CLEAR_RETRY: Duration = Duration::from_secs(10);

/// What a copy left on the clipboard: the counter it set (Windows), or a
/// copy of the text to compare with (elsewhere; wiped when dropped).
pub enum Mark {
    #[cfg(windows)]
    Sequence(u32),
    #[cfg(not(windows))]
    Text(Zeroizing<String>),
}

/// Why a write or a clear did not happen.
#[derive(Debug, PartialEq, Eq)]
pub enum ClipError {
    /// Another program holds the clipboard open (only Windows reports it).
    #[cfg_attr(not(windows), allow(dead_code))]
    Busy,
}

/// Puts `text` on the clipboard, marked as a secret.
#[cfg(windows)]
pub fn copy_secret(text: &str, _cx: &mut gpui::App) -> Result<Mark, ClipError> {
    win::copy(text).map(Mark::Sequence)
}

#[cfg(not(windows))]
pub fn copy_secret(text: &str, cx: &mut gpui::App) -> Result<Mark, ClipError> {
    cx.write_to_clipboard(gpui::ClipboardItem::new_string(text.to_owned()));
    Ok(Mark::Text(Zeroizing::new(text.to_owned())))
}

/// Whether the clipboard still holds what `mark` copied.
#[cfg(windows)]
pub fn still_holds(mark: &Mark, _cx: &gpui::App) -> bool {
    let Mark::Sequence(n) = mark;
    win::sequence() == *n
}

#[cfg(not(windows))]
pub fn still_holds(mark: &Mark, cx: &gpui::App) -> bool {
    let Mark::Text(text) = mark;
    let now = cx.read_from_clipboard().and_then(|c| c.text());
    let same = now.as_deref() == Some(text.as_str());
    if let Some(mut now) = now {
        zeroize::Zeroize::zeroize(&mut now);
    }
    same
}

/// Empties the clipboard if it still holds what `mark` copied. `Ok` when
/// it no longer holds it (emptied now, or replaced since).
#[cfg(windows)]
pub fn clear_if_ours(mark: &Mark, _cx: &mut gpui::App) -> Result<(), ClipError> {
    let Mark::Sequence(n) = mark;
    win::clear_if(*n)
}

#[cfg(not(windows))]
pub fn clear_if_ours(mark: &Mark, cx: &mut gpui::App) -> Result<(), ClipError> {
    if still_holds(mark, cx) {
        cx.write_to_clipboard(gpui::ClipboardItem::new_string(String::new()));
    }
    Ok(())
}

/// Reads the clipboard's text for an in-app paste (Paste .env, Paste
/// key), wiped when dropped, with the mark to empty it afterwards.
pub fn take_text(cx: &mut gpui::App) -> Option<(Zeroizing<String>, Mark)> {
    let text = cx.read_from_clipboard().and_then(|c| c.text())?;
    let text = Zeroizing::new(text);
    #[cfg(windows)]
    let mark = Mark::Sequence(win::sequence());
    #[cfg(not(windows))]
    let mark = Mark::Text(text.clone());
    Some((text, mark))
}

#[cfg(windows)]
mod win {
    use super::ClipError;
    use windows_sys::Win32::Foundation::{GlobalFree, HANDLE};
    use windows_sys::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, GetClipboardSequenceNumber, OpenClipboard,
        RegisterClipboardFormatW, SetClipboardData,
    };
    use windows_sys::Win32::System::Memory::{
        GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalUnlock,
    };

    const CF_UNICODETEXT: u32 = 13;

    pub fn sequence() -> u32 {
        // SAFETY: no arguments.
        unsafe { GetClipboardSequenceNumber() }
    }

    fn open() -> Result<(), ClipError> {
        // A program that holds the clipboard lets go within moments.
        for _ in 0..5 {
            // SAFETY: no owner window; closed by the caller.
            if unsafe { OpenClipboard(std::ptr::null_mut()) } != 0 {
                return Ok(());
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        Err(ClipError::Busy)
    }

    /// A global block holding `bytes`, for `SetClipboardData` (which owns
    /// it once it succeeds).
    unsafe fn global(bytes: &[u8]) -> HANDLE {
        // SAFETY: the block is `bytes.len()` long and written once.
        unsafe {
            let mem = GlobalAlloc(GMEM_MOVEABLE, bytes.len());
            if mem.is_null() {
                return std::ptr::null_mut();
            }
            let ptr = GlobalLock(mem) as *mut u8;
            if ptr.is_null() {
                GlobalFree(mem);
                return std::ptr::null_mut();
            }
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, bytes.len());
            GlobalUnlock(mem);
            mem
        }
    }

    fn format(name: &str) -> u32 {
        let wide: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
        // SAFETY: a NUL-terminated wide string.
        unsafe { RegisterClipboardFormatW(wide.as_ptr()) }
    }

    pub fn copy(text: &str) -> Result<u32, ClipError> {
        let wide: zeroize::Zeroizing<Vec<u16>> =
            zeroize::Zeroizing::new(text.encode_utf16().chain(Some(0)).collect());
        // SAFETY: `wide` outlives the copy into the global block.
        let bytes =
            unsafe { std::slice::from_raw_parts(wide.as_ptr() as *const u8, wide.len() * 2) };
        open()?;
        // SAFETY: the clipboard is open by this thread; every handle given
        // to `SetClipboardData` belongs to the system once it succeeds.
        unsafe {
            EmptyClipboard();
            let data = global(bytes);
            if data.is_null() || SetClipboardData(CF_UNICODETEXT, data).is_null() {
                if !data.is_null() {
                    GlobalFree(data);
                }
                CloseClipboard();
                return Err(ClipError::Busy);
            }
            // Out of history and cloud clipboard: the marker format's
            // presence, and the two DWORD 0 values.
            let exclude = global(&[0u8]);
            if !exclude.is_null()
                && SetClipboardData(
                    format("ExcludeClipboardContentFromMonitorProcessing"),
                    exclude,
                )
                .is_null()
            {
                GlobalFree(exclude);
            }
            for name in ["CanIncludeInClipboardHistory", "CanUploadToCloudClipboard"] {
                let zero = global(&0u32.to_le_bytes());
                if !zero.is_null() && SetClipboardData(format(name), zero).is_null() {
                    GlobalFree(zero);
                }
            }
            CloseClipboard();
        }
        Ok(sequence())
    }

    pub fn clear_if(n: u32) -> Result<(), ClipError> {
        if sequence() != n {
            return Ok(());
        }
        open()?;
        // SAFETY: the clipboard is open by this thread.
        unsafe {
            // Checked again under the open clipboard: nothing changed it.
            if sequence() == n {
                EmptyClipboard();
            }
            CloseClipboard();
        }
        Ok(())
    }
}
